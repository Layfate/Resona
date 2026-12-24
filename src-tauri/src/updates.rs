//! Automatic updates from the GitHub releases of this repository.
//!
//! Update packages are signed; the public key in `tauri.conf.json` is checked
//! by the updater before anything is installed.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

use crate::error::{AppError, AppResult};
use crate::AppState;

#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> AppResult<Option<UpdateInfo>> {
    let updater = app.updater().map_err(|e| AppError::msg(e.to_string()))?;
    let update = match updater.check().await {
        Ok(update) => update,
        // The latest release carries no update packages.
        Err(Error::ReleaseNotFound | Error::TargetNotFound(_) | Error::TargetsNotFound(_)) => None,
        Err(e) => {
            return Err(AppError::msg(format!("Could not check for updates: {e}")));
        }
    };
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        notes: u.body.clone(),
    });
    *pending.0.lock().unwrap() = update;
    Ok(info)
}

/// Download, verify and install the update found by `check_update`, then restart.
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, AppState>,
    pending: State<'_, PendingUpdate>,
) -> AppResult<()> {
    if state.jobs.is_busy() || state.installer.is_running() {
        return Err(AppError::msg("Wait until all files are processed first."));
    }
    let update = pending
        .0
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| AppError::msg("No update is available."))?;
    log::info!("Installing update {}", update.version);
    let progress = app.clone();
    let mut received = 0u64;
    update
        .download_and_install(
            move |chunk, total| {
                received += chunk as u64;
                let part = total.map(|t| received as f64 / t.max(1) as f64);
                let _ = progress.emit("update://progress", part);
            },
            || {},
        )
        .await
        .map_err(|e| AppError::msg(format!("Could not install the update: {e}")))?;
    app.restart()
}
