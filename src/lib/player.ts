/**
 * Synchronised A/B player.
 *
 * Both versions play simultaneously from the same position; switching only
 * crossfades two gain nodes (≈10 ms), so the comparison is instant and
 * sample-aligned. Loudness matching is applied as a static gain per side.
 *
 * Short files are decoded into AudioBuffers (sample-accurate). Long or large files
 * fall back to two <audio> elements to avoid holding gigabytes of PCM in memory.
 */

export type Side = "a" | "b";
type Mode = "buffer" | "media";

export interface AudioSource {
  url: string;
  /** Size on disk. */
  bytes: number;
  /** Length in seconds if already known; used only when the web view cannot tell. */
  duration?: number;
}

const LONG_FILE_SECONDS = 25 * 60;
/** Fetching reads the whole file into the app's process, whatever its duration. */
const LARGE_FILE_BYTES = 256 * 1024 * 1024;
const FADE = 0.008; // seconds (time constant of the A/B crossfade)

/** Decoding a long or large file into memory can take gigabytes and close the app. */
export function mustStream(seconds: number | undefined, bytes: number): boolean {
  return bytes > LARGE_FILE_BYTES || (seconds ?? 0) > LONG_FILE_SECONDS;
}

/** Open a file as a stream and wait for its metadata; `null` if the web view cannot stream it. */
function openMedia({ url, bytes }: AudioSource): Promise<HTMLAudioElement | null> {
  return new Promise((resolve) => {
    const el = new Audio();
    const done = (ok: boolean) => {
      clearTimeout(timer);
      if (!ok) closeMedia(el);
      resolve(ok ? el : null);
    };
    // Small files can still be decoded without the probe, so don't hold them up for long.
    const timer = setTimeout(() => done(false), bytes > LARGE_FILE_BYTES ? 15_000 : 3_000);
    el.addEventListener("loadedmetadata", () => done(true), { once: true });
    el.addEventListener("error", () => done(false), { once: true });
    el.preload = "metadata";
    el.src = url;
  });
}

function closeMedia(el: HTMLAudioElement | null): void {
  if (!el) return;
  el.pause();
  el.removeAttribute("src");
  el.load();
}

export class ABPlayer {
  private ctx: AudioContext | null = null;
  private mode: Mode = "buffer";
  private buffers: Partial<Record<Side, AudioBuffer>> = {};
  private media: Partial<Record<Side, HTMLAudioElement>> = {};
  private gains: Partial<Record<Side, GainNode>> = {};
  private nodes: Partial<Record<Side, AudioBufferSourceNode>> = {};
  private startCtxTime = 0;
  private startOffset = 0;
  private loadToken: Record<Side, number> = { a: 0, b: 0 };
  private durations: Partial<Record<Side, number>> = {};
  private sources: Partial<Record<Side, AudioSource>> = {};

