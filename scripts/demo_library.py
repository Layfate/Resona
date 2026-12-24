"""Build the demo library used for the README screenshots.

Synthesises a few recordings, damages them the way real ones are damaged (tape
hiss, clipping, a codec low-pass), and runs the real worker on them. Nothing in
the screenshots is made up: every waveform, measurement and spectrum is output
of ``resona_worker``.

    worker/.venv/Scripts/python scripts/demo_library.py <output folder> <models folder>
"""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, ellip, sosfilt, sosfiltfilt

SR = 44100
WORKER = Path(__file__).resolve().parents[1] / "worker"
rng = np.random.default_rng(11)


def note(freq: float, seconds: float, decay: float, bright: float) -> np.ndarray:
    t = np.arange(int(seconds * SR)) / SR
    x = np.zeros_like(t)
    for h in range(1, 24):
        if freq * h > 19000:
            break
        x += np.sin(2 * np.pi * freq * h * t + rng.uniform(0, 6.28)) * h**-bright * np.exp(-t * decay * (1 + 0.25 * h))
    return x * np.minimum(1, t / 0.004) * np.minimum(1, (seconds - t) / 0.02)


def add(mix: np.ndarray, at: float, x: np.ndarray, gain: float, pan: float = 0.0) -> None:
    a = int(at * SR)
    x = x[: max(0, mix.shape[1] - a)] * gain
    mix[0, a : a + x.size] += x * np.sqrt((1 - pan) / 2)
    mix[1, a : a + x.size] += x * np.sqrt((1 + pan) / 2)


def band(sections: list[tuple[float, bool, bool]], bpm: float, chords: list[list[int]]) -> np.ndarray:
    """A small arrangement. Each section is four bars: (level, drums, lead)."""
    beat = 60 / bpm
    mix = np.zeros((2, int((len(sections) * 16 * beat + 2.5) * SR)))
    scale = [0, 3, 5, 7, 10, 12, 15]
    hat_sos = butter(4, 7000, "high", fs=SR, output="sos")
    for s, (level, drums, lead) in enumerate(sections):
        for bar in range(4):
            t0 = (s * 16 + bar * 4) * beat
            chord = chords[bar % len(chords)]
            for i in range(8):  # arpeggiated guitar
                f = 220 * 2 ** (chord[i % len(chord)] / 12)
                accent = rng.uniform(0.7, 1.0) * (1.2 if i % 4 == 0 else 1)
                add(mix, t0 + i * beat / 2, note(f, 1.6, 2.2, 1.15), 0.16 * level * accent, -0.35)
            for i in (0, 1.5, 2.5):
                add(mix, t0 + i * beat, note(55 * 2 ** (chord[0] / 12), 0.9, 2.5, 1.7), 0.38 * level)
            if drums:
                for i in range(4):
                    t = np.arange(int(0.25 * SR)) / SR
                    if i % 2 == 0:
                        kick = np.sin(2 * np.pi * (48 * t + 9 * (1 - np.exp(-t * 30)))) * np.exp(-t * 14)
                        add(mix, t0 + i * beat, kick, 0.95 * level)
                    else:
                        add(mix, t0 + i * beat, rng.standard_normal(t.size) * np.exp(-t * 22), 0.34 * level, 0.1)
                    for k in (0, 0.5):
                        hat = sosfilt(hat_sos, rng.standard_normal(t.size)) * np.exp(-t * 55)
                        add(mix, t0 + (i + k) * beat, hat, 0.22 * level, 0.4)
            if lead:
                at = 0.0
                while at < 3.9:
                    dur = float(rng.choice([0.5, 1.0, 1.0, 1.5]))
                    if rng.random() > 0.2:
                        f = 440 * 2 ** (int(rng.choice(scale)) / 12)
                        add(mix, t0 + at * beat, note(f, dur * beat + 0.3, 1.3, 0.95), 0.2 * level, 0.25)
                    at += dur
    return mix / np.max(np.abs(mix))


