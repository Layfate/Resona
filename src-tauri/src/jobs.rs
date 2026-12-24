//! Batch job queue.
//!
//! Jobs are executed by a scheduler task with a configurable concurrency limit
//! (one by default, which is the right choice for a single GPU). Each job runs
//! in its own worker process; cancelling a job kills that process and removes
//! any partially written temporary file.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Runtime};
use tokio::sync::Notify;

use crate::error::AppError;
use crate::worker::{self, WorkerEnv, WorkerMsg};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum JobStatus {
    Queued,
    Running,
    Done,
    Failed,
    Cancelled,
    /// The app closed before the job finished; the user can resume it.
    Interrupted,
}

impl JobStatus {
    pub fn is_finished(self) -> bool {
        matches!(
            self,
            JobStatus::Done | JobStatus::Failed | JobStatus::Cancelled | JobStatus::Interrupted
        )
    }
}

/// What the frontend submits.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobRequest {
    pub input: String,
    pub output_dir: String,
    /// Output file stem without extension (defaults to `<input stem><suffix>`).
    pub output_stem: Option<String>,
    /// Worker job spec (preset, stages, format, loudness, …). `input`/`output` are filled in here.
    pub spec: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobError {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub input: String,
    pub output: String,
    pub status: JobStatus,
    pub progress: f64,
    pub stage: String,
    pub message: String,
    pub error: Option<JobError>,
    pub result: Option<Value>,
    pub spec: Value,
    pub created_at: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
}

#[derive(Default)]
struct State {
    jobs: Vec<Job>,
    cancels: HashMap<String, Arc<Notify>>,
    running: HashSet<String>,
}

pub struct JobManager {
    state: Mutex<State>,
    wake: Notify,
    concurrency: Mutex<usize>,
    /// Where the queue is saved; the lock also keeps saves in order.
    file: Mutex<Option<PathBuf>>,
}

/// Finished jobs kept across restarts.
const KEEP_FINISHED: usize = 200;

impl Default for JobManager {
    fn default() -> Self {
        JobManager {
            state: Mutex::new(State::default()),
            wake: Notify::new(),
            concurrency: Mutex::new(1),
            file: Mutex::new(None),
        }
    }
}

/// Supplies a fresh worker environment for each job (settings may change).
pub type EnvProvider = Arc<dyn Fn() -> Result<WorkerEnv, AppError> + Send + Sync>;

impl JobManager {
    pub fn set_concurrency(&self, n: usize) {
        *self.concurrency.lock().unwrap() = n.clamp(1, 4);
        self.wake.notify_one();
    }

    /// Load the queue of the previous session and save every change from now on.
    /// Unfinished jobs come back as `Interrupted`: starting them unasked could
    /// repeat a crash forever.
    pub fn restore(&self, file: PathBuf) {
        let mut jobs: Vec<Job> = crate::storage::read_json(&file).unwrap_or_default();
        jobs.retain(|j| j.status != JobStatus::Done || Path::new(&j.output).is_file());
        for job in jobs.iter_mut().filter(|j| !j.status.is_finished()) {
            remove_temp_files(Path::new(&job.output));
            job.status = JobStatus::Interrupted;
            job.progress = 0.0;
            job.message = "Interrupted".into();
        }
        self.state.lock().unwrap().jobs = jobs;
        *self.file.lock().unwrap() = Some(file);
    }

    fn save(&self) {
        let file = self.file.lock().unwrap();
        let Some(path) = file.as_ref() else { return };
        let mut jobs = self.list();
        let mut excess = jobs
            .iter()
            .filter(|j| j.status.is_finished())
            .count()
            .saturating_sub(KEEP_FINISHED);
        jobs.retain(|j| {
            let drop = excess > 0 && j.status.is_finished();
            excess -= drop as usize;
            !drop
        });
        if let Err(e) = crate::storage::write_json(path, &jobs) {
            log::warn!("Could not save the queue: {e}");
        }
    }