  playing = false;
  active: Side = "a";
  private levels: Record<Side, number> = { a: 1, b: 1 };
  private volume = 0.9;
  onEnded: (() => void) | null = null;

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "playback" });
      for (const side of ["a", "b"] as Side[]) {
        const g = this.ctx.createGain();
        g.gain.value = 0;
        g.connect(this.ctx.destination);
        this.gains[side] = g;
      }
    }
    return this.ctx;
  }

  has(side: Side): boolean {
    return this.mode === "buffer" ? !!this.buffers[side] : !!this.media[side];
  }

  get duration(): number {
    return Math.max(this.durations.a ?? 0, this.durations.b ?? 0);
  }

  get currentTime(): number {
    if (this.mode === "media") {
      const el = this.media[this.active] ?? this.media.a;
      return el ? el.currentTime : 0;
    }
    if (!this.playing || !this.ctx) return this.startOffset;
    return this.startOffset + (this.ctx.currentTime - this.startCtxTime);
  }

  /**
   * Load one side. Files too large to hold in memory are streamed instead.
   * Once either side has to stream, both do, so they can be switched in sync.
   */
  async load(side: Side, source: AudioSource): Promise<void> {
    const token = ++this.loadToken[side];
    const stale = () => token !== this.loadToken[side];
    const wasPlaying = this.playing;
    const pos = this.currentTime;
    if (wasPlaying) this.pause();
    this.release(side);

    // Reads only the header, so the real length is known before anything is decoded.
    const el = await openMedia(source);
    if (stale()) return closeMedia(el);
    const seconds = el && Number.isFinite(el.duration) ? el.duration : source.duration;
    if (mustStream(seconds, source.bytes)) await this.switchToMedia();
    if (stale()) return closeMedia(el);

    if (this.mode === "buffer") {
      const resp = await fetch(source.url);
      if (!resp.ok) throw new Error(`Could not read audio (${resp.status})`);
      const data = await resp.arrayBuffer();
      if (stale()) return closeMedia(el);
      const buffer = await this.context().decodeAudioData(data);
      if (stale()) return closeMedia(el);
      // The other side may have switched to streaming while this one was decoding.
      if (this.mode === "buffer") {
        closeMedia(el);
        this.buffers[side] = buffer;
        this.durations[side] = buffer.duration;
      }
    }
    if (this.mode === "media") {
      if (!el) throw new Error("This file is too large to play back here.");
      this.attachMedia(side, el);
    }
    this.sources[side] = source;
    if (!this.has(this.active)) this.active = "a";
    this.applyGains(true);
    this.seek(Math.min(pos, this.duration));
    if (wasPlaying) void this.play();
  }

  /** Move to streaming; a side that is already decoded is reopened as a stream. */
  private async switchToMedia(): Promise<void> {
    if (this.mode === "media") return;
    if (this.playing) this.pause();
    this.mode = "media";
    const decoded = (["a", "b"] as Side[]).filter((s) => this.buffers[s]);
    this.buffers = {};
    await Promise.all(
      decoded.map(async (s) => {
        const token = this.loadToken[s];
        const el = await openMedia(this.sources[s]!);
        if (!el || token !== this.loadToken[s]) return closeMedia(el);
        this.attachMedia(s, el);
      }),
    );
  }

  private attachMedia(side: Side, el: HTMLAudioElement): void {
    el.preload = "auto";
    el.addEventListener("ended", () => this.handleEnded());
    this.media[side] = el;
    this.durations[side] = el.duration;
  }

  unload(side: Side): void {
    this.loadToken[side]++; // abandon a load that is still in flight
    this.release(side);
  }

  private release(side: Side): void {
    this.stopNode(side);
    closeMedia(this.media[side] ?? null);
    delete this.media[side];
    delete this.sources[side];
    delete this.buffers[side];
    delete this.durations[side];
    if (side === this.active && side === "b") this.active = "a";
  }

  async play(): Promise<void> {
    if (!this.has("a") && !this.has("b")) return;
    if (this.currentTime >= this.duration - 0.01) this.startOffset = 0;
    if (this.mode === "media") {
      const t = this.currentTime;
      for (const el of Object.values(this.media)) {
        if (!el) continue;
        el.currentTime = t;
        void el.play();
      }
      this.playing = true;
      this.applyGains(true);
      return;
    }
    const ctx = this.context();
    if (ctx.state === "suspended") await ctx.resume();
    const when = ctx.currentTime + 0.03; // schedule both sides at the same instant
    for (const side of ["a", "b"] as Side[]) {
      const buf = this.buffers[side];
      if (!buf) continue;
      const node = ctx.createBufferSource();
      node.buffer = buf;
      node.connect(this.gains[side]!);
      const offset = Math.min(this.startOffset, buf.duration);
      node.start(when, offset);
      this.nodes[side] = node;
    }
    this.startCtxTime = when;
    this.playing = true;
    this.applyGains(true);
  }

  pause(): void {
    if (!this.playing) return;
    const t = this.currentTime;
    this.playing = false;
    if (this.mode === "media") {
      Object.values(this.media).forEach((el) => el?.pause());
    } else {
      this.stopNode("a");
      this.stopNode("b");
    }
    this.startOffset = Math.max(0, Math.min(t, this.duration));
  }

  toggle(): void {
    if (this.playing) this.pause();
    else void this.play();
  }

  seek(seconds: number): void {
    const t = Math.max(0, Math.min(seconds, this.duration || 0));
    if (this.mode === "media") {
      Object.values(this.media).forEach((el) => {
        if (el) el.currentTime = t;
      });
      this.startOffset = t;
      return;
    }
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.startOffset = t;
    if (wasPlaying) void this.play();
  }

  setActive(side: Side): void {
    if (!this.has(side)) return;
    if (this.mode === "media" && this.playing && side !== this.active) {
      const from = this.media[this.active];
      const to = this.media[side];
      if (from && to && Math.abs(from.currentTime - to.currentTime) > 0.04) to.currentTime = from.currentTime;
    }
    this.active = side;
    this.applyGains(false);
  }

  /** Static per-side gains (linear), e.g. for loudness-matched comparison. */
  setLevels(a: number, b: number): void {
    this.levels = { a, b };
    this.applyGains(false);
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.applyGains(false);
  }

  /** Called from the UI's animation loop; detects the end of playback. */
  tick(): void {
    if (this.mode === "buffer" && this.playing && this.currentTime >= this.duration) {
      this.handleEnded();
    }
  }

  dispose(): void {
    this.pause();
    this.unload("a");
    this.unload("b");
    void this.ctx?.close();
    this.ctx = null;
    this.gains = {};
  }

  private handleEnded(): void {
    this.pause();
    this.startOffset = 0;
    if (this.mode === "media") Object.values(this.media).forEach((el) => el && (el.currentTime = 0));
    this.onEnded?.();
  }

  private stopNode(side: Side): void {
    const n = this.nodes[side];
    if (n) {
      try {
        n.stop();
      } catch {
        /* already stopped */
      }
      n.disconnect();
      delete this.nodes[side];
    }
  }

  private applyGains(immediate: boolean): void {
    for (const side of ["a", "b"] as Side[]) {
      const target = side === this.active ? this.volume * this.levels[side] : 0;
      if (this.mode === "media") {
        const el = this.media[side];
        if (el) el.volume = Math.max(0, Math.min(1, target));
        continue;
      }
      const g = this.gains[side];
      if (!g || !this.ctx) continue;
      const now = this.ctx.currentTime;
      g.gain.cancelScheduledValues(now);
      if (immediate) g.gain.setValueAtTime(target, now);
      else g.gain.setTargetAtTime(target, now, FADE);
    }
  }
}
