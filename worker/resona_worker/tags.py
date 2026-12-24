"""Copy tags and cover art from the source file to the exported file.

Reads ID3v2 (MP3, WAV, AIFF), Vorbis comments (FLAC, Ogg Vorbis, Opus), RIFF INFO and MP4
atoms; anything else is read through FFmpeg when it is available. Writes the native tag
format of every export format. Tag names are Vorbis comment names ("TITLE", "ARTIST", …).

Tags are a convenience: callers must treat every failure here as a warning, not an error.
"""

from __future__ import annotations

import base64
import os
import shutil
import struct
import subprocess
import sys
import zlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import BinaryIO

MAX_TAG_BYTES = 64 << 20  # refuse absurd sizes from damaged files
FRONT_COVER = 3

# Describe the old encoding or its level, so they would be wrong on the new file.
_STALE = ("REPLAYGAIN_", "R128_", "ITUNNORM", "ITUNSMPB", "ITUNPGAP", "ENCODER", "ENCODED-BY", "ENCODEDBY",
          "ENCODERSETTINGS", "LENGTH", "ACCURATERIP", "MAJOR_BRAND", "MINOR_VERSION", "COMPATIBLE_BRANDS",
          "CREATION_TIME", "WAVEFORMATEXTENSIBLE_CHANNEL_MASK")

_ID3 = {
    "TIT1": "GROUPING", "TIT2": "TITLE", "TIT3": "SUBTITLE", "TPE1": "ARTIST", "TPE2": "ALBUMARTIST",
    "TPE3": "CONDUCTOR", "TPE4": "REMIXER", "TALB": "ALBUM", "TRCK": "TRACKNUMBER", "TPOS": "DISCNUMBER",
    "TCON": "GENRE", "TYER": "DATE", "TDRC": "DATE", "TCOM": "COMPOSER", "TEXT": "LYRICIST", "TBPM": "BPM",
    "TKEY": "INITIALKEY", "TCOP": "COPYRIGHT", "TPUB": "ORGANIZATION", "TSRC": "ISRC", "TLAN": "LANGUAGE",
    "TMOO": "MOOD", "TSOP": "ARTISTSORT", "TSOA": "ALBUMSORT", "TSOT": "TITLESORT", "TSO2": "ALBUMARTISTSORT",
    "TCMP": "COMPILATION",
}
_ID3_V22 = {
    "TT1": "TIT1", "TT2": "TIT2", "TT3": "TIT3", "TP1": "TPE1", "TP2": "TPE2", "TP3": "TPE3", "TP4": "TPE4",
    "TAL": "TALB", "TRK": "TRCK", "TPA": "TPOS", "TCO": "TCON", "TYE": "TYER", "TCM": "TCOM", "TXT": "TEXT",
    "TBP": "TBPM", "TKE": "TKEY", "TCR": "TCOP", "TPB": "TPUB", "TRC": "TSRC", "TLA": "TLAN", "TCP": "TCMP",
    "TXX": "TXXX", "COM": "COMM", "ULT": "USLT", "PIC": "APIC",
}
_ID3_WRITE = {v: k for k, v in _ID3.items() if k != "TDRC"}
_INFO = {"INAM": "TITLE", "IART": "ARTIST", "IPRD": "ALBUM", "ICRD": "DATE", "IGNR": "GENRE", "ICMT": "COMMENT",
         "ITRK": "TRACKNUMBER", "IPRT": "TRACKNUMBER", "ICOP": "COPYRIGHT", "IMUS": "COMPOSER"}
_INFO_WRITE = {v: k for k, v in _INFO.items() if k != "ITRK"}
_MP4 = {"\xa9nam": "TITLE", "\xa9ART": "ARTIST", "aART": "ALBUMARTIST", "\xa9alb": "ALBUM", "\xa9day": "DATE",
        "\xa9gen": "GENRE", "\xa9wrt": "COMPOSER", "\xa9cmt": "COMMENT", "\xa9lyr": "LYRICS", "\xa9grp": "GROUPING",
        "cprt": "COPYRIGHT"}
