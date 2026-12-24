import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  CircleAlert,
  CircleCheck,
  FolderOpen,
  Headphones,
  Info,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  Scale,
  SkipBack,
  Timer,
  Square,
  TriangleAlert,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, errorText, fileUrl } from "../lib/api";
import { abGains, formatBytes, formatDb, formatHz, formatTime, STAGE_LABELS, STAGE_NAMES } from "../lib/format";
import { tr, trMessage } from "../lib/i18n";
import { ABPlayer, type Side } from "../lib/player";
import { mix, useThemeColors } from "../lib/useThemeColors";
import type { Analysis, Job, JobResult } from "../lib/types";
import { PREVIEW_SECONDS, jobForFile, useStore, type FileItem } from "../store";
import { Spectrogram } from "./Spectrogram";
import { SpectrumChart } from "./SpectrumChart";
import { hasAnyStage, presetName } from "../lib/presets";
import { Badge, Button, IconButton, Kbd, ProgressBar, Segmented, Switch, cx } from "./ui";
import { Waveform, type WaveformHandle } from "./Waveform";

function Card({ title, children, aside, className }: { title: string; children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <section className={cx("panel p-4", className)}>
      <div className="mb-3 flex min-h-6 items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-ink-3">{label}</div>
      <div className="tabular truncate text-[15px] font-semibold text-ink">{value}</div>
      {sub && <div className="truncate text-[11px] text-ink-3">{sub}</div>}
    </div>
  );
}

