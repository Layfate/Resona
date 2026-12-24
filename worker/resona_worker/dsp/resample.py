"""High-quality rational resampling with exact output length."""

from __future__ import annotations

from fractions import Fraction

import numpy as np
from scipy.signal import resample_poly

from ..buffers import allocate

BLOCK = 1 << 22  # input samples resampled at a time


def expected_length(n_in: int, sr_in: int, sr_out: int) -> int:
    return int(round(n_in * sr_out / sr_in))


def resample(audio: np.ndarray, sr_in: int, sr_out: int) -> np.ndarray:
    """Resample ``[C, N]`` audio; output length is exactly ``round(N * sr_out / sr_in)``.

    Uses a polyphase FIR with a Kaiser(β=8.6) window, which gives >90 dB stop-band
    attenuation – far better than the SciPy default (β=5).
    """
    if sr_in == sr_out:
        return audio.astype(np.float32, copy=False)
    frac = Fraction(sr_out, sr_in).limit_denominator(1000)
    up, down = frac.numerator, frac.denominator
    n, n_out = audio.shape[-1], expected_length(audio.shape[-1], sr_in, sr_out)
    window = ("kaiser", 8.6)
    step = down * max(1, BLOCK // down)
    if n <= step:
        return fix_length(resample_poly(audio, up, down, axis=-1, window=window).astype(np.float32), n_out)
    # Blocks start on multiples of ``down``, where input and output samples coincide, and
    # overlap by more than the filter's reach (10 * max(up, down) / up input samples).
    pad = down * (12 * max(up, down) // (up * down) + 2)
    out = allocate(audio.shape[:-1] + (n_out,))
    for a in range(0, n, step):
        lo, hi = max(0, a - pad), min(n, a + step + pad)
        part = resample_poly(audio[..., lo:hi], up, down, axis=-1, window=window)
        start, skip = a // down * up, (a - lo) // down * up
        m = min(n_out - start, step // down * up, part.shape[-1] - skip)
        if m > 0:
            out[..., start:start + m] = part[..., skip:skip + m]
    return out


def fix_length(audio: np.ndarray, n: int) -> np.ndarray:
    cur = audio.shape[-1]
    if cur == n:
        return audio
    if cur > n:
        return audio[..., :n]
    pad = [(0, 0)] * (audio.ndim - 1) + [(0, n - cur)]
    return np.pad(audio, pad)