_FFMPEG = {"ALBUM_ARTIST": "ALBUMARTIST", "TRACK": "TRACKNUMBER", "DISC": "DISCNUMBER", "PUBLISHER": "ORGANIZATION",
           "YEAR": "DATE", "WM/YEAR": "DATE"}


@dataclass
class Picture:
    data: bytes
    mime: str = "image/jpeg"
    kind: int = FRONT_COVER
    description: str = ""


@dataclass
class Tags:
    fields: dict[str, list[str]] = field(default_factory=dict)
    pictures: list[Picture] = field(default_factory=list)

    def __bool__(self) -> bool:
        return bool(self.fields or self.pictures)

    def add(self, name: str, value: str) -> None:
        name, value = name.strip().upper(), value.strip("\x00").strip()
        if not name or not value or name.startswith(_STALE) or "=" in name:
            return
        values = self.fields.setdefault(name, [])
        if value not in values:
            values.append(value)

    def add_picture(self, picture: Picture) -> None:
        mime = _sniff(picture.data)
        if mime and all(p.data != picture.data for p in self.pictures):
            picture.mime = mime
            self.pictures.append(picture)

    def add_position(self, name: str, total_name: str, value: str) -> None:
        """Split "3/12" into the number and the total."""
        number, _, total = value.partition("/")
        self.add(name, number)
        self.add(total_name, total)

    def position(self, name: str, total_name: str) -> str | None:
        number, total = self.fields.get(name), self.fields.get(total_name)
        return None if not number else f"{number[0]}/{total[0]}" if total else number[0]

    @property
    def cover(self) -> Picture | None:
        return next((p for p in self.pictures if p.kind == FRONT_COVER), self.pictures[0] if self.pictures else None)


def _sniff(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:4] == b"GIF8":
        return "image/gif"
    return None


# --------------------------------------------------------------------------- ID3v2

_ENCODINGS = ("latin-1", "utf-16", "utf-16-be", "utf-8")


def _syncsafe(b: bytes) -> int:
    return (b[0] & 127) << 21 | (b[1] & 127) << 14 | (b[2] & 127) << 7 | b[3] & 127


def _decode(encoding: int, data: bytes) -> str:
    return data.decode(_ENCODINGS[encoding] if encoding < 4 else "latin-1", errors="replace")


def _split(encoding: int, data: bytes) -> tuple[bytes, bytes]:
    """Split at the first string terminator of the encoding."""
    if encoding in (1, 2):
        for i in range(0, len(data) - 1, 2):
            if data[i:i + 2] == b"\0\0":
                return data[:i], data[i + 2:]
        return data, b""
    head, _, tail = data.partition(b"\0")
    return head, tail


def _parse_id3(data: bytes, tags: Tags) -> None:
    if data[:3] != b"ID3" or len(data) < 10:
        return
    major, flags = data[3], data[5]
    body = data[10:10 + _syncsafe(data[6:10])]
    if flags & 0x80 and major < 4:
        body = body.replace(b"\xff\x00", b"\xff")
    pos = 0
    if flags & 0x40 and major >= 3:
        pos = _syncsafe(body[:4]) if major == 4 else 4 + struct.unpack(">I", body[:4])[0]
    head = 6 if major == 2 else 10
    while pos + head <= len(body) and body[pos]:
        if major == 2:
            name = _ID3_V22.get(body[pos:pos + 3].decode("latin-1"), "")
            size, frame_flags = int.from_bytes(body[pos + 3:pos + 6], "big"), 0
        else:
            name = body[pos:pos + 4].decode("latin-1")
            raw = body[pos + 4:pos + 8]
            size = _syncsafe(raw) if major == 4 else int.from_bytes(raw, "big")
            frame_flags = body[pos + 9]
        frame = body[pos + head:pos + head + size]
        pos += head + size
        if major == 4:
            if frame_flags & 0x0C:  # compressed or encrypted
                continue
            if frame_flags & 0x01:  # data length indicator
                frame = frame[4:]
            if frame_flags & 0x02:
                frame = frame.replace(b"\xff\x00", b"\xff")
        elif major == 3 and frame_flags & 0xC0:
            continue
        if len(frame) > 1:
            _parse_frame(name, frame, tags, major)


