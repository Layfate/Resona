import { open } from "@tauri-apps/plugin-dialog";
import { AudioLines, FolderPlus, Headphones, SlidersHorizontal, Upload } from "lucide-react";
import type { ReactNode } from "react";
import { tr } from "../lib/i18n";
import { useStore } from "../store";
import { EngineSetup } from "./EngineSetup";
import { Logo } from "./Logo";
import { Button, cx } from "./ui";

export async function pickFiles(extensions: string[], addFiles: (p: string[]) => Promise<void>) {
  const picked = await open({
    multiple: true,
    title: tr("Add audio files"),
    filters: [{ name: tr("Audio"), extensions }],
  });
  if (picked) await addFiles(Array.isArray(picked) ? picked : [picked]);
}

export async function pickFolder(addFiles: (p: string[]) => Promise<void>) {
  const dir = await open({ directory: true, title: tr("Add a folder of audio files") });
  if (typeof dir === "string") await addFiles([dir]);
}

function Step({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <li className="flex min-w-0 flex-1 gap-2.5">
      <span className="mt-0.5 shrink-0 text-brand" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{title}</div>
        <div className="text-[12px] leading-snug text-ink-3">{text}</div>
      </div>
    </li>
  );
}

export function DropZone({ dragging }: { dragging: boolean }) {
  const addFiles = useStore((s) => s.addFiles);
  const appInfo = useStore((s) => s.appInfo);
  const engineInfo = useStore((s) => s.engineInfo);
  const engineLoading = useStore((s) => s.engineLoading);
  const exts = appInfo?.audioExtensions ?? ["wav", "flac", "mp3"];

  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-5 p-8">
      {/* Clicking anywhere opens the file picker; keyboard users use the buttons inside. */}
      <div
        onClick={() => void pickFiles(exts, addFiles)}
        className={cx(
          "brand-gradient flex w-full max-w-2xl cursor-pointer flex-col items-center gap-5 rounded-2xl border-2 border-dashed px-10 py-12 text-center transition-[border-color,background-color,transform] duration-200",
          dragging ? "scale-[1.01] border-accent bg-accent-soft" : "border-line-strong hover:border-accent/60",
        )}
      >
        <Logo size={72} className="rounded-2xl" />
        <div>
          <div className="text-xl font-semibold tracking-tight text-balance">
            {dragging ? tr("Drop to add") : tr("Drop audio files or folders here")}
          </div>
          <div className="mx-auto mt-1.5 max-w-md text-sm text-ink-3">
            {tr("{formats} and more — processed locally, nothing is uploaded.", {
              formats: exts
                .slice(0, 9)
                .map((e) => e.toUpperCase())
                .join(" · "),
            })}
          </div>
        </div>
        <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
          <Button variant="primary" onClick={() => void pickFiles(exts, addFiles)}>
            <Upload size={15} /> {tr("Browse files")}
          </Button>
          <Button onClick={() => void pickFolder(addFiles)}>
            <FolderPlus size={15} /> {tr("Add folder")}
          </Button>
        </div>
      </div>

      {!engineInfo && !engineLoading ? (
        <div className="w-full max-w-2xl">
          <EngineSetup compact />
        </div>
      ) : (
        <ol className="flex w-full max-w-2xl gap-6 px-2" aria-label={tr("How it works")}>
          <Step icon={<AudioLines size={16} />} title={tr("Add audio")} text={tr("Each file is analysed for clipping, noise and cut-offs.")} />
          <Step icon={<SlidersHorizontal size={16} />} title={tr("Choose a preset")} text={tr("Fine-tune the stages on the right if you like.")} />
          <Step icon={<Headphones size={16} />} title={tr("Enhance and compare")} text={tr("Switch A/B at matched loudness to hear the difference.")} />
        </ol>
      )}
    </div>
  );
}
