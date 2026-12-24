"""Read the tensors of a PyTorch checkpoint without PyTorch, and without running its pickle code.

A ``torch.save`` file is a zip with one pickle plus one raw file per storage. Only the
functions needed to describe a tensor are honoured here; every other global the pickle
names becomes an inert placeholder, so a checkpoint can never execute anything.
"""

from __future__ import annotations

import pickle
import zipfile
from collections import OrderedDict
from pathlib import Path
from typing import Any

import numpy as np

from ..protocol import WorkerError

_DTYPES = {
    "FloatStorage": "<f4", "DoubleStorage": "<f8", "HalfStorage": "<f2",
    "LongStorage": "<i8", "IntStorage": "<i4", "ShortStorage": "<i2",
    "CharStorage": "<i1", "ByteStorage": "<u1", "BoolStorage": "?",
}


class _Inert:
    """Stands in for any class the checkpoint mentions; accepts and ignores everything."""

    def __new__(cls, *args, **kwargs):
        return object.__new__(cls)

    def __init__(self, *args, **kwargs) -> None:
        pass

    def __call__(self, *args, **kwargs) -> _Inert:
        return self

    def __setstate__(self, state) -> None:
        pass

    def __setitem__(self, key, value) -> None:
        pass

    def append(self, value) -> None:
        pass

    def extend(self, values) -> None:
        pass

    def __hash__(self) -> int:
        return id(self)


class _Storage:
    def __init__(self, dtype: str) -> None:
        self.dtype = np.dtype(dtype)


def _rebuild_tensor(storage: np.ndarray, offset: int, size: tuple, stride: tuple, *_: Any) -> np.ndarray:
    count = int(np.prod(size)) if size else 1
    if count == 0:
        return np.zeros(size, dtype=storage.dtype)
    last = offset + sum((n - 1) * s for n, s in zip(size, stride, strict=True))
    if offset < 0 or any(s < 0 for s in stride) or last >= storage.size:
        raise WorkerError("model_corrupt", "The checkpoint describes a tensor outside its data.")
    view = np.lib.stride_tricks.as_strided(
        storage[offset:], shape=size, strides=[s * storage.itemsize for s in stride], writeable=False)
    return np.ascontiguousarray(view).reshape(size)


class _TensorUnpickler(pickle.Unpickler):
    def __init__(self, archive: zipfile.ZipFile, prefix: str) -> None:
        super().__init__(archive.open(f"{prefix}data.pkl"))
        self._archive = archive
        self._prefix = prefix
        self._cache: dict[str, np.ndarray] = {}

    def find_class(self, module: str, name: str) -> Any:
        if module == "collections" and name == "OrderedDict":
            return OrderedDict
        if module == "torch._utils" and name == "_rebuild_tensor_v2":
            return _rebuild_tensor
        if module == "torch._utils" and name == "_rebuild_parameter":
            return lambda data, *_: data
        if module == "torch" and name in _DTYPES:
            return _Storage(_DTYPES[name])
        return _Inert

    def persistent_load(self, pid: Any) -> np.ndarray:
        _, storage, key = pid[:3]
        if key not in self._cache:
            self._cache[key] = np.frombuffer(self._archive.read(f"{self._prefix}data/{key}"), dtype=storage.dtype)
        return self._cache[key]


def load_tensors(path: str | Path) -> dict[str, np.ndarray]:
    """Return the ``state_dict`` of a checkpoint as NumPy arrays."""
    try:
        with zipfile.ZipFile(path) as archive:
            main = next(n for n in archive.namelist() if n.endswith("data.pkl"))
            data = _TensorUnpickler(archive, main[: -len("data.pkl")]).load()
    except WorkerError:
        raise
    except Exception as exc:
        raise WorkerError("model_corrupt", f"Could not read the model file: {exc}") from exc
    state = data.get("state_dict", data) if isinstance(data, dict) else {}
    tensors = {k: v for k, v in state.items() if isinstance(v, np.ndarray)}
    if not tensors:
        raise WorkerError("model_corrupt", "The model file contains no weights.")
    return tensors