def _parse_frame(name: str, frame: bytes, tags: Tags, major: int) -> None:
    enc, data = frame[0], frame[1:]
    if name == "APIC":
        if major == 2:
            data = data[3:]
        else:
            data = _split(0, data)[1]
        if data:
            description, image = _split(enc, data[1:])
            tags.add_picture(Picture(image, kind=data[0], description=_decode(enc, description)))
    elif name in ("COMM", "USLT"):
        description, text = _split(enc, data[3:])
        if name == "USLT" or not _decode(enc, description).lower().startswith("itun"):
            tags.add("COMMENT" if name == "COMM" else "LYRICS", _decode(enc, text))
    elif name == "TXXX":
        description, text = _split(enc, data)
        tags.add(_decode(enc, description), _decode(enc, text))
    elif name in _ID3:
        for value in _decode(enc, data).split("\0"):
            value = value.lstrip("\ufeff")
            if name == "TRCK":
                tags.add_position("TRACKNUMBER", "TRACKTOTAL", value)
            elif name == "TPOS":
                tags.add_position("DISCNUMBER", "DISCTOTAL", value)
            else:
                tags.add(_ID3[name], value)


def _read_id3(fh: BinaryIO) -> bytes:
    head = fh.read(10)
    if head[:3] != b"ID3":
        return b""
    size = _syncsafe(head[6:10])
    return head + fh.read(size) if size <= MAX_TAG_BYTES else b""


def _id3_bytes(tags: Tags) -> bytes:
    """ID3v2.3 with UTF-16 text, the variant every player and Windows Explorer read."""
    def frame(name: str, data: bytes) -> bytes:
        return name.encode() + struct.pack(">IH", len(data), 0) + data

    def text(value: str) -> bytes:
        return value.encode("utf-16")  # with byte-order mark

    out = b""
    fields = dict(tags.fields)
    for name, total, frame_name in (("TRACKNUMBER", "TRACKTOTAL", "TRCK"), ("DISCNUMBER", "DISCTOTAL", "TPOS")):
        value = tags.position(name, total)
        if value:
            out += frame(frame_name, b"\1" + text(value))
            fields.pop(name)
            fields.pop(total, None)
    for name, values in fields.items():
        value = "\n".join(values) if name in ("COMMENT", "LYRICS") else "; ".join(values)
        if name in ("COMMENT", "LYRICS"):
            out += frame("COMM" if name == "COMMENT" else "USLT", b"\1eng" + text("") + b"\0\0" + text(value))
        elif name == "DATE":
            out += frame("TYER", b"\1" + text(value[:4]))
            if len(value) > 4:
                out += frame("TXXX", b"\1" + text("DATE") + b"\0\0" + text(value))
        elif name in _ID3_WRITE:
            out += frame(_ID3_WRITE[name], b"\1" + text(value))
        else:
            out += frame("TXXX", b"\1" + text(name) + b"\0\0" + text(value))
    for p in tags.pictures:
        out += frame("APIC", b"\0" + p.mime.encode() + b"\0" + bytes([p.kind & 255]) + b"\0" + p.data)
    n = len(out)
    return b"ID3\3\0\0" + bytes([n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127]) + out


# ------------------------------------------------------------------- Vorbis comments

