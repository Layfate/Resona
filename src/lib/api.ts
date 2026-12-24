// Typed wrappers around the Tauri commands exposed by src-tauri/src/commands.rs.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { trMessage } from "./i18n";
import type {
  AppInfo,
  Analysis,
  BackendError,
  EngineEvent,
  EngineInfo,
  EngineManifest,
  Job,
  ModelInfo,
  JobResult,
  Session,
  Settings,
  SpectrogramData,
  UpdateInfo,
} from "./types";

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e && typeof e === "object" && "message" in e) return String((e as BackendError).message);
  return String(e);
}

/** The message in the language of the app. */
export const errorText = (e: unknown) => trMessage(errorMessage(e));

export function errorCode(e: unknown): string | undefined {
  if (e && typeof e === "object" && "code" in e) return String((e as BackendError).code);
  return undefined;
}

export interface JobRequest {
  input: string;
  outputDir: string;
  outputStem?: string;
  spec: Record<string, unknown>;
}

export interface PlaybackFile {
  path: string;
  bytes: number;
}

export const api = {
  appInfo: () => invoke<AppInfo>("app_info"),
  engineInfo: (refresh = false) => invoke<EngineInfo>("engine_info", { refresh }),
  installEngine: (variant: string) => invoke<EngineManifest>("install_engine", { variant }),
  cancelEngineInstall: () => invoke<void>("cancel_engine_install"),
  removeEngine: () => invoke<void>("remove_engine"),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  modelAction: (action: "list" | "install" | "verify" | "remove", id?: string) =>
    invoke<{ models?: ModelInfo[]; model?: ModelInfo }>("model_action", { action, id }),
  analyze: (path: string) => invoke<Analysis>("analyze_file", { path }),
  playbackPath: (path: string, force = false) => invoke<PlaybackFile>("playback_path", { path, force }),
  allowFiles: (paths: string[]) => invoke<void>("allow_files", { paths }),
  expandAudioPaths: (paths: string[]) => invoke<string[]>("expand_audio_paths", { paths }),
  defaultOutputDir: () => invoke<string>("default_output_dir"),
  enqueueJobs: (requests: JobRequest[]) => invoke<Job[]>("enqueue_jobs", { requests }),
  resumeJobs: () => invoke<number>("resume_jobs"),
  listJobs: () => invoke<Job[]>("list_jobs"),
  cancelJob: (id: string) => invoke<boolean>("cancel_job", { id }),
  cancelAllJobs: () => invoke<void>("cancel_all_jobs"),
  clearJobs: (id?: string) => invoke<void>("clear_jobs", { id }),
  loadSession: () => invoke<Partial<Session> | null>("load_state", { name: "session" }),
  saveSession: (value: Session) => invoke<void>("save_state", { name: "session", value }),
  loadPresets: () => invoke<unknown>("load_state", { name: "presets" }),
  savePresets: (value: unknown) => invoke<void>("save_state", { name: "presets", value }),
  exportPreset: (path: string, preset: unknown) => invoke<void>("export_preset", { path, preset }),
  importPreset: (path: string) => invoke<unknown>("import_preset", { path }),
  previewSection: (input: string, spec: Record<string, unknown>, start: number, duration: number) =>
    invoke<JobResult>("preview_section", { input, spec, start, duration }),
  cancelPreview: () => invoke<void>("cancel_preview"),
  spectrogram: (paths: string[]) => invoke<SpectrogramData>("spectrogram", { paths }),
  checkUpdate: () => invoke<UpdateInfo | null>("check_update"),
  installUpdate: () => invoke<void>("install_update"),
  runBenchmark: (seconds = 30) => invoke<Record<string, unknown>>("run_benchmark", { seconds }),
};

export const events = {
  onJobUpdate: (cb: (job: Job) => void): Promise<UnlistenFn> => listen<Job>("jobs://update", (e) => cb(e.payload)),
  onEngineProgress: (cb: (ev: EngineEvent) => void): Promise<UnlistenFn> =>
    listen<EngineEvent>("engine://progress", (e) => cb(e.payload)),
  onModelProgress: (cb: (ev: { id: string; progress: number }) => void): Promise<UnlistenFn> =>
    listen<{ id: string; progress: number }>("models://progress", (e) => cb(e.payload)),
  onPreviewProgress: (cb: (progress: number) => void): Promise<UnlistenFn> =>
    listen<number>("preview://progress", (e) => cb(e.payload)),
  onUpdateProgress: (cb: (progress: number | null) => void): Promise<UnlistenFn> =>
    listen<number | null>("update://progress", (e) => cb(e.payload)),
};

export const fileUrl = (path: string) =>
  import.meta.env.DEV && import.meta.env.VITE_RESONA_MOCK === "1" ? path : convertFileSrc(path);
