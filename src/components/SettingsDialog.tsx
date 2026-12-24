import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  BadgeCheck,
  Boxes,
  Cpu,
  Download,
  ExternalLink,
  Gauge,
  Info,
  LoaderCircle,
  Palette,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { api, errorText } from "../lib/api";
import { LANGUAGES, languageName, msg, systemLanguage, tr, trMessage } from "../lib/i18n";
import { formatBytes, formatDb } from "../lib/format";
import type { ModelInfo, Settings } from "../lib/types";
import { useStore } from "../store";
import { EngineSetup } from "./EngineSetup";
import { ThemePicker } from "./ThemePicker";
import { Badge, Button, Dialog, Field, ProgressBar, Segmented, Select, Switch, cx } from "./ui";

const TABS = [
  { id: "general", label: msg("Appearance & output"), icon: Palette, hint: msg("Language, theme, output folder and file naming.") },
  { id: "processing", label: msg("Processing"), icon: SlidersHorizontal, hint: msg("Device, sample rate, loudness and performance.") },
  { id: "engine", label: msg("AI engine"), icon: Cpu, hint: msg("The private Python runtime that runs the AI and DSP stages.") },
  { id: "models", label: msg("Models"), icon: Boxes, hint: msg("Downloadable AI models, verified before use.") },
  { id: "about", label: msg("About"), icon: Info, hint: msg("Version, limits, logs and benchmark.") },
];

function PathField({
  label,
  hint,
  value,
  placeholder,
  onChange,
  directory,
}: {
  label: string;
  hint?: ReactNode;
  value: string | null;
  placeholder: string;
  onChange: (v: string | null) => void;
  directory?: boolean;
}) {
  return (
    <Field label={label} hint={hint}>
      <div className="flex items-center gap-1.5">
        <span className="max-w-[230px] truncate rounded-lg border border-line bg-panel-2 px-2.5 py-1.5 text-xs text-ink-2" title={value ?? ""}>
          {value || placeholder}
        </span>
        <Button
          size="sm"
          onClick={async () => {
            const p = await open({ directory: !!directory, multiple: false, title: label });
            if (typeof p === "string") onChange(p);
          }}
        >
          {tr("Browse")}
        </Button>
        {value && (
          <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
            {tr("Reset")}
          </Button>
        )}
      </div>
    </Field>
  );
}

function General({ s, set }: { s: Settings; set: (p: Partial<Settings>) => void }) {
  const outputDir = useStore((st) => st.outputDir);
  const setOutputDir = useStore((st) => st.setOutputDir);
  return (
    <div className="divide-y divide-line">
      <Field label={tr("Language")} hint={tr("Translations may contain mistakes. Corrections are welcome on GitHub.")}>
        <Select
          label={tr("Language")}
          value={s.language}
          onChange={(v) => set({ language: v })}
          options={[
            { value: "system", label: tr("System default ({language})", { language: languageName(systemLanguage()) }) },
            ...LANGUAGES.map((l) => ({ value: l.code, label: l.name })),
          ]}
        />
      </Field>
      <div className="py-4">
        <div className="text-sm font-medium text-ink">{tr("Color theme")}</div>
        <div className="mb-3 mt-0.5 text-xs text-ink-3">{tr("Applied instantly. Every theme is checked for readable contrast.")}</div>
        <ThemePicker value={s.theme} onChange={(id) => set({ theme: id })} />
      </div>
      <PathField label={tr("Output folder")} value={outputDir} placeholder="Music/Resona" directory onChange={(v) => v && void setOutputDir(v)} />
      <Field label={tr("File name suffix")} hint={tr("Appended to the original name, e.g. song_resona.flac")}>
        <input
          className="h-9 w-40 rounded-lg border border-line bg-panel-2 px-2.5 text-sm outline-none focus:border-accent"
          value={s.filenameSuffix}
          maxLength={40}
          onChange={(e) => set({ filenameSuffix: e.target.value })}
        />
      </Field>
      <Field label={tr("Overwrite existing outputs")} hint={tr("Off: a numbered name is used instead. The input file is never overwritten.")}>
        <Switch checked={s.overwrite} onChange={(v) => set({ overwrite: v })} label={tr("Overwrite existing outputs")} />
      </Field>
      <Field label={tr("Check for updates at start")} hint={tr("Asks GitHub whether a newer version exists. Nothing is installed without your confirmation.")}>
        <Switch checked={s.checkUpdates} onChange={(v) => set({ checkUpdates: v })} label={tr("Check for updates at start")} />
      </Field>
    </div>
  );
}

