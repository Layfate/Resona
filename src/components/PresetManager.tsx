import { open, save } from "@tauri-apps/plugin-dialog";
import { BookmarkPlus, Check, FileDown, FileUp, Trash2, X } from "lucide-react";
import { useState } from "react";
import { MAX_PRESET_NAME } from "../lib/presets";
import { useStore } from "../store";
import { IconButton, Select } from "./ui";

const FILTERS = [{ name: "Resona preset", extensions: ["json"] }];

/** The user's own presets: choose, save, delete, and share as files. */
export function PresetManager() {
  const presets = useStore((s) => s.userPresets);
  const selected = useStore((s) => s.userPresetId);
  const { applyUserPreset, saveUserPreset, deleteUserPreset, importUserPreset, exportUserPreset } = useStore.getState();
  const [name, setName] = useState<string | null>(null);

  if (name !== null) {
    const clean = name.trim();
    const replaces = presets.some((p) => p.name.toLowerCase() === clean.toLowerCase());
    return (
      <form
        className="mt-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!clean) return;
          void saveUserPreset(clean);
          setName(null);
        }}
      >
        <div className="flex items-center gap-1">
          <input
            autoFocus
            aria-label="Preset name"
            placeholder="Preset name"
            maxLength={MAX_PRESET_NAME}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setName(null)}
            className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-panel-2 px-2.5 text-[13px] outline-none focus:border-accent"
          />
          <IconButton label={replaces ? "Replace preset" : "Save preset"} className="h-8 w-8" type="submit" disabled={!clean}>
            <Check size={15} />
          </IconButton>
          <IconButton label="Cancel" className="h-8 w-8" type="button" onClick={() => setName(null)}>
            <X size={15} />
          </IconButton>
        </div>
        {replaces && <p className="mt-1 text-[11.5px] text-ink-3">Replaces your preset with this name.</p>}
      </form>
    );
  }

  const current = presets.find((p) => p.id === selected);
  return (
    <div className="mt-2 flex items-center gap-0.5">
      <Select
        label="Your presets"
        className="mr-1 h-8! min-w-0 flex-1 text-[13px]!"
        value={selected ?? ""}
        onChange={(id) => id && applyUserPreset(id)}
        options={[
          { value: "", label: presets.length ? "Your presets…" : "No saved presets", disabled: true },
          ...presets.map((p) => ({ value: p.id, label: p.name })),
        ]}
      />
      <IconButton label="Save current settings as a preset" className="h-8 w-8" onClick={() => setName(current?.name ?? "")}>
        <BookmarkPlus size={15} />
      </IconButton>
      <IconButton
        label="Import a preset"
        className="h-8 w-8"
        onClick={async () => {
          const path = await open({ multiple: false, filters: FILTERS, title: "Import a preset" });
          if (typeof path === "string") await importUserPreset(path);
        }}
      >
        <FileDown size={15} />
      </IconButton>
      {current && (
        <>
          <IconButton
            label="Export this preset"
            className="h-8 w-8"
            onClick={async () => {
              const defaultPath = `${current.name.replace(/[\\/:*?"<>|]/g, "-")}.json`;
              const path = await save({ defaultPath, filters: FILTERS, title: "Export preset" });
              if (path) await exportUserPreset(current.id, path);
            }}
          >
            <FileUp size={15} />
          </IconButton>
          <IconButton label="Delete this preset" className="h-8 w-8" onClick={() => void deleteUserPreset(current.id)}>
            <Trash2 size={15} />
          </IconButton>
        </>
      )}
    </div>
  );
}