    /// Queue every interrupted job again. Returns how many were queued.
    pub fn resume<R: Runtime>(&self, app: &AppHandle<R>, overwrite: bool) -> usize {
        let mut count = 0;
        {
            let mut st = self.state.lock().unwrap();
            let mut reserved = reserved_outputs(&st.jobs);
            for job in st
                .jobs
                .iter_mut()
                .filter(|j| j.status == JobStatus::Interrupted)
            {
                let input = PathBuf::from(&job.input);
                let old = PathBuf::from(&job.output);
                let dir = old.parent().map(Path::to_path_buf).unwrap_or_default();
                let missing = if !input.is_file() {
                    Some(format!("File not found: {}", job.input))
                } else {
                    std::fs::create_dir_all(&dir)
                        .err()
                        .map(|e| format!("Cannot create output folder {}: {e}", dir.display()))
                };
                if let Some(message) = missing {
                    job.status = JobStatus::Failed;
                    job.message = message.clone();
                    job.error = Some(JobError {
                        code: "not_found".into(),
                        message,
                    });
                } else {
                    // The name may have been taken since the job was created.
                    let part = |p: Option<&std::ffi::OsStr>| {
                        p.map(|s| s.to_string_lossy().into_owned())
                            .unwrap_or_default()
                    };
                    let output = unique_output(
                        &dir,
                        &part(old.file_stem()),
                        &part(old.extension()),
                        &input,
                        overwrite,
                        &reserved,
                    );
                    reserved.insert(output.clone());
                    job.output = output.to_string_lossy().into_owned();
                    if let Some(spec) = job.spec.as_object_mut() {
                        spec.insert("output".into(), Value::String(job.output.clone()));
                    }
                    job.status = JobStatus::Queued;
                    job.stage = "queued".into();
                    job.message = "Waiting".into();
                    count += 1;
                }
                let _ = app.emit("jobs://update", &*job);
            }
        }
        self.save();
        self.wake.notify_one();
        count
    }

    pub fn is_busy(&self) -> bool {
        let st = self.state.lock().unwrap();
        st.jobs.iter().any(|j| !j.status.is_finished())
    }

    pub fn list(&self) -> Vec<Job> {
        self.state.lock().unwrap().jobs.clone()
    }