function Processing({ s, set }: { s: Settings; set: (p: Partial<Settings>) => void }) {
  const engineInfo = useStore((st) => st.engineInfo);
  const devices = engineInfo?.devices.onnxDevices ?? ["cpu"];
  const deviceNames: Record<string, string> = {
    auto: tr("Automatic"),
    cpu: "CPU",
    cuda: "NVIDIA CUDA",
    directml: "DirectML (GPU)",
    coreml: "Apple Core ML",
    rocm: "AMD ROCm",
  };
  return (
    <div className="divide-y divide-line">
      <Field
        label={tr("Compute device")}
        hint={tr("Used by AI models. DSP stages always run on the CPU. Unavailable devices fall back to CPU automatically.")}
      >
        <Select
          label={tr("Compute device")}
          value={s.device}
          onChange={(v) => set({ device: v })}
          options={["auto", ...devices.filter((d) => d !== "auto")].map((d) => ({ value: d, label: deviceNames[d] ?? d }))}
        />
      </Field>
      <Field label={tr("Output sample rate")} hint={tr("Automatic keeps the source rate, or uses 48 kHz when extending low-rate audio.")}>
        <Select
          label={tr("Output sample rate")}
          value={s.sampleRate}
          onChange={(v) => set({ sampleRate: v })}
          options={[
            { value: 0, label: tr("Automatic") },
            { value: 44100, label: "44.1 kHz" },
            { value: 48000, label: "48 kHz" },
            { value: 88200, label: "88.2 kHz" },
            { value: 96000, label: "96 kHz" },
          ]}
        />
      </Field>
      <Field
        label={tr("Loudness")}
        hint={tr("Match keeps the original loudness (recommended). Normalize targets a fixed level. Peaks are always limited.")}
      >
        <Segmented
          label={tr("Loudness mode")}
          value={s.loudnessMode}
          onChange={(v) => set({ loudnessMode: v })}
          options={[
            { value: "match", label: tr("Match original") },
            { value: "normalize", label: tr("Normalize") },
            { value: "off", label: tr("Off") },
          ]}
        />
      </Field>
      {s.loudnessMode === "normalize" && (
        <Field label={tr("Target loudness")}>
          <Select
            label={tr("Target loudness")}
            value={s.targetLufs}
            onChange={(v) => set({ targetLufs: v })}
            options={[-9, -11, -14, -16, -18, -20, -23].map((v) => ({ value: v, label: formatDb(v, "LUFS", 0) }))}
          />
        </Field>
      )}
      <Field label={tr("True-peak ceiling")} hint={tr("The limiter keeps inter-sample peaks below this level to prevent clipping.")}>
        <Select
          label={tr("True-peak ceiling")}
          value={s.truePeakDb}
          onChange={(v) => set({ truePeakDb: v })}
          options={[-0.1, -0.5, -1, -1.5, -2].map((v) => ({ value: v, label: formatDb(v, "dBTP") }))}
        />
      </Field>
      <Field label={tr("Files processed in parallel")} hint={tr("Keep at 1 when using a GPU.")}>
        <Select
          label={tr("Parallel files")}
          value={s.concurrency}
          onChange={(v) => set({ concurrency: v })}
          options={[1, 2, 3, 4].map((v) => ({ value: v, label: String(v) }))}
        />
      </Field>
      <Field label={tr("Chunk length")} hint={tr("Long files are processed in overlapping chunks. Shorter chunks use less memory.")}>
        <Select
          label={tr("Chunk length")}
          value={s.chunkSeconds}
          onChange={(v) => set({ chunkSeconds: v })}
          options={[10, 20, 30, 60].map((v) => ({ value: v, label: `${v} s` }))}
        />
      </Field>
      <Field label={tr("CPU threads for AI")} hint={tr("0 lets ONNX Runtime decide.")}>
        <Select
          label={tr("CPU threads")}
          value={s.threads}
          onChange={(v) => set({ threads: v })}
          options={[0, 1, 2, 4, 8, 16].map((v) => ({ value: v, label: v === 0 ? tr("Automatic") : String(v) }))}
        />
      </Field>
    </div>
  );
}

