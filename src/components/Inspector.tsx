import { open } from "@tauri-apps/plugin-dialog";
import { Folder, History, Mic, Music2, SlidersHorizontal, Sparkles, Wand2 } from "lucide-react";
import type { ReactNode } from "react";
import { tr } from "../lib/i18n";
import { PRESETS, PRESET_ORDER, hasAnyStage, presetName } from "../lib/presets";
import type { ExportFormat, PresetId } from "../lib/types";
import { jobForFile, useStore } from "../store";
import { PresetManager } from "./PresetManager";
import { Badge, Button, SectionHeading, Segmented, Select, Slider, Switch, cx } from "./ui";

const PRESET_ICONS: Record<PresetId, ReactNode> = {
  music: <Music2 size={15} />,
  vocals: <Mic size={15} />,
  restoration: <History size={15} />,
  custom: <SlidersHorizontal size={15} />,
};

const FORMATS: Array<{ value: ExportFormat; label: string; ffmpeg?: boolean; lossless: boolean }> = [
  { value: "flac", label: "FLAC", lossless: true },
  { value: "wav", label: "WAV", lossless: true },
  { value: "aiff", label: "AIFF", lossless: true },
  { value: "mp3", label: "MP3", lossless: false },
  { value: "ogg", label: "Ogg Vorbis", lossless: false },
  { value: "opus", label: "Opus", lossless: false },
  { value: "m4a", label: "AAC (.m4a)", ffmpeg: true, lossless: false },
  { value: "alac", label: "ALAC (.m4a)", ffmpeg: true, lossless: true },
];

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="px-4 pb-5 pt-4 xl:px-5">
      <SectionHeading aside={aside}>{title}</SectionHeading>
      {children}
    </section>
  );
}

function Stage({
  title,
  kind,
  hint,
  enabled,
  onToggle,
  children,
}: {
  title: string;
  kind: "AI" | "DSP";
  hint: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2">
        <span className={cx("text-[13.5px] font-medium transition-colors", enabled ? "text-ink" : "text-ink-2")}>{title}</span>
        <Badge tone={kind === "DSP" ? "dsp" : "ai"}>{kind}</Badge>
        <span className="ml-auto">
          <Switch checked={enabled} onChange={onToggle} label={title} />
        </span>
      </div>
      <p className="mt-1 pr-1 text-[12px] leading-relaxed text-ink-3">{hint}</p>
      {enabled && children && <div className="animate-in mt-3 space-y-3">{children}</div>}
    </div>
  );
}

