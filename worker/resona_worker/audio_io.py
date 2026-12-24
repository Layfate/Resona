"""Audio decoding / encoding.

Decoding prefers libsndfile (via ``soundfile``), which natively handles WAV,
FLAC, AIFF, OGG/Vorbis/Opus and MP3. Anything else (AAC/M4A, ALAC, WMA, …) is
decoded through FFmpeg when it is available.

Encoding writes to a temporary file next to the destination and atomically
renames it on success, so a cancelled or failed job never leaves a truncated
output behind.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import buffers, tags
from .protocol import WorkerError, log

try:  # soundfile is a hard requirement, but give a clear error when missing.
    import soundfile as sf
except Exception as exc:  # pragma: no cover - environment problem
    raise WorkerError("missing_dependency", f"python-soundfile is not available: {exc}") from exc


# Formats Resona can export. ``codec`` documents what is used to encode.
EXPORT_FORMATS: dict[str, dict] = {
    "wav": {"label": "WAV", "lossless": True, "ext": "wav", "needs_ffmpeg": False},
    "flac": {"label": "FLAC", "lossless": True, "ext": "flac", "needs_ffmpeg": False},
    "aiff": {"label": "AIFF", "lossless": True, "ext": "aiff", "needs_ffmpeg": False},
    "mp3": {"label": "MP3", "lossless": False, "ext": "mp3", "needs_ffmpeg": False},
    "ogg": {"label": "Ogg Vorbis", "lossless": False, "ext": "ogg", "needs_ffmpeg": False},
    "opus": {"label": "Opus", "lossless": False, "ext": "opus", "needs_ffmpeg": False},
    "m4a": {"label": "AAC (M4A)", "lossless": False, "ext": "m4a", "needs_ffmpeg": True},
    "alac": {"label": "ALAC (M4A)", "lossless": True, "ext": "m4a", "needs_ffmpeg": True},
}

_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0  # CREATE_NO_WINDOW


@dataclass
class AudioInfo:
    path: str
    sample_rate: int
    channels: int
    frames: int
    duration: float
    format: str
    subtype: str | None
    decoder: str

    def to_dict(self) -> dict:
        return {
            "path": self.path,
            "sampleRate": self.sample_rate,
            "channels": self.channels,
            "frames": self.frames,
            "duration": self.duration,
            "format": self.format,
            "subtype": self.subtype,
            "decoder": self.decoder,
        }


# --------------------------------------------------------------------------- FFmpeg


def find_ffmpeg(explicit: str | None = None) -> str | None:
    """Locate an FFmpeg binary: explicit path, $RESONA_FFMPEG, then $PATH."""
    for candidate in (explicit, os.environ.get("RESONA_FFMPEG")):
        if candidate and Path(candidate).is_file():
            return str(candidate)
    return shutil.which("ffmpeg")


def _ffprobe_for(ffmpeg: str) -> str | None:
    p = Path(ffmpeg)
    name = "ffprobe.exe" if p.suffix.lower() == ".exe" else "ffprobe"
    sibling = p.with_name(name)
    if sibling.is_file():
        return str(sibling)
    return shutil.which("ffprobe")


def ffmpeg_version(ffmpeg: str | None) -> str | None:
    if not ffmpeg:
        return None
    try:
        out = subprocess.run(
            [ffmpeg, "-hide_banner", "-version"],
            capture_output=True,
            text=True,
            timeout=10,
            creationflags=_NO_WINDOW,
        )
        first = out.stdout.splitlines()[0] if out.stdout else ""
        return first.strip() or None
    except Exception:
        return None


def _probe_ffmpeg(path: str, ffmpeg: str) -> tuple[int, int, float | None]:
    ffprobe = _ffprobe_for(ffmpeg)
    if ffprobe:
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-select_streams", "a:0", "-show_entries",
             "stream=sample_rate,channels:format=duration", "-of", "json", path],
            capture_output=True, text=True, timeout=60, creationflags=_NO_WINDOW,
        )
        if proc.returncode == 0:
            data = json.loads(proc.stdout or "{}")
            streams = data.get("streams") or []
            if streams:
                sr = int(streams[0].get("sample_rate") or 0)
                ch = int(streams[0].get("channels") or 0)
                dur = data.get("format", {}).get("duration")
                if sr > 0 and ch > 0:
                    return sr, ch, float(dur) if dur else None
    # Fallback: parse ffmpeg's stream banner.
    proc = subprocess.run([ffmpeg, "-hide_banner", "-i", path], capture_output=True, text=True,
                          timeout=60, creationflags=_NO_WINDOW)
    import re

    m = re.search(r"Audio:.*?(\d+) Hz, ([^,]+),", proc.stderr)
    if not m:
        raise WorkerError("decode_failed", "FFmpeg could not find an audio stream in this file.")
    sr = int(m.group(1))
    layout = m.group(2).strip()
    ch = {"mono": 1, "stereo": 2}.get(layout)
    if ch is None:
        m2 = re.match(r"(\d+)(?:\.(\d+))?", layout)
        ch = (int(m2.group(1)) + int(m2.group(2) or 0)) if m2 else 2
    return sr, ch, None


def _decode_ffmpeg(path: str, ffmpeg: str) -> tuple[np.ndarray, int]:
    sr, ch, _ = _probe_ffmpeg(path, ffmpeg)
    cmd = [ffmpeg, "-v", "error", "-nostdin", "-i", path, "-map", "0:a:0", "-f", "f32le",
           "-acodec", "pcm_f32le", "-ac", str(ch), "-ar", str(sr), "-"]
    # Decoded samples go through a temporary file: long recordings do not fit in a pipe buffer.
    with tempfile.TemporaryFile(dir=buffers.temp_dir(), prefix="resona-") as raw:
        proc = subprocess.run(cmd, stdout=raw, stderr=subprocess.PIPE, creationflags=_NO_WINDOW)
        if proc.returncode != 0:
            msg = proc.stderr.decode(errors="replace").strip().splitlines()[-1:] or ["unknown error"]
            raise WorkerError("decode_failed", f"FFmpeg failed to decode the file: {msg[0]}")
        frames = raw.seek(0, os.SEEK_END) // (4 * ch)
        raw.seek(0)
        audio = buffers.allocate((ch, frames))
        block = 1 << 20
        for a in range(0, frames, block):
            n = min(block, frames - a)
            audio[:, a:a + n] = np.frombuffer(raw.read(n * ch * 4), dtype="<f4").reshape(n, ch).T
    return audio, sr


# --------------------------------------------------------------------------- decode


def probe(path: str, ffmpeg: str | None = None) -> AudioInfo:
    if not Path(path).is_file():
        raise WorkerError("not_found", f"File not found: {path}")
    try:
        info = sf.info(path)
        return AudioInfo(path, int(info.samplerate), int(info.channels), int(info.frames),
                         float(info.frames) / info.samplerate, info.format, info.subtype, "libsndfile")
    except Exception:
        pass
    ff = find_ffmpeg(ffmpeg)
    if not ff:
        raise WorkerError(
            "unsupported_format",
            "This format needs FFmpeg to decode. Install FFmpeg or set its path in Settings.",
        )
    sr, ch, dur = _probe_ffmpeg(path, ff)
    frames = int(round((dur or 0.0) * sr))
    return AudioInfo(path, sr, ch, frames, dur or 0.0, Path(path).suffix.lstrip(".").upper(), None, "ffmpeg")


def _read_soundfile(path: str, block: int = 1 << 20) -> tuple[np.ndarray, int]:
    """Decode block by block straight into ``[C, N]``, so the file is held in memory only once."""
    with sf.SoundFile(path) as fh:
        audio = buffers.allocate((fh.channels, max(fh.frames, 0)))
        pos = 0
        while pos < audio.shape[1]:
            data = fh.read(min(block, audio.shape[1] - pos), dtype="float32", always_2d=True)
            if not len(data):
                break
            audio[:, pos:pos + len(data)] = data.T
            pos += len(data)
        return (audio if pos == audio.shape[1] else audio[:, :pos]), int(fh.samplerate)


def load_audio(path: str, ffmpeg: str | None = None) -> tuple[np.ndarray, int, AudioInfo]:
    """Decode a file to float32 ``[channels, frames]``."""
    info = probe(path, ffmpeg)
    if info.decoder == "libsndfile":
        try:
            audio, sr = _read_soundfile(path)
            info.frames = audio.shape[1]
            info.duration = audio.shape[1] / sr
            return audio, sr, info
        except Exception as exc:
            ff = find_ffmpeg(ffmpeg)
            if not ff:
                raise WorkerError("decode_failed", f"Could not decode audio: {exc}") from exc
            log(f"libsndfile failed ({exc}); retrying with FFmpeg", "warn")
    ff = find_ffmpeg(ffmpeg)
    if not ff:
        raise WorkerError("unsupported_format", "This format needs FFmpeg to decode.")
    audio, sr = _decode_ffmpeg(path, ff)
    info.decoder = "ffmpeg"
    info.frames = audio.shape[1]
    info.duration = audio.shape[1] / sr
    info.sample_rate = sr
    info.channels = audio.shape[0]
    if audio.shape[1] == 0:
        raise WorkerError("decode_failed", "The file contains no audio samples.")
    return audio, sr, info


# --------------------------------------------------------------------------- encode


DITHER_SEED = 0x5E50


def tpdf_dither_to_int16(audio: np.ndarray, rng: np.random.Generator | None = None) -> np.ndarray:
    """Quantise float audio to int16 with TPDF dither (±1 LSB triangular)."""
    rng = rng or np.random.default_rng(DITHER_SEED)
    scale = 32767.0
    noise = (rng.random(audio.shape, dtype=np.float32) - rng.random(audio.shape, dtype=np.float32))
    q = np.round(audio * scale + noise)
    return np.clip(q, -32768, 32767).astype(np.int16)


def _temp_path(dest: Path) -> Path:
    return dest.with_name(f".{dest.stem}.resona-{uuid.uuid4().hex[:8]}.tmp{dest.suffix}")


def save_audio(
    dest: str,
    audio: np.ndarray,
    sr: int,
    fmt: str,
    *,
    bit_depth: int = 24,
    bitrate_kbps: int = 320,
    ffmpeg: str | None = None,
    metadata_source: str | None = None,
) -> dict:
    """Encode ``audio`` (float32 ``[C, N]``) and atomically write it to ``dest``."""
    fmt = fmt.lower()
    if fmt not in EXPORT_FORMATS:
        raise WorkerError("bad_format", f"Unsupported export format: {fmt}")
    dest_p = Path(dest)
    dest_p.parent.mkdir(parents=True, exist_ok=True)
    tmp = _temp_path(dest_p)
    ff = find_ffmpeg(ffmpeg)
    encoder = "libsndfile"
    warnings: list[str] = []
    meta = tags.Tags()
    if metadata_source:
        try:
            meta = tags.read(metadata_source, ff)
        except Exception as exc:  # damaged tags must never cost the user the audio
            log(f"Could not read tags: {exc!r}", "warn")
            warnings.append("The tags of the original file could not be read, so they were not copied.")
    try:
        if fmt in ("m4a", "alac") or (fmt in ("mp3", "opus") and ff):
            if not ff:
                raise WorkerError("ffmpeg_required", f"Exporting {EXPORT_FORMATS[fmt]['label']} requires FFmpeg.")
            _encode_ffmpeg(tmp, audio, sr, fmt, bit_depth, bitrate_kbps, ff, metadata_source, meta.cover)
            encoder = "ffmpeg"
        else:
            _encode_soundfile(tmp, audio, sr, fmt, bit_depth, bitrate_kbps)
        try:
            tags.write(tmp, fmt, meta)
        except Exception as exc:
            log(f"Could not write tags: {exc!r}", "warn")
            warnings.append("The tags could not be written to the exported file.")
        os.replace(tmp, dest_p)
    except BaseException:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise
    return {"path": str(dest_p), "format": fmt, "encoder": encoder, "bytes": dest_p.stat().st_size,
            "warnings": warnings}


def _blocks(audio: np.ndarray, block: int) -> Iterator[np.ndarray]:
    """Yield finite float32 ``[n, C]`` blocks clipped to ±1, so encoding never copies the whole file."""
    for a in range(0, audio.shape[1], block):
        part = np.nan_to_num(audio[:, a:a + block], nan=0.0, posinf=0.0, neginf=0.0)
        yield np.ascontiguousarray(np.clip(part, -1.0, 1.0).T, dtype=np.float32)


def _write_blocks(tmp: Path, audio: np.ndarray, sr: int, dither: bool = False, **kwargs) -> None:
    """Write in blocks: libsndfile's Vorbis/LAME paths can overflow the stack on huge writes."""
    rng = np.random.default_rng(DITHER_SEED)
    with sf.SoundFile(str(tmp), "w", samplerate=sr, channels=audio.shape[0], **kwargs) as fh:
        for data in _blocks(audio, 1 << 14):
            fh.write(tpdf_dither_to_int16(data, rng) if dither else data)