function Engine({ s, set }: { s: Settings; set: (p: Partial<Settings>) => void }) {
  const { appInfo, engineInfo, engineLoading, refreshEngine, toast } = useStore();
  const [removing, setRemoving] = useState(false);
  return (
    <div className="space-y-5">
      {engineInfo && (
        <div className="rounded-xl border border-line bg-panel-2 p-4 text-[13px]">
          <div className="mb-2 flex items-center gap-2 font-medium">
            <BadgeCheck size={16} className="text-ok" /> {tr("Engine ready")}
            <Button size="sm" variant="ghost" className="ml-auto" disabled={engineLoading} onClick={() => void refreshEngine(true)}>
              <RefreshCw size={13} className={cx(engineLoading && "animate-spin")} /> {tr("Re-check")}
            </Button>
          </div>
          <dl className="selectable grid grid-cols-[140px_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-ink-3">{tr("Variant")}</dt>
            <dd>{appInfo?.engine?.variant ?? (appInfo?.python?.source === "dev" ? tr("development environment") : tr("custom interpreter"))}</dd>
            <dt className="text-ink-3">Python</dt>
            <dd className="truncate">
              {engineInfo.python} · {engineInfo.executable}
            </dd>
            <dt className="text-ink-3">ONNX Runtime</dt>
            <dd>{engineInfo.devices.onnxruntime ?? tr("not installed")}</dd>
            <dt className="text-ink-3">{tr("Compute devices")}</dt>
            <dd>{engineInfo.devices.onnxDevices.join(", ") || tr("none")}</dd>
            <dt className="text-ink-3">FFmpeg</dt>
            <dd className="truncate">{engineInfo.ffmpeg.version ?? tr("not found (MP3/WAV/FLAC/OGG/Opus/AIFF still work)")}</dd>
          </dl>
        </div>
      )}
      <EngineSetup />
      <div className="divide-y divide-line border-t border-line">
        <PathField
          label={tr("FFmpeg binary")}
          hint={tr("Optional. Enables AAC/ALAC export and decoding of formats like M4A or WMA. Auto-detected on PATH.")}
          value={s.ffmpegPath}
          placeholder={tr("Auto-detect")}
          onChange={(v) => set({ ffmpegPath: v })}
        />
        <PathField
          label={tr("Custom Python interpreter")}
          hint={tr("Advanced: use your own environment instead of the managed engine (needs numpy, scipy, soundfile, onnxruntime).")}
          value={s.pythonPath}
          placeholder={tr("Managed engine")}
          onChange={(v) => set({ pythonPath: v })}
        />
        {appInfo?.engine && (
          <Field label={tr("Remove engine")} hint={tr("Deletes the managed runtime. Models and settings are kept.")}>
            <Button
              size="sm"
              variant="danger"
              disabled={removing}
              onClick={async () => {
                setRemoving(true);
                try {
                  await api.removeEngine();
                  await refreshEngine(true);
                } catch (e) {
                  toast({ kind: "error", title: tr("Could not remove engine"), detail: errorText(e) });
                } finally {
                  setRemoving(false);
                }
              }}
            >
              <Trash2 size={13} /> {tr("Remove")}
            </Button>
          </Field>
        )}
      </div>
    </div>
  );
}

