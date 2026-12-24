"""Large arrays that live in a temporary file instead of memory.

A 100-minute stereo recording is 2.4 GB of samples, and several steps need a second copy.
Arrays above ``DISK_THRESHOLD`` are memory-mapped from a temporary file, so the operating
system can move them out of RAM whenever it needs to. The files are deleted by the system
as soon as the process ends, also when a job is cancelled by killing it.
"""

from __future__ import annotations

import os
import shutil
import tempfile

import numpy as np

from .protocol import WorkerError

DISK_THRESHOLD = 256 << 20  # 11 minutes of 48 kHz stereo
_KEEP_FREE = 512 << 20


def temp_dir() -> str:
    return os.environ.get("RESONA_TEMP_DIR") or tempfile.gettempdir()


def allocate(shape: tuple[int, ...], dtype=np.float32) -> np.ndarray:
    """A zeroed array, on disk if it is large."""
    size = int(np.prod(shape)) * np.dtype(dtype).itemsize
    if size <= DISK_THRESHOLD:
        return np.zeros(shape, dtype=dtype)
    folder = temp_dir()
    free = shutil.disk_usage(folder).free
    if free < size + _KEEP_FREE:
        raise WorkerError(
            "disk_full",
            f"This recording needs {size / 1e9:.1f} GB of temporary space, but only {free / 1e9:.1f} GB is free on "
            f"the drive that holds {folder}. Free up some space and try again.",
        )
    # Deleted on close: unlinked at once on POSIX, O_TEMPORARY on Windows. The mapping keeps it alive.
    with tempfile.TemporaryFile(dir=folder, prefix="resona-") as fh:
        return np.memmap(fh, dtype=dtype, mode="w+", shape=shape)
