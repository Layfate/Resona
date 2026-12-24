import { describe, expect, it } from "vitest";
import {
  PRESETS,
  PRESET_ORDER,
  cloneStages,
  hasAnyStage,
  parsePresetFile,
  parseStages,
  parseUserPresets,
  presetFile,
  presetName,
  requiredModels,
} from "./presets";

describe("presets", () => {
  it("names every preset in the switcher", () => {
    expect(PRESET_ORDER.map(presetName)).toEqual(["Music", "Vocals", "Restoration", "Custom"]);
  });

  it("clones stages deeply so edits never leak into the preset", () => {
    const copy = cloneStages(PRESETS.music.stages);
    copy.denoise.strength = 1;
    expect(PRESETS.music.stages.denoise.strength).toBe(0.35);
  });

  it("needs DeepFilterNet3 only for the AI stages", () => {
    expect(requiredModels(PRESETS.music.stages)).toEqual([]);
    expect(requiredModels(PRESETS.vocals.stages)).toEqual(["deepfilternet3"]);
    expect(requiredModels(PRESETS.restoration.stages)).toEqual(["deepfilternet3"]);
  });

  it("needs the optional models only for their engines", () => {
    const s = cloneStages(PRESETS.restoration.stages);
    s.vocal.engine = "stems";
    s.bandwidth.engine = "apollo";
    expect(requiredModels(s)).toEqual(["spleeter-2stems", "apollo"]);
    s.vocal.enabled = s.bandwidth.enabled = false;
    expect(requiredModels(s)).toEqual([]);
  });

  it("restores exactly what an exported preset contains", () => {
    const stages = cloneStages(PRESETS.restoration.stages);
    stages.bandwidth = { enabled: false, engine: "apollo", strength: 0.25 };
    const text = JSON.stringify(presetFile({ id: "x", name: "Old tapes", stages }));
    expect(parsePresetFile(JSON.parse(text))).toEqual({ name: "Old tapes", stages });
  });

  it("rejects files that are not presets", () => {
    for (const bad of [null, 1, [], {}, { resonaPreset: 2, name: "x", stages: {} }, { resonaPreset: 1, name: " ", stages: {} }, { resonaPreset: 1, name: "x" }])
      expect(parsePresetFile(bad)).toBeNull();
  });

  it("repairs damaged or older settings", () => {
    const s = parseStages({ denoise: { enabled: "yes", engine: "rm -rf", strength: 99 }, vocal: { amountDb: -4, enabled: true }, bandwidth: null });
    expect(s.denoise).toEqual({ enabled: true, engine: "spectral", strength: 1 });
    expect(s.vocal).toEqual({ enabled: true, engine: "dfn", amountDb: 0.5 });
    expect(s.bandwidth).toEqual(PRESETS.music.stages.bandwidth);
    expect(parseStages(undefined)).toEqual(PRESETS.music.stages);
    expect(parseUserPresets([{ id: "a", name: "A" }, { name: "no id" }, 3])).toHaveLength(1);
    expect(parseUserPresets("x")).toEqual([]);
  });

  it("detects when every stage is off", () => {
    const s = cloneStages(PRESETS.music.stages);
    expect(hasAnyStage(s)).toBe(true);
    s.declip.enabled = s.denoise.enabled = s.vocal.enabled = s.bandwidth.enabled = false;
    expect(hasAnyStage(s)).toBe(false);
  });
});
