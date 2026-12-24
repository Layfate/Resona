"""Offline, look-ahead true-peak limiter with stereo-linked gain.

Because Resona processes files offline, the limiter can be non-causal: the
required gain is computed for every sample, a minimum filter "holds" the
gain reduction across ±``window`` samples and a box filter of the same length
smooths it. Any average over a span of ``window`` samples of the held curve is
<= the required gain at the centre, so the ceiling is guaranteed while the gain
curve stays smooth (no hard clipping distortion).
"""

from __future__ import annotations

import numpy as np
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from scipy.signal import resample_poly

from ..buffers import allocate

BLOCK = 1 << 20


def _peak_envelope(audio: np.ndarray, oversample: int = 4) -> np.ndarray:
    """Per-sample, channel-linked true-peak envelope."""
    n = audio.shape[-1]
    env = np.empty(n, dtype=np.float32)
    chunk = 1 << 20
    for start in range(0, n, chunk):
        stop = min(n, start + chunk)
        env[start:stop] = np.max(np.abs(audio[:, start:stop]), axis=0)
        if oversample > 1:
            a = max(0, start - 32)
            b = min(n, stop + 32)
            up = resample_poly(audio[:, a:b], oversample, 1, axis=-1)
            up_env = np.max(np.abs(up), axis=0)
            m = (b - a)
            up_env = up_env[: m * oversample].reshape(m, oversample).max(axis=1)
            np.maximum(env[start:stop], up_env[start - a:stop - a], out=env[start:stop])
    return env


def limit(audio: np.ndarray, sr: int, ceiling_db: float = -1.0, window_ms: float = 6.0,
          in_place: bool = False) -> tuple[np.ndarray, float]:
    """Return ``(limited_audio, max_gain_reduction_db)``; works in blocks, optionally in place."""
    ceiling = 10.0 ** (ceiling_db / 20.0)
    n = audio.shape[-1]
    w = max(3, int(round(window_ms * 1e-3 * sr)) | 1)
    reach = 2 * w + 64  # how far a peak influences the gain, plus the oversampling filter
    out = None
    lowest = 1.0
    before = audio[:, :0].copy()  # unlimited samples ahead of the block, needed when working in place
    for a in range(0, n, BLOCK):
        b = min(n, a + BLOCK)
        x = np.concatenate((before, audio[:, a:min(n, b + reach)]), axis=1)
        skip = before.shape[1]
        before = x[:, max(0, skip + b - a - reach):skip + b - a].copy()
        gain = _peak_envelope(x)
        if float(gain.max()) <= ceiling:
            if out is not None:
                out[:, a:b] = x[:, skip:skip + b - a]
            continue
        if out is None:
            out = audio if in_place else allocate(audio.shape)
            if not in_place:
                out[:, :a] = audio[:, :a]
        np.maximum(gain, np.float32(1e-12), out=gain)
        np.divide(np.float32(ceiling), gain, out=gain)
        np.minimum(gain, np.float32(1.0), out=gain)
        held = minimum_filter1d(gain, size=2 * w + 1, mode="nearest")
        smooth = uniform_filter1d(held, size=w, mode="nearest")
        np.minimum(smooth, gain, out=smooth)  # numerical safety; never exceed required gain
        smooth = smooth[skip:skip + b - a]
        # Inter-sample overs can survive extreme cases; final safety clamp at the ceiling.
        out[:, a:b] = np.clip(x[:, skip:skip + b - a] * smooth, -ceiling, ceiling)
        lowest = min(lowest, float(smooth.min()))
    if out is None:
        return audio, 0.0
    return out, float(-20.0 * np.log10(max(lowest, 1e-9)))