    pub fn enqueue<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        requests: Vec<JobRequest>,
        suffix: &str,
        overwrite: bool,
    ) -> Vec<Job> {
        let mut st = self.state.lock().unwrap();
        let mut reserved = reserved_outputs(&st.jobs);
        let mut created = Vec::new();
        for req in requests {
            let input = PathBuf::from(&req.input);
            let stem = req.output_stem.clone().unwrap_or_else(|| {
                format!(
                    "{}{}",
                    input
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("audio"),
                    suffix
                )
            });
            let format = req
                .spec
                .get("format")
                .and_then(|v| v.as_str())
                .unwrap_or("flac");
            let output = unique_output(
                Path::new(&req.output_dir),
                &stem,
                extension_for(format),
                &input,
                overwrite,
                &reserved,
            );
            reserved.insert(output.clone());
            let mut spec = req.spec.clone();
            if let Some(obj) = spec.as_object_mut() {
                obj.insert("input".into(), Value::String(req.input.clone()));
                obj.insert(
                    "output".into(),
                    Value::String(output.to_string_lossy().into_owned()),
                );
            }
            let job = Job {
                id: uuid::Uuid::new_v4().to_string(),
                input: req.input,
                output: output.to_string_lossy().into_owned(),
                status: JobStatus::Queued,
                progress: 0.0,
                stage: "queued".into(),
                message: "Waiting".into(),
                error: None,
                result: None,
                spec,
                created_at: crate::engine::now_iso(),
                started_at: None,
                finished_at: None,
            };
            let _ = app.emit("jobs://update", &job);
            st.jobs.push(job.clone());
            created.push(job);
        }
        drop(st);
        self.save();
        self.wake.notify_one();
        created
    }

    pub fn cancel<R: Runtime>(&self, app: &AppHandle<R>, id: &str) -> bool {
        let found = self.cancel_one(app, id);
        self.save();
        found
    }

    fn cancel_one<R: Runtime>(&self, app: &AppHandle<R>, id: &str) -> bool {
        let mut st = self.state.lock().unwrap();
        if let Some(n) = st.cancels.get(id) {
            n.notify_one();
            return true;
        }
        if let Some(job) = st
            .jobs
            .iter_mut()
            .find(|j| j.id == id && j.status == JobStatus::Queued)
        {
            job.status = JobStatus::Cancelled;
            job.message = "Cancelled".into();
            job.finished_at = Some(crate::engine::now_iso());
            let _ = app.emit("jobs://update", &*job);
            return true;
        }
        false
    }

    pub fn cancel_all<R: Runtime>(&self, app: &AppHandle<R>) {
        let ids: Vec<String> = self
            .list()
            .into_iter()
            .filter(|j| !j.status.is_finished())
            .map(|j| j.id)
            .collect();
        for id in ids {
            self.cancel_one(app, &id);
        }
        self.save();
    }

    /// Remove finished jobs (or one specific finished job) from the list.
    pub fn clear(&self, id: Option<&str>) {
        let mut st = self.state.lock().unwrap();
        st.jobs
            .retain(|j| !j.status.is_finished() || id.is_some_and(|i| i != j.id));
        drop(st);
        self.save();
    }

    fn update<R: Runtime>(&self, app: &AppHandle<R>, id: &str, f: impl FnOnce(&mut Job)) {
        let mut st = self.state.lock().unwrap();
        if let Some(job) = st.jobs.iter_mut().find(|j| j.id == id) {
            f(job);
            let _ = app.emit("jobs://update", &*job);
        }
    }

    /// Scheduler loop; spawn once at startup.
    pub async fn run_scheduler<R: Runtime>(self: Arc<Self>, app: AppHandle<R>, env: EnvProvider) {
        loop {
            loop {
                let next = {
                    let mut st = self.state.lock().unwrap();
                    let limit = *self.concurrency.lock().unwrap();
                    if st.running.len() >= limit {
                        None
                    } else if let Some(job) =
                        st.jobs.iter_mut().find(|j| j.status == JobStatus::Queued)
                    {
                        job.status = JobStatus::Running;
                        job.stage = "starting".into();
                        job.message = "Starting AI engine".into();
                        job.started_at = Some(crate::engine::now_iso());
                        let job = job.clone();
                        let cancel = Arc::new(Notify::new());
                        st.cancels.insert(job.id.clone(), cancel.clone());
                        st.running.insert(job.id.clone());
                        Some((job, cancel))
                    } else {
                        None
                    }
                };
                let Some((job, cancel)) = next else { break };
                let _ = app.emit("jobs://update", &job);
                let me = self.clone();
                let app2 = app.clone();
                let env2 = env.clone();
                tokio::spawn(async move {
                    me.execute(&app2, job, cancel, env2).await;
                });
            }
            self.wake.notified().await;
        }
    }

    async fn execute<R: Runtime>(
        self: Arc<Self>,
        app: &AppHandle<R>,
        job: Job,
        cancel: Arc<Notify>,
        env: EnvProvider,
    ) {
        let id = job.id.clone();
        let outcome = match env() {
            Err(e) => Err(e),
            Ok(env) => {
                let stdin = serde_json::to_string(&job.spec).unwrap_or_default();
                let me = self.clone();
                let app2 = app.clone();
                let id2 = id.clone();
                worker::run(
                    env.command(["process", "--job", "-"]),
                    Some(stdin),
                    Some(cancel),
                    move |msg| {
                        if let WorkerMsg::Progress {
                            stage,
                            progress,
                            message,
                        } = msg
                        {
                            me.update(&app2, &id2, |j| {
                                j.stage = stage.clone();
                                j.progress = *progress;
                                j.message = message.clone();
                            });
                        }
                    },
                )
                .await
            }
        };
        let finished = crate::engine::now_iso();
        match outcome {
            Ok(result) => self.update(app, &id, |j| {
                j.status = JobStatus::Done;
                j.progress = 1.0;
                j.stage = "done".into();
                j.message = "Done".into();
                if let Some(out) = result.get("output").and_then(|v| v.as_str()) {
                    j.output = out.to_string();
                }
                j.result = Some(result);
                j.finished_at = Some(finished);
            }),
            Err(AppError::Cancelled) => {
                remove_temp_files(Path::new(&job.output));
                self.update(app, &id, |j| {
                    j.status = JobStatus::Cancelled;
                    j.message = "Cancelled".into();
                    j.finished_at = Some(finished);
                })
            }
            Err(e) => {
                remove_temp_files(Path::new(&job.output));
                log::error!("Job {id} failed: {e}");
                self.update(app, &id, |j| {
                    j.status = JobStatus::Failed;
                    j.message = e.to_string();
                    j.error = Some(JobError {
                        code: e.code().to_string(),
                        message: e.to_string(),
                    });
                    j.finished_at = Some(finished);
                })
            }
        }
        {
            let mut st = self.state.lock().unwrap();
            st.cancels.remove(&id);
            st.running.remove(&id);
        }
        self.save();
        self.wake.notify_one();
    }
}

/// Output paths of jobs that have not finished yet.
fn reserved_outputs(jobs: &[Job]) -> HashSet<PathBuf> {
    jobs.iter()
        .filter(|j| !j.status.is_finished())
        .map(|j| PathBuf::from(&j.output))
        .collect()
}

/// File extension for an export format id.
pub fn extension_for(format: &str) -> &'static str {
    match format {
        "wav" => "wav",
        "aiff" => "aiff",
        "mp3" => "mp3",
        "ogg" => "ogg",
        "opus" => "opus",
        "m4a" | "alac" => "m4a",
        _ => "flac",
    }
}

