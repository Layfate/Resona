import { LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { formatDb, formatHz, formatTime } from "../lib/format";
import { tr, trMessage } from "../lib/i18n";
import {
  DIFF_DB,
  RANGE_DB,
  decodeImage,
  difference,
  differenceColor,
  magnitudeColors,
  parseHex,
  pixels,
  toDb,
} from "../lib/spectrogram";
import type { SpectrogramData } from "../lib/types";
import { useThemeColors } from "../lib/useThemeColors";
import { Segmented } from "./ui";

type Loaded = { key: string; data?: SpectrogramData; error?: string };

/** Results stay available while switching between files; the oldest is dropped first. */
const cache = new Map<string, Promise<SpectrogramData>>();
function load(paths: string[]): Promise<SpectrogramData> {
  const key = paths.join("|");
  const known = cache.get(key);
  if (known) return known;
  const request = api.spectrogram(paths);
  cache.set(key, request);
  request.catch(() => cache.delete(key));
  if (cache.size > 6) cache.delete(cache.keys().next().value!);
  return request;
}

function Plot({ label, data, image, readout }: { label: string; data: SpectrogramData; image: Uint8ClampedArray<ArrayBuffer>; readout: (index: number) => string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    canvas.current?.getContext("2d")?.putImageData(new ImageData(image, data.columns, data.rows), 0, 0);
  }, [image, data]);

  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover({ x: Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(0.9999, Math.max(0, (e.clientY - r.top) / r.height)) });
  };
  const cell = hover && Math.floor((1 - hover.y) * data.rows - 1e-9) * data.columns + Math.floor(hover.x * data.columns);
  const step = data.maxHz > 30000 ? 10000 : 5000;
  const ticks = Array.from({ length: Math.floor((data.maxHz * 0.95) / step) + 1 }, (_, i) => i * step);

  return (
    <figure>
      <figcaption className="mb-1 pl-10 text-xs text-ink-2">{label}</figcaption>
      <div className="flex">
        <div className="relative w-10 shrink-0 text-[10px] text-ink-3" aria-hidden>
          {ticks.map((f) => (
            <span key={f} className="absolute right-1.5 translate-y-1/2 leading-none" style={{ bottom: `${(f / data.maxHz) * 100}%` }}>
              {f ? `${f / 1000}k` : "0 Hz"}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <canvas
            ref={canvas}
            width={data.columns}
            height={data.rows}
            role="img"
            aria-label={tr("{name}: spectrogram, time from left to right, frequency up to {frequency}", { name: label, frequency: formatHz(data.maxHz) })}
            className="block h-[132px] w-full rounded-md border border-line"
          />
          {hover && cell !== null && (
            <>
              <span className="pointer-events-none absolute inset-y-0 w-px bg-ink-3" style={{ left: `${hover.x * 100}%` }} />
              <span className="pointer-events-none absolute inset-x-0 h-px bg-ink-3" style={{ top: `${hover.y * 100}%` }} />
              <div
                className="tabular pointer-events-none absolute z-10 whitespace-nowrap rounded-md border border-line-strong bg-elev px-2 py-1 text-[11px] text-ink shadow-[var(--shadow)]"
                style={{
                  ...(hover.x > 0.6 ? { right: `calc(${(1 - hover.x) * 100}% + 10px)` } : { left: `calc(${hover.x * 100}% + 10px)` }),
                  ...(hover.y > 0.5 ? { bottom: `calc(${(1 - hover.y) * 100}% + 8px)` } : { top: `calc(${hover.y * 100}% + 8px)` }),
                }}
              >
                {readout(cell)}
                <span className="text-ink-3">
                  {" "}
                  · {formatHz((1 - hover.y) * data.maxHz)} · {formatTime(hover.x * data.duration)}
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </figure>
  );
}

function Scale({ from, to, gradient }: { from: string; to: string; gradient: string }) {
  return (
    <span className="tabular flex items-center gap-1.5 text-[11px] text-ink-3">
      {from}
      <span className="h-2 w-24 rounded-sm border border-line" style={{ background: gradient }} aria-hidden />
      {to}
    </span>
  );
}

/** Original and enhanced over time, or what changed between them. `offsetDb` is the overall level change. */
export function Spectrogram({ original, enhanced, offsetDb }: { original: string; enhanced?: string; offsetDb: number }) {
  const key = enhanced ? `${original}|${enhanced}` : original;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [view, setView] = useState<"both" | "change">("both");
  const theme = useThemeColors({ original: "--series-original", enhanced: "--series-enhanced", panel: "--panel", ink: "--ink" });

  useEffect(() => {
    let cancelled = false;
    load(enhanced ? [original, enhanced] : [original]).then(
      (data) => !cancelled && setLoaded({ key, data }),
      (e) => !cancelled && setLoaded({ key, error: errorMessage(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [key, original, enhanced]);

  const data = loaded?.key === key ? loaded.data : undefined;
  const plots = useMemo(() => {
    if (!data) return null;
    const c = { original: parseHex(theme.original), enhanced: parseHex(theme.enhanced), panel: parseHex(theme.panel), ink: parseHex(theme.ink) };
    const images = data.images.map(decodeImage);
    const level = (i: number, color: typeof c.ink) => {
      const lut = magnitudeColors(data, c.panel, color, c.ink);
      return pixels(data, (cell) => lut[images[i][cell]]);
    };
    const change = (cell: number) => difference(toDb(data, images[0][cell]), toDb(data, images[1][cell]), offsetDb);
    return {
      images,
      change,
      original: level(0, c.original),
      enhanced: images[1] ? level(1, c.enhanced) : null,
      changed: images[1] ? pixels(data, (cell) => differenceColor(change(cell), c.panel, c.original, c.enhanced)) : null,
    };
  }, [data, theme, offsetDb]);

  if (!data || !plots) {
    const error = loaded?.key === key ? loaded.error : undefined;
    return (
      <div className={`flex h-[160px] items-center justify-center gap-2 text-[13px] ${error ? "text-danger" : "text-ink-3"}`} role="status">
        {error ? trMessage(error) : (
          <>
            <LoaderCircle size={15} className="animate-spin" /> {tr("Calculating the spectrogram…")}
          </>
        )}
      </div>
    );
  }
  const db = (i: number) => (cell: number) => formatDb(toDb(data, plots.images[i][cell]), "dBFS", 0);
  const showChange = view === "change" && plots.changed;
  return (
    <div className="space-y-3">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        {plots.changed ? (
          <Segmented
            label={tr("Spectrogram view")}
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: "both", label: tr("Both versions") },
              { value: "change", label: tr("What changed") },
            ]}
          />
        ) : (
          <span />
        )}
        {showChange ? (
          <Scale
            from={tr("Removed −{n} dB", { n: DIFF_DB })}
            to={tr("+{n} dB added", { n: DIFF_DB })}
            gradient={`linear-gradient(90deg, ${theme.original}, ${theme.panel}, ${theme.enhanced})`}
          />
        ) : (
          <Scale from={`${RANGE_DB[0]} dBFS`} to={`${RANGE_DB[1]} dBFS`} gradient={`linear-gradient(90deg, ${theme.panel}, ${theme.original} 70%, color-mix(in srgb, ${theme.ink} 60%, ${theme.original}))`} />
        )}
      </div>
      {showChange ? (
        <Plot
          label={tr("Change (enhanced compared with original, at equal loudness)")}
          data={data}
          image={plots.changed!}
          readout={(cell) => {
            const d = plots.change(cell);
            const value = formatDb(d, "dB", 0);
            return d > 0 ? tr("{value} added", { value }) : d < 0 ? tr("{value} removed", { value }) : tr("Unchanged");
          }}
        />
      ) : (
        <>
          <Plot label={tr("Original")} data={data} image={plots.original} readout={db(0)} />
          {plots.enhanced && <Plot label={tr("Enhanced")} data={data} image={plots.enhanced} readout={db(1)} />}
        </>
      )}
      <div className="tabular flex justify-between pl-10 text-[10px] text-ink-3" aria-hidden>
        <span>0:00</span>
        <span>{formatTime(data.duration / 2)}</span>
        <span>{formatTime(data.duration)}</span>
      </div>
    </div>
  );
}