def _parse_flac_picture(data: bytes, tags: Tags) -> None:
    kind, n = struct.unpack_from(">II", data)
    pos = 8 + n
    m, = struct.unpack_from(">I", data, pos)
    description = data[pos + 4:pos + 4 + m].decode("utf-8", "replace")
    pos += 4 + m + 16
    size, = struct.unpack_from(">I", data, pos)
    tags.add_picture(Picture(data[pos + 4:pos + 4 + size], kind=kind, description=description))


def _flac_picture(p: Picture) -> bytes:
    mime, description = p.mime.encode(), p.description.encode("utf-8")
    return (struct.pack(">II", p.kind, len(mime)) + mime + struct.pack(">I", len(description)) + description
            + struct.pack(">IIIII", 0, 0, 0, 0, len(p.data)) + p.data)


def _parse_comments(data: bytes, tags: Tags) -> None:
    n, = struct.unpack_from("<I", data)
    pos = 4 + n
    count, = struct.unpack_from("<I", data, pos)
    pos += 4
    for _ in range(count):
        size, = struct.unpack_from("<I", data, pos)
        name, _, value = data[pos + 4:pos + 4 + size].decode("utf-8", "replace").partition("=")
        pos += 4 + size
        if name.upper() == "METADATA_BLOCK_PICTURE":
            _parse_flac_picture(base64.b64decode(value), tags)
        elif name.upper() in ("TRACKNUMBER", "DISCNUMBER"):
            tags.add_position(name, name.upper().replace("NUMBER", "TOTAL"), value)
        else:
            tags.add(name, value)


def _comments(tags: Tags, vendor: bytes, pictures: bool) -> bytes:
    items = [f"{k}={v}".encode() for k, values in tags.fields.items() for v in values]
    if pictures:
        items += [b"METADATA_BLOCK_PICTURE=" + base64.b64encode(_flac_picture(p)) for p in tags.pictures]
    return (struct.pack("<I", len(vendor)) + vendor + struct.pack("<I", len(items))
            + b"".join(struct.pack("<I", len(i)) + i for i in items))


def _flac_blocks(fh: BinaryIO) -> list[tuple[int, bytes]]:
    """Metadata blocks of a FLAC file; leaves ``fh`` at the first audio frame."""
    fh.seek(0)
    _read_id3(fh)
    if fh.read(4) != b"fLaC":
        fh.seek(0)
        if fh.read(4) != b"fLaC":
            raise ValueError("not a FLAC file")
    blocks = []
    while True:
        head = fh.read(4)
        blocks.append((head[0] & 127, fh.read(int.from_bytes(head[1:], "big"))))
        if head[0] & 128:
            return blocks


# --------------------------------------------------------------------------- Ogg

_REVERSED = bytes(int(f"{i:08b}"[::-1], 2) for i in range(256))


def _ogg_crc(page: bytes) -> int:
    """Ogg's CRC-32 is zlib's with the bit order reversed and without inversions."""
    crc = zlib.crc32(page.translate(_REVERSED), 0xFFFFFFFF) ^ 0xFFFFFFFF
    return int.from_bytes(crc.to_bytes(4, "little").translate(_REVERSED), "big")


def _ogg_page(fh: BinaryIO) -> tuple[bytes, bytes, bytes] | None:
    """``(27-byte header, segment table, body)`` of the next page."""
    head = fh.read(27)
    if len(head) < 27 or head[:4] != b"OggS":
        return None
    table = fh.read(head[26])
    return head, table, fh.read(sum(table))


def _ogg_headers(fh: BinaryIO) -> tuple[bytes, list[bytes], int]:
    """First page, the header packets after it, and the number of pages read."""
    first = _ogg_page(fh)
    if first is None:
        raise ValueError("not an Ogg file")
    need = 2 if first[2][:7] == b"\x01vorbis" else 1 if first[2][:8] == b"OpusHead" else 0
    if not need:
        raise ValueError("unsupported Ogg codec")
    packets, current, pages, size = [], b"", 1, 0
    while len(packets) < need:
        page = _ogg_page(fh)
        if page is None or size > MAX_TAG_BYTES:
            raise ValueError("incomplete Ogg headers")
        pages += 1
        pos = 0
        for lace in page[1]:
            current += page[2][pos:pos + lace]
            pos += lace
            if lace < 255:
                packets.append(current)
                current = b""
        size += len(page[2])
    if len(packets) != need:
        raise ValueError("audio shares a page with the Ogg headers")
    return b"".join(first), packets, pages


