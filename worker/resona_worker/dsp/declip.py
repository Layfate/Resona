"""Clipping detection and reconstruction.

Clipped regions are re-synthesised by least-squares autoregressive (AR)
interpolation (Janssen et al., 1986): an AR model is fitted to the clean
samples around a clipped run and the missing samples are chosen to minimise
the model's prediction error. The result is then projected onto the
"consistent" set – a reconstructed sample must lie beyond the clipping level
with the same polarity as the clipped original – and the procedure is iterated.

This genuinely restores the waveform peaks (it does not just soften them), but
like every declipper it can only *estimate* what was lost. Very heavy clipping
(long runs, >~2 ms) is reconstructed less accurately.
"""

from __future__ import annotations

import warnings
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
from scipy.linalg import LinAlgError, LinAlgWarning, solve

from ..buffers import allocate

BLOCK = 1 << 18  # samples examined together (~6 s); each block finds its own clip levels
FLAT = 1e-4  # neighbouring samples this close (relative to their level) count as equal
SHAPE_AT = 0.85  # peaks are measured above this fraction of the level
SHAPE_LIMIT = 0.85  # peaks reaching less than this share of their expected height are flattened
SOFT_REPAIR = 0.5  # softened peaks below this shape are rebuilt ...
SOFT_TOP = 0.95  # ... from the samples above this fraction of their top
FLAT_SHARE = 0.08  # a rounded peak is level within FLAT for ~0.03 of its width
SHAPE_LEVEL_TOPS = 0.97  # looser: level tops are already strong evidence on their own


@dataclass
class ClipStats:
    clipped_fraction: float  # fraction of samples flagged as clipped
    runs: int
    level_pos: float
    level_neg: float
    longest_run: int
    peak_shape: float | None = None  # typical peak height / height its slopes predict (natural: ~1)

    @property
    def is_clipped(self) -> bool:
        return self.clipped_fraction > 1e-5 and self.runs >= 10

    @property
    def is_softened(self) -> bool:
        """Peaks are flattened but the tops are no longer level: clipped, then encoded or processed again."""
        return not self.is_clipped and self.peak_shape is not None and self.peak_shape < SHAPE_LIMIT

    def to_dict(self) -> dict:
        return {
            "clippedFraction": self.clipped_fraction,
            "runs": self.runs,
            "levelPos": self.level_pos,
            "levelNeg": self.level_neg,
            "longestRun": self.longest_run,
            "isClipped": self.is_clipped,
            "isSoftened": self.is_softened,
            "peakShape": self.peak_shape,
        }


MAX_RISE = 2.0  # rebuilt peaks may rise this much more than their slopes predict