function ModelRow({ m }: { m: ModelInfo }) {
  const { modelProgress, installModel, refreshEngine, toast } = useStore();
  const progress = modelProgress[m.id];
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      await api.modelAction("verify", m.id);
      toast({ kind: "success", title: tr("{name} verified", { name: m.name }), detail: tr("All files match their SHA-256 checksums.") });
    } catch (e) {
      toast({ kind: "error", title: tr("Verification failed"), detail: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[14px] font-semibold">{m.name}</span>
            <Badge tone="ai">{m.engine.toUpperCase()}</Badge>
            {m.experimental && <Badge tone="warn">{tr("Experimental")}</Badge>}
            {m.installed ? <Badge tone="ok">{tr("Installed")}</Badge> : <Badge>{tr("Not installed")}</Badge>}
          </div>
          <div className="mt-0.5 text-xs text-ink-3">
            v{m.version} · {formatBytes(m.size)} · {m.sample_rate / 1000} kHz · {m.license}
          </div>
        </div>
        <div className="flex shrink-0 gap-1.5">
          {m.installed ? (
            <>
              <Button size="sm" disabled={busy} onClick={verify}>
                {busy ? <LoaderCircle size={13} className="animate-spin" /> : <ShieldCheck size={13} />} {tr("Verify")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  await api.modelAction("remove", m.id).catch(() => undefined);
                  await refreshEngine(true);
                }}
              >
                <Trash2 size={13} />
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" disabled={progress !== undefined} onClick={() => void installModel(m.id)}>
              <Download size={13} /> {tr("Download")}
            </Button>
          )}
        </div>
      </div>
      {progress !== undefined && <ProgressBar value={progress} className="mt-3" />}
      <p className="mt-3 text-[13px] leading-relaxed text-ink-2">{trMessage(m.description)}</p>
      <p className="mt-2 rounded-lg bg-warn/8 px-3 py-2 text-xs leading-relaxed text-ink-2">
        <span className="font-semibold text-warn">{tr("Limitations:")}</span> {trMessage(m.limitations)}
      </p>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3">
        <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => void openUrl(m.source)}>
          <ExternalLink size={12} /> {tr("Source")}
        </button>
        <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => void openUrl(m.license_url)}>
          <ExternalLink size={12} /> {tr("License")}
        </button>
        <span className="selectable">{m.paper}</span>
      </div>
      {(m.sha256 ? [m.sha256] : Object.values(m.files)).map((hash) => (
        <div key={hash} className="selectable mt-2 truncate font-mono text-[10.5px] text-ink-3" title={hash}>
          sha256 {hash}
        </div>
      ))}
    </div>
  );
}

function Models() {
  const engineInfo = useStore((s) => s.engineInfo);
  if (!engineInfo) return <p className="text-[13px] text-ink-3">{tr("Install the AI engine first.")}</p>;
  return (
    <div className="space-y-3">
      <p className="selectable text-[13px] leading-relaxed text-ink-3">
        {tr(
          "Optional models are downloaded when a stage first needs them. They come from pinned, immutable URLs and are verified with SHA-256 before use. Stored in {folder}.",
          { folder: engineInfo.modelsDir },
        )}
      </p>
      {engineInfo.models.map((m) => (
        <ModelRow key={m.id} m={m} />
      ))}
    </div>
  );
}

function Updates() {
  const { update, updating, checkUpdate, installUpdate } = useStore();
  const [checking, setChecking] = useState(false);
  if (!update) {
    return (
      <Button
        size="sm"
        disabled={checking}
        onClick={async () => {
          setChecking(true);
          await checkUpdate(true);
          setChecking(false);
        }}
      >
        <RefreshCw size={13} className={cx(checking && "animate-spin")} /> {tr("Check for updates")}
      </Button>
    );
  }
  return (
    <div className="w-full rounded-xl border border-accent/60 bg-accent-soft p-4">
      <div className="flex items-center gap-3">
        <div className="font-semibold text-ink">{tr("Resona {version} is available", { version: update.version })}</div>
        <Button size="sm" variant="primary" className="ml-auto" disabled={!!updating} onClick={() => void installUpdate()}>
          {updating ? <LoaderCircle size={13} className="animate-spin" /> : <Download size={13} />} {tr("Install and restart")}
        </Button>
      </div>
      {updating && <ProgressBar value={updating.progress ?? 0} indeterminate={updating.progress === null} className="mt-3" />}
      {update.notes && <p className="selectable mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-xs">{update.notes}</p>}
    </div>
  );
}

