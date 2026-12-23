import { expect, it } from "vitest";
import { mix } from "./useThemeColors";

it("blends to an opaque color, so the played part of a waveform stays at full strength", () => {
  expect(mix("#ff0000", "#000000", 0.4)).toBe("rgb(102, 0, 0)");
  expect(mix("#2aa198", "#073642", 1)).toBe("rgb(42, 161, 152)");
  expect(mix("not-a-color", "#000000", 0.4)).toBe("not-a-color");
});