def _runs(mask: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Start/end (exclusive) indices of True runs."""
    if not mask.any():
        return np.zeros(0, dtype=np.int64), np.zeros(0, dtype=np.int64)
    d = np.diff(mask.view(np.int8), prepend=np.int8(0), append=np.int8(0))  # stays int8: 1 byte per sample
    return np.flatnonzero(d == 1), np.flatnonzero(d == -1)


def peak_shapes(y: np.ndarray, level: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Start, end and shape of each positive peak near ``level``.

    The shape is the height of the peak relative to the height its slopes predict.

    A peak that crosses a threshold with slope ``s`` and stays above it for ``w`` samples
    rises about ``s * w / 4`` beyond it if it is rounded. Clipping cuts the top off but keeps
    the slopes and the width, and that survives added noise and lossy encoding, which
    destroy the exactly level samples other detectors look for.
    """
    threshold = SHAPE_AT * level
    start, end = _runs(y >= threshold)
    keep = (end - start >= 4) & (end - start <= 200) & (start >= 2) & (end + 1 < y.size)
    start, end = start[keep], end[keep]
    if start.size == 0:
        return start, end, np.zeros(0)
    top = np.maximum.reduceat(y, np.stack([start, end], axis=1).ravel())[::2]
    rise, fall = (y[start] - y[start - 2]) / 2, (y[end - 1] - y[end + 1]) / 2
    expected = (rise + fall) / 2 * (end - start) / 4
    ok = (rise > 0) & (fall > 0)
    return start[ok], end[ok], (top[ok] - threshold) / expected[ok]


def _widths(y: np.ndarray, start: np.ndarray, end: np.ndarray) -> np.ndarray:
    """Width at ``SHAPE_AT`` of the peaks that contain the given runs."""
    out = np.empty(start.size)
    for i, (s, e) in enumerate(zip(start, end, strict=True)):
        below = y[max(0, s - 2000):e + 2000] < SHAPE_AT * y[s]
        mid = s - max(0, s - 2000)
        left, right = np.flatnonzero(below[:mid]), np.flatnonzero(below[mid:])
        out[i] = (right[0] if right.size else below.size - mid) + mid - (left[-1] + 1 if left.size else 0)
    return out


def _flat_tops(y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Start/end of the clipped runs among the positive peaks of one block.

    Clipping leaves many runs of equal samples at the *same* level. The level is found from
    the runs themselves, so neither a quieter passage nor one louder sample hides it.
    """
    none = np.zeros(0, dtype=np.int64)
    peak = float(y.max()) if y.size else 0.0
    if peak <= 1e-4:
        return none, none
    level = np.maximum(y[:-1], y[1:])
    s, e = _runs((np.abs(np.diff(y)) <= FLAT * level) & (level > 0.1 * peak))
    e = e + 1  # n equal neighbours are n + 1 samples
    before, after = y[np.maximum(s - 1, 0)], y[np.minimum(e, y.size - 1)]
    tops = (before <= y[s]) & (after <= y[e - 1])
    s, e = s[tops], e[tops]
    if s.size == 0:
        return none, none
    bins = np.round(np.log(y[s]) / 1e-3).astype(np.int64)  # 0.1 % wide
    values, inverse, counts = np.unique(bins, return_inverse=True, return_counts=True)
    near = np.array([counts[np.abs(values - v) <= 1].sum() for v in values])
    around = np.array([counts[np.abs(values - v) <= 50].sum() for v in values])
    crowded = (near >= 3) & (near >= 8 * (around - near) / 98 * 3)
    keep = np.zeros(s.size, dtype=bool)
    for i in np.flatnonzero(crowded):
        members = inverse == i
        level = y[s[members]]
        shapes = peak_shapes(y, float(level[0]))[2]
        length = (e - s)[members]
        # Rounded peaks look level too if they are wide enough (bass); a clipped top is
        # longer than its peak's width explains.
        unnatural = np.median(length / _widths(y, s[members], e[members])) > FLAT_SHARE
        # Limited music also returns to one level again and again, but with rounded peaks.
        flattened = shapes.size > 0 and np.median(shapes) < SHAPE_LEVEL_TOPS
        long_runs = np.mean(length >= 3) >= 0.25
        # Short runs count only if different peaks share the exact value; in a loop, one chance
        # pair of equal samples comes back every time with the same samples before it.
        lead = np.round(y[np.maximum(s[members] - 1, 0)] / level, 3)
        same_value = np.mean(level == np.median(level)) >= 0.8 and np.unique(lead).size >= 5
        if (long_runs and (flattened or unnatural)) or (same_value and unnatural):
            keep |= members
    return s[keep], e[keep]


Runs = tuple[np.ndarray, np.ndarray]


def _joined(parts: list[Runs]) -> Runs:
    """Sorted runs; ones that touch (a run cut in two by a block boundary) become one."""
    if not parts:
        return np.zeros(0, dtype=np.int64), np.zeros(0, dtype=np.int64)
    s, e = np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts])
    order = np.argsort(s, kind="stable")
    s, e = s[order], e[order]
    first = np.ones(s.size, dtype=bool)
    first[1:] = s[1:] > e[:-1]
    return s[first], e[np.append(first[1:], True)] if s.size else e


def clipped_runs(x: np.ndarray) -> Runs:
    """Start/end of the runs of one channel that were cut off by clipping."""
    parts = []
    for a in range(0, x.size, BLOCK):
        part = np.asarray(x[a:a + BLOCK])
        parts += [(s + a, e + a) for s, e in (_flat_tops(part), _flat_tops(-part))]
    return _joined(parts)


def _loud_peaks(x: np.ndarray):
    """Yield ``(offset, signal, start, end, shape)`` of the loudest peaks, ~1.5 s at a time."""
    step = BLOCK // 4
    for a in range(0, x.size, step):
        part = np.asarray(x[a:a + step])
        for y in (part, -part):
            level = float(np.percentile(y, 99.95))
            if level > 0.05:
                yield (a, y, *peak_shapes(y, level))


def softened_runs(x: np.ndarray) -> Runs:
    """Tops of flattened peaks whose clipping was blurred by later encoding."""
    parts = []
    for a, y, start, end, shape in _loud_peaks(x):
        found = []
        for s, e in zip(start[shape < SOFT_REPAIR], end[shape < SOFT_REPAIR], strict=True):
            i, j = np.flatnonzero(y[s:e] >= SOFT_TOP * y[s:e].max())[[0, -1]]
            found.append((a + s + i, a + s + j + 1))
        if found:
            parts.append(tuple(np.array(found, dtype=np.int64).T))
    return _joined(parts)


def detect(audio: np.ndarray) -> ClipStats:
    total = runs = longest = 0
    pos, neg = 0.0, 0.0
    shapes = []
    for ch in audio:
        s, e = clipped_runs(ch)
        total += int((e - s).sum())
        runs += len(s)
        if len(s):
            longest = max(longest, int((e - s).max()))
            pos, neg = max(pos, float(ch[s].max())), min(neg, float(ch[s].min()))
        shapes += [shape for *_, shape in _loud_peaks(ch)]
    measured = np.concatenate(shapes) if shapes else np.zeros(0)
    shape = float(np.median(measured)) if measured.size >= 100 else None
    return ClipStats(total / max(audio.size, 1), runs, pos, neg, longest, shape)


def _ar_coeffs(seg: np.ndarray, order: int) -> np.ndarray | None:
    """Least-squares (covariance method) AR fit; returns [1, a1..ap]."""
    if seg.size <= 2 * order:
        return None
    X = np.lib.stride_tricks.sliding_window_view(seg, order + 1)[:, ::-1]  # [x_t, x_{t-1}, ...]
    y = X[:, 0]
    A = X[:, 1:]
    try:
        coef, *_ = np.linalg.lstsq(A, -y, rcond=None)
    except LinAlgError:
        return None
    return np.concatenate(([1.0], coef))


def _interpolate(win: np.ndarray, unknown: np.ndarray, a: np.ndarray) -> np.ndarray | None:
    """Solve for ``win[unknown]`` minimising the AR prediction error.

    Only the prediction-error rows that touch an unknown sample matter, so the
    problem is cropped to ``[first_unknown - p, last_unknown + p]``.
    """
    p = len(a) - 1
    idx_u = np.flatnonzero(unknown)
    if idx_u.size == 0:
        return np.zeros(0)
    lo = max(0, int(idx_u[0]) - p)
    hi = min(len(win), int(idx_u[-1]) + p + 1)
    w = win[lo:hi]
    u = unknown[lo:hi]
    m = len(w)
    rows = m - p
    if rows <= 0:
        return None
    E = np.zeros((rows, m))
    r = np.arange(rows)
    for k in range(p + 1):
        E[r, r + p - k] = a[k]
    Eu = E[:, u]
    Ek = E[:, ~u]
    rhs = -Eu.T @ (Ek @ w[~u])
    lhs = Eu.T @ Eu
    # Tiny ridge term only; stronger regularisation measurably biases the estimate.
    lhs += np.eye(lhs.shape[0]) * (1e-12 * (np.trace(lhs) / lhs.shape[0] + 1.0))
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", LinAlgWarning)
            return solve(lhs, rhs, assume_a="pos")
    except (LinAlgError, ValueError):
        return None


def _limit_peaks(y: np.ndarray, x: np.ndarray, starts: np.ndarray, ends: np.ndarray) -> None:
    """Scale back rebuilt peaks that rise much further than their slopes suggest, in place.

    A rounded peak that is entered and left with slope ``s`` and is ``w`` samples wide rises
    about ``s * w / 4``. The AR estimate can overshoot that several times on noisy material.
    """
    for s, e in zip(starts, ends, strict=True):
        if s < 2 or e + 2 > x.size:
            continue
        sign = 1.0 if x[s] > 0 else -1.0
        excess = sign * (y[s:e] - x[s:e])
        rise = max(sign * float(x[s] - x[s - 2]), 0.0) / 2 + max(sign * float(x[e - 1] - x[e + 1]), 0.0) / 2
        limit = MAX_RISE * rise / 2 * (e - s + 1) / 4
        top = float(excess.max())
        if top > limit:
            y[s:e] = x[s:e] + sign * excess * (limit / top)


def declip_channel(x: np.ndarray, order: int = 32, iterations: int = 4, max_run: int = 600,
                   max_overshoot: float = 3.0, runs: Runs | None = None,
                   on_progress: Callable[[float], None] | None = None) -> tuple[np.ndarray, int]:
    """Repair clipped runs in one channel; returns (audio, repaired sample count).

    ``max_overshoot`` bounds a plausible estimate to that multiple of the clip
    level (3.0 ≈ +9.5 dB). Near-unstable AR models occasionally interpolate a
    run into a spike far beyond any real peak; such an estimate is discarded
    and the last consistent one (or the clipped original) is kept.
    """
    starts, ends = clipped_runs(x) if runs is None else runs
    if len(starts) == 0:
        return x, 0
    y = allocate(x.shape)
    y[:] = x
    # Group runs separated by less than 2*order samples into one joint problem.
    groups: list[tuple[int, int]] = []
    gs, ge = int(starts[0]), int(ends[0])
    for s, e in zip(starts[1:], ends[1:], strict=False):
        if s - ge < 2 * order:
            ge = int(e)
        else:
            groups.append((gs, ge))
            gs, ge = int(s), int(e)
    groups.append((gs, ge))
    repaired = 0
    n = len(x)
    for gi, (s, e) in enumerate(groups):
        if on_progress and gi % 200 == 0:
            on_progress(gi / len(groups))
        span = e - s
        if span > max_run:
            continue  # too long to estimate reliably; leave untouched
        ctx = max(4 * order, min(2 * span, 1024))
        a0, b0 = max(0, s - ctx), min(n, e + ctx)
        win = y[a0:b0].astype(np.float64)
        orig = np.asarray(x[a0:b0])
        unknown = np.zeros(b0 - a0, dtype=bool)
        for i in range(np.searchsorted(ends, a0, side="right"), np.searchsorted(starts, b0)):
            unknown[max(starts[i] - a0, 0):ends[i] - a0] = True
        if unknown.all():
            continue
        # AR model from the clean context on either side (Janssen initial estimate).
        parts = [seg for seg in (win[: s - a0], win[e - a0:]) if seg.size > 2 * order + 8]
        coefs = [c for c in (_ar_coeffs(seg, order) for seg in parts) if c is not None]
        if not coefs:
            continue
        a = np.mean(coefs, axis=0)
        # Each run is held to its own clip level: a repaired sample may only move outwards.
        bound = max_overshoot * float(np.max(np.abs(orig[unknown])))
        free = unknown.copy()
        ok = False
        for it in range(iterations):
            est = _interpolate(win, free, a)
            if est is None or not np.all(np.isfinite(est)) or np.max(np.abs(est)) > bound:
                break
            win[free] = est
            ok = True
            # Active-set consistency: samples that came out inside the clip range
            # are pinned to the clip level and removed from the free set.
            viol = free & (((orig > 0) & (win < orig)) | ((orig < 0) & (win > orig)))
            if not viol.any():
                break
            win[viol] = orig[viol]
            free &= ~viol
            if not free.any():
                break
            if it == 0:
                # Refine the AR model on the whole window including the estimate.
                refined = _ar_coeffs(win, order)
                if refined is not None:
                    a = refined
        if ok:
            y[a0:b0][unknown] = np.clip(win[unknown], -bound, bound)
            repaired += int(unknown.sum())
    _limit_peaks(y, x, starts, ends)
    if on_progress:
        on_progress(1.0)
    return y, repaired


def declip(audio: np.ndarray, on_progress: Callable[[float], None] | None = None,
           softened: bool = False, region: tuple[int, int] | None = None) -> tuple[np.ndarray, int]:
    """Repair every channel.

    ``softened`` targets clipping that was blurred by lossy encoding. ``region`` limits the
    repair to a range of samples (used for previews); the rest is returned unchanged.
    """
    out = allocate(audio.shape)
    total = 0
    c = audio.shape[0]
    for i in range(c):
        cb = (lambda f, i=i: on_progress((i + f) / c)) if on_progress else None
        s, e = softened_runs(audio[i]) if softened else clipped_runs(audio[i])
        if region is not None:
            inside = (e > region[0]) & (s < region[1])
            s, e = s[inside], e[inside]
        out[i], r = declip_channel(audio[i], runs=(s, e), on_progress=cb)
        total += r
    return out, total
