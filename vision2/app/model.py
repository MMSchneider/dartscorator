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

"""DeepDarts keypoint detector: runs the ONNX YOLOv4-tiny and decodes its output.

DeepDarts (https://github.com/wmcnally/deep-darts) models every keypoint as a tiny object:
class 0 is a dart tip, classes 1-4 are the four calibration points on the outer edge of the
double ring (see ``scoring.py`` for where they sit).  The network takes a square 800x800 crop
that contains the whole board and returns two raw prediction maps (strides 16 and 32), which
are decoded here with the anchors of the reference ``yolov4`` implementation.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

INPUT_SIZE = 800
NUM_CLASSES = 5
#: Class ids: 0 = dart tip, 1..4 = calibration points (top, bottom, left, right of the board).
CLASS_DART = 0
#: Pixel anchors per output stride, three (width, height) pairs each (``yolov4`` tiny defaults).
ANCHORS = {
    16: np.array([[23, 27], [37, 58], [81, 82]], dtype=np.float32),
    32: np.array([[81, 82], [135, 169], [344, 319]], dtype=np.float32),
}
#: ``xyscale`` of the reference head; it slightly widens the sigmoid range of the box centre.
XY_SCALE = 1.05


@dataclass(frozen=True)
class Detection:
    """One detected keypoint.

    ``x``/``y`` are the box centre and ``w``/``h`` its size, all as fractions (0..1) of the
    square crop that was fed to the network.  ``score`` is objectness times class probability.
    """

    x: float
    y: float
    w: float
    h: float
    cls: int
    score: float


def decode_outputs(maps: dict[int, np.ndarray], score_threshold: float = 0.25) -> np.ndarray:
    """Turn raw prediction maps into candidate boxes.

    ``maps`` maps a stride (16/32) to the raw ``(1, 3 * (5 + classes), H, W)`` network output.
    Returns an array of ``[x, y, w, h, class, score]`` rows (normalised to 0..1) whose
    objectness times best class probability exceeds ``score_threshold``.
    """
    rows = []
    for stride, raw in maps.items():
        _, channels, height, width = raw.shape
        per_anchor = channels // 3
        # (3, 5 + classes, H, W) -> (H, W, 3, 5 + classes)
        grid = raw[0].reshape(3, per_anchor, height, width).transpose(2, 3, 0, 1)
        sig = 1.0 / (1.0 + np.exp(-grid))
        score = sig[..., 4] * sig[..., 5:].max(axis=-1)
        ys, xs, anchors = np.nonzero(score > score_threshold)
        if not len(ys):
            continue
        picked = sig[ys, xs, anchors]
        pred = grid[ys, xs, anchors]
        centre_x = ((picked[:, 0] - 0.5) * XY_SCALE + 0.5 + xs) / width
        centre_y = ((picked[:, 1] - 0.5) * XY_SCALE + 0.5 + ys) / height
        size = ANCHORS[stride][anchors] / INPUT_SIZE * np.exp(pred[:, 2:4])
        classes = picked[:, 5:].argmax(axis=-1)
        rows.append(np.column_stack([centre_x, centre_y, size, classes, score[ys, xs, anchors]]))
    return np.concatenate(rows) if rows else np.zeros((0, 6), dtype=np.float32)


def _diou(box: np.ndarray, others: np.ndarray) -> np.ndarray:
    """Distance-IoU between one ``[x, y, w, h]`` box and an array of them."""
    half, other_half = box[2:4] / 2, others[:, 2:4] / 2
    low = np.maximum(box[:2] - half, others[:, :2] - other_half)
    high = np.minimum(box[:2] + half, others[:, :2] + other_half)
    inter = np.prod(np.clip(high - low, 0, None), axis=1)
    union = box[2] * box[3] + others[:, 2] * others[:, 3] - inter
    iou = inter / np.maximum(union, 1e-9)
    enclose_low = np.minimum(box[:2] - half, others[:, :2] - other_half)
    enclose_high = np.maximum(box[:2] + half, others[:, :2] + other_half)
    diagonal = np.sum((enclose_high - enclose_low) ** 2, axis=1)
    centres = np.sum((others[:, :2] - box[:2]) ** 2, axis=1)
    return iou - centres / np.maximum(diagonal, 1e-9)


def non_max_suppression(candidates: np.ndarray, threshold: float = 0.3) -> list[Detection]:
    """Per-class greedy DIoU non-maximum suppression, as in the reference implementation.

    Boxes that are not fully inside the crop or are smaller than 4 px are dropped first, like
    the reference does.  Results are ordered by descending score.
    """
    if not len(candidates):
        return []
    half = candidates[:, 2:4] / 2
    inside = ((candidates[:, :2] - half) >= 0).all(axis=1) & ((candidates[:, :2] + half) <= 1).all(axis=1)
    big = (candidates[:, 2:4] > 4 / INPUT_SIZE).all(axis=1)
    candidates = candidates[inside & big]
    kept: list[Detection] = []
    for cls in np.unique(candidates[:, 4]):
        group = candidates[candidates[:, 4] == cls]
        group = group[np.argsort(-group[:, 5])]
        while len(group):
            best, group = group[0], group[1:]
            kept.append(Detection(*(float(v) for v in best[:4]), int(best[4]), float(best[5])))
            if len(group):
                group = group[_diou(best[:4], group[:, :4]) < threshold]
    return sorted(kept, key=lambda item: -item.score)


class DartModel:
    """ONNX DeepDarts network executed with OpenCV's DNN module (CPU)."""

    def __init__(self, path: Path, score_threshold: float = 0.25, nms_threshold: float = 0.3):
        """Load the ONNX file at ``path``; raises ``FileNotFoundError``/``cv2.error`` if unusable."""
        if not path.is_file():
            raise FileNotFoundError(f"Model file {path.name} not found. Run tools/convert_model.py first.")
        self.path = path
        self.score_threshold = score_threshold
        self.nms_threshold = nms_threshold
        self._net = cv2.dnn.readNetFromONNX(str(path))
        self._outputs = ["stride16", "stride32"]

    def detect(self, crop_bgr: np.ndarray) -> list[Detection]:
        """Detect keypoints in a square BGR crop of the board.

        The crop is resized to 800x800.  Returned coordinates are fractions of the crop.
        """
        blob = cv2.dnn.blobFromImage(crop_bgr, 1 / 255.0, (INPUT_SIZE, INPUT_SIZE), swapRB=True, crop=False)
        self._net.setInput(blob)
        out16, out32 = self._net.forward(self._outputs)
        candidates = decode_outputs({16: out16, 32: out32}, self.score_threshold)
        return non_max_suppression(candidates, self.nms_threshold)