/// `<dir>/<stem>.<ext>`, or `<stem> (2).<ext>` … if taken (unless `overwrite`).
/// Never returns the input path itself.
pub fn unique_output(
    dir: &Path,
    stem: &str,
    ext: &str,
    input: &Path,
    overwrite: bool,
    reserved: &HashSet<PathBuf>,
) -> PathBuf {
    let ext = ext.trim_start_matches('.');
    let same_as_input = |p: &Path| {
        p == input
            || (p.exists() && input.exists() && p.canonicalize().ok() == input.canonicalize().ok())
    };
    let first = dir.join(format!("{stem}.{ext}"));
    if !reserved.contains(&first) && !same_as_input(&first) && (overwrite || !first.exists()) {
        return first;
    }
    for i in 2.. {
        let p = dir.join(format!("{stem} ({i}).{ext}"));
        if !reserved.contains(&p) && !same_as_input(&p) && !p.exists() {
            return p;
        }
    }
    unreachable!()
}

/// Remove `.<stem>.resona-XXXX.tmp.<ext>` files the worker may have left.
pub fn remove_temp_files(output: &Path) {
    let (Some(dir), Some(stem)) = (output.parent(), output.file_stem().and_then(|s| s.to_str()))
    else {
        return;
    };
    let prefix = format!(".{stem}.resona-");
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with(&prefix) && name.contains(".tmp") {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_names_skip_existing_reserved_and_input() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("song.flac");
        std::fs::write(&input, b"x").unwrap();
        let mut reserved = HashSet::new();
        // Same name as input is never used, even with overwrite.
        let p = unique_output(dir.path(), "song", "flac", &input, true, &reserved);
        assert_eq!(p, dir.path().join("song (2).flac"));
        let p1 = unique_output(dir.path(), "song_resona", "flac", &input, false, &reserved);
        assert_eq!(p1, dir.path().join("song_resona.flac"));
        reserved.insert(p1.clone());
        let p2 = unique_output(dir.path(), "song_resona", "flac", &input, false, &reserved);
        assert_eq!(p2, dir.path().join("song_resona (2).flac"));
        std::fs::write(&p1, b"y").unwrap();
        reserved.clear();
        assert_eq!(
            unique_output(dir.path(), "song_resona", "flac", &input, false, &reserved),
            p2
        );
        assert_eq!(
            unique_output(dir.path(), "song_resona", "flac", &input, true, &reserved),
            p1
        );
    }

    fn job(id: &str, input: &Path, output: &Path, status: JobStatus) -> Job {
        Job {
            id: id.into(),
            input: input.to_string_lossy().into_owned(),
            output: output.to_string_lossy().into_owned(),
            status,
            progress: 0.5,
            stage: "process".into(),
            message: String::new(),
            error: None,
            result: None,
            spec: serde_json::json!({}),
            created_at: String::new(),
            started_at: None,
            finished_at: None,
        }
    }

    #[test]
    fn the_queue_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("queue.json");
        let input = dir.path().join("in.wav");
        let done = dir.path().join("done.flac");
        for p in [&input, &done] {
            std::fs::write(p, b"x").unwrap();
        }
        let gone = dir.path().join("gone.flac");
        let first = JobManager::default();
        first.restore(file.clone()); // nothing saved yet
        first.state.lock().unwrap().jobs = vec![
            job("done", &input, &done, JobStatus::Done),
            job("deleted", &input, &gone, JobStatus::Done),
            job("running", &input, &done, JobStatus::Running),
            job("lost", &gone, &gone, JobStatus::Queued),
        ];
        first.save();

        let app = tauri::test::mock_app();
        let second = JobManager::default();
        second.restore(file.clone());
        let status = |m: &JobManager| -> Vec<(String, JobStatus)> {
            m.list().into_iter().map(|j| (j.id, j.status)).collect()
        };
        assert_eq!(
            status(&second),
            [
                ("done".to_string(), JobStatus::Done),
                ("running".to_string(), JobStatus::Interrupted),
                ("lost".to_string(), JobStatus::Interrupted),
            ]
        );
        assert!(!second.is_busy());
        assert_eq!(second.resume(app.handle(), false), 1);
        let jobs = second.list();
        assert_eq!(jobs[1].status, JobStatus::Queued);
        // The old name exists by now, so the resumed job must not replace that file.
        assert!(
            jobs[1].output.ends_with("done (2).flac"),
            "{}",
            jobs[1].output
        );
        assert_eq!(jobs[1].spec["output"], jobs[1].output);
        assert_eq!(jobs[2].status, JobStatus::Failed);
        // Clearing is saved too.
        second.clear(None);
        let third = JobManager::default();
        third.restore(file);
        assert_eq!(
            status(&third),
            [("running".to_string(), JobStatus::Interrupted)]
        );
    }

    #[test]
    fn temp_files_are_cleaned() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("a_resona.flac");
        let tmp = dir.path().join(".a_resona.resona-1234abcd.tmp.flac");
        let keep = dir.path().join("other.flac");
        std::fs::write(&tmp, b"x").unwrap();
        std::fs::write(&keep, b"x").unwrap();
        remove_temp_files(&out);
        assert!(!tmp.exists() && keep.exists());
    }
}
