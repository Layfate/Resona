"""Compact spectrograms of one or two files on a shared time and frequency axis."""

from __future__ import annotations

import base64

import numpy as np

from . import audio_io

N_FFT = 4096
FRAMES_PER_COLUMN = 4
FLOOR_DB, TOP_DB = -120.0, 0.0


def compute(audio: np.ndarray, sr: int, columns: int, rows: int, max_hz: float) -> np.ndarray:
    """``uint8 [rows, columns]``: 0 = ``FLOOR_DB`` … 255 = ``TOP_DB``; row 0 is the lowest frequency.

    Every column averages a few evenly spaced windows of its time span, so the cost does
    not grow with the length of the file.
    """
    n = audio.shape[1]
    window = np.hanning(N_FFT).astype(np.float32)
    scale = 2.0 / window.sum()
    starts = np.linspace(0, max(n - N_FFT, 0), columns * FRAMES_PER_COLUMN).astype(np.int64)
    freqs = np.fft.rfftfreq(N_FFT, 1 / sr)
    edges = np.searchsorted(freqs, np.linspace(0, max_hz, rows + 1))
    out = np.zeros((rows, columns), dtype=np.float64)
    for c in range(columns):
        power = np.zeros(freqs.size)
        for a in starts[c * FRAMES_PER_COLUMN:(c + 1) * FRAMES_PER_COLUMN]:
            seg = audio[:, a:a + N_FFT]
            if seg.shape[1] < N_FFT:
                seg = np.pad(seg, ((0, 0), (0, N_FFT - seg.shape[1])))
            power += np.mean(np.abs(np.fft.rfft(seg * window, axis=1) * scale) ** 2, axis=0)
        for r in range(rows):
            lo, hi = edges[r], max(edges[r + 1], edges[r] + 1)
            if lo < freqs.size:
                out[r, c] = power[lo:hi].mean() / FRAMES_PER_COLUMN
    db = 10 * np.log10(out + 1e-20)
    return np.round((np.clip(db, FLOOR_DB, TOP_DB) - FLOOR_DB) / (TOP_DB - FLOOR_DB) * 255).astype(np.uint8)


def run(paths: list[str], ffmpeg: str | None, columns: int = 640, rows: int = 180) -> dict:
    max_hz = max(audio_io.probe(p, ffmpeg).sample_rate for p in paths) / 2
    images = []
    duration = 0.0
    for path in paths:
        audio, sr, info = audio_io.load_audio(path, ffmpeg)
        duration = max(duration, info.duration)
        images.append(base64.b64encode(compute(audio, sr, columns, rows, max_hz).tobytes()).decode("ascii"))
        del audio
    return {"columns": columns, "rows": rows, "maxHz": max_hz, "duration": duration,
            "floorDb": FLOOR_DB, "topDb": TOP_DB, "images": images}
