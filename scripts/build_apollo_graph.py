"""Build worker/resona_worker/models/apollo_graph.onnx, the network structure of Apollo.

    pip install onnx && python scripts/build_apollo_graph.py

The file holds no weights: every parameter is an "external" initializer that
``models/apollo.py`` fills in from the published checkpoint when it opens the session.
That way Apollo runs on the ONNX Runtime Resona already ships, without PyTorch.

Architecture: Li & Luo, "Apollo: Band-sequence Modeling for High-Quality Audio
Restoration" (2024). 80 bands (79 of 5 bins, one of 47), 6 blocks of band attention
followed by temporal convolution. The 79 equal bands are computed as one batched
MatMul instead of 79 convolutions.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

OUT = Path(__file__).parents[1] / "worker/resona_worker/models/apollo_graph.onnx"
DIM, HEADS, HEAD, BLOCKS, BANDS = 256, 8, 32, 6, 80
N_SMALL, SMALL, LAST = 79, 5, 47

nodes: list = []
inits: list = []
_n = 0


def op(kind: str, *inputs: str, outputs: int = 1, **attrs):
    global _n
    _n += 1
    outs = [f"t{_n}" if outputs == 1 else f"t{_n}_{i}" for i in range(outputs)]
    nodes.append(helper.make_node(kind, list(inputs), outs, **attrs))
    return outs[0] if outputs == 1 else outs


def const(value, dtype=np.int64) -> str:
    global _n
    _n += 1
    name = f"c{_n}"
    inits.append(numpy_helper.from_array(np.asarray(value, dtype=dtype), name))
    return name


def param(name: str, *shape: int) -> str:
    t = TensorProto(name=name, data_type=TensorProto.FLOAT, dims=shape, data_location=TensorProto.EXTERNAL)
    for k, v in (("location", "weights"), ("offset", "0"), ("length", str(4 * int(np.prod(shape))))):
        t.external_data.add(key=k, value=v)
    inits.append(t)
    return name


def f(value) -> str:
    return const(value, np.float32)


def rms_norm(x: str, axis: int, weight: str) -> str:
    mean = op("ReduceMean", op("Mul", x, x), const([axis]), keepdims=1)
    return op("Mul", op("Div", x, op("Sqrt", op("Add", mean, f(1e-5)))), weight)


def silu(x: str) -> str:
    return op("Mul", x, op("Sigmoid", x))


def encode(x: str, key: str, start: int, count: int, width: int) -> str:
    """[C, 2, F, T] -> [C, count, DIM, T]"""
    band = op("Slice", x, const([start]), const([start + count * width]), const([2]))
    band = op("Transpose", op("Reshape", band, const([0, 2, count, width, -1])), perm=[0, 2, 1, 3, 4])
    band = op("Reshape", band, const([0, count, 2 * width, -1]))  # real bins, then imaginary bins
    power = op("Sqrt", op("Add", op("ReduceSum", op("Mul", band, band), const([2]), keepdims=1),
                          f(np.finfo(np.float32).eps)))
    feat = op("Concat", op("Div", band, power), op("Log", power), axis=2)
    feat = rms_norm(feat, 2, param(f"{key}.norm", count, 2 * width + 1, 1))
    return op("Add", op("MatMul", param(f"{key}.weight", count, DIM, 2 * width + 1), feat),
              param(f"{key}.bias", count, DIM, 1))


def decode(x: str, key: str, start: int, count: int, width: int) -> str:
    """[C, BANDS, DIM, T] -> [C, 2, count * width, T]"""
    band = op("Slice", x, const([start]), const([start + count]), const([1]))
    band = rms_norm(band, 2, param(f"{key}.norm", count, DIM, 1))
    band = op("Add", op("MatMul", param(f"{key}.weight", count, 4 * width, DIM), band),
              param(f"{key}.bias", count, 4 * width, 1))
    value, gate = op("Split", band, outputs=2, axis=2, num_outputs=2)
    band = op("Reshape", op("Mul", value, op("Sigmoid", gate)), const([0, count, 2, width, -1]))
    return op("Reshape", op("Transpose", band, perm=[0, 2, 1, 3, 4]), const([0, 2, count * width, -1]))


def rotate(x: str, cos: str, sin: str) -> str:
    pairs = op("Reshape", x, const([0, 0, 0, HEAD // 2, 2]))
    turned = op("Mul", op("Gather", pairs, const([1, 0]), axis=4), f([-1.0, 1.0]))
    turned = op("Reshape", turned, const([0, 0, 0, HEAD]))
    return op("Add", op("Mul", x, cos), op("Mul", turned, sin))


def block(x: str, i: int, cos: str, sin: str, frames: str) -> str:
    k = f"net.{i}"
    # Attention across the bands of each frame: [C, T, BANDS, DIM]. The attention itself is
    # done on [C * T, HEADS, BANDS, HEAD] because DirectML has no MatMul for five dimensions.
    h = op("Transpose", x, perm=[0, 3, 1, 2])
    qkv = op("MatMul", rms_norm(h, 3, param(f"{k}.att_norm", DIM)), param(f"{k}.qkv", DIM, 3 * DIM))
    qkv = op("Transpose", op("Reshape", qkv, const([-1, BANDS, HEADS, 3 * HEAD])), perm=[0, 2, 1, 3])
    q, key, v = op("Split", qkv, outputs=3, axis=3, num_outputs=3)
    q, key = rotate(q, cos, sin), rotate(key, cos, sin)
    att = op("MatMul", q, op("Transpose", key, perm=[0, 1, 3, 2]))
    att = op("MatMul", op("Softmax", op("Mul", att, f(HEAD ** -0.5)), axis=-1), v)
    att = op("Reshape", op("Transpose", att, perm=[0, 2, 1, 3]),
             op("Concat", const([-1]), frames, const([BANDS, DIM]), axis=0))
    h = op("Add", op("MatMul", att, param(f"{k}.att_out", DIM, DIM)), h)
    m = silu(op("MatMul", rms_norm(h, 3, param(f"{k}.mlp_norm", DIM)), param(f"{k}.mlp_in", DIM, 8 * DIM)))
    gate, z = op("Split", m, outputs=2, axis=3, num_outputs=2)
    h = op("Add", h, op("MatMul", op("Mul", silu(gate), z), param(f"{k}.mlp_out", 4 * DIM, DIM)))
    # Convolution along time of each band: [C * BANDS, DIM, T]
    return op("Reshape", op("Transpose", h, perm=[0, 2, 3, 1]), op("Concat", const([-1, DIM]), frames, axis=0))


def conv_block(h: str, k: str) -> str:
    y = op("Conv", h, param(f"{k}.dw", DIM, 1, 7), param(f"{k}.dw_bias", DIM), group=DIM, pads=[3, 3])
    y = rms_norm(y, 1, param(f"{k}.norm", DIM, 1))
    y = silu(op("Conv", y, param(f"{k}.up", 4 * DIM, DIM, 1), param(f"{k}.up_bias", 4 * DIM)))
    y = op("Conv", y, param(f"{k}.down", DIM, 4 * DIM, 1), param(f"{k}.down_bias", DIM))
    return op("Add", h, y)


def main() -> None:
    angle = np.arange(BANDS)[:, None] / 10000.0 ** (np.arange(0, HEAD, 2) / HEAD)
    cos, sin = f(np.repeat(np.cos(angle), 2, axis=1)), f(np.repeat(np.sin(angle), 2, axis=1))
    frames = op("Shape", "spec", start=3, end=4)
    split = N_SMALL * SMALL
    x = op("Concat", encode("spec", "in.small", 0, N_SMALL, SMALL), encode("spec", "in.last", split, 1, LAST), axis=1)
    for i in range(BLOCKS):
        h = block(x, i, cos, sin, frames)
        for j in range(3):
            h = conv_block(h, f"net.{i}.conv.{j}")
        x = op("Reshape", h, op("Concat", const([-1, BANDS, DIM]), frames, axis=0))
    out = op("Concat", decode(x, "out.small", 0, N_SMALL, SMALL), decode(x, "out.last", N_SMALL, 1, LAST), axis=2)
    nodes.append(helper.make_node("Identity", [out], ["restored"]))
    shape = ["channels", 2, split + LAST, "frames"]
    graph = helper.make_graph(
        nodes, "apollo",
        [helper.make_tensor_value_info("spec", TensorProto.FLOAT, shape)],
        [helper.make_tensor_value_info("restored", TensorProto.FLOAT, shape)], inits)
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=9,
                              producer_name="resona", doc_string="Apollo network structure; no weights included.")
    onnx.shape_inference.infer_shapes(model, strict_mode=False)
    OUT.write_bytes(model.SerializeToString())
    print(f"{OUT} ({OUT.stat().st_size / 1024:.0f} KB, {len(nodes)} nodes)")


if __name__ == "__main__":
    main()
