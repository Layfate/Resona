"""Apollo and Spleeter: correctness of the ports and the rules for using them."""

import io
import json
import pickle
import zipfile

import numpy as np
import pytest
import soundfile as sf
from conftest import FIXTURES, requires_model, snr_db
from test_pipeline import final, run_worker, song  # noqa: F401 (fixture)

from resona_worker.benchmark import synthetic_music
from resona_worker.models import registry
from resona_worker.models.torch_checkpoint import load_tensors
from resona_worker.protocol import WorkerError


def _model(name: str):
    path = requires_model.dir(name)
    if name == "apollo":
        from resona_worker.models.apollo import Apollo
        return Apollo(path, device="cpu")
    from resona_worker.models.spleeter import Spleeter
    return Spleeter(path, device="cpu")


# ------------------------------------------------------------------ checkpoint reader

class _Evil:
    def __reduce__(self):
        import os
        return os.system, ("echo pwned > pwned.txt",)


def test_checkpoints_cannot_run_code(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    buf = io.BytesIO()
    pickle.Pickler(buf, protocol=2).dump({"state_dict": {}, "infos": _Evil()})
    with zipfile.ZipFile(tmp_path / "m.bin", "w") as z:
        z.writestr("archive/data.pkl", buf.getvalue())
    with pytest.raises(WorkerError, match="no weights"):
        load_tensors(tmp_path / "m.bin")
    assert not (tmp_path / "pwned.txt").exists()


def test_unreadable_checkpoint_is_reported(tmp_path):
    (tmp_path / "m.bin").write_bytes(b"not a zip")
    with pytest.raises(WorkerError, match="Could not read"):
        load_tensors(tmp_path / "m.bin")


# ------------------------------------------------------------------------------ Apollo

@requires_model("apollo")
def test_apollo_matches_the_pytorch_implementation():
    ref = np.load(FIXTURES / "apollo_reference.npz")
    out = _model("apollo")._run(ref["x"].astype(np.float32))
    assert snr_db(ref["y"].astype(np.float32), out) > 50  # limited by the float16 fixture


def test_apollo_stft_reconstructs():
    from resona_worker.models.apollo import _istft, _stft

    for n in (44100, 44101, 882, 5000):
        x = np.random.default_rng(0).standard_normal((2, n)).astype(np.float32)
        y = _istft(_stft(x), n)
        done = n // 441 * 441  # samples after the last full hop have no second window
        np.testing.assert_allclose(y[:, :done], x[:, :done], atol=1e-4)


# ---------------------------------------------------------------------------- Spleeter

def test_spleeter_stft_reconstructs():
    from resona_worker.models.spleeter import _istft, _stft

    x = np.random.default_rng(0).standard_normal((2, 50_001)).astype(np.float32)
    np.testing.assert_allclose(_istft(_stft(x), x.shape[1]), x, atol=1e-5)


@requires_model("spleeter-2stems")
def test_spleeter_finds_the_voice():
    speech = np.load(FIXTURES / "dfn3_reference.npz")["full"].astype(np.float32)
    from resona_worker.dsp.resample import resample

    voice = np.tile(resample(speech, 48000, 44100), (2, 3))
    band = synthetic_music(voice.shape[1] / 44100, 44100)[:, : voice.shape[1]].astype(np.float32)
    band *= np.sqrt(np.mean(voice ** 2) / np.mean(band ** 2))
    model = _model("spleeter-2stems")
    got = model.vocals(voice + band)
    assert snr_db(voice, got) > snr_db(voice, voice + band) + 3
    # Without a voice there is almost nothing to raise.
    assert np.mean(model.vocals(band) ** 2) < 0.1 * np.mean(band ** 2)


# ---------------------------------------------------------------------------- pipeline

def _process(path, out, **job):
    code, msgs, err = run_worker("process", "--job", "-", stdin=json.dumps({"input": str(path), "output": str(out), **job}),
                                 env_models=requires_model.root())
    assert code == 0, (msgs, err)
    return final(msgs)["data"]


def _only(**stages):
    return {"preset": "custom", "device": "cpu", "stages": {k: {"enabled": True, **v} for k, v in stages.items()}}


def _low_passed(tmp_path, cutoff, seconds=3.0):
    from scipy.signal import ellip, sosfiltfilt

    x = sosfiltfilt(ellip(10, 0.1, 90, cutoff, fs=44100, output="sos"), synthetic_music(seconds, 44100), axis=-1)
    path = tmp_path / f"cut{cutoff}.wav"
    sf.write(path, x.T * 0.5, 44100, subtype="PCM_24")
    return path


@requires_model("apollo")
def test_apollo_runs_only_where_it_helps(tmp_path):
    stage = _only(bandwidth={"engine": "apollo", "strength": 1.0})
    low = _process(_low_passed(tmp_path, 11000), tmp_path / "low.flac", **stage)
    assert "model_load" in low["timings"] and "note" not in low["details"]["bandwidth"]
    assert low["framesOut"] == low["framesIn"] and low["outputTruePeakDb"] <= -0.95
    high = _process(_low_passed(tmp_path, 18500), tmp_path / "high.flac", **stage)
    assert "model_load" not in high["timings"]
    assert high["details"]["bandwidth"]["bandLimited"] and "Apollo" in high["details"]["bandwidth"]["note"]


@requires_model("spleeter-2stems")
@pytest.mark.parametrize("sr,channels", [(44100, 2), (48000, 1)])
def test_stem_based_vocal_clarity(tmp_path, sr, channels):
    path = tmp_path / "in.wav"
    sf.write(path, synthetic_music(3.0, sr)[:channels].T * 0.5, sr)
    data = _process(path, tmp_path / "out.flac", **_only(vocal={"engine": "stems", "amountDb": 3}))
    assert data["framesOut"] == data["framesIn"] and data["channels"] == channels


def test_missing_model_is_a_clear_error(tmp_path):
    path = tmp_path / "in.wav"
    sf.write(path, synthetic_music(2.0, 44100).T * 0.5, 44100)
    code, msgs, _ = run_worker("process", "--job", "-", env_models=str(tmp_path / "none"), stdin=json.dumps(
        {"input": str(path), "output": str(tmp_path / "o.flac"), **_only(vocal={"engine": "stems"})}))
    assert code == 1 and final(msgs)["code"] == "model_missing" and "Spleeter" in final(msgs)["message"]


def test_preview_matches_the_same_section_of_the_full_result(song, tmp_path):  # noqa: F811
    common = {"preset": "music", "format": "wav", "loudness": {"mode": "off"}}
    full = _process(song, tmp_path / "full.wav", **common)
    part = _process(song, tmp_path / "part.wav", **common, section={"start": 4, "duration": 3},
                    original=str(tmp_path / "orig.wav"))
    assert full["section"] is None
    assert part["section"]["start"] == 4 and part["durationOut"] == 3
    a, sr = sf.read(tmp_path / "full.wav", always_2d=True)
    b, _ = sf.read(tmp_path / "part.wav", always_2d=True)
    o, _ = sf.read(tmp_path / "orig.wav", always_2d=True)
    source, _ = sf.read(song, always_2d=True)
    cut = slice(4 * sr, 7 * sr)
    np.testing.assert_allclose(o, source[cut], atol=1e-6)
    assert len(b) == 3 * sr
    assert snr_db(a[cut], b) > 40


def test_preview_near_the_end_stays_inside_the_file(song, tmp_path):  # noqa: F811
    data = _process(song, tmp_path / "p.wav", preset="music", format="wav", section={"start": 500, "duration": 5})
    assert data["section"]["start"] == pytest.approx(7, abs=0.01) and data["durationOut"] == 5


# ---------------------------------------------------------------------------- registry

def test_models_made_of_several_files_are_verified(tmp_path, monkeypatch):
    import hashlib
    from dataclasses import replace

    content = {"a.onnx": b"aaa", "b.onnx": b"bbb"}
    spec = replace(registry.SPLEETER, id="multi", url="https://example.invalid/", size=6,
                   files={k: hashlib.sha256(v).hexdigest() for k, v in content.items()})
    monkeypatch.setitem(registry.REGISTRY, spec.id, spec)
    monkeypatch.setattr(registry, "_download",
                        lambda url, dest, size, cb: (dest.write_bytes(content[url.rsplit("/", 1)[1]]), cb and cb(1.0)))
    seen = []
    assert registry.install(tmp_path, "multi", seen.append)["verified"]
    assert seen == [0.5, 1.0]
    registry.remove(tmp_path, "multi")
    content["b.onnx"] = b"tampered"
    with pytest.raises(WorkerError) as e:
        registry.install(tmp_path, "multi")
    assert e.value.code == "model_corrupt"
    assert not registry.status(tmp_path, spec)["installed"]
