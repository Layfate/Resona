import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ABPlayer, mustStream } from "./player";

const MB = 1024 * 1024;

/** Durations reported by the fake web view, by URL. A missing URL fails to stream. */
let durations: Record<string, number>;
const fetched = vi.fn();

class FakeAudio extends EventTarget {
  preload = "";
  volume = 1;
  currentTime = 0;
  duration = NaN;
  set src(url: string) {
    queueMicrotask(() => {
      if (url in durations) this.duration = durations[url];
      this.dispatchEvent(new Event(url in durations ? "loadedmetadata" : "error"));
    });
  }
  pause() {}
  load() {}
  removeAttribute() {}
}

class FakeContext {
  currentTime = 0;
  destination = {};
  createGain() {
    const gain = { value: 0, cancelScheduledValues() {}, setValueAtTime() {}, setTargetAtTime() {} };
    return { gain, connect() {} };
  }
  decodeAudioData = async () => ({ duration: 60 });
  close = async () => {};
}

beforeEach(() => {
  durations = {};
  fetched.mockReset().mockImplementation(async () => new Response(new Uint8Array(4)));
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => vi.unstubAllGlobals());

describe("mustStream", () => {
  it("streams files that are long or large, even if the other value is unknown", () => {
    expect(mustStream(103 * 60, 0)).toBe(true);
    expect(mustStream(undefined, 1200 * MB)).toBe(true);
    expect(mustStream(10 * 60, 400 * MB)).toBe(true); // short but hi-res
    expect(mustStream(4 * 60, 40 * MB)).toBe(false);
    expect(mustStream(undefined, 40 * MB)).toBe(false);
  });
});

describe("ABPlayer.load", () => {
  it("never reads a long file into memory when its duration was not known up front (#1)", async () => {
    durations = { "long.wav": 103 * 60 };
    const p = new ABPlayer();
    await p.load("a", { url: "long.wav", bytes: 1200 * MB });
    expect(fetched).not.toHaveBeenCalled();
    expect(p.has("a")).toBe(true);
    expect(p.duration).toBe(103 * 60);
  });

  it("streams a small but long compressed file", async () => {
    durations = { "talk.mp3": 2 * 3600 };
    const p = new ABPlayer();
    await p.load("a", { url: "talk.mp3", bytes: 60 * MB });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("decodes short files, also when the web view cannot stream them", async () => {
    durations = { "song.wav": 60 };
    const p = new ABPlayer();
    await p.load("a", { url: "song.wav", bytes: 10 * MB });
    await p.load("b", { url: "unstreamable.flac", bytes: 10 * MB });
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(p.has("a") && p.has("b")).toBe(true);
  });

  it("reports an error instead of loading a large file that cannot be streamed", async () => {
    const p = new ABPlayer();
    await expect(p.load("a", { url: "huge.wav", bytes: 1200 * MB })).rejects.toThrow("too large");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("moves both sides to streaming when only the enhanced file is large", async () => {
    durations = { "a.wav": 1200, "b.wav": 1200 };
    const p = new ABPlayer();
    await p.load("a", { url: "a.wav", bytes: 50 * MB });
    await p.load("b", { url: "b.wav", bytes: 500 * MB });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(p.has("a") && p.has("b")).toBe(true);
  });

  it("drops a load that finishes after the player was disposed", async () => {
    durations = { "song.wav": 60 };
    const p = new ABPlayer();
    const loading = p.load("a", { url: "song.wav", bytes: MB });
    p.dispose();
    await loading;
    expect(p.has("a")).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
  });
});
