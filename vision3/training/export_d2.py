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

"""Export the two refined D2 detection heads into the frozen OpenCV ONNX graph."""

import hashlib
from pathlib import Path

import cv2
import numpy as np


def export_heads(model, template, destination, frame):
    """Update only trainable convolutions and require raw-logit parity on a real image."""
    import onnx
    from onnx import numpy_helper

    graph = onnx.load(template)
    weights = {item.name: item for item in graph.graph.initializer}
    for number in (17, 20):
        name = f"yolo_conv2d_{number}"
        kernel, bias = model.get_layer(name).get_weights()
        nodes = [node for node in graph.graph.node if node.op_type == "Conv" and f"/{name}/" in node.name]
        if len(nodes) != 1 or len(nodes[0].input) != 3:
            raise ValueError(f"Incompatible ONNX template for {name}")
        # Keras stores HWIO, while ONNX Conv uses OIHW.
        for key, array in zip(nodes[0].input[1:], (kernel.transpose(3, 2, 0, 1), bias)):
            if tuple(weights[key].dims) != array.shape or not np.isfinite(array).all():
                raise ValueError(f"Invalid weights for {key}")
            weights[key].CopyFrom(numpy_helper.from_array(array.astype(np.float32), key))
    onnx.checker.check_model(graph)
    data = graph.SerializeToString()
    net = cv2.dnn.readNetFromONNX(np.frombuffer(data, np.uint8))
    side = model.input_shape[1]
    batch = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB), (side, side))[None].astype(np.float32) / 255
    expected = model(batch, training=False)
    net.setInput(np.ascontiguousarray(batch.transpose(0, 3, 1, 2)))
    outputs = net.forward(net.getUnconnectedOutLayersNames())
    if len(outputs) != 2 or len(expected) != 2:
        raise ValueError("Expected both D2 prediction scales")
    errors = []
    for keras_output, actual in zip(expected, outputs):
        reference = keras_output.numpy()
        if not np.isfinite(reference).all() or not np.isfinite(actual).all():
            raise ValueError("Non-finite detector output")
        np.testing.assert_allclose(actual, reference, rtol=.001, atol=.005)
        errors.append(float(np.max(np.abs(actual - reference))))
    Path(destination).write_bytes(data)
    return dict(sha256=hashlib.sha256(data).hexdigest(), maxLogitError=max(errors))


def match_tips(truth, predicted, size):
    """Match distinct tips within 2% of the square input side, minimizing total pixel error.

    Each frame has at most three darts. Enumerate the tiny assignment space so two
    predictions near one label cannot count as two correctly located darts.
    """
    from itertools import permutations

    distances = np.linalg.norm(np.asarray(truth).reshape(-1, 1, 2) -
                               np.asarray(predicted).reshape(1, -1, 2), axis=-1)
    if distances.shape[0] > distances.shape[1]:
        distances = distances.T
    options = []
    for order in permutations(range(distances.shape[1]), distances.shape[0]):
        options.append([float(distances[i, j]) * size for i, j in enumerate(order) if distances[i, j] <= .02])
    return min(options, key=lambda errors: (-len(errors), sum(errors)))


def compare_validation(rows, active, candidate, cfg):
    """Compare actual OpenCV exports on a separate D2 validation split with known tip positions."""
    from src.board import score_from_keypoints
    from src.live import LiveDetector

    if rows.empty:
        raise ValueError("No independent D2 validation images")
    detectors = {key: LiveDetector(path, cfg) for key, path in (("active", active), ("candidate", candidate))}
    totals = {key: dict(correct=0, missed=0, extra=0, matched=0, errorPixels=0.) for key in detectors}
    for row in rows.itertuples():
        image = cv2.imread(row.img_path)
        points = np.asarray(row.xy, dtype=np.float32)
        score, _ = score_from_keypoints(points[:4], points[4:])
        if image is None or score is None or not 4 <= len(points) <= 7:
            raise ValueError("Invalid D2 validation sample")
        for key, detector in detectors.items():
            output = detector.detect(image, manual=True)
            tips = np.asarray([[d["x"], d["y"]] for d in output["darts"]]).reshape(-1, 2)
            errors = match_tips(points[4:], tips, cfg.data.input_size)
            metrics = totals[key]
            if output["board"]:
                estimate, _ = score_from_keypoints(np.asarray(output["board"]["anchors"]), tips)
                metrics["correct"] += int(estimate == score)
            metrics["matched"] += len(errors)
            metrics["missed"] += len(points) - 4 - len(errors)
            metrics["extra"] += len(tips) - len(errors)
            metrics["errorPixels"] += sum(errors)
    for metrics in totals.values():
        metrics["meanErrorPixels"] = metrics.pop("errorPixels") / metrics["matched"] if metrics["matched"] else None
    old, new = totals["active"], totals["candidate"]
    passed = (old["matched"] > 0 and new["matched"] > 0 and new["correct"] >= old["correct"]
              and new["missed"] <= old["missed"] and new["extra"] <= old["extra"]
              and new["meanErrorPixels"] <= old["meanErrorPixels"])
    return dict(images=len(rows), size=cfg.data.input_size, passed=passed, **totals)
