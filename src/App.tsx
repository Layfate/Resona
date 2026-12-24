import { getCurrentWebview } from "@tauri-apps/api/webview";
import { LoaderCircle } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { ComparePanel } from "./components/ComparePanel";
import { DropZone } from "./components/DropZone";
import { Inspector } from "./components/Inspector";
import { Library } from "./components/Library";
import { StatusBar } from "./components/StatusBar";
import { Toasts } from "./components/Toasts";
import { isTauri } from "./lib/api";
import { tr, useLanguage } from "./lib/i18n";
import { analyzePending, useStore } from "./store";

// Settings (theme gallery, engine and model management) load on first open.
const SettingsDialog = lazy(() => import("./components/SettingsDialog").then((m) => ({ default: m.SettingsDialog })));

export default function App() {
  useLanguage(); // everything below is rendered again in the new language
  const ready = useStore((s) => s.ready);
  const init = useStore((s) => s.init);
  const files = useStore((s) => s.files);
  const selectedId = useStore((s) => s.selectedId);
  const engineInfo = useStore((s) => s.engineInfo);
  const addFiles = useStore((s) => s.addFiles);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    void init();
  }, [init]);

  // Files imported before the engine was ready get analysed once it is.
  useEffect(() => {
    if (engineInfo) analyzePending();
  }, [engineInfo]);

  // Native drag & drop (gives real file system paths, including folders).
  useEffect(() => {
    if (!isTauri()) return;
    const un = getCurrentWebview().onDragDropEvent((e) => {
      const t = e.payload.type;
      if (t === "enter" || t === "over") setDragging(true);
      else if (t === "leave") setDragging(false);
      else if (t === "drop") {
        setDragging(false);
        void addFiles(e.payload.paths);
      }
    });
    return () => {
      void un.then((f) => f());
    };
  }, [addFiles]);

  const selected = files.find((f) => f.id === selectedId);
  const preview = useStore((s) => (s.selectedId ? s.previews[s.selectedId] : undefined));

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center text-ink-3">
        <LoaderCircle className="animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <Library />
        <main className="relative flex min-w-0 flex-1 flex-col" aria-label={tr("Workspace")}>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {selected ? <ComparePanel key={`${selected.id}|${preview?.output ?? ""}`} file={selected} preview={preview} /> : <DropZone dragging={dragging} />}
          </div>
          {dragging && files.length > 0 && (
            <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-accent-soft">
              <div className="rounded-lg bg-elev px-4 py-2 text-[15px] font-semibold text-brand shadow-[var(--shadow)]">
                {tr("Drop to add to the list")}
              </div>
            </div>
          )}
        </main>
        <Inspector />
      </div>
      <StatusBar />
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog />
        </Suspense>
      )}
      <Toasts />
    </div>
  );
}
