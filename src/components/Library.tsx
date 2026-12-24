import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  CircleCheck,
  CirclePause,
  CircleSlash,
  CircleX,
  FileAudio,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  ListX,
  LoaderCircle,
  RotateCcw,
  Settings,
  Square,
  Trash2,
  Wand2,
} from "lucide-react";
import { memo, type KeyboardEvent } from "react";
import { api } from "../lib/api";
import { STAGE_LABELS, formatTime } from "../lib/format";
import { tr, trMessage, useLanguage } from "../lib/i18n";
import { hasAnyStage } from "../lib/presets";
import type { Job } from "../lib/types";
import { jobForFile, useStore, type FileItem } from "../store";
import { pickFiles, pickFolder } from "./DropZone";
import { Logo } from "./Logo";
import { Button, IconButton, ProgressBar, cx } from "./ui";

function StatusIcon({ job, selected }: { job?: Job; selected: boolean }) {
  if (job?.status === "done") return <CircleCheck size={16} className="text-ok" aria-label={tr("Enhanced")} />;
  if (job?.status === "failed") return <CircleX size={16} className="text-danger" aria-label={tr("Failed")} />;
  if (job?.status === "cancelled") return <CircleSlash size={16} className="text-ink-3" aria-label={tr("Cancelled")} />;
  if (job?.status === "interrupted") return <CirclePause size={16} className="text-warn" aria-label={tr("Interrupted")} />;
  if (job?.status === "running" || job?.status === "queued")
    return <LoaderCircle size={16} className="animate-spin text-brand" aria-label={tr("Processing")} />;
  return <FileAudio size={16} className={selected ? "text-brand" : "text-ink-3"} aria-hidden />;
}

function subline(f: FileItem, job?: Job): string {
  if (job?.status === "failed") return job.error ? trMessage(job.error.message) : tr("Failed");
  if (job?.status === "cancelled") return tr("Cancelled");
  if (job?.status === "interrupted") return tr("Interrupted when Resona closed");
  if (job?.status === "done") return tr("Enhanced");
  if (f.analysis) {
    const i = f.analysis.info;
    return `${formatTime(i.duration)} · ${i.format.toUpperCase()} · ${i.sampleRate / 1000} kHz`;
  }
  if (f.analyzing) return tr("Analysing…");
  return f.analysisError ? trMessage(f.analysisError) : tr("Waiting for analysis");
}

// Memoised: job progress events update one job object at a time, so only that row re-renders.
const FileRow = memo(function FileRow({ f, job, selected, focusable }: { f: FileItem; job?: Job; selected: boolean; focusable: boolean }) {
  useLanguage();
  const select = useStore((s) => s.select);
  const removeFile = useStore((s) => s.removeFile);
  const enhance = useStore((s) => s.enhance);
  const cancelFile = useStore((s) => s.cancelFile);
  const stages = useStore((s) => s.stages);
  const engineInfo = useStore((s) => s.engineInfo);
  const busy = !!job && (job.status === "queued" || job.status === "running");

  return (
    <li
      role="option"
      aria-selected={selected}
      tabIndex={focusable ? 0 : -1}
      data-file-id={f.id}
      onClick={() => select(f.id)}
      className={cx(
        "group relative mx-2 flex cursor-default items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
        selected ? "bg-accent-soft" : "hover:bg-panel-2",
      )}
    >
      <span className="mt-0.5 shrink-0">
        <StatusIcon job={job} selected={selected} />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cx("truncate text-[13px]", selected ? "font-medium text-ink" : "text-ink-2")} title={f.path}>
          {f.name}
        </div>
        {busy ? (
          <div className="mt-1.5 space-y-1">
            <ProgressBar value={job.progress} indeterminate={job.status === "queued"} />
            <div className="tabular truncate text-[11px] text-ink-3">
              {job.status === "queued" ? tr("Queued") : `${tr(STAGE_LABELS[job.stage] ?? job.stage)} · ${Math.round(job.progress * 100)}%`}
            </div>
          </div>
        ) : (
          <div
            className={cx("tabular truncate text-[11px]", job?.status === "failed" ? "text-danger" : "text-ink-3")}
            title={job?.status === "done" ? job.output : undefined}
          >
            {subline(f, job)}
          </div>
        )}
      </div>
      {/* Row actions: revealed on hover or keyboard focus, so names keep their full width otherwise. */}
      <div
        className={cx(
          "absolute right-1.5 top-1.5 flex items-center rounded-md opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100",
          selected ? "bg-[color-mix(in_srgb,var(--bg-elev)_30%,var(--accent-soft))]" : "bg-panel-2",
        )}
      >
        {busy ? (
          <IconButton label={tr("Cancel")} className="h-7 w-7" onClick={(e) => (e.stopPropagation(), void cancelFile(f.id))}>
            <Square size={12} />
          </IconButton>
        ) : (
          <IconButton
            label={tr("Enhance this file")}
            className="h-7 w-7"
            disabled={!engineInfo || !hasAnyStage(stages)}
            onClick={(e) => (e.stopPropagation(), void enhance([f.id]))}
          >
            <Wand2 size={13} />
          </IconButton>
        )}
        {job?.status === "done" && (
          <IconButton
            label={tr("Show in folder")}
            className="h-7 w-7"
            onClick={(e) => (e.stopPropagation(), void revealItemInDir(job.output).catch(() => undefined))}
          >
            <FolderOpen size={13} />
          </IconButton>
        )}
        <IconButton
          label={tr("Remove from list")}
          className="h-7 w-7"
          disabled={busy}
          onClick={(e) => (e.stopPropagation(), removeFile(f.id))}
        >
          <Trash2 size={13} />
        </IconButton>
      </div>
    </li>
  );
});