/** Right-hand rail: what to do to the audio (preset, stages, output) and the action that does it. */
export function Inspector() {
  const preset = useStore((s) => s.preset);
  const stages = useStore((s) => s.stages);
  const setPreset = useStore((s) => s.setPreset);
  const updateStage = useStore((s) => s.updateStage);
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const outputDir = useStore((s) => s.outputDir);
  const setOutputDir = useStore((s) => s.setOutputDir);
  const engineInfo = useStore((s) => s.engineInfo);
  const files = useStore((s) => s.files);
  const selectedId = useStore((s) => s.selectedId);
  const jobs = useStore((s) => s.jobs);
  const enhance = useStore((s) => s.enhance);
  const openSettings = useStore((s) => s.openSettings);
  const userPreset = useStore((s) => s.userPresets.find((p) => p.id === s.userPresetId));
  const hasGpu = engineInfo?.devices.onnxDevices.some((d) => d !== "cpu" && d !== "auto") ?? false;

  const hasFfmpeg = !!engineInfo?.ffmpeg.path;
  const selected = files.find((f) => f.id === selectedId);
  const selectedJob = jobForFile(selected, jobs);
  const selectedBusy = !!selectedJob && (selectedJob.status === "queued" || selectedJob.status === "running");
  const pending = files.filter((f) => {
    const j = jobForFile(f, jobs);
    return !j || j.status === "failed" || j.status === "cancelled" || j.status === "interrupted";
  });
  const format = FORMATS.find((f) => f.value === settings?.format) ?? FORMATS[0];
  const anyStage = hasAnyStage(stages);

  const pickOutput = async () => {
    const dir = await open({ directory: true, defaultPath: outputDir || undefined, title: tr("Choose output folder") });
    if (typeof dir === "string") await setOutputDir(dir);
  };

  const hint = !engineInfo
    ? tr("Set up the AI engine to start enhancing.")
    : !anyStage
      ? tr("Turn on at least one processing stage.")
      : !selected
        ? tr("Add a file to enhance it.")
        : selectedJob?.status === "done"
          ? tr("Enhancing again replaces the comparison with a new version.")
          : null;

  return (
    <aside className="flex h-full w-[296px] shrink-0 flex-col border-l border-line bg-elev xl:w-[328px]" aria-label={tr("Processing")}>
      <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
        <Section title={tr("Preset")} aside={preset === "custom" && !userPreset ? <Badge>{tr("Edited")}</Badge> : null}>
          <div role="radiogroup" aria-label={tr("Preset")} className="grid grid-cols-2 gap-1.5">
            {PRESET_ORDER.map((id) => {
              const active = preset === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setPreset(id)}
                  className={cx(
                    "flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium transition-colors xl:gap-2 xl:px-3 [&>svg]:shrink-0",
                    active
                      ? "border-accent/60 bg-accent-soft text-brand"
                      : "border-line text-ink-2 hover:border-line-strong hover:bg-panel-2 hover:text-ink",
                  )}
                >
                  {PRESET_ICONS[id]}
                  {presetName(id)}
                </button>
              );
            })}
          </div>
          <PresetManager />
          <p className="mt-2.5 text-[12px] leading-relaxed text-ink-3">
            {userPreset
              ? tr("Your saved preset “{name}”.", { name: userPreset.name })
              : preset === "custom"
              ? tr("Your own combination of stages. Pick a preset to start over from its defaults.")
              : tr(PRESETS[preset].tagline)}
          </p>
        </Section>

        <Section title={tr("Processing")}>
          <div className="divide-y divide-line">
            <Stage
              title={tr("Repair clipping")}
              kind="DSP"
              hint={tr("Rebuilds flattened peaks with AR interpolation, also where MP3 compression hid the clipping. Skipped when none is found.")}
              enabled={stages.declip.enabled}
              onToggle={(v) => updateStage("declip", { enabled: v })}
            />
            <Stage
              title={tr("Noise reduction")}
              kind={stages.denoise.engine === "dfn" ? "AI" : "DSP"}
              hint={
                stages.denoise.engine === "dfn"
                  ? tr("DeepFilterNet3 neural denoiser — best for speech and vocals.")
                  : tr("Music-safe spectral de-hiss with a gain floor; protects instruments.")
              }
              enabled={stages.denoise.enabled}
              onToggle={(v) => updateStage("denoise", { enabled: v })}
            >
              <Segmented
                label={tr("Noise reduction engine")}
                size="sm"
                value={stages.denoise.engine}
                onChange={(v) => updateStage("denoise", { engine: v })}
                options={[
                  { value: "spectral", label: tr("Music-safe"), title: tr("Spectral de-hiss (DSP)") },
                  { value: "dfn", label: "AI · DeepFilterNet3", title: tr("Neural speech/vocal denoiser") },
                ]}
              />
              <Slider
                label={tr("Strength")}
                min={0.05}
                max={1}
                step={0.05}
                value={stages.denoise.strength}
                onChange={(v) => updateStage("denoise", { strength: v })}
                format={(v) => (stages.denoise.engine === "dfn" && v >= 0.99 ? tr("Max") : `${Math.round(v * 100)}%`)}
              />
            </Stage>
            <Stage
              title={tr("Vocal clarity")}
              kind="AI"
              hint={
                stages.vocal.engine === "stems"
                  ? tr("Separates the vocals of a song with Spleeter and lifts them — instruments are never removed. Experimental.")
                  : tr("Isolates the centre vocal with DeepFilterNet3 and lifts it — instruments are never removed.")
              }
              enabled={stages.vocal.enabled}
              onToggle={(v) => updateStage("vocal", { enabled: v })}
            >
              <Segmented
                label={tr("Vocal clarity engine")}
                size="sm"
                value={stages.vocal.engine}
                onChange={(v) => updateStage("vocal", { engine: v })}
                options={[
                  { value: "dfn", label: tr("Centre voice"), title: tr("DeepFilterNet3: speech and centred vocals") },
                  { value: "stems", label: tr("Song · Spleeter"), title: tr("Vocal separation trained on music (39 MB download)") },
                ]}
              />
              <Slider
                label={tr("Vocal lift")}
                min={0.5}
                max={6}
                step={0.5}
                value={stages.vocal.amountDb}
                onChange={(v) => updateStage("vocal", { amountDb: v })}
                format={(v) => `+${v.toFixed(1)} dB`}
              />
            </Stage>
            <Stage
              title={tr("Bandwidth extension")}
              kind={stages.bandwidth.engine === "apollo" ? "AI" : "DSP"}
              hint={
                stages.bandwidth.engine === "apollo"
                  ? [
                      tr("Rebuilds heavily compressed music (cut off below 17 kHz); better files are left alone. Experimental."),
                      hasGpu ? "" : tr("Takes about twice the song’s length on this computer."),
                    ].join(" ")
                  : tr("Detects codec/low-rate cut-offs and synthesises the missing top octave. Estimates, not recovered data.")
              }
              enabled={stages.bandwidth.enabled}
              onToggle={(v) => updateStage("bandwidth", { enabled: v })}
            >
              <Segmented
                label={tr("Bandwidth extension engine")}
                size="sm"
                value={stages.bandwidth.engine}
                onChange={(v) => updateStage("bandwidth", { engine: v })}
                options={[
                  { value: "dsp", label: tr("Fast"), title: tr("Spectral band replication (DSP)") },
                  { value: "apollo", label: "AI · Apollo", title: tr("Neural restoration of lossy music (67 MB download)") },
                ]}
              />
              <Slider
                label={tr("Intensity")}
                min={0.1}
                max={1}
                step={0.05}
                value={stages.bandwidth.strength}
                onChange={(v) => updateStage("bandwidth", { strength: v })}
                format={(v) => `${Math.round(v * 100)}%`}
              />
            </Stage>
          </div>
        </Section>
      </div>

      <footer className="space-y-2 border-t border-line bg-elev px-4 pb-4 pt-3.5 xl:px-5">
        <SectionHeading
          aside={
            <button
              type="button"
              onClick={() => openSettings("general")}
              className="rounded text-[12px] text-ink-3 transition-colors hover:text-ink"
            >
              {tr("More options")}
            </button>
          }
        >
          {tr("Output")}
        </SectionHeading>
        {settings && (
          <div className="space-y-2.5">
            <div className="flex gap-2">
              <Select
                label={tr("Format")}
                className="min-w-0 flex-1"
                value={settings.format}
                onChange={(v) => updateSettings({ format: v })}
                options={FORMATS.map((f) => ({
                  value: f.value,
                  label: f.ffmpeg && !hasFfmpeg ? tr("{format} (needs FFmpeg)", { format: f.label }) : f.label,
                  disabled: f.ffmpeg && !hasFfmpeg,
                }))}
              />
              {format.value === "alac" ? null : format.lossless ? (
                <Select
                  label={tr("Bit depth")}
                  className="w-[112px]"
                  value={settings.bitDepth}
                  onChange={(v) => updateSettings({ bitDepth: v })}
                  options={[
                    { value: 16, label: tr("{n}-bit", { n: 16 }) },
                    { value: 24, label: tr("{n}-bit", { n: 24 }) },
                    ...(format.value === "flac" ? [] : [{ value: 32 as const, label: tr("32-bit float") }]),
                  ]}
                />
              ) : (
                <Select
                  label={tr("Bitrate")}
                  className="w-[112px]"
                  value={settings.bitrateKbps}
                  onChange={(v) => updateSettings({ bitrateKbps: v })}
                  options={[128, 192, 256, 320].map((k) => ({ value: k, label: `${k} kbps` }))}
                />
              )}
            </div>
            <div className="flex h-9 items-center gap-1 rounded-lg border border-line bg-panel-2 pl-2.5 pr-1">
              <Folder size={14} className="shrink-0 text-ink-3" aria-hidden />
              <span className="selectable min-w-0 flex-1 truncate text-xs text-ink-2" title={outputDir}>
                {outputDir || tr("Choose a folder")}
              </span>
              <Button size="sm" variant="ghost" className="h-7 px-2" onClick={pickOutput}>
                {tr("Change")}
              </Button>
            </div>
          </div>
        )}
        <Button
          variant="primary"
          size="lg"
          className="mt-3.5! w-full"
          disabled={!selected || selectedBusy || !anyStage || !engineInfo}
          onClick={() => selected && enhance([selected.id])}
          title={selected ? tr("Enhance {name}", { name: selected.name }) : undefined}
        >
          <Wand2 size={17} />
          {selectedBusy ? tr("Enhancing…") : selectedJob?.status === "done" ? tr("Enhance again") : tr("Enhance")}
        </Button>
        {pending.length > 1 && (
          <Button className="w-full" disabled={!engineInfo || !anyStage} onClick={() => enhance(pending.map((f) => f.id))}>
            <Sparkles size={15} />
            {tr("Enhance all {n} files", { n: pending.length })}
          </Button>
        )}
        {hint && <p className="text-center text-[11.5px] leading-snug text-ink-3">{hint}</p>}
      </footer>
    </aside>
  );
}
