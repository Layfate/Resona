"""Long recordings: memory must not balloon, and block-wise results must match whole-file maths."""

import tracemalloc

import numpy as np
import pytest
import soundfile as sf
from scipy.signal import lfilter

from resona_worker import analysis, audio_io
from resona_worker.dsp import dehiss, limiter, loudness

SR = 16000


def _noise(seconds: float, sr: int = SR, seed: int = 3) -> np.ndarray:
    rng = np.random.default_rng(seed)
    x = rng.standard_normal((2, int(seconds * sr)), dtype=np.float32) * 0.2
    return x * np.linspace(0.05, 1.0, x.shape[1], dtype=np.float32)


def _extra_memory(fn, *args) -> int:
    """Peak bytes allocated while running ``fn``, not counting its arguments."""
    tracemalloc.start()
    try:
        fn(*args)
        return tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()


def test_block_energies_match_whole_file_filtering():
    x = _noise(9.7)
    b1, a1, b2, a2 = loudness.k_weighting(SR)
    block, step = int(0.4 * SR), int(0.1 * SR)
    y = lfilter(b2, a2, lfilter(b1, a1, x.astype(np.float64), axis=1), axis=1) ** 2
    expected = [y[:, a:a + block].mean(axis=1).sum() for a in range(0, x.shape[1] - block + 1, step)]
    for chunk in (997, step, 1 << 20):
        np.testing.assert_allclose(loudness.block_energies(x, SR, chunk=chunk), expected, rtol=1e-9)


@pytest.mark.parametrize("fn", [analysis.analyze, loudness.integrated_loudness])
def test_analysis_memory_stays_below_the_audio_itself(fn):
    short, long = _noise(120), _noise(480)
    grown = _extra_memory(fn, long, SR) - _extra_memory(fn, short, SR)
    assert grown < 0.6 * (long.nbytes - short.nbytes)


def test_noise_profile_keeps_one_spectrogram():
    short, long = _noise(120), _noise(480)
    grown = _extra_memory(dehiss.estimate_noise_profile, long, SR) - _extra_memory(dehiss.estimate_noise_profile, short, SR)
    assert grown < 1.3 * (long.nbytes - short.nbytes)


def test_limiter_memory():
    x = _noise(480) * 4
    assert _extra_memory(limiter.limit, x, SR) < 3.2 * x.nbytes


def test_decoding_and_encoding_hold_the_audio_once(tmp_path):
    x = _noise(300)
    path = tmp_path / "long.wav"
    assert _extra_memory(lambda: audio_io.save_audio(str(path), x, SR, "wav", bit_depth=16)) < 0.3 * x.nbytes
    assert _extra_memory(lambda: audio_io.load_audio(str(path))) < 1.6 * x.nbytes
    back, sr, info = audio_io.load_audio(str(path))
    assert (sr, back.shape, info.frames) == (SR, x.shape, x.shape[1])
    assert np.max(np.abs(back - np.clip(x, -1, 1))) < 3 / 32767  # dither + rounding + int16 scale


def test_block_reader_matches_soundfile(tmp_path):
    x = _noise(20)
    for name in ("a.wav", "a.flac", "a.mp3", "a.ogg"):
        path = str(tmp_path / name)
        audio_io.save_audio(path, x, SR, name.split(".")[1])
        whole, _ = sf.read(path, dtype="float32", always_2d=True)
        blocks, _ = audio_io._read_soundfile(path, block=4099)
        np.testing.assert_allclose(blocks, whole.T, rtol=0, atol=1e-6)  # lossy decoders round per call