function Diagnosis({ analysis }: { analysis: Analysis }) {
  const items: Array<{ tone: "warn" | "ok" | "neutral"; text: string; detail: string }> = [];
  const c = analysis.clipping;
  items.push(
    c.isClipped
      ? { tone: "warn", text: tr("Clipping detected"), detail: tr("{percent}% of samples in {n} runs", { percent: (c.clippedFraction * 100).toFixed(2), n: c.runs }) }
      : c.isSoftened
        ? {
            tone: "warn",
            text: tr("Clipping hidden by compression"),
            detail: tr("Peaks look cut off, although lossy encoding (e.g. MP3) blurred them"),
          }
        : { tone: "ok", text: tr("No clipping detected"), detail: tr("Peaks have a natural shape") },
  );
  const bw = analysis.bandwidth;
  items.push(
    bw.bandLimited
      ? {
          tone: "warn",
          text: tr("Band-limited at {frequency}", { frequency: formatHz(bw.cutoffHz) }),
          detail: bw.cutoffHz < 12000 ? tr("Typical of low-bitrate or low-rate audio") : tr("Typical of lossy compression (e.g. MP3)"),
        }
      : { tone: "ok", text: tr("Full bandwidth"), detail: tr("Content up to {frequency}", { frequency: formatHz(bw.nyquistHz) }) },
  );
  const nf = analysis.noiseFloorDb;
  if (nf !== null && Number.isFinite(nf)) {
    const detail = tr("{level} in quiet passages", { level: formatDb(nf, "dBFS") });
    items.push(
      nf > -55
        ? { tone: "warn", text: tr("Audible noise floor"), detail }
        : { tone: "ok", text: tr("Low noise floor"), detail },
    );
  } else {
    items.push({ tone: "neutral", text: tr("Noise floor not measurable"), detail: tr("No quiet passages to measure it in") });
  }
  return (
    <ul className="space-y-2">
      {items.map((it) => (
        <li key={it.text} className="flex items-start gap-2.5">
          <span className="mt-0.5 shrink-0" aria-hidden>
            {it.tone === "warn" ? (
              <TriangleAlert size={15} className="text-warn" />
            ) : it.tone === "ok" ? (
              <CircleCheck size={15} className="text-ok" />
            ) : (
              <Info size={15} className="text-ink-3" />
            )}
          </span>
          <div>
            <div className="text-[13.5px] font-medium">
              <span className="sr-only">{it.tone === "warn" ? tr("Issue:") : it.tone === "ok" ? tr("OK:") : tr("Info:")} </span>
              {it.text}
            </div>
            <div className="text-xs text-ink-3">{it.detail}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function ResultSummary({ result }: { result: JobResult }) {
  const stage = (key: string) => tr(STAGE_NAMES[key] ?? key);
  const used = Object.entries(result.stages)
    .filter(([, v]) => (v as { enabled: boolean }).enabled)
    .map(([k]) => k);
  const skipped = Object.entries(result.details)
    .filter(([, v]) => typeof v?.skipped === "string")
    .map(([k, v]) => `${stage(k)}: ${trMessage(v.skipped as string)}`)
    .concat(Object.entries(result.details).flatMap(([k, v]) => (typeof v?.note === "string" ? [`${stage(k)}: ${trMessage(v.note)}`] : [])));
  const isAi = (s: string) =>
    s === "vocal" ||
    (s === "denoise" && result.stages.denoise.engine === "dfn") ||
    (s === "bandwidth" && result.stages.bandwidth.engine === "apollo");
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-3">
        <Stat label={tr("Loudness")} value={formatDb(result.outputLufs, "LUFS")} sub={tr("in {level}", { level: formatDb(result.inputLufs, "LUFS") })} />
        <Stat label={tr("True peak")} value={formatDb(result.outputTruePeakDb, "dBTP")} sub={tr("in {level}", { level: formatDb(result.inputTruePeakDb, "dBTP") })} />
        <Stat
          label={tr("Speed")}
          value={result.realtimeFactor ? tr("{speed}× realtime", { speed: result.realtimeFactor.toFixed(1) }) : "—"}
          sub={`${result.elapsed.toFixed(1)} s · ${result.device.toUpperCase()}`}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {used.map((s) => (
          <Badge key={s} tone={isAi(s) ? "ai" : "dsp"}>
            {stage(s)}
          </Badge>
        ))}
        <Badge>
          {result.sampleRateIn === result.sampleRateOut
            ? `${result.sampleRateOut / 1000} kHz`
            : `${result.sampleRateIn / 1000} → ${result.sampleRateOut / 1000} kHz`}
        </Badge>
        <Badge>
          {result.format.toUpperCase()} · {formatBytes(result.bytes)}
        </Badge>
      </div>
      {(skipped.length > 0 || result.warnings.length > 0) && (
        <ul className="space-y-1 text-xs text-ink-3">
          {skipped.map((s) => (
            <li key={s} className="flex gap-1.5">
              <Info size={13} className="mt-px shrink-0" /> {s}
            </li>
          ))}
          {result.warnings.map((w) => (
            <li key={w} className="flex gap-1.5 text-warn">
              <TriangleAlert size={13} className="mt-px shrink-0" /> {trMessage(w)}
            </li>
          ))}
        </ul>
      )}
      <details className="text-xs text-ink-3">
        <summary className="cursor-pointer select-none hover:text-ink">{tr("Stage timings")}</summary>
        <div className="tabular mt-2 grid grid-cols-2 gap-x-6 gap-y-0.5">
          {Object.entries(result.timings).map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <span>{stage(k)}</span>
              <span>{v.toFixed(2)} s</span>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

function EnhancedLane({ file, job, loadingB }: { file: FileItem; job?: Job; loadingB: boolean }) {
  const enhance = useStore((s) => s.enhance);
  const cancelFile = useStore((s) => s.cancelFile);
  const engineInfo = useStore((s) => s.engineInfo);
  const stages = useStore((s) => s.stages);
  const preset = useStore((s) => s.preset);
  const canEnhance = !!engineInfo && hasAnyStage(stages);
  const box = "flex h-[96px] items-center justify-center gap-3 rounded-lg border border-dashed px-4 text-[13px]";

  if (job && (job.status === "queued" || job.status === "running")) {
    return (
      <div className={cx(box, "border-line-strong")} role="status">
        <LoaderCircle size={18} className="shrink-0 animate-spin text-brand" />
        <div className="min-w-0 max-w-md flex-1">
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <span className="truncate font-medium">
              {job.status === "queued" ? tr("Waiting in queue") : STAGE_LABELS[job.stage] ? tr(STAGE_LABELS[job.stage]) : trMessage(job.message)}
            </span>
            <span className="tabular text-ink-3">{Math.round(job.progress * 100)}%</span>
          </div>
          <ProgressBar value={job.progress} indeterminate={job.status === "queued"} />
        </div>
        <Button size="sm" variant="ghost" onClick={() => void cancelFile(file.id)}>
          <Square size={12} /> {tr("Cancel")}
        </Button>
      </div>
    );
  }
  if (job?.status === "failed") {
    return (
      <div className={cx(box, "justify-between border-danger/40 bg-danger/5")} role="alert">
        <CircleAlert size={18} className="shrink-0 text-danger" />
        <div className="selectable min-w-0 flex-1">
          <div className="font-medium text-danger">{tr("Processing failed")}</div>
          <div className="line-clamp-2 text-xs text-ink-2">{trMessage(job.error?.message ?? job.message)}</div>
        </div>
        <Button size="sm" disabled={!canEnhance} onClick={() => void enhance([file.id])}>
          <RotateCcw size={13} /> {tr("Try again")}
        </Button>
      </div>
    );
  }
  if (job?.status === "done" && loadingB) {
    return (
      <div className={cx(box, "border-line text-ink-3")}>
        <LoaderCircle size={15} className="animate-spin" /> {tr("Loading the enhanced audio…")}
      </div>
    );
  }
  return (
    <div className={cx(box, "border-line text-ink-3")}>
      <span>{job?.status === "cancelled" ? tr("Cancelled") : job?.status === "interrupted" ? tr("Interrupted when Resona closed") : tr("Not enhanced yet")}</span>
      <Button size="sm" disabled={!canEnhance || !file.analysis} onClick={() => void enhance([file.id])}>
        <Wand2 size={14} /> {tr("Enhance with {preset}", { preset: presetName(preset) })}
      </Button>
    </div>
  );
}

/** Load a file for playback; if the web view cannot decode it, use a WAV preview from the worker. */
async function loadSide(player: ABPlayer, side: Side, path: string, duration?: number) {
  const load = async (force: boolean) => {
    const src = await api.playbackPath(path, force);
    await player.load(side, { url: fileUrl(src.path), bytes: src.bytes, duration });
  };
  try {
    await load(false);
  } catch {
    await load(true);
  }
}

/** Render a short section with the current settings, starting at the playhead. */
function PreviewControl({ file, start }: { file: FileItem; start: () => number }) {
  const previewing = useStore((s) => s.previewing);
  const canPreview = useStore((s) => !!s.engineInfo && hasAnyStage(s.stages));
  const preview = useStore((s) => s.preview);
  if (previewing?.fileId === file.id) {
    return (
      <span className="flex items-center gap-2 text-xs text-ink-2" role="status">
        <LoaderCircle size={14} className="animate-spin text-brand" />
        <span className="tabular">{tr("Preview {percent}%", { percent: Math.round(previewing.progress * 100) })}</span>
        <IconButton label={tr("Cancel preview")} className="h-7 w-7" onClick={() => void api.cancelPreview()}>
          <Square size={12} />
        </IconButton>
      </span>
    );
  }
  return (
    <Button
      size="sm"
      disabled={!canPreview || !!previewing || !file.analysis}
      title={tr("Hear the current settings on {n} seconds from the playhead, without processing the whole file", { n: PREVIEW_SECONDS })}
      onClick={() => void preview(file.id, start())}
    >
      <Timer size={14} /> {tr("Preview {n} s", { n: PREVIEW_SECONDS })}
    </Button>
  );
}

/**
 * Compares the original with the enhanced file, or with a section `preview`.
 * Mounted again (by its key) whenever the preview changes, so each mount shows one pair of files.
 */
export function ComparePanel({ file, preview }: { file: FileItem; preview?: JobResult }) {
  const jobs = useStore((s) => s.jobs);
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const toast = useStore((s) => s.toast);
  const job = jobForFile(file, jobs);
  const closePreview = useStore((s) => s.closePreview);
  const section = preview?.section ?? null;
  const result = preview ?? (job?.status === "done" ? job.result : null);
  const originalPath = section?.original ?? file.path;
  const [chart, setChart] = useState<"average" | "time">("average");
  const analysis = file.analysis;

  const colors = useThemeColors({ original: "--series-original", enhanced: "--series-enhanced", idle: "--wave-idle", panel: "--panel" });
  // Created lazily and only touched from effects / event handlers (never during render).
  const playerRef = useRef<ABPlayer | null>(null);
  const getPlayer = useCallback(() => (playerRef.current ??= new ABPlayer()), []);
  const laneA = useRef<WaveformHandle>(null);
  const laneB = useRef<WaveformHandle>(null);
  const [playing, setPlaying] = useState(false);
  // The clock is written straight to the DOM: a React state update ten times a second
  // would re-render the whole panel (waveforms, cards, spectrum) during playback.
  const clockRef = useRef<HTMLSpanElement>(null);
  const shownSecond = useRef(-1);
  const showTime = useCallback((t: number) => {
    const sec = Math.floor(Math.max(0, t));
    if (sec === shownSecond.current || !clockRef.current) return;
    shownSecond.current = sec;
    clockRef.current.textContent = formatTime(sec);
  }, []);
  const [chosenSide, setActive] = useState<Side>("a");
  const [aState, setAState] = useState<"loading" | "ready" | "error">("loading");
  // Path of the enhanced file currently loaded into side B (or that failed to load).
  const [bLoaded, setBLoaded] = useState<{ path: string; ok: boolean } | null>(null);
  const [volume, setVolume] = useState(0.9);

  useEffect(() => {
    const p = getPlayer();
    p.onEnded = () => {
      setPlaying(false);
      showTime(0);
      laneA.current?.setTime(0);
      laneB.current?.setTime(0);
    };
    return () => {
      p.dispose();
      playerRef.current = null;
    };
  }, [getPlayer, showTime]);

  const duration = section?.duration ?? analysis?.info.duration ?? result?.durationIn ?? 0;

  // Load the original (this component is keyed by file, so this runs once per file).
  useEffect(() => {
    const p = getPlayer();
    let cancelled = false;
    (async () => {
      try {
        await loadSide(p, "a", originalPath, section?.duration ?? analysis?.info.duration);
        if (!cancelled) setAState("ready");
      } catch (e) {
        if (!cancelled) {
          setAState("error");
          toast({ kind: "error", title: tr("Playback unavailable"), detail: errorText(e) });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originalPath]);

  // Load the enhanced output once the job finishes.
  const outputPath = result?.output;
  useEffect(() => {
    const p = getPlayer();
    if (!outputPath) {
      p.unload("b");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        await loadSide(p, "b", outputPath, result?.durationOut);
        if (!cancelled) {
          setBLoaded({ path: outputPath, ok: true });
          p.setActive("b");
          setActive("b");
        }
      } catch (e) {
        if (!cancelled) {
          setBLoaded({ path: outputPath, ok: false });
          toast({ kind: "error", title: tr("Cannot play the enhanced file"), detail: errorText(e) });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outputPath]);

  const loaded = { a: aState === "ready", b: !!outputPath && bLoaded?.path === outputPath && bLoaded.ok };
  const loading = { a: aState === "loading", b: !!outputPath && bLoaded?.path !== outputPath };
  const active: Side = chosenSide === "b" && !loaded.b ? "a" : chosenSide;

  // Loudness-matched comparison.
  const matched = settings?.loudnessMatchedAb ?? true;
  const gains = useMemo(
    () => (matched && result ? abGains(result.inputLufs, result.outputLufs) : { a: 1, b: 1 }),
    [matched, result],
  );
  useEffect(() => {
    getPlayer().setLevels(gains.a, gains.b);
  }, [gains, getPlayer]);
  useEffect(() => {
    getPlayer().setVolume(volume);
  }, [volume, getPlayer]);

  // Animation loop: playhead + time display.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      const p = getPlayer();
      p.tick();
      const t = p.currentTime;
      laneA.current?.setTime(t);
      laneB.current?.setTime(t);
      showTime(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, getPlayer, showTime]);

  const seek = useCallback((t: number) => {
    const p = getPlayer();
    p.seek(t);
    showTime(t);
    laneA.current?.setTime(t);
    laneB.current?.setTime(t);
  }, [getPlayer, showTime]);

  const togglePlay = useCallback(() => {
    const p = getPlayer();
    if (!p.has("a")) return;
    p.toggle();
    setPlaying(p.playing);
  }, [getPlayer]);

  const choose = useCallback((side: Side) => {
    const p = getPlayer();
    if (!p.has(side)) return;
    p.setActive(side);
    setActive(side);
  }, [getPlayer]);

  // Keyboard: Space play/pause, A/1 original, B/2 enhanced, arrows seek.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        togglePlay();
      } else if (k === "a" || k === "1") choose("a");
      else if (k === "b" || k === "2") choose("b");
      else if (k === "tab" && loaded.b) {
        e.preventDefault();
        choose(getPlayer().active === "a" ? "b" : "a");
      } else if (k === "arrowleft") seek(getPlayer().currentTime - 5);
      else if (k === "arrowright") seek(getPlayer().currentTime + 5);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, choose, seek, loaded.b, getPlayer]);

  const info = analysis?.info;
  const meta = info
    ? [
        info.format.toUpperCase(),
        `${(info.sampleRate / 1000).toFixed(info.sampleRate % 1000 ? 1 : 0)} kHz`,
        info.channels === 1 ? tr("Mono") : info.channels === 2 ? tr("Stereo") : tr("{n} ch", { n: info.channels }),
        formatTime(info.duration),
        analysis?.loudnessLufs != null ? formatDb(analysis.loudnessLufs, "LUFS") : null,
      ].filter(Boolean)
    : [];
  const lanes = [
    {
      side: "a" as const,
      label: tr("Original"),
      listen: tr("Listen to the original (A)"),
      peaks: section?.inputPeaks ?? analysis?.peaks,
      color: colors.original,
      ready: loaded.a,
      sub: analysis ? formatDb(result?.inputLufs ?? analysis.loudnessLufs, "LUFS") : "",
      ref: laneA,
    },
    {
      side: "b" as const,
      label: tr("Enhanced"),
      listen: tr("Listen to the enhanced version (B)"),
      peaks: result?.outputPeaks,
      color: colors.enhanced,
      ready: loaded.b,
      sub: result ? formatDb(result.outputLufs, "LUFS") : "",
      ref: laneB,
    },
  ];
  const levelOffset =
    matched && result && (Math.abs(gains.a - 1) > 0.01 || Math.abs(gains.b - 1) > 0.01)
      ? gains.a < 1
        ? `A ${formatDb(20 * Math.log10(gains.a))}`
        : `B ${formatDb(20 * Math.log10(gains.b))}`
      : null;

  return (
    <div className="@container mx-auto flex w-full max-w-[1120px] flex-col gap-4 p-5 xl:p-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="selectable truncate text-[17px] font-semibold tracking-tight" title={file.path}>
            {file.name}
          </h1>
          <div className="tabular mt-0.5 flex min-h-5 items-center text-[12.5px] text-ink-3">
            {/* pr-1: WebKit can clip the last glyph of a truncated line by a sub-pixel. */}
            {meta.length ? (
              <span className="truncate pr-1">{meta.join(" · ")}</span>
            ) : file.analyzing ? (
              <span className="flex items-center gap-1.5">
                <LoaderCircle size={13} className="animate-spin" /> {tr("Analysing…")}
              </span>
            ) : file.analysisError ? (
              <span className="text-danger">{trMessage(file.analysisError)}</span>
            ) : null}
          </div>
        </div>
        {result && !section && (
          <Button size="sm" onClick={() => void revealItemInDir(result.output).catch(() => undefined)}>
            <FolderOpen size={14} /> {tr("Show file")}
          </Button>
        )}
      </div>

      {section && (
        <div className="flex items-center gap-2.5 rounded-lg border border-accent/60 bg-accent-soft py-1.5 pl-3.5 pr-1.5 text-[13px]" role="status">
          <Timer size={15} className="shrink-0 text-brand" aria-hidden />
          <span className="tabular min-w-0 flex-1 text-ink">
            {tr("Preview of {from}–{to}. Nothing has been exported.", { from: formatTime(section.start), to: formatTime(section.start + section.duration) })}
          </span>
          <Button size="sm" variant="ghost" onClick={() => closePreview(file.id)}>
            <X size={14} /> {tr("Back to the full file")}
          </Button>
        </div>
      )}

      {/* Waveforms + transport */}
      <section className="panel overflow-hidden" aria-label={tr("A/B comparison")}>
        {lanes.map((lane) => {
          const isActive = active === lane.side && lane.ready;
          return (
            <div
              key={lane.side}
              className={cx("border-b border-line px-4 pb-3.5 pt-2.5 transition-colors duration-200 xl:px-5", isActive && "bg-panel-2")}
            >
              <div className="mb-1.5 flex min-h-7 items-center gap-2">
                <button
                  type="button"
                  disabled={!lane.ready}
                  onClick={() => choose(lane.side)}
                  aria-pressed={isActive}
                  title={lane.listen}
                  className={cx(
                    "-ml-1.5 flex items-center gap-2 rounded-md px-1.5 py-0.5 text-[13px] font-semibold transition-colors disabled:cursor-default",
                    isActive ? "text-ink" : "text-ink-2 enabled:hover:text-ink",
                  )}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: lane.color }} />
                  {lane.label}
                  <Kbd>{lane.side.toUpperCase()}</Kbd>
                </button>
                {isActive && loaded.b && (
                  <span className="animate-in flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-brand">
                    <Headphones size={11} /> {tr("Listening")}
                  </span>
                )}
                <span className="tabular ml-auto text-[11.5px] text-ink-3">{lane.sub}</span>
              </div>
              {lane.peaks && duration > 0 ? (
                <div className={cx("transition-opacity duration-200", !isActive && loaded.b && "opacity-55")}>
                  <Waveform
                    ref={lane.ref}
                    peaks={lane.peaks}
                    duration={duration}
                    // Opaque on purpose: WaveSurfer tints the played part through this color's alpha.
                    color={mix(lane.color, colors.panel, 0.42)}
                    progressColor={lane.color}
                    onSeek={seek}
                  />
                </div>
              ) : lane.side === "b" ? (
                <EnhancedLane file={file} job={job} loadingB={loading.b} />
              ) : (
                <div className="flex h-[96px] items-center justify-center rounded-lg border border-dashed border-line text-[13px] text-ink-3">
                  {file.analyzing ? tr("Reading waveform…") : file.analysisError ? trMessage(file.analysisError) : tr("Waveform appears after analysis")}
                </div>
              )}
            </div>
          );
        })}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 xl:px-4">
          <div className="flex items-center gap-1.5">
            <IconButton label={tr("Back to start")} onClick={() => seek(0)} disabled={!loaded.a}>
              <SkipBack size={16} />
            </IconButton>
            <button
              type="button"
              aria-label={playing ? tr("Pause") : tr("Play")}
              title={tr("Play / pause (Space)")}
              onClick={togglePlay}
              disabled={!loaded.a}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-ink shadow-[0_4px_14px_-6px_var(--accent)] transition-[transform,background-color] duration-150 hover:bg-accent-strong active:scale-95 disabled:opacity-40"
            >
              {loading.a ? (
                <LoaderCircle size={18} className="animate-spin" />
              ) : playing ? (
                <Pause size={18} fill="currentColor" />
              ) : (
                <Play size={18} fill="currentColor" className="translate-x-px" />
              )}
            </button>
            <span className="tabular min-w-[84px] pl-1 text-[13px] text-ink-2">
              <span ref={clockRef}>{formatTime(0)}</span> <span className="text-ink-3">/ {formatTime(duration)}</span>
            </span>
          </div>
          <Segmented
            label={tr("Listen to")}
            value={active}
            onChange={choose}
            options={[
              { value: "a", label: tr("Original"), title: tr("Original (A)") },
              { value: "b", label: loading.b ? tr("Loading…") : tr("Enhanced"), title: tr("Enhanced (B, Tab toggles)"), disabled: !loaded.b },
            ]}
          />
          <label
            className="flex items-center gap-2 text-xs text-ink-2"
            title={tr("Play both versions at the same integrated loudness, so you hear the processing rather than a volume change.")}
          >
            <Switch checked={matched} onChange={(v) => void updateSettings({ loudnessMatchedAb: v })} label={tr("Loudness-matched comparison")} />
            <Scale size={14} className="text-ink-3" aria-hidden />
            {tr("Match loudness")}
            {levelOffset && <span className="tabular text-[11px] text-ink-3">({levelOffset})</span>}
          </label>
          {(section || duration > PREVIEW_SECONDS + 5) && (
            <PreviewControl file={file} start={() => section?.start ?? getPlayer().currentTime} />
          )}
          <div className="ml-auto flex items-center gap-2">
            <Volume2 size={15} className="text-ink-3" aria-hidden />
            <input
              type="range"
              aria-label={tr("Volume")}
              className="slider w-20"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              style={{ ["--fill" as string]: `${volume * 100}%` }}
              onChange={(e) => setVolume(Number(e.target.value))}
            />
          </div>
        </div>
      </section>

      <div className="grid gap-4 @2xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card title={tr("Diagnosis")}>
          {analysis ? (
            <Diagnosis analysis={analysis} />
          ) : (
            <div className="text-[13px] text-ink-3">{file.analyzing ? tr("Analysing the recording…") : tr("No analysis yet.")}</div>
          )}
        </Card>
        <Card title={section ? tr("Preview result") : result ? tr("Result") : tr("Before you enhance")}>
          {result ? (
            <ResultSummary result={result} />
          ) : (
            <p className="max-w-prose text-[13px] leading-relaxed text-ink-2">
              {tr(
                "Pick a preset on the right and press “{enhance}”. Processing runs locally on your computer. Loudness is matched to the original and true peaks are kept below {level}, so the comparison is fair and nothing clips.",
                { enhance: tr("Enhance"), level: formatDb(settings?.truePeakDb ?? -1, "dBTP") },
              )}
            </p>
          )}
        </Card>
      </div>

      {analysis && (
        <Card
          title={chart === "average" ? tr("Average spectrum") : tr("Spectrogram")}
          aside={
            <Segmented
              label={tr("Spectrum view")}
              size="sm"
              value={chart}
              onChange={setChart}
              options={[
                { value: "average", label: tr("Average") },
                { value: "time", label: tr("Over time") },
              ]}
            />
          }
        >
          {chart === "average" ? (
            <SpectrumChart original={result?.inputSpectrum ?? analysis.spectrum} enhanced={result?.outputSpectrum} />
          ) : (
            <Spectrogram
              original={originalPath}
              enhanced={result?.output}
              offsetDb={(result?.outputLufs ?? 0) - (result?.inputLufs ?? 0)}
            />
          )}
        </Card>
      )}
    </div>
  );
}
