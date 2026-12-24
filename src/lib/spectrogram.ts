// Pure helpers for drawing spectrograms (unit-tested in spectrogram.test.ts).
import type { SpectrogramData } from "./types";

export type Rgb = [number, number, number];

/** Levels mapped to the lightest and strongest color; quieter content fades into the background. */
export const RANGE_DB: [number, number] = [-110, -30];
/** Difference that gets the full color, and the largest one that is still shown as "unchanged". */
export const DIFF_DB = 24;
const DIFF_DEAD_DB = 2;
const SILENT_DB = -105;

export function parseHex(hex: string): Rgb {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [136, 136, 136];
}

const blend = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as Rgb;

export function decodeImage(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

export const toDb = (d: Pick<SpectrogramData, "floorDb" | "topDb">, v: number) => d.floorDb + (v / 255) * (d.topDb - d.floorDb);

/** One hue: background → series color → a step towards the text color for the loudest parts. */
export function magnitudeColors(d: Pick<SpectrogramData, "floorDb" | "topDb">, background: Rgb, color: Rgb, ink: Rgb): Rgb[] {
  return Array.from({ length: 256 }, (_, v) => {
    const t = Math.min(1, Math.max(0, (toDb(d, v) - RANGE_DB[0]) / (RANGE_DB[1] - RANGE_DB[0])));
    return t < 0.7 ? blend(background, color, t / 0.7) : blend(color, ink, ((t - 0.7) / 0.3) * 0.6);
  });
}

/** Change in dB of one cell after removing the overall level change; 0 where both are silent. */
export function difference(before: number, after: number, offsetDb: number): number {
  if (before < SILENT_DB && after < SILENT_DB) return 0;
  const d = Math.max(after - offsetDb, SILENT_DB) - Math.max(before, SILENT_DB);
  return Math.abs(d) < DIFF_DEAD_DB ? 0 : d;
}

/** RGBA pixels, highest frequency at the top. */
export function pixels(d: SpectrogramData, colorAt: (index: number) => Rgb): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(d.rows * d.columns * 4);
  for (let r = 0; r < d.rows; r++) {
    for (let c = 0; c < d.columns; c++) {
      const o = ((d.rows - 1 - r) * d.columns + c) * 4;
      const rgb = colorAt(r * d.columns + c);
      out[o] = rgb[0];
      out[o + 1] = rgb[1];
      out[o + 2] = rgb[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Added content takes the enhanced color, removed content the original's; unchanged stays background. */
export function differenceColor(db: number, background: Rgb, removed: Rgb, added: Rgb): Rgb {
  return blend(background, db > 0 ? added : removed, Math.min(1, Math.abs(db) / DIFF_DB));
}