/** Left-hand rail: app identity, the imported files and the batch queue. */
export function Library() {
  const files = useStore((s) => s.files);
  const jobs = useStore((s) => s.jobs);
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const clearFiles = useStore((s) => s.clearFiles);
  const addFiles = useStore((s) => s.addFiles);
  const openSettings = useStore((s) => s.openSettings);
  const appInfo = useStore((s) => s.appInfo);
  const resumeJobs = useStore((s) => s.resumeJobs);
  const engineReady = useStore((s) => !!s.engineInfo);
  const interrupted = files.filter((f) => jobForFile(f, jobs)?.status === "interrupted").length;
  const exts = appInfo?.audioExtensions ?? [];

  const active = files.filter((f) => {
    const j = jobForFile(f, jobs);
    return j && (j.status === "queued" || j.status === "running");
  }).length;

  // Arrow keys move the selection; focus follows so the list behaves like a native listbox.
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!files.length || (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End")) return;
    e.preventDefault();
    const i = files.findIndex((f) => f.id === selectedId);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? files.length - 1 : Math.max(0, Math.min(files.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
    const id = files[next].id;
    select(id);
    requestAnimationFrame(() => e.currentTarget?.querySelector<HTMLElement>(`[data-file-id="${id}"]`)?.focus());
  };

  return (
    <aside className="flex h-full w-[232px] shrink-0 flex-col border-r border-line bg-elev xl:w-[264px]" aria-label={tr("Library")}>
      <header className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <Logo size={32} className="rounded-[10px]" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[15px] font-semibold tracking-tight">Resona</div>
          <div className="text-[11px] text-ink-3">v{appInfo?.version ?? "0.4.5"}</div>
        </div>
        <IconButton label={tr("Settings")} onClick={() => openSettings("general")}>
          <Settings size={17} />
        </IconButton>
      </header>

      <div className="flex items-center gap-1 border-y border-line py-1.5 pl-4 pr-2">
        <h2 className="text-[12px] font-semibold text-ink-2">{tr("Files")}</h2>
        {files.length > 0 && <span className="tabular text-[12px] text-ink-3">{files.length}</span>}
        <div className="ml-auto flex items-center">
          <IconButton label={tr("Add files")} className="h-7 w-7" onClick={() => void pickFiles(exts, addFiles)}>
            <FilePlus2 size={15} />
          </IconButton>
          <IconButton label={tr("Add folder")} className="h-7 w-7" onClick={() => void pickFolder(addFiles)}>
            <FolderPlus size={15} />
          </IconButton>
          <IconButton label={tr("Clear list")} className="h-7 w-7" disabled={!files.length || files.length === active} onClick={clearFiles}>
            <ListX size={15} />
          </IconButton>
        </div>
      </div>

      {files.length ? (
        <ul
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto py-2"
          role="listbox"
          aria-label={tr("Imported files")}
          onKeyDown={onKeyDown}
        >
          {files.map((f, i) => (
            <FileRow
              key={f.id}
              f={f}
              job={jobForFile(f, jobs)}
              selected={f.id === selectedId}
              focusable={f.id === selectedId || (!selectedId && i === 0)}
            />
          ))}
        </ul>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-4 py-5 text-[12.5px] leading-relaxed text-ink-3">
          <p>{tr("Imported files appear here. Drop files or whole folders anywhere in the window.")}</p>
          <div className="mt-3 flex flex-col gap-1.5">
            <Button size="sm" className="justify-start" onClick={() => void pickFiles(exts, addFiles)}>
              <FilePlus2 size={14} /> {tr("Add files")}
            </Button>
            <Button size="sm" className="justify-start" onClick={() => void pickFolder(addFiles)}>
              <FolderPlus size={14} /> {tr("Add folder")}
            </Button>
          </div>
        </div>
      )}

      {interrupted > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 text-[12px]">
          <CirclePause size={14} className="shrink-0 text-warn" aria-hidden />
          <span className="tabular whitespace-nowrap text-ink-2">{tr("{n} interrupted", { n: interrupted })}</span>
          <Button size="sm" variant="ghost" className="ml-auto h-7 px-2" disabled={!engineReady} onClick={() => void resumeJobs()}>
            <RotateCcw size={12} /> {tr("Resume")}
          </Button>
        </div>
      )}
      {active > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 text-[12px]">
          <LoaderCircle size={14} className="shrink-0 animate-spin text-brand" />
          <span className="tabular whitespace-nowrap text-ink-2">{tr("{n} in progress", { n: active })}</span>
          <Button size="sm" variant="ghost" className="ml-auto h-7 px-2" onClick={() => void api.cancelAllJobs()}>
            <Square size={12} /> {tr("Cancel all")}
          </Button>
        </div>
      )}
    </aside>
  );
}
