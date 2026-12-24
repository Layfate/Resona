import { describe, expect, it } from "vitest";
import { decodeImage, difference, differenceColor, magnitudeColors, parseHex, pixels, toDb, type Rgb } from "./spectrogram";

const scale = { floorDb: -120, topDb: 0 };
const [BLACK, RED, WHITE]: Rgb[] = [[0, 0, 0], [200, 0, 0], [255, 255, 255]];

describe("spectrogram", () => {
  it("maps stored values to decibels", () => {
    expect(toDb(scale, 0)).toBe(-120);
    expect(toDb(scale, 255)).toBe(0);
    expect([...decodeImage(btoa("\x00\xff"))]).toEqual([0, 255]);
  });

  it("goes from the background through one hue", () => {
    const lut = magnitudeColors(scale, BLACK, RED, WHITE);
    expect(lut).toHaveLength(256);
    expect(lut[0]).toEqual(BLACK);
    for (let i = 1; i < 256; i++) expect(lut[i][0]).toBeGreaterThanOrEqual(lut[i - 1][0]);
    expect(lut[255][0]).toBeGreaterThan(200);
  });

  it("ignores overall gain, small changes and silence", () => {
    expect(difference(-50, -44, 6)).toBe(0);
    expect(difference(-50, -49, 0)).toBe(0);
    expect(difference(-120, -110, 0)).toBe(0);
    expect(difference(-120, -65, 0)).toBe(40); // content that was not there before
    expect(difference(-60, -80, 0)).toBe(-20);
  });

  it("colors removed and added content differently", () => {
    expect(differenceColor(0, BLACK, RED, WHITE)).toEqual(BLACK);
    expect(differenceColor(-99, BLACK, RED, WHITE)).toEqual(RED);
    expect(differenceColor(99, BLACK, RED, WHITE)).toEqual(WHITE);
  });

  it("draws low frequencies at the bottom", () => {
    const data = { ...scale, columns: 1, rows: 2, maxHz: 1, duration: 1, images: [] };
    const px = pixels(data, (i) => (i === 0 ? RED : BLACK));
    expect([...px.slice(0, 3)]).toEqual(BLACK);
    expect([...px.slice(4, 7)]).toEqual(RED);
    expect(parseHex("#c80000")).toEqual(RED);
  });
});
