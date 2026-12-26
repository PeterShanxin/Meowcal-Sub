"""Set a model's subnormal float weights to zero, leaving every other byte alone.

    python core/models/ppocr/zero_subnormals.py SOURCE.onnx OUTPUT.onnx

Needs the `onnx` and `numpy` packages. See README.md in this directory.
"""

import sys
from pathlib import Path

import numpy as np
import onnx


def float_weights(graph):
    yield from (t for t in graph.initializer if t.data_type == onnx.TensorProto.FLOAT)
    for node in graph.node:
        for attribute in node.attribute if node.op_type == "Constant" else ():
            if attribute.t.data_type == onnx.TensorProto.FLOAT:
                yield attribute.t


def main(source, output):
    original = Path(source).read_bytes()
    changed = bytearray(original)
    zeroed = 0
    for tensor in float_weights(onnx.load_from_string(original).graph):
        weights = np.frombuffer(tensor.raw_data, "<f4").copy()
        subnormal = (weights != 0) & (np.abs(weights) < np.finfo(np.float32).tiny)
        if not subnormal.any():
            continue
        if original.count(tensor.raw_data) != 1:
            raise SystemExit(f"{tensor.name}: weights are not stored exactly once")
        weights[subnormal] = 0
        start = original.index(tensor.raw_data)
        changed[start : start + len(tensor.raw_data)] = weights.tobytes()
        zeroed += int(subnormal.sum())
    Path(output).write_bytes(changed)
    print(f"{zeroed} subnormal weights set to zero")


if __name__ == "__main__":
    main(*sys.argv[1:])