def _encode_soundfile(tmp: Path, audio: np.ndarray, sr: int, fmt: str, bit_depth: int, kbps: int) -> None:
    if fmt in ("wav", "aiff", "flac"):
        container = {"wav": "WAV", "aiff": "AIFF", "flac": "FLAC"}[fmt]
        if bit_depth == 16:
            _write_blocks(tmp, audio, sr, dither=True, format=container, subtype="PCM_16")
        elif bit_depth == 32 and fmt != "flac":
            _write_blocks(tmp, audio, sr, format=container, subtype="FLOAT")
        else:
            _write_blocks(tmp, audio, sr, format=container, subtype="PCM_24")
        return
    if fmt == "mp3":
        # libsndfile maps compression_level 0..1 onto LAME quality; 0 is best.
        level = float(np.clip((320 - kbps) / 256.0, 0.0, 1.0))
        if sr not in (32000, 44100, 48000, 16000, 22050, 24000, 8000, 11025, 12000):
            raise WorkerError("bad_samplerate", f"MP3 does not support {sr} Hz.")
        _write_blocks(tmp, audio, sr, format="MP3", subtype="MPEG_LAYER_III",
                      compression_level=level, bitrate_mode="CONSTANT")
        return
    if fmt == "ogg":
        level = float(np.clip((320 - kbps) / 256.0, 0.0, 1.0))
        _write_blocks(tmp, audio, sr, format="OGG", subtype="VORBIS", compression_level=level)
        return
    if fmt == "opus":
        if sr != 48000:
            raise WorkerError("bad_samplerate", "Opus export requires 48 kHz output (or FFmpeg).")
        _write_blocks(tmp, audio, sr, format="OGG", subtype="OPUS")
        return
    raise WorkerError("bad_format", f"Unsupported export format: {fmt}")


