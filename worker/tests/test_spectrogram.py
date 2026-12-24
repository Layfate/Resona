import base64
import json

import numpy as np
import soundfile as sf
from test_pipeline import final, run_worker

from resona_worker import spectrogram


def test_tone_lands_in_the_right_row_and_time():
    sr = 48000
    t = np.arange(sr * 10) / sr
    x = (0.5 * np.sin(2 * np.pi * 6000 * t) * (t > 5)).astype(np.float32)[None]
    img = spectrogram.compute(x, sr, columns=100, rows=120, max_hz=24000)
    assert img.shape == (120, 100)
    assert np.all(img[:, :45] == 0)
    peak = img[:, 60:].mean(axis=1).argmax()
    assert abs((peak + 0.5) * 200 - 6000) <= 200
    # Mean power of a -6 dBFS tone spread over the bins of one row.
    assert -24 < img[peak, 80] / 255 * 120 - 120 < -5


def test_short_audio_does_not_fail():
    assert spectrogram.compute(np.zeros((2, 10), np.float32), 44100, 8, 8, 22050).max() == 0


def test_two_files_share_the_axes(tmp_path):
    for name, sr in (("a.wav", 22050), ("b.wav", 48000)):
        sf.write(tmp_path / name, np.random.default_rng(0).standard_normal((sr * 2, 2)) * 0.1, sr)
    code, msgs, err = run_worker("spectrogram", str(tmp_path / "a.wav"), str(tmp_path / "b.wav"))
    assert code == 0, err
    data = final(msgs)["data"]
    assert data["maxHz"] == 24000 and data["duration"] == 2
    a, b = (np.frombuffer(base64.b64decode(i), np.uint8).reshape(data["rows"], data["columns"]) for i in data["images"])
    assert a[-10:].max() == 0 and b[-10:].min() > 0
