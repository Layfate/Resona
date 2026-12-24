"""Spleeter (2 stems): separate the vocals of a mix, on ONNX Runtime and NumPy.

Hennequin et al., "Spleeter: a fast and efficient music source separation tool with
pre-trained models" (JOSS, 2020). Two U-Nets estimate the magnitude of the vocals and of
the accompaniment from the lowest 1024 bins (11 kHz); their ratio is a soft mask that is
applied to the mix. Above 11 kHz the average of the mask is used, which is Spleeter's own
"average" extension.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

from ..devices import resolve_onnx
from ..dsp.chunking import process_chunked

SR = 44100
N_FFT = 4096
HOP = 1024
BINS = 1024
FRAMES = 512  # the networks work on blocks of this many frames (11.9 s)
FILES = ("vocals.fp16.onnx", "accompaniment.fp16.onnx")

_WINDOW = (0.5 - 0.5 * np.cos(2.0 * np.pi * np.arange(N_FFT) / N_FFT)).astype(np.float32)
_NORM = float(np.sum(_WINDOW ** 2) / HOP)  # constant because the hop is a quarter of the window


def _stft(x: np.ndarray) -> np.ndarray:
    """``[C, N] -> [C, T, F]``; padding makes every sample lie under four windows."""
    left = N_FFT - HOP
    right = left + (-(x.shape[1] + 2 * left)) % HOP
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(x, ((0, 0), (left, right))), N_FFT, axis=-1)[:, ::HOP]
    return np.fft.rfft(frames * _WINDOW, axis=-1).astype(np.complex64)


def _istft(spec: np.ndarray, n: int) -> np.ndarray:
    frames = np.fft.irfft(spec, n=N_FFT, axis=-1).astype(np.float32) * _WINDOW
    out = np.zeros((spec.shape[0], (spec.shape[1] - 1) * HOP + N_FFT), dtype=np.float32)
    for t in range(spec.shape[1]):
        out[:, t * HOP:t * HOP + N_FFT] += frames[:, t]
    left = N_FFT - HOP
    return out[:, left:left + n] / _NORM


class Spleeter:
    def __init__(self, model_dir: str | Path, device: str = "auto", threads: int = 0):
        import onnxruntime as ort

        providers, self.device = resolve_onnx(device)  # "auto" is the CPU: 25x real time, DirectML 9x
        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        if threads > 0:
            opts.intra_op_num_threads = threads
        self._nets = [ort.InferenceSession(str(Path(model_dir) / f), sess_options=opts, providers=providers)
                      for f in FILES]

    def close(self) -> None:
        self._nets = []

    def vocal_mask(self, mag: np.ndarray) -> np.ndarray:
        """Soft mask ``[2, T, F]`` for stereo magnitudes ``[2, T, F]``."""
        t = mag.shape[1]
        blocks = -(-t // FRAMES)
        x = np.zeros((2, blocks * FRAMES, BINS), dtype=np.float32)
        x[:, :t] = mag[:, :, :BINS]
        x = x.reshape(2, blocks, FRAMES, BINS)
        vocals, rest = (np.concatenate([net.run(None, {"x": x[:, b:b + 1]})[0] for b in range(blocks)], axis=1)
                        .astype(np.float32) ** 2 for net in self._nets)
        low = ((vocals + 5e-11) / (vocals + rest + 1e-10)).reshape(2, -1, BINS)[:, :t]
        high = np.repeat(low.mean(axis=2, keepdims=True), mag.shape[2] - BINS, axis=2)
        return np.concatenate((low, high), axis=2)

    def _run(self, x: np.ndarray) -> np.ndarray:
        stereo = np.repeat(x, 2, axis=0) if x.shape[0] == 1 else x
        spec = _stft(stereo)
        out = _istft(spec * self.vocal_mask(np.abs(spec)), x.shape[1])
        return out[: x.shape[0]]

    def vocals(self, x: np.ndarray) -> np.ndarray:
        """Vocals of mono or stereo ``[C, N]`` audio at 44.1 kHz."""
        chunk = FRAMES * HOP - 2 * SR - 2 * N_FFT  # with context and padding: exactly one network block
        return process_chunked(x.astype(np.float32, copy=False), self._run, chunk=chunk, context=SR, fade=SR // 2)
