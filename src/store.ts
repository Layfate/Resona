import { create } from "zustand";
import { api, errorCode, errorMessage, errorText, events, isTauri, type JobRequest } from "./lib/api";
import { basename } from "./lib/format";
import { msg, setLanguage, tr, trMessage } from "./lib/i18n";
import { PRESETS, PRESET_ORDER, cloneStages, parsePresetFile, parseStages, parseUserPresets, presetFile, requiredModels } from "./lib/presets";
import { applyThemeTokens, resolveTheme } from "./lib/themes";
import type {
  Analysis,
  AppInfo,
  EngineEvent,
  EngineInfo,
  Job,
  JobResult,
  PresetId,
  Session,
  Settings,
  Stages,
  UpdateInfo,
  UserPreset,
} from "./lib/types";

export interface FileItem {
  id: string;
  path: string;
  name: string;
  analysis?: Analysis;
  analyzing: boolean;
  analysisError?: string;
  jobId?: string;
}

export interface Toast {
  id: number;
  kind: "info" | "success" | "error";
  title: string;
  detail?: string;
}

interface EngineSetupState {
  running: boolean;
  step: number;
  steps: number;
  title: string;
  log: string[];
  error: string | null;
}

interface State {
  ready: boolean;
  appInfo: AppInfo | null;
  engineInfo: EngineInfo | null;
  engineError: string | null;
  engineLoading: boolean;
  setup: EngineSetupState;
  settings: Settings | null;
  outputDir: string;
  files: FileItem[];
  selectedId: string | null;
  jobs: Record<string, Job>;
  preset: PresetId;
  stages: Stages;
  userPresets: UserPreset[];
  /** The saved preset that is selected; `null` once a stage is edited. */
  userPresetId: string | null;
  /** The section preview being rendered. */
  previewing: { fileId: string; progress: number } | null;
  /** Finished section previews by file id. */
  previews: Record<string, JobResult>;
  update: UpdateInfo | null;
  /** Download progress of an update (0…1, or `null` if the size is unknown). */
  updating: { progress: number | null } | null;
  modelProgress: Record<string, number>;
  settingsOpen: boolean;
  settingsTab: string;
  toasts: Toast[];

