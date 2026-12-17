import { describe, expect, it } from "vitest";
import { PRESETS, PRESET_ORDER, cloneStages, hasAnyStage, presetName, requiredModels } from "./presets";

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

  it("detects when every stage is off", () => {
    const s = cloneStages(PRESETS.music.stages);
    expect(hasAnyStage(s)).toBe(true);
    s.declip.enabled = s.denoise.enabled = s.vocal.enabled = s.bandwidth.enabled = false;
    expect(hasAnyStage(s)).toBe(false);
  });
});