function About() {
  const { appInfo, toast } = useStore();
  const [bench, setBench] = useState<Record<string, unknown> | null>(null);
  const [running, setRunning] = useState(false);
  return (
    <div className="space-y-4 text-[13px] leading-relaxed text-ink-2">
      <div>
        <div className="text-[15px] font-semibold text-ink">Resona {appInfo?.version}</div>
        <p>{tr("Free and open-source (MIT) AI audio restoration. Everything runs locally — no account, no cloud.")}</p>
      </div>
      <div className="rounded-xl border border-line p-4">
        <div className="mb-1 font-semibold text-ink">{tr("Honest limits")}</div>
        <ul className="list-disc space-y-1 pl-5 text-xs">
          <li>{tr("No tool can recover information that lossy compression or clipping destroyed; Resona estimates plausible content.")}</li>
          <li>{tr("Bandwidth extension and Apollo invent plausible treble. They cannot bring back what the encoder removed.")}</li>
          <li>{tr("Vocal separation is not perfect, so Resona only uses it to raise the voice inside the mix.")}</li>
          <li>{tr("DeepFilterNet3 is trained on speech: use it for vocals/speech, or the music-safe denoiser for full mixes.")}</li>
        </ul>
      </div>
      <div className="flex flex-wrap gap-2">
        <Updates />
        <Button size="sm" onClick={() => appInfo && void revealItemInDir(appInfo.paths.logs).catch(() => undefined)}>
          {tr("Open logs")}
        </Button>
        <Button size="sm" onClick={() => void openUrl("https://github.com/Layfate/Resona")}>
          <ExternalLink size={13} /> GitHub
        </Button>
        <Button
          size="sm"
          disabled={running}
          onClick={async () => {
            setRunning(true);
            try {
              setBench(await api.runBenchmark(30));
            } catch (e) {
              toast({ kind: "error", title: tr("Benchmark failed"), detail: errorText(e) });
            } finally {
              setRunning(false);
            }
          }}
        >
          {running ? <LoaderCircle size={13} className="animate-spin" /> : <Gauge size={13} />} {tr("Run benchmark")}
        </Button>
      </div>
      {bench && (
        <table className="tabular w-full text-xs">
          <thead className="text-ink-3">
            <tr>
              <th className="py-1 text-left font-medium">{tr("Stage (30 s stereo)")}</th>
              <th className="py-1 text-right font-medium">{tr("Time")}</th>
              <th className="py-1 text-right font-medium">{tr("Speed")}</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries((bench.stages ?? {}) as Record<string, { seconds: number; realtime: number }>).map(([k, v]) => (
              <tr key={k} className="border-t border-line">
                <td className="py-1">{k}</td>
                <td className="py-1 text-right">{v.seconds.toFixed(2)} s</td>
                <td className="py-1 text-right">{tr("{speed}× realtime", { speed: v.realtime })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function SettingsDialog() {
  const { settingsOpen, closeSettings, settingsTab, settings, updateSettings } = useStore();
  const [tab, setTab] = useState(settingsTab);
  const [lastOpenTab, setLastOpenTab] = useState(settingsTab);
  if (settingsTab !== lastOpenTab) {
    setLastOpenTab(settingsTab);
    setTab(settingsTab);
  }
  if (!settings) return null;
  const set = (p: Partial<Settings>) => void updateSettings(p);
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <Dialog open={settingsOpen} onClose={closeSettings} title={tr("Settings")} wide>
      <div className="flex min-h-[520px]">
        <nav className="w-52 shrink-0 border-r border-line bg-elev p-2" aria-label={tr("Settings sections")}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id}
              className={cx(
                "mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] transition-colors",
                tab === t.id ? "bg-accent-soft font-medium text-brand" : "text-ink-2 hover:bg-panel-2 hover:text-ink",
              )}
            >
              <t.icon size={15} className="shrink-0" aria-hidden />
              {tr(t.label)}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-auto px-6 pb-5 pt-4">
          <div className="mb-3 border-b border-line pb-3">
            <h3 className="text-[15px] font-semibold text-ink">{tr(current.label)}</h3>
            <p className="mt-0.5 text-xs text-ink-3">{tr(current.hint)}</p>
          </div>
          {tab === "general" && <General s={settings} set={set} />}
          {tab === "processing" && <Processing s={settings} set={set} />}
          {tab === "engine" && <Engine s={settings} set={set} />}
          {tab === "models" && <Models />}
          {tab === "about" && <About />}
        </div>
      </div>
    </Dialog>
  );
}