  init: () => Promise<void>;
  refreshEngine: (refresh?: boolean) => Promise<void>;
  installEngine: (variant: string) => Promise<void>;
  installModel: (id: string) => Promise<boolean>;
  addFiles: (paths: string[]) => Promise<void>;
  removeFile: (id: string) => void;
  clearFiles: () => void;
  select: (id: string | null) => void;
  setPreset: (id: PresetId) => void;
  saveUserPreset: (name: string) => Promise<void>;
  applyUserPreset: (id: string) => void;
  deleteUserPreset: (id: string) => Promise<void>;
  importUserPreset: (path: string) => Promise<void>;
  exportUserPreset: (id: string, path: string) => Promise<void>;
  updateStage: <K extends keyof Stages>(key: K, patch: Partial<Stages[K]>) => void;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  setOutputDir: (dir: string) => Promise<void>;
  enhance: (fileIds: string[]) => Promise<void>;
  cancelFile: (id: string) => Promise<void>;
  resumeJobs: () => Promise<void>;
  preview: (fileId: string, start: number) => Promise<void>;
  closePreview: (fileId: string) => void;
  checkUpdate: (manual?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  openSettings: (tab?: string) => void;
  closeSettings: () => void;
  toast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 1;
let fileSeq = 1;
const analysisQueue: string[] = [];
let analysisRunning = 0;

/** Length of a section preview in seconds. */
export const PREVIEW_SECONDS = 15;

const isBusy = (job: Job | undefined) => job?.status === "queued" || job?.status === "running";

/** What the worker needs to know besides the input and output. */
function jobSpec({ preset, stages, settings }: Pick<State, "preset" | "stages">  & { settings: Settings }) {
  return {
    preset,
    stages,
    format: settings.format,
    bitDepth: settings.bitDepth,
    bitrateKbps: settings.bitrateKbps,
    sampleRate: settings.sampleRate,
    device: settings.device,
    threads: settings.threads,
    chunkSeconds: settings.chunkSeconds,
    loudness: { mode: settings.loudnessMode, targetLufs: settings.targetLufs, truePeakDb: settings.truePeakDb },
  };
}

/** Forget finished jobs in the backend, so they are not restored next time. */
function forgetJobs(ids: Array<string | undefined>) {
  for (const id of ids) {
    if (id && !isBusy(useStore.getState().jobs[id])) void api.clearJobs(id).catch(() => undefined);
  }
}

/** Download the models the current stages need; `false` if that failed. */
async function ensureModels(): Promise<boolean> {
  const { stages, engineInfo, toast, installModel } = useStore.getState();
  for (const model of requiredModels(stages)) {
    const info = engineInfo?.models.find((m) => m.id === model);
    if (info && !info.installed) {
      toast({ kind: "info", title: tr("Downloading {name}", { name: info.name }), detail: tr("Required by the selected processing.") });
      if (!(await installModel(model))) return false;
    }
  }
  return true;
}

function applyTheme(theme: Settings["theme"] | undefined) {
  const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
  applyThemeTokens(resolveTheme(theme, prefersLight));
}

export const useStore = create<State>((set, get) => ({
  ready: false,
  appInfo: null,
  engineInfo: null,
  engineError: null,
  engineLoading: false,
  setup: { running: false, step: 0, steps: 4, title: "", log: [], error: null },
  settings: null,
  outputDir: "",
  files: [],
  selectedId: null,
  jobs: {},
  preset: "music",
  stages: cloneStages(PRESETS.music.stages),
  userPresets: [],
  userPresetId: null,
  previewing: null,
  previews: {},
  update: null,
  updating: null,
  modelProgress: {},
  settingsOpen: false,
  settingsTab: "general",
  toasts: [],

  async init() {
    if (!isTauri()) {
      set({ ready: true, engineError: "Resona must run inside the desktop app." });
      return;
    }
    const [appInfo, settings, outputDir, jobList, session, savedPresets] = await Promise.all([
      api.appInfo(),
      api.getSettings(),
      api.defaultOutputDir(),
      api.listJobs(),
      api.loadSession().catch(() => null),
      api.loadPresets().catch(() => null),
    ]);
    const jobs = Object.fromEntries(jobList.map((j) => [j.id, j]));
    const userPresets = parseUserPresets(savedPresets);
    const files: FileItem[] = (session?.files ?? []).map(({ path, jobId }) => ({
      id: `f${fileSeq++}`,
      path,
      name: basename(path),
      analyzing: false,
      jobId: jobId && jobs[jobId] ? jobId : undefined,
    }));
    const preset = PRESET_ORDER.find((p) => p === session?.preset) ?? "music";
    applyTheme(settings.theme);
    await setLanguage(settings.language).catch(() => undefined); // English still works
    window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => applyTheme(get().settings?.theme));
    set({
      appInfo,
      settings,
      outputDir,
      jobs,
      files,
      selectedId: (files.find((f) => f.path === session?.selected) ?? files[0])?.id ?? null,
      preset,
      // Built-in presets always use this version's values.
      stages: preset === "custom" ? parseStages(session?.stages) : cloneStages(PRESETS[preset].stages),
      userPresets,
      userPresetId: userPresets.some((p) => p.id === session?.userPresetId) ? (session?.userPresetId ?? null) : null,
      ready: true,
      setup: { ...get().setup, running: appInfo.engineInstalling },
    });

    void events.onJobUpdate((job) => {
      const prev = get().jobs[job.id];
      set((s) => ({ jobs: { ...s.jobs, [job.id]: job } }));
      if (prev && prev.status !== job.status) {
        const name = basename(job.input);
        if (job.status === "done") get().toast({ kind: "success", title: tr("Enhanced"), detail: name });
        if (job.status === "failed") get().toast({ kind: "error", title: tr("Failed: {name}", { name }), detail: job.error ? trMessage(job.error.message) : undefined });
      }
    });
    void events.onEngineProgress((ev: EngineEvent) => {
      set((s) => ({
        setup: {
          running: !ev.done,
          step: ev.step,
          steps: ev.steps,
          title: ev.title,
          log: ev.line ? [...s.setup.log.slice(-200), ev.line] : s.setup.log,
          error: ev.error,
        },
      }));
    });
    void events.onModelProgress(({ id, progress }) => set((s) => ({ modelProgress: { ...s.modelProgress, [id]: progress } })));

    void events.onPreviewProgress((progress) => set((s) => (s.previewing ? { previewing: { ...s.previewing, progress } } : {})));
    void events.onUpdateProgress((progress) => set((s) => (s.updating ? { updating: { progress } } : {})));
    keepSession();
    if (settings.checkUpdates) void get().checkUpdate();

    if (appInfo.python) await get().refreshEngine(false);
  },

  async refreshEngine(refresh = true) {
    set({ engineLoading: true });
    try {
      const [appInfo, engineInfo] = await Promise.all([api.appInfo(), api.engineInfo(refresh)]);
      set({ appInfo, engineInfo, engineError: null });
    } catch (e) {
      const appInfo = await api.appInfo().catch(() => get().appInfo);
      set({ appInfo, engineInfo: null, engineError: errorMessage(e) });
    } finally {
      set({ engineLoading: false });
    }
  },

  async installEngine(variant) {
    set({ setup: { running: true, step: 0, steps: 4, title: msg("Preparing"), log: [], error: null } });
    try {
      await api.installEngine(variant);
      await get().refreshEngine(true);
      get().toast({ kind: "success", title: tr("AI engine ready"), detail: tr("Installed the {variant} engine.", { variant: variant.toUpperCase() }) });
      // DeepFilterNet3 is small (8 MB) and powers the AI stages; fetch it right away.
      const dfn = get().engineInfo?.models.find((m) => m.id === "deepfilternet3");
      if (dfn && !dfn.installed) await get().installModel("deepfilternet3");
    } catch (e) {
      if (errorCode(e) !== "cancelled") get().toast({ kind: "error", title: tr("Engine setup failed"), detail: errorText(e) });
      set((s) => ({ setup: { ...s.setup, running: false, error: errorMessage(e) } }));
    }
  },

  async installModel(id) {
    set((s) => ({ modelProgress: { ...s.modelProgress, [id]: 0 } }));
    try {
      await api.modelAction("install", id);
      await get().refreshEngine(true);
      get().toast({ kind: "success", title: tr("Model installed"), detail: tr("Downloaded and verified (SHA-256).") });
      return true;
    } catch (e) {
      get().toast({ kind: "error", title: tr("Model download failed"), detail: errorText(e) });
      return false;
    } finally {
      set((s) => {
        const mp = { ...s.modelProgress };
        delete mp[id];
        return { modelProgress: mp };
      });
    }
  },

  async addFiles(paths) {
    if (!paths.length) return;
    let expanded: string[];
    try {
      expanded = await api.expandAudioPaths(paths);
    } catch (e) {
      get().toast({ kind: "error", title: tr("Could not read files"), detail: errorText(e) });
      return;
    }
    if (!expanded.length) {
      get().toast({ kind: "info", title: tr("No supported audio files found") });
      return;
    }
    const existing = new Set(get().files.map((f) => f.path));
    const fresh: FileItem[] = expanded
      .filter((p) => !existing.has(p))
      .map((p) => ({ id: `f${fileSeq++}`, path: p, name: basename(p), analyzing: false }));
    if (!fresh.length) return;
    await api.allowFiles(fresh.map((f) => f.path)).catch(() => undefined);
    set((s) => ({ files: [...s.files, ...fresh], selectedId: s.selectedId ?? fresh[0].id }));
    if (!get().engineInfo) return;
    analysisQueue.push(...fresh.map((f) => f.id));
    pumpAnalysis();
  },

  removeFile(id) {
    forgetJobs([get().files.find((f) => f.id === id)?.jobId]);
    set((s) => {
      const files = s.files.filter((f) => f.id !== id);
      const selectedId = s.selectedId === id ? (files[0]?.id ?? null) : s.selectedId;
      return { files, selectedId };
    });
    get().closePreview(id);
  },

  clearFiles() {
    forgetJobs(get().files.map((f) => f.jobId));
    const busy = new Set(
      Object.values(get().jobs)
        .filter((j) => j.status === "queued" || j.status === "running")
        .map((j) => j.id),
    );
    set((s) => {
      const files = s.files.filter((f) => f.jobId && busy.has(f.jobId));
      return { files, selectedId: files[0]?.id ?? null, previews: {} };
    });
  },

  select(id) {
    set({ selectedId: id });
  },

  setPreset(id) {
    if (id === "custom") {
      set({ preset: "custom", userPresetId: null });
      return;
    }
    set({ preset: id, userPresetId: null, stages: cloneStages(PRESETS[id].stages) });
  },

  async saveUserPreset(name) {
    const { userPresets, stages } = get();
    const same = userPresets.find((p) => p.name.toLowerCase() === name.toLowerCase());
    const saved: UserPreset = { id: same?.id ?? crypto.randomUUID(), name, stages: cloneStages(stages) };
    set({
      userPresets: same ? userPresets.map((p) => (p === same ? saved : p)) : [...userPresets, saved],
      userPresetId: saved.id,
      preset: "custom",
    });
    await storePresets();
  },

  applyUserPreset(id) {
    const found = get().userPresets.find((p) => p.id === id);
    if (found) set({ preset: "custom", userPresetId: id, stages: cloneStages(found.stages) });
  },

  async deleteUserPreset(id) {
    set((s) => ({
      userPresets: s.userPresets.filter((p) => p.id !== id),
      userPresetId: s.userPresetId === id ? null : s.userPresetId,
    }));
    await storePresets();
  },

  async importUserPreset(path) {
    try {
      const file = parsePresetFile(await api.importPreset(path));
      if (!file) throw new Error("This is not a Resona preset.");
      // Never replace a preset of the user that happens to have the same name.
      const names = new Set(get().userPresets.map((p) => p.name.toLowerCase()));
      let name = file.name;
      for (let i = 2; names.has(name.toLowerCase()); i++) name = `${file.name} (${i})`;
      const added = { id: crypto.randomUUID(), name, stages: file.stages };
      set((s) => ({ userPresets: [...s.userPresets, added] }));
      get().applyUserPreset(added.id);
      await storePresets();
    } catch (e) {
      get().toast({ kind: "error", title: tr("Could not import the preset"), detail: errorText(e) });
    }
  },

  async exportUserPreset(id, path) {
    const found = get().userPresets.find((p) => p.id === id);
    if (!found) return;
    try {
      await api.exportPreset(path, presetFile(found));
      get().toast({ kind: "success", title: tr("Preset exported"), detail: basename(path) });
    } catch (e) {
      get().toast({ kind: "error", title: tr("Could not export the preset"), detail: errorText(e) });
    }
  },

  updateStage(key, patch) {
    set((s) => ({ preset: "custom", userPresetId: null, stages: { ...s.stages, [key]: { ...s.stages[key], ...patch } } }));
  },

  async updateSettings(patch) {
    const current = get().settings;
    if (!current) return;
    const next = { ...current, ...patch };
    set({ settings: next });
    if ("theme" in patch) applyTheme(next.theme);
    try {
      if ("language" in patch) await setLanguage(next.language);
      const saved = await api.saveSettings(next);
      set({ settings: saved });
      if ("pythonPath" in patch || "ffmpegPath" in patch) await get().refreshEngine(true);
    } catch (e) {
      get().toast({ kind: "error", title: tr("Could not save settings"), detail: errorText(e) });
    }
  },

  async setOutputDir(dir) {
    set({ outputDir: dir });
    await get().updateSettings({ outputDir: dir });
  },

  async enhance(fileIds) {
    const { settings, outputDir, engineInfo } = get();
    if (!settings) return;
    if (!engineInfo) {
      get().openSettings("engine");
      return;
    }
    const spec = jobSpec({ ...get(), settings });
    if (!(await ensureModels())) return;
    const files = get().files.filter((f) => fileIds.includes(f.id));
    if (!files.length) return;
    const requests: JobRequest[] = files.map((f) => ({ input: f.path, outputDir, spec }));
    try {
      const jobs = await api.enqueueJobs(requests);
      set((s) => ({
        // Events may already have delivered newer states for these jobs; never overwrite them.
        jobs: { ...Object.fromEntries(jobs.map((j) => [j.id, j])), ...s.jobs },
        files: s.files.map((f) => {
          const idx = files.findIndex((x) => x.id === f.id);
          return idx >= 0 ? { ...f, jobId: jobs[idx]?.id } : f;
        }),
        previews: Object.fromEntries(Object.entries(s.previews).filter(([id]) => !fileIds.includes(id))),
      }));
      forgetJobs(files.map((f) => f.jobId)); // the versions these replace
    } catch (e) {
      get().toast({ kind: "error", title: tr("Could not start processing"), detail: errorText(e) });
    }
  },

  async cancelFile(id) {
    const f = get().files.find((x) => x.id === id);
    if (f?.jobId) await api.cancelJob(f.jobId);
  },

  async resumeJobs() {
    try {
      await api.resumeJobs();
    } catch (e) {
      get().toast({ kind: "error", title: tr("Could not resume"), detail: errorText(e) });
    }
  },

  async preview(fileId, start) {
    const { settings, engineInfo } = get();
    const file = get().files.find((f) => f.id === fileId);
    if (!settings || !engineInfo || !file || get().previewing) return;
    const spec = jobSpec({ ...get(), settings });
    const current = { fileId, progress: 0 };
    set({ previewing: current });
    try {
      if (!(await ensureModels())) return;
      const result = await api.previewSection(file.path, spec, start, PREVIEW_SECONDS);
      if (get().files.some((f) => f.id === fileId)) set((s) => ({ previews: { ...s.previews, [fileId]: result } }));
    } catch (e) {
      if (errorCode(e) !== "cancelled") get().toast({ kind: "error", title: tr("Preview failed"), detail: errorText(e) });
    } finally {
      set({ previewing: null });
    }
  },

  closePreview(fileId) {
    set((s) => ({ previews: Object.fromEntries(Object.entries(s.previews).filter(([id]) => id !== fileId)) }));
  },

  async checkUpdate(manual = false) {
    try {
      const update = await api.checkUpdate();
      set({ update });
      if (manual && !update) get().toast({ kind: "success", title: tr("Resona is up to date") });
    } catch (e) {
      // Being offline is normal; only answer when the user asked.
      if (manual) get().toast({ kind: "error", title: tr("Could not check for updates"), detail: errorText(e) });
    }
  },

  async installUpdate() {
    set({ updating: { progress: 0 } });
    try {
      await saveSession();
      await api.installUpdate(); // restarts the app
    } catch (e) {
      get().toast({ kind: "error", title: tr("Update not installed"), detail: errorText(e) });
    } finally {
      set({ updating: null });
    }
  },

  openSettings(tab = "general") {
    set({ settingsOpen: true, settingsTab: tab });
  },
  closeSettings() {
    set({ settingsOpen: false });
  },

  toast(t) {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
    setTimeout(() => get().dismissToast(id), t.kind === "error" ? 9000 : 4500);
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
}));

async function storePresets() {
  const { userPresets, toast } = useStore.getState();
  try {
    await api.savePresets(userPresets);
  } catch (e) {
    toast({ kind: "error", title: tr("Could not save your presets"), detail: errorText(e) });
  }
}

function currentSession(): Session {
  const { files, selectedId, preset, userPresetId, stages } = useStore.getState();
  return {
    files: files.map(({ path, jobId }) => ({ path, jobId })),
    selected: files.find((f) => f.id === selectedId)?.path ?? null,
    preset,
    userPresetId,
    stages,
  };
}

let savedSession = "";

async function saveSession() {
  const session = currentSession();
  const text = JSON.stringify(session);
  if (text === savedSession) return;
  savedSession = text;
  await api.saveSession(session).catch(() => {
    savedSession = ""; // try again with the next change
  });
}

/** Save the file list and the settings of the stages shortly after every change. */
function keepSession() {
  savedSession = JSON.stringify(currentSession());
  let timer: ReturnType<typeof setTimeout> | undefined;
  useStore.subscribe((s, prev) => {
    if (s.files === prev.files && s.selectedId === prev.selectedId && s.stages === prev.stages && s.userPresetId === prev.userPresetId && s.preset === prev.preset) return;
    clearTimeout(timer);
    timer = setTimeout(() => void saveSession(), 300);
  });
}

/** Analyse imported files two at a time (each analysis is a worker process). */
function pumpAnalysis() {
  const { getState, setState } = useStore;
  while (analysisRunning < 2 && analysisQueue.length) {
    const id = analysisQueue.shift()!;
    const file = getState().files.find((f) => f.id === id);
    if (!file) continue;
    analysisRunning++;
    setState((s) => ({ files: s.files.map((f) => (f.id === id ? { ...f, analyzing: true, analysisError: undefined } : f)) }));
    api
      .analyze(file.path)
      .then((analysis) => {
        setState((s) => ({ files: s.files.map((f) => (f.id === id ? { ...f, analysis, analyzing: false } : f)) }));
      })
      .catch((e) => {
        setState((s) => ({
          files: s.files.map((f) => (f.id === id ? { ...f, analyzing: false, analysisError: errorMessage(e) } : f)),
        }));
      })
      .finally(() => {
        analysisRunning--;
        pumpAnalysis();
      });
  }
}

/** Re-run analysis for files imported before the engine was available. */
export function analyzePending() {
  const files = useStore.getState().files.filter((f) => !f.analysis && !f.analyzing);
  analysisQueue.push(...files.map((f) => f.id));
  pumpAnalysis();
}

export function jobForFile(file: FileItem | undefined, jobs: Record<string, Job>): Job | undefined {
  return file?.jobId ? jobs[file.jobId] : undefined;
}