def _encode_ffmpeg(tmp: Path, audio: np.ndarray, sr: int, fmt: str, bit_depth: int, kbps: int,
                   ffmpeg: str, metadata_source: str | None, cover: tags.Picture | None = None) -> None:
    ch = audio.shape[0]
    cmd = [ffmpeg, "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ar", str(sr), "-ac", str(ch), "-i", "-"]
    mp4 = fmt in ("m4a", "alac")
    art: Path | None = None
    if mp4 and metadata_source and Path(metadata_source).is_file():
        cmd += ["-i", metadata_source]
        if cover and cover.mime in ("image/jpeg", "image/png"):
            art = tmp.with_name(tmp.name + (".png" if cover.mime == "image/png" else ".jpg"))
            cmd += ["-i", str(art), "-map", "0:a", "-map", "2:v", "-c:v", "copy", "-disposition:v:0", "attached_pic"]
        else:
            cmd += ["-map", "0:a"]
        cmd += ["-map_metadata", "1"]
    else:
        cmd += ["-map_metadata", "-1"]  # tags.write() adds them
    if fmt == "mp3":
        cmd += ["-c:a", "libmp3lame", "-b:a", f"{kbps}k"]
    elif fmt == "opus":
        cmd += ["-c:a", "libopus", "-b:a", f"{min(kbps, 256)}k"]
    elif fmt == "m4a":
        cmd += ["-c:a", "aac", "-b:a", f"{kbps}k", "-movflags", "+faststart"]
    elif fmt == "alac":
        cmd += ["-c:a", "alac", "-sample_fmt", "s16p" if bit_depth == 16 else "s32p"]
    cmd += ["-f", {"mp3": "mp3", "opus": "ogg", "m4a": "ipod", "alac": "ipod"}[fmt], str(tmp)]
    try:
        if art and cover:
            art.write_bytes(cover.data)
        _pipe_to_ffmpeg(cmd, audio)
    finally:
        if art:
            art.unlink(missing_ok=True)


def _pipe_to_ffmpeg(cmd: list[str], audio: np.ndarray) -> None:
    # stderr goes to a file: a full pipe would deadlock while we are still writing stdin.
    with tempfile.TemporaryFile() as errors:
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=errors,
                                creationflags=_NO_WINDOW)
        try:
            for data in _blocks(audio, 1 << 18):
                proc.stdin.write(data.astype("<f4", copy=False).data)
            proc.stdin.close()
        except OSError:  # FFmpeg exited early; its stderr explains why
            pass
        except BaseException:
            proc.kill()
            raise
        finally:
            code = proc.wait()
        errors.seek(0)
        err = errors.read().decode(errors="replace").strip().splitlines()
    if code != 0:
        raise WorkerError("encode_failed", f"FFmpeg failed to encode: {err[-1] if err else 'unknown error'}")