def _write_ogg(src: BinaryIO, out: BinaryIO, tags: Tags) -> None:
    src.seek(0)
    first, packets, pages_before = _ogg_headers(src)
    opus = packets[0][:8] == b"OpusTags"
    prefix = 8 if opus else 7
    n, = struct.unpack_from("<I", packets[0], prefix)
    vendor = packets[0][prefix + 4:prefix + 4 + n]
    packets[0] = packets[0][:prefix] + _comments(tags, vendor, pictures=True) + (b"" if opus else b"\1")
    out.write(first)
    serial = first[14:18]
    laces = b"".join(b"\xff" * (len(p) // 255) + bytes([len(p) % 255]) for p in packets)
    body = b"".join(packets)
    sequence, pos = 1, 0
    continued = False
    for i in range(0, len(laces), 255):
        table = laces[i:i + 255]
        size = sum(table)
        ends = any(lace < 255 for lace in table)
        granule = b"\0" * 8 if ends else b"\xff" * 8
        head = b"OggS\0" + bytes([1 if continued else 0]) + granule + serial + struct.pack("<II", sequence, 0)
        page = head + bytes([len(table)]) + table + body[pos:pos + size]
        out.write(page[:22] + struct.pack("<I", _ogg_crc(page)) + page[26:])
        continued = table[-1] == 255
        pos += size
        sequence += 1
    shift = sequence - pages_before
    if not shift:
        shutil.copyfileobj(src, out, 1 << 20)
        return
    while (page := _ogg_page(src)) is not None:
        head, table, data = page
        if head[14:18] == serial:
            number = struct.unpack("<I", head[18:22])[0] + shift
            raw = head[:18] + struct.pack("<II", number, 0) + head[26:] + table + data
            out.write(raw[:22] + struct.pack("<I", _ogg_crc(raw)) + raw[26:])
        else:
            out.write(head + table + data)


# --------------------------------------------------------------------- WAV and AIFF

def _chunks(fh: BinaryIO, big: bool):
    """Yield ``(id, size)`` for each chunk of a RIFF/FORM file with ``fh`` at its data."""
    fh.seek(12)
    while len(head := fh.read(8)) == 8:
        size = int.from_bytes(head[4:], "big" if big else "little")
        start = fh.tell()
        yield head[:4], size
        fh.seek(start + size + (size & 1))


def _parse_chunks(fh: BinaryIO, big: bool, tags: Tags) -> None:
    info = Tags()
    for name, size in _chunks(fh, big):
        if size > MAX_TAG_BYTES:
            continue
        if name in (b"id3 ", b"ID3 "):
            _parse_id3(fh.read(size), tags)
        elif name == b"LIST" and fh.read(4) == b"INFO":
            data = fh.read(size - 4)
            pos = 0
            while pos + 8 <= len(data):
                n, = struct.unpack_from("<I", data, pos + 4)
                key = _INFO.get(data[pos:pos + 4].decode("latin-1"))
                if key:
                    raw = data[pos + 8:pos + 8 + n].split(b"\0")[0]
                    try:
                        info.add(key, raw.decode("utf-8"))
                    except UnicodeDecodeError:
                        info.add(key, raw.decode("cp1252", "replace"))
                pos += 8 + n + (n & 1)
        elif name in (b"NAME", b"AUTH", b"ANNO", b"(c) "):
            key = {b"NAME": "TITLE", b"AUTH": "ARTIST", b"ANNO": "COMMENT", b"(c) ": "COPYRIGHT"}[name]
            info.add(key, fh.read(size).decode("latin-1"))
    for key, values in info.fields.items():  # the plain chunks only fill gaps; ID3 is richer
        if key not in tags.fields:
            tags.fields[key] = values


def _append_chunks(path: Path, tags: Tags, big: bool) -> None:
    id3 = _id3_bytes(tags)
    chunks = [(b"ID3 " if big else b"id3 ", id3)]
    if not big:
        body = b"INFO"
        for key, values in tags.fields.items():
            if key in _INFO_WRITE:
                raw = "; ".join(values).encode("utf-8") + b"\0"
                body += _INFO_WRITE[key].encode() + struct.pack("<I", len(raw)) + raw + b"\0" * (len(raw) & 1)
        if len(body) > 4:
            chunks.insert(0, (b"LIST", body))
    order = ">I" if big else "<I"
    with open(path, "r+b") as fh:
        head = fh.read(12)
        if head[:4] != (b"FORM" if big else b"RIFF"):
            raise ValueError("unexpected container")  # e.g. RF64, whose sizes live elsewhere
        end = fh.seek(0, os.SEEK_END)
        extra = b"\0" * (end & 1)
        for name, data in chunks:
            extra += name + struct.pack(order, len(data)) + data + b"\0" * (len(data) & 1)
        if end + len(extra) - 8 > 0xFFFFFFFF:
            raise ValueError("the file is too large for tags")
        fh.write(extra)
        fh.seek(4)
        fh.write(struct.pack(order, end + len(extra) - 8))


# --------------------------------------------------------------------------- MP4

def _atoms(data: bytes, start: int, end: int):
    while start + 8 <= end:
        size, head = int.from_bytes(data[start:start + 4], "big"), 8
        name = data[start + 4:start + 8].decode("latin-1")
        if size == 1:
            size, head = int.from_bytes(data[start + 8:start + 16], "big"), 16
        elif size == 0:
            size = end - start
        if size < head or start + size > end:
            return
        yield name, start + head, start + size
        start += size


def _moov(fh: BinaryIO) -> bytes:
    fh.seek(0)
    while len(head := fh.read(8)) == 8:
        size, used = int.from_bytes(head[:4], "big"), 8
        if size == 1:
            size, used = int.from_bytes(fh.read(8), "big"), 16
        if head[4:] == b"moov":
            return fh.read(size - used) if size <= MAX_TAG_BYTES * 2 else b""
        if size < used:
            break
        fh.seek(size - used, os.SEEK_CUR)
    return b""


def _parse_mp4(fh: BinaryIO, tags: Tags) -> None:
    data = _moov(fh)
    span = (0, len(data))
    for wanted in ("udta", "meta", "ilst"):
        found = next(((s, e) for n, s, e in _atoms(data, *span) if n == wanted), None)
        if found is None:
            return
        span = (found[0] + 4, found[1]) if wanted == "meta" else found
    for name, s, e in _atoms(data, *span):
        parts = {n: (a, b) for n, a, b in _atoms(data, s, e)}
        values = [data[a + 8:b] for n, a, b in _atoms(data, s, e) if n == "data"]
        if not values:
            continue
        if name == "covr":
            for value in values:
                tags.add_picture(Picture(value))
        elif name in ("trkn", "disk") and len(values[0]) >= 6:
            key = "TRACK" if name == "trkn" else "DISC"
            number, total = struct.unpack_from(">HH", values[0], 2)
            tags.add(f"{key}NUMBER", str(number or ""))
            tags.add(f"{key}TOTAL", str(total or ""))
        elif name == "tmpo":
            tags.add("BPM", str(int.from_bytes(values[0], "big") or ""))
        elif name == "----" and "name" in parts:
            a, b = parts["name"]
            tags.add(data[a + 4:b].decode("utf-8", "replace"), values[0].decode("utf-8", "replace"))
        elif name in _MP4:
            for value in values:
                tags.add(_MP4[name], value.decode("utf-8", "replace"))


def _parse_ffmpeg(path: str, ffmpeg: str, tags: Tags) -> None:
    proc = subprocess.run([ffmpeg, "-v", "error", "-nostdin", "-i", path, "-f", "ffmetadata", "-"],
                          capture_output=True, timeout=60,
                          creationflags=0x08000000 if sys.platform == "win32" else 0)
    text = proc.stdout.decode("utf-8", "replace").replace("\\\n", "\x01")
    for line in text.splitlines():
        if line.startswith("["):  # chapters and streams follow
            break
        name, sep, value = line.partition("=")
        if sep and not line.startswith(";"):
            value = value.replace("\x01", "\n")
            for ch in "=;#\\":
                value = value.replace("\\" + ch, ch)
            name = _FFMPEG.get(name.upper(), name.upper())
            if name in ("TRACKNUMBER", "DISCNUMBER"):
                tags.add_position(name, name.replace("NUMBER", "TOTAL"), value)
            else:
                tags.add(name, value)


# --------------------------------------------------------------------------- public

def read(path: str, ffmpeg: str | None = None) -> Tags:
    """Tags and pictures of an audio file (empty if there are none)."""
    tags = Tags()
    known = True
    with open(path, "rb") as fh:
        head = fh.read(12)
        fh.seek(0)
        if head[:3] == b"ID3":
            _parse_id3(_read_id3(fh), tags)
            if fh.read(4) == b"fLaC":
                head = b"fLaC"
        if head[:4] == b"fLaC":
            for kind, data in _flac_blocks(fh):
                if kind == 4:
                    _parse_comments(data, tags)
                elif kind == 6:
                    _parse_flac_picture(data, tags)
        elif head[:4] == b"OggS":
            packet = _ogg_headers(fh)[1][0]
            _parse_comments(packet[8 if packet[:8] == b"OpusTags" else 7:], tags)
        elif head[:4] in (b"RIFF", b"FORM"):
            _parse_chunks(fh, head[:4] == b"FORM", tags)
        elif head[4:8] == b"ftyp":
            _parse_mp4(fh, tags)
        elif head[:3] != b"ID3":
            known = False
    if not known and ffmpeg:
        _parse_ffmpeg(path, ffmpeg, tags)
    return tags


def write(path: str | Path, fmt: str, tags: Tags) -> None:
    """Add ``tags`` to a finished export. M4A files are tagged by FFmpeg while encoding."""
    path = Path(path)
    if not tags or fmt in ("m4a", "alac"):
        return
    if fmt in ("wav", "aiff"):
        _append_chunks(path, tags, big=fmt == "aiff")
        return
    tmp = path.with_name(path.name + ".tag")
    try:
        with open(path, "rb") as src, open(tmp, "wb") as out:
            if fmt == "flac":
                blocks = _flac_blocks(src)
                vendor = b"Resona"
                for kind, data in blocks:
                    if kind == 4:
                        vendor = data[4:4 + struct.unpack_from("<I", data)[0]]
                kept = [b for b in blocks if b[0] in (0, 3)]  # stream info and seek table
                kept.append((4, _comments(tags, vendor, pictures=False)))
                kept += [(6, _flac_picture(p)) for p in tags.pictures if len(p.data) < (1 << 24) - 4096]
                out.write(b"fLaC")
                for i, (kind, data) in enumerate(kept):
                    last = 128 if i == len(kept) - 1 else 0
                    out.write(bytes([kind | last]) + len(data).to_bytes(3, "big") + data)
            elif fmt == "mp3":
                if not _read_id3(src):
                    src.seek(0)
                out.write(_id3_bytes(tags))
            elif fmt in ("ogg", "opus"):
                _write_ogg(src, out, tags)
            shutil.copyfileobj(src, out, 1 << 20)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
