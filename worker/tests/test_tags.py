"""Tags and cover art survive an export in every format, and never break the audio."""

import json
import shutil
import struct
import subprocess
import zlib

import numpy as np
import pytest
import soundfile as sf

from resona_worker import audio_io, tags

FFMPEG = shutil.which("ffmpeg")
SR = 44100
NATIVE = ["flac", "wav", "aiff", "mp3", "ogg", "opus"]


def png(size: int = 1) -> bytes:
    """A real PNG; ``size`` pads it with an ancillary chunk to make it large."""
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    row = b"\0" + b"\x20\x80\xc0" * 16
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 16, 16, 8, 2, 0, 0, 0))
            + chunk(b"prVt", bytes(size)) + chunk(b"IDAT", zlib.compress(row * 16)) + chunk(b"IEND", b""))


def sample(cover: bytes) -> tags.Tags:
    t = tags.Tags()
    for k, v in {"title": "Größer 音楽", "artist": "Me", "albumartist": "Us", "album": "Album; One", "date": "2024-05-06",
                 "genre": "Rock", "comment": "line one\nline two", "composer": "C", "mycustomtag": "kept",
                 "tracknumber": "3", "tracktotal": "12"}.items():
        t.add(k, v)
    t.add_picture(tags.Picture(cover))
    return t


def audio(seconds=2.0):
    rng = np.random.default_rng(0)
    return (rng.standard_normal((2, int(SR * seconds))) * 0.1).astype(np.float32)


def export(path, fmt, source=None, ffmpeg=None):
    x, sr = audio(), SR
    if fmt == "opus":
        x, sr = x[:, :48000], 48000
    return audio_io.save_audio(str(path), x, sr, fmt, metadata_source=str(source) if source else None, ffmpeg=ffmpeg)


@pytest.fixture()
def no_ffmpeg(monkeypatch):
    monkeypatch.setattr(audio_io, "find_ffmpeg", lambda *_: None)


@pytest.mark.parametrize("cover_size", [1, 200_000])  # the large one spans several Ogg pages
@pytest.mark.parametrize("fmt", NATIVE)
def test_round_trip(tmp_path, no_ffmpeg, fmt, cover_size):
    source, plain, out = tmp_path / "source.flac", tmp_path / f"plain.{fmt}", tmp_path / f"out.{fmt}"
    export(source, "flac")
    want = sample(png(cover_size))
    tags.write(source, "flac", want)
    export(plain, fmt)
    assert export(out, fmt, source)["warnings"] == []
    got = tags.read(str(out))
    date = got.fields.pop("DATE")
    assert date[0].startswith("2024")
    want.fields.pop("DATE")
    assert got.fields == want.fields
    assert [(p.data, p.mime, p.kind) for p in got.pictures] == [(png(cover_size), "image/png", 3)]
    # The audio is bit-identical to an export without tags.
    a, b = sf.read(plain)[0], sf.read(out)[0]
    assert np.array_equal(a, b)
    assert not list(tmp_path.glob("*.tag")) and not list(tmp_path.glob(".*"))


def test_stale_values_are_dropped():
    t = tags.Tags()
    t.add("REPLAYGAIN_TRACK_GAIN", "-7 dB")
    t.add("encoder", "LAME")
    t.add("title", "x")
    assert t.fields == {"TITLE": ["x"]}


def test_untagged_source_adds_nothing(tmp_path, no_ffmpeg):
    export(tmp_path / "a.wav", "wav")
    assert not tags.read(str(tmp_path / "a.wav"))


@pytest.mark.parametrize("fmt", NATIVE)
def test_damaged_tags_only_cause_a_warning(tmp_path, no_ffmpeg, fmt):
    source = tmp_path / "bad.flac"
    export(source, "flac")
    tags.write(source, "flac", sample(png()))
    data = bytearray(source.read_bytes())
    at = data.index(b"TITLE=")
    data[at - 4:at] = b"\xff\xff\xff\x7f"
    source.write_bytes(data)
    result = export(tmp_path / f"out.{fmt}", fmt, source)
    assert len(result["warnings"]) == 1
    assert sf.info(tmp_path / f"out.{fmt}").frames > 0


def probe(path) -> dict:
    ffprobe = audio_io._ffprobe_for(FFMPEG)
    out = subprocess.run([ffprobe, "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path)],
                         capture_output=True, check=True).stdout
    return json.loads(out)


@pytest.mark.skipif(FFMPEG is None, reason="needs FFmpeg")
@pytest.mark.parametrize("fmt", [*NATIVE, "m4a", "alac"])
def test_other_software_reads_our_tags(tmp_path, fmt):
    """FFmpeg is the independent check; it also produces the M4A file used as a source."""
    source = tmp_path / "source.flac"
    export(source, "flac")
    tags.write(source, "flac", sample(png(100_000)))
    m4a = tmp_path / "source.m4a"
    export(m4a, "m4a", source, FFMPEG)
    assert tags.read(str(m4a)).fields["ALBUMARTIST"] == ["Us"]
    for src in (source, m4a):
        out = tmp_path / f"out.{audio_io.EXPORT_FORMATS[fmt]['ext']}"
        assert export(out, fmt, src, FFMPEG)["warnings"] == []
        info = probe(out)
        audio_stream = next(s for s in info["streams"] if s["codec_type"] == "audio")
        found = {k.lower(): v for k, v in {**audio_stream.get("tags", {}), **info["format"].get("tags", {})}.items()}
        assert found["title"] == "Größer 音楽" and found["artist"] == "Me" and found["album"] == "Album; One"
        assert any(s["codec_type"] == "video" for s in info["streams"]), "cover art is missing"
        decode = subprocess.run([FFMPEG, "-v", "error", "-i", str(out), "-f", "null", "-"], capture_output=True)
        assert decode.stderr == b"", decode.stderr[-300:]
