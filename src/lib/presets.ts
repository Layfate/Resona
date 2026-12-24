// Mirrors worker/resona_worker/presets.py. Keep both in sync.
import { msg, tr } from "./i18n";
import type { PresetId, Stages, UserPreset } from "./types";

export interface PresetDef {
  id: PresetId;
  name: string;
  tagline: string;
  stages: Stages;
}

export const PRESETS: Record<Exclude<PresetId, "custom">, PresetDef> = {
  music: {
    id: "music",
    name: msg("Music"),
    tagline: msg("Full mixes — repair, gentle de-hiss, restore air"),
    stages: {
      declip: { enabled: true },
      denoise: { enabled: true, engine: "spectral", strength: 0.35 },
      vocal: { enabled: false, engine: "dfn", amountDb: 2 },
      bandwidth: { enabled: true, engine: "dsp", strength: 0.5 },
    },
  },
  vocals: {
    id: "vocals",
    name: msg("Vocals"),
    tagline: msg("Speech, podcasts, a cappella — AI noise removal"),
    stages: {
      declip: { enabled: true },
      denoise: { enabled: true, engine: "dfn", strength: 0.85 },
      vocal: { enabled: false, engine: "dfn", amountDb: 3 },
      bandwidth: { enabled: true, engine: "dsp", strength: 0.4 },
    },
  },
  restoration: {
    id: "restoration",
    name: msg("Restoration"),
    tagline: msg("Old & degraded recordings — stronger repair"),
    stages: {
      declip: { enabled: true },
      denoise: { enabled: true, engine: "spectral", strength: 0.7 },
      vocal: { enabled: true, engine: "dfn", amountDb: 2 },
      bandwidth: { enabled: true, engine: "dsp", strength: 0.65 },
    },
  },
};

export const PRESET_ORDER: PresetId[] = ["music", "vocals", "restoration", "custom"];

export const cloneStages = (s: Stages): Stages => JSON.parse(JSON.stringify(s)) as Stages;

/** Which models a stage configuration needs. */
export function requiredModels(stages: Stages): string[] {
  const { denoise, vocal, bandwidth } = stages;
  const needed: string[] = [];
  if ((denoise.enabled && denoise.engine === "dfn") || (vocal.enabled && vocal.engine === "dfn")) needed.push("deepfilternet3");
  if (vocal.enabled && vocal.engine === "stems") needed.push("spleeter-2stems");
  if (bandwidth.enabled && bandwidth.engine === "apollo") needed.push("apollo");
  return needed;
}

export function hasAnyStage(stages: Stages): boolean {
  return stages.declip.enabled || stages.denoise.enabled || stages.vocal.enabled || stages.bandwidth.enabled;
}

export function presetName(id: PresetId): string {
  return tr(id === "custom" ? "Custom" : PRESETS[id].name);
}

type Loose = Record<string, unknown>;
const record = (v: unknown): Loose => (v && typeof v === "object" ? (v as Loose) : {});

/** Stages from a saved session or a preset file: unknown or damaged values become the Music defaults. */
export function parseStages(value: unknown): Stages {
  const out = cloneStages(PRESETS.music.stages);
  const v = record(value);
  const flag = (x: unknown, fallback: boolean) => (typeof x === "boolean" ? x : fallback);
  const number = (x: unknown, min: number, max: number, fallback: number) =>
    typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fallback;
  const [declip, denoise, vocal, bandwidth] = [v.declip, v.denoise, v.vocal, v.bandwidth].map(record);
  out.declip.enabled = flag(declip.enabled, out.declip.enabled);
  out.denoise = {
    enabled: flag(denoise.enabled, out.denoise.enabled),
    engine: denoise.engine === "dfn" ? "dfn" : "spectral",
    strength: number(denoise.strength, 0.05, 1, out.denoise.strength),
  };
  out.vocal = {
    enabled: flag(vocal.enabled, out.vocal.enabled),
    engine: vocal.engine === "stems" ? "stems" : "dfn",
    amountDb: number(vocal.amountDb, 0.5, 6, out.vocal.amountDb),
  };
  out.bandwidth = {
    enabled: flag(bandwidth.enabled, out.bandwidth.enabled),
    engine: bandwidth.engine === "apollo" ? "apollo" : "dsp",
    strength: number(bandwidth.strength, 0.1, 1, out.bandwidth.strength),
  };
  return out;
}

export const MAX_PRESET_NAME = 40;
const cleanName = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_PRESET_NAME) : "");

/** Contents of an exported preset file. */
export const presetFile = (p: UserPreset) => ({ resonaPreset: 1, name: p.name, stages: p.stages });

/** Read an exported preset; `null` if the file is something else. */
export function parsePresetFile(value: unknown): Omit<UserPreset, "id"> | null {
  const v = record(value);
  const name = cleanName(v.name);
  if (v.resonaPreset !== 1 || !name || !v.stages) return null;
  return { name, stages: parseStages(v.stages) };
}

/** The list saved between sessions. */
export function parseUserPresets(value: unknown): UserPreset[] {
  if (!Array.isArray(value)) return [];
  return value.map(record).flatMap((p) => {
    const name = cleanName(p.name);
    return name && typeof p.id === "string" ? [{ id: p.id, name, stages: parseStages(p.stages) }] : [];
  });
}