def speech(seconds: float) -> np.ndarray:
    """Speech-like syllables with pauses: a buzzing source through moving formants."""
    x = np.zeros(int(seconds * SR))
    at = 0.4
    while at < seconds - 1:
        for _ in range(int(rng.integers(4, 11))):
            dur = rng.uniform(0.11, 0.26)
            n = int(dur * SR)
            f0 = rng.uniform(105, 150) * np.linspace(1.06, 0.94, n)
            src = np.sign(np.sin(2 * np.pi * np.cumsum(f0) / SR)) * 0.4 + rng.standard_normal(n) * 0.05
            y = np.zeros(n)
            for lo, hi in ((300, 800), (900, 2300), (2400, 3300)):
                c = rng.uniform(lo, hi)
                y += sosfilt(butter(2, [c * 0.88, c * 1.12], "band", fs=SR, output="sos"), src)
            a = int(at * SR)
            x[a : a + n] += (y * np.hanning(n) * rng.uniform(0.5, 1.0))[: x.size - a]
            at += dur * 0.9
            if at > seconds - 1:
                break
        at += rng.uniform(0.35, 1.1)
    return (x / np.max(np.abs(x)))[None, :]


def low_pass(x: np.ndarray, hz: float) -> np.ndarray:
    return sosfiltfilt(ellip(8, 0.1, 80, hz, fs=SR, output="sos"), x, axis=-1)


def hiss(x: np.ndarray, db: float) -> np.ndarray:
    return x + rng.standard_normal(x.shape) * 10 ** (db / 20)


def run(models: str, *args: str, stdin: str | None = None) -> dict:
    cmd = [sys.executable, "-m", "resona_worker", "--models-dir", models, *args]
    p = subprocess.run(cmd, input=stdin, capture_output=True, text=True, encoding="utf-8", cwd=WORKER)
    last = json.loads(p.stdout.strip().splitlines()[-1])
    if last["type"] != "result":
        raise SystemExit(f"{args[0]} failed: {last}")
    return last["data"]


def main(out: Path, models: str) -> None:
    out.mkdir(parents=True, exist_ok=True)
    am, major = [[0, 7, 12, 15], [-4, 3, 8, 12], [-9, -2, 3, 7], [-2, 5, 10, 14]], [[0, 4, 7, 12], [-3, 4, 9, 12], [5, 9, 12, 17], [-5, 2, 7, 11]]
    song = band([(0.3, False, False), (0.4, False, True), (0.95, True, False), (1.0, True, True), (0.45, False, True), (1.0, True, True)], 96, am)
    rehearsal = band([(0.5, True, False), (0.8, True, True), (0.9, True, True)], 118, major)
    tape = band([(0.6, False, True), (0.7, False, True)], 74, major)
    items = [
        # file, audio, subtype, preset, state in the batch screenshot
        ("Garage demo 1994.wav", np.clip(low_pass(hiss(song, -46), 13000) * 1.3, -0.89, 0.89) * 0.5, "PCM_16", "restoration", "done"),
        ("Rehearsal take 3.mp3", low_pass(rehearsal, 15800) * 0.8, None, "music", "done"),
        ("Interview, kitchen.wav", hiss(speech(48) * 0.7, -51), "PCM_16", "vocals", "running"),
        ("Cassette side A.flac", low_pass(hiss(tape * 0.7, -44), 12500), "PCM_24", "restoration", "queued"),
        ("Voice memo.wav", hiss(speech(21) * 0.6, -53), "PCM_16", "vocals", "idle"),
    ]
    library = []
    for name, audio, subtype, preset, state in items:
        path = out / name
        sf.write(path, audio.T.astype(np.float32), SR, **({"subtype": subtype} if subtype else {}))
        entry = {"file": name, "preset": preset, "state": state, "analysis": run(models, "analyze", str(path)), "result": None, "spectrogram": None}
        if state == "done":
            target = out / f"{path.stem}_resona.flac"
            job = {"input": str(path), "output": str(target), "format": "flac", "preset": preset}
            entry["result"] = run(models, "process", "--job", "-", stdin=json.dumps(job)) | {"output": f"/__demo/{target.name}"}
            entry["spectrogram"] = run(models, "spectrogram", str(path), str(target))
        entry["analysis"]["info"]["path"] = f"/__demo/{name}"
        library.append(entry)
        a, r = entry["analysis"], entry["result"]
        print(name, {k: a[k] for k in ("hints", "loudnessLufs", "noiseFloorDb")}, round(a["bandwidth"]["cutoffHz"]), r and r["details"])
    (out / "library.json").write_text(json.dumps(library), encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(), str(Path(sys.argv[2]).resolve()))
