# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""One-off converter: DeepDarts (YOLOv4-tiny) TensorFlow checkpoints -> ONNX.

The published DeepDarts models (https://github.com/wmcnally/deep-darts) are TensorFlow 2.3
checkpoints of the ``yolov4`` package's ``YOLOv4Tiny`` class.  Loading them needs that old
stack, so this tool reads the variables once and writes a plain ONNX graph with every
BatchNorm folded into its convolution.  The Vision 2 service then only needs OpenCV.

The graph reproduces ``CSPDarknet53Tiny`` and ``PANetTiny`` of the reference code.  It outputs
the two raw prediction maps (stride 32 and stride 16); anchor/sigmoid decoding is done by
``app/model.py``.

Usage (needs ``pip install -r requirements-convert.txt``)::

    python tools/convert_model.py                    # converts every models/deepdarts_* folder
    python tools/convert_model.py models/deepdarts_d1 --output models/deepdarts_d1.onnx
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

import numpy as np

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")

#: Keras' default BatchNormalization epsilon, used by the reference ``YOLOConv2D``.
BN_EPSILON = 1e-3
LEAKY_SLOPE = 0.1
#: Square network input, in pixels.  The DeepDarts models were trained on 800x800 crops.
INPUT_SIZE = 800

# Layer-name prefixes of the two sub-models inside the checkpoint.
_BACKBONE = "csp_darknet53_tiny"
_NECK = "panet_tiny"


class GraphBuilder:
    """Collect ONNX nodes/initializers while the network is described layer by layer."""

    def __init__(self, reader):
        from onnx import helper

        self.helper = helper
        self.reader = reader
        self.nodes: list = []
        self.initializers: list = []
        self._counter = 0

    def _name(self, prefix: str) -> str:
        """Return a unique tensor/node name."""
        self._counter += 1
        return f"{prefix}_{self._counter}"

    def _tensor(self, name: str, array: np.ndarray) -> str:
        """Register ``array`` as an initializer and return its name."""
        from onnx import numpy_helper

        self.initializers.append(numpy_helper.from_array(array, name))
        return name

    def _variable(self, layer: str, path: str) -> np.ndarray:
        """Read one variable of a ``YOLOConv2D`` layer from the checkpoint."""
        return self.reader.get_tensor(f"{layer}/sequential/{path}/.ATTRIBUTES/VARIABLE_VALUE")

    def conv(self, x: str, layer: str, stride: int = 1, activation: bool = True) -> str:
        """Add ``YOLOConv2D``: [zero pad] + conv + BatchNorm (folded) + LeakyReLU."""
        kernel = self._variable(layer, "layer_with_weights-0/kernel")  # HWIO
        kh = kernel.shape[0]
        weights = kernel.transpose(3, 2, 0, 1).astype(np.float32)  # OIHW
        if activation:
            gamma = self._variable(layer, "layer_with_weights-1/gamma")
            beta = self._variable(layer, "layer_with_weights-1/beta")
            mean = self._variable(layer, "layer_with_weights-1/moving_mean")
            var = self._variable(layer, "layer_with_weights-1/moving_variance")
            scale = gamma / np.sqrt(var + BN_EPSILON)
            weights = weights * scale[:, None, None, None]
            bias = beta - mean * scale
        else:
            bias = self._variable(layer, "layer_with_weights-0/bias")
        # Stride 2 uses ZeroPadding2D(((1, 0), (1, 0))) + 'valid'; stride 1 uses 'same'.
        pads = [1, 1, 0, 0] if stride == 2 else [kh // 2] * 4
        out = self._name(layer + "_conv")
        self.nodes.append(self.helper.make_node(
            "Conv",
            [x, self._tensor(layer + "_w", weights), self._tensor(layer + "_b", bias.astype(np.float32))],
            [out], kernel_shape=[kh, kh], strides=[stride, stride], pads=pads, name=out))
        if not activation:
            return out
        act = self._name(layer + "_act")
        self.nodes.append(self.helper.make_node("LeakyRelu", [out], [act], alpha=LEAKY_SLOPE, name=act))
        return act

    def concat(self, inputs: list[str]) -> str:
        """Concatenate along the channel axis (NCHW)."""
        out = self._name("concat")
        self.nodes.append(self.helper.make_node("Concat", inputs, [out], axis=1, name=out))
        return out

    def second_half(self, x: str, channels: int) -> str:
        """``_, x2 = tf.split(x, 2, axis=-1)``: keep the second half of the channels."""
        out = self._name("split")
        starts = self._tensor(out + "_starts", np.array([channels // 2], dtype=np.int64))
        ends = self._tensor(out + "_ends", np.array([channels], dtype=np.int64))
        axes = self._tensor(out + "_axes", np.array([1], dtype=np.int64))
        self.nodes.append(self.helper.make_node("Slice", [x, starts, ends, axes], [out], name=out))
        return out

    def maxpool(self, x: str) -> str:
        """2x2 max pooling with stride 2 (the feature maps are always even here)."""
        out = self._name("pool")
        self.nodes.append(self.helper.make_node(
            "MaxPool", [x], [out], kernel_shape=[2, 2], strides=[2, 2], name=out))
        return out

    def upsample(self, x: str) -> str:
        """Bilinear x2 resize with half-pixel centres, matching ``UpSampling2D(interpolation='bilinear')``."""
        out = self._name("resize")
        roi = self._tensor(out + "_roi", np.array([], dtype=np.float32))
        scales = self._tensor(out + "_scales", np.array([1, 1, 2, 2], dtype=np.float32))
        self.nodes.append(self.helper.make_node(
            "Resize", [x, roi, scales], [out], mode="linear",
            coordinate_transformation_mode="half_pixel", name=out))
        return out


def _csp_block(b: GraphBuilder, x: str, channels: int, first: int) -> tuple[str, str]:
    """One tiny CSP block: conv, keep half, two 3x3 convs, concat, 1x1 conv.

    Returns the block's first convolution output (concatenated again by the caller) and the 1x1 output.
    """
    block_in = b.conv(x, f"{_BACKBONE}/conv{first}")
    half = b.second_half(block_in, channels)
    a = b.conv(half, f"{_BACKBONE}/conv{first + 1}")
    c = b.conv(a, f"{_BACKBONE}/conv{first + 2}")
    merged = b.concat([c, a])
    return block_in, b.conv(merged, f"{_BACKBONE}/conv{first + 3}")


def build_model(reader):
    """Build the ONNX ``ModelProto`` for a DeepDarts YOLOv4-tiny checkpoint reader."""
    from onnx import TensorProto, helper

    b = GraphBuilder(reader)
    x = b.conv("input", f"{_BACKBONE}/conv0", stride=2)
    x = b.conv(x, f"{_BACKBONE}/conv1", stride=2)

    block_in, out = _csp_block(b, x, 64, 2)
    x = b.maxpool(b.concat([block_in, out]))
    block_in, out = _csp_block(b, x, 128, 6)
    x = b.maxpool(b.concat([block_in, out]))
    # conv13 is also the stride-16 route used by the neck.
    block_in, route1 = _csp_block(b, x, 256, 10)
    x = b.maxpool(b.concat([block_in, route1]))
    route2 = b.conv(x, f"{_BACKBONE}/conv14")

    x1 = b.conv(route2, f"{_NECK}/conv15")
    pred_large = b.conv(b.conv(x1, f"{_NECK}/conv16"), f"{_NECK}/conv17", activation=False)
    x1 = b.upsample(b.conv(x1, f"{_NECK}/conv18"))
    x1 = b.concat([x1, route1])
    pred_medium = b.conv(b.conv(x1, f"{_NECK}/conv19"), f"{_NECK}/conv20", activation=False)

    # Name the outputs by stride so the runtime does not depend on node order.
    b.nodes.append(helper.make_node("Identity", [pred_medium], ["stride16"], name="stride16"))
    b.nodes.append(helper.make_node("Identity", [pred_large], ["stride32"], name="stride32"))
    graph = helper.make_graph(
        b.nodes, "deepdarts_yolov4_tiny",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 3, INPUT_SIZE, INPUT_SIZE])],
        [helper.make_tensor_value_info("stride16", TensorProto.FLOAT, [1, 30, INPUT_SIZE // 16, INPUT_SIZE // 16]),
         helper.make_tensor_value_info("stride32", TensorProto.FLOAT, [1, 30, INPUT_SIZE // 32, INPUT_SIZE // 32])],
        initializer=b.initializers)
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 11)])
    model.ir_version = 7
    return model


def convert(model_dir: Path, output: Path) -> None:
    """Convert ``model_dir/weights`` (a TF checkpoint) to the ONNX file ``output``."""
    import onnx
    import tensorflow as tf

    reader = tf.train.load_checkpoint(str(model_dir / "weights"))
    model = build_model(reader)
    onnx.checker.check_model(model)
    output.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, str(output))
    print(f"{model_dir} -> {output} ({output.stat().st_size / 1e6:.1f} MB)")


def main() -> None:
    """Command-line entry point."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("model_dir", nargs="?", type=Path, help="folder with the TF checkpoint ('weights.index')")
    parser.add_argument("--output", type=Path, help="ONNX file to write (default: <model_dir>.onnx)")
    args = parser.parse_args()
    models = Path(__file__).resolve().parent.parent / "models"
    folders = [args.model_dir] if args.model_dir else sorted(models.glob("deepdarts_*/"))
    if not folders:
        parser.error(f"no deepdarts_* checkpoint folders found in {models}")
    for folder in folders:
        folder = folder.resolve()
        convert(folder, args.output if args.output and args.model_dir else folder.with_suffix(".onnx"))


if __name__ == "__main__":
    main()
