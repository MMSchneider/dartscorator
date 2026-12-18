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

"""Recalibrate and score DeepDarts detections in webcam frames."""

from __future__ import annotations

import threading

import cv2
import numpy as np

from predict import extract_keypoints_from_nms, load_trained_model
from src.board import R_DOUBLE_OUTER, compute_homography, score_point_mm, warp_points


_ANGLES = np.linspace(0, 2 * np.pi, 48, endpoint=False)
_DOUBLE_RING = R_DOUBLE_OUTER * np.column_stack((np.cos(_ANGLES), np.sin(_ANGLES)))


def square_crop(width, height, center_x, center_y, side):
    side = min(min(width, height), max(1, round(side)))
    left = min(width - side, max(0, round(center_x - side / 2)))
    top = min(height - side, max(0, round(center_y - side / 2)))
    return left, top, side, side


def search_crops(width, height):
    """Cover the image with overlapping square views at several scales."""
    shortest = min(width, height)
    crops = [(0, 0, width, height)]
    for scale in (1, 0.72, 0.50):
        side = round(shortest * scale)
        # A step at most half the crop size gives neighboring views enough overlap.
        columns = np.linspace(0, width - side, int(np.ceil((width - side) / (side / 2))) + 1)
        rows = np.linspace(0, height - side, int(np.ceil((height - side) / (side / 2))) + 1)
        crops.extend((round(x), round(y), side, side) for y in rows for x in columns)
    return list(dict.fromkeys(crops))


class LiveDetector:
    def __init__(self, weights, config, threshold=None):
        self.size = int(config.data.input_size)
        self.max_darts = min(3, int(config.eval.max_darts))
        score_threshold = float(config.eval.score_threshold if threshold is None else threshold)
        self.threshold = score_threshold
        self.lock = threading.Lock()

        if weights.suffix == ".onnx":
            from src.onnx_model import OnnxPredictor

            self.inference = OnnxPredictor(weights, config, score_threshold)
        else:
            self.inference = self.tensorflow_predictor(weights, config, score_threshold)
        self.inference(np.zeros((1, self.size, self.size, 3), dtype=np.float32))

    def tensorflow_predictor(self, weights, config, score_threshold):
        import tensorflow as tf

        from src.model import postprocess_predictions

        model = load_trained_model(weights, self.size, int(config.data.num_classes))

        @tf.function(input_signature=[tf.TensorSpec((1, self.size, self.size, 3), tf.float32)])
        def inference(batch):
            return postprocess_predictions(
                model(batch, training=False),
                scaled_anchors=config.model.scaled_anchors,
                strides=config.model.strides,
                xyscale=config.model.xyscale,
                input_size=self.size,
                score_threshold=score_threshold,
                iou_threshold=float(config.eval.iou_threshold),
            )

        return lambda batch: tuple(item.numpy() for item in inference(batch))

    def detect(self, frame, hint=None, scan=0, manual=False):
        height, width = frame.shape[:2]
        shortest = min(width, height)
        primary = square_crop(width, height, width / 2, height / 2, shortest)
        if hint:
            cx, cy, scale = hint
            primary = square_crop(width, height, cx * width, cy * height, scale * shortest)
        # Keep the scan order fixed as the tracking crop changes.
        if manual:
            crops = [(0, 0, width, height)]
        else:
            search = search_crops(width, height)
            fallback = search[scan % len(search)]
            crops = [primary] if fallback == primary else [primary, fallback]

        best_unscored = []
        best_maps = None
        for left, top, crop_width, crop_height in crops:
            crop = frame[top : top + crop_height, left : left + crop_width]
            rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
            image = cv2.resize(rgb, (self.size, self.size))
            batch = image[np.newaxis].astype(np.float32) / 255.0
            with self.lock:
                boxes, scores, classes, counts = self.inference(batch)
                maps = getattr(self.inference, "maps", None)
            cal, tips, confidence = extract_keypoints_from_nms(
                boxes[0], scores[0], classes[0], int(counts[0]), max_darts=self.max_darts,
            )
            size = np.array([crop_width, crop_height], dtype=np.float32)
            origin = np.array([left, top], dtype=np.float32)
            image_tips = origin + tips * size
            darts = [
                {"x": float(x / width), "y": float(y / height), "confidence": float(probability)}
                for (x, y), probability in zip(image_tips, confidence)
            ]
            # A calibrated host can still score tips without fresh landmarks. Preserve
            # the matching heatmaps even on an empty frame with no candidate tips.
            if (best_maps is None and not best_unscored) or sum(confidence) > sum(
                dart["confidence"] for dart in best_unscored
            ):
                best_unscored = darts
                best_maps = maps
            if cal is None:
                continue

            outline = cal[[0, 3, 1, 2]]
            if not cv2.isContourConvex(outline) or cv2.contourArea(outline) < 0.025:
                continue
            transform = compute_homography(cal)
            if transform is None:
                continue
            inverse = np.linalg.inv(transform)
            denominators = _DOUBLE_RING @ inverse[2, :2] + inverse[2, 2]
            if np.min(denominators) <= 0 <= np.max(denominators):
                continue
            ring = warp_points(_DOUBLE_RING, inverse)
            if not np.all(np.isfinite(ring)) or np.any(ring < -0.003) or np.any(ring > 1.003):
                continue

            # Only a view containing the full scoring area can confirm an empty board.
            mm_tips = warp_points(tips, transform)
            if not np.all(np.isfinite(mm_tips)):
                continue
            for dart, (x, y) in zip(darts, mm_tips):
                score, label = score_point_mm(float(x), float(y))
                dart.update(boardX=float(x / R_DOUBLE_OUTER), boardY=float(y / R_DOUBLE_OUTER),
                            score=score, label=label)

            image_ring = origin + ring * size
            low, high = image_ring.min(axis=0), image_ring.max(axis=0)
            center = (low + high) / 2
            # Match the framing the model was trained on, with space around the double ring.
            next_side = min(shortest, max(high - low) / 0.75)
            frame_size = np.array([width, height], dtype=np.float32)
            return {
                "_maps": maps,
                "board": {
                    "anchors": ((origin + cal * size) / frame_size).tolist(),
                    "ring": (image_ring / frame_size).tolist(),
                    "region": [float(center[0] / width), float(center[1] / height),
                               float(next_side / shortest)],
                },
                "darts": darts,
            }
        return {"board": None, "darts": best_unscored, "_maps": best_maps}
