import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { CircleArrowUp, Cpu, Film, FolderOpen } from "lucide-react";
import type { ReactNode } from "react";
import { tr, trMessage } from "../lib/i18n";
import { jobForFile, useStore } from "../store";
import { cx } from "./ui";

function Item({ children, onClick, title }: { children: ReactNode; onClick: () => void; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="flex h-full min-w-0 items-center gap-1.5 rounded px-2 text-ink-3 transition-colors hover:bg-panel-2 hover:text-ink"
    >
      {children}
    </button>
  );
}

/** Bottom bar: engine health, FFmpeg, output folder and queue totals, each a shortcut to where it is changed. */
export function StatusBar() {
  const engineInfo = useStore((s) => s.engineInfo);
  const engineError = useStore((s) => s.engineError);
  const engineLoading = useStore((s) => s.engineLoading);
  const setup = useStore((s) => s.setup);
  const appInfo = useStore((s) => s.appInfo);
  const settings = useStore((s) => s.settings);
  const outputDir = useStore((s) => s.outputDir);
  const files = useStore((s) => s.files);
  const jobs = useStore((s) => s.jobs);
  const openSettings = useStore((s) => s.openSettings);
  const update = useStore((s) => s.update);

  const devices = engineInfo?.devices.onnxDevices ?? [];
  // "auto" resolves to CPU for the current model (fastest in our measurements).
  const device = settings?.device === "auto" || !devices.includes(settings?.device ?? "") ? "cpu" : settings!.device;
  const done = files.filter((f) => jobForFile(f, jobs)?.status === "done").length;

  const engine = engineInfo
    ? { tone: "bg-ok", text: tr("AI engine ready · {device}", { device: device.toUpperCase() }) }
    : setup.running
      ? { tone: "animate-pulse bg-warn", text: tr("Setting up AI engine · {title}", { title: trMessage(setup.title) }) }
      : engineLoading
        ? { tone: "animate-pulse bg-warn", text: tr("Starting AI engine…") }
        : engineError && appInfo?.python
          ? { tone: "bg-danger", text: tr("AI engine error · open settings") }
          : { tone: "bg-danger", text: tr("AI engine not installed · set up") };

  return (
    <footer className="flex h-7 shrink-0 items-stretch gap-1 border-t border-line bg-elev px-2 py-0.5 text-[11.5px]" aria-label={tr("Status")}>
      <Item onClick={() => openSettings("engine")} title={tr("AI engine settings")}>
        <span className={cx("h-2 w-2 shrink-0 rounded-full", engine.tone)} aria-hidden />
        <Cpu size={12} aria-hidden />
        <span className="truncate">{engine.text}</span>
      </Item>
      {engineInfo && (
        <Item onClick={() => openSettings("engine")} title={tr("FFmpeg adds AAC/ALAC export and more input formats")}>
          <Film size={12} aria-hidden />
          <span className="truncate">{engineInfo.ffmpeg.path ? tr("FFmpeg found") : tr("FFmpeg not found")}</span>
        </Item>
      )}
      {update && (
        <Item onClick={() => openSettings("about")} title={tr("See what is new and install the update")}>
          <CircleArrowUp size={12} className="text-brand" aria-hidden />
          <span className="truncate text-brand">{tr("Update {version} available", { version: update.version })}</span>
        </Item>
      )}
      <div className="flex-1" />
      {files.length > 0 && (
        <span className="tabular flex items-center px-2 text-ink-3">
          {files.length === 1 ? tr("1 file · {done} enhanced", { done }) : tr("{n} files · {done} enhanced", { n: files.length, done })}
        </span>
      )}
      <Item
        onClick={() => outputDir && void revealItemInDir(outputDir).catch(() => undefined)}
        title={outputDir ? tr("Open output folder: {folder}", { folder: outputDir }) : undefined}
      >
        <FolderOpen size={12} aria-hidden />
        <span className="max-w-[320px] truncate">{outputDir || tr("No output folder")}</span>
      </Item>
    </footer>
  );
}
