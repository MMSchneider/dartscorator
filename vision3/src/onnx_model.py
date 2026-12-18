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

"""DeepDarts inference through OpenCV DNN for CPUs without AVX."""

import cv2
import numpy as np


def sigmoid(values):
    return 1.0 / (1.0 + np.exp(-np.clip(values, -80.0, 80.0)))


class OnnxPredictor:
    def __init__(self, path, config, threshold):
        self.net = cv2.dnn.readNetFromONNX(str(path))
        self.outputs = self.net.getUnconnectedOutLayersNames()
        self.size = int(config.data.input_size)
        self.levels = dict(zip(config.model.strides, zip(config.model.scaled_anchors, config.model.xyscale)))
        self.threshold = threshold
        self.iou = float(config.eval.iou_threshold)

    def __call__(self, batch):
        self.net.setInput(np.ascontiguousarray(batch.transpose(0, 3, 1, 2)))
        boxes, scores = [], []
        # Keep the original spatial dart response before thresholding and NMS.
        # The auxiliary heads consume these maps without another network pass.
        maps = []
        for output in self.net.forward(self.outputs):
            probabilities = sigmoid(output[0, ..., 4:5]) * sigmoid(output[0, ..., 5:])
            heat = probabilities[..., -1]
            maps.append(cv2.resize(heat.max(axis=-1), (15, 15), interpolation=cv2.INTER_AREA))
            height, width, count, _ = output.shape[1:]
            stride = self.size // height
            anchors, scale = self.levels[stride]
            grid = np.stack(np.meshgrid(np.arange(width), np.arange(height)), axis=-1).astype(np.float32)
            center = (sigmoid(output[0, ..., :2]) * scale - (scale - 1) / 2 + grid[:, :, None]) / width
            size = np.exp(np.clip(output[0, ..., 2:4], -10, 10)) * np.asarray(anchors, np.float32) / self.size
            boxes.append(np.concatenate([center - size / 2, size], axis=-1).reshape(height * width * count, 4))
            scores.append(probabilities.reshape(height * width * count, -1))

        self.maps = np.asarray(maps, np.float32).ravel()
        boxes = np.concatenate(boxes)
        scores = np.concatenate(scores)
        kept = []
        for class_id, class_scores in enumerate(scores.T):
            eligible = np.flatnonzero(class_scores > self.threshold)
            if not len(eligible):
                continue
            chosen = cv2.dnn.NMSBoxes(boxes[eligible].tolist(), class_scores[eligible].tolist(), self.threshold, self.iou)
            kept.extend((class_scores[index], class_id, index) for index in eligible[np.asarray(chosen, dtype=int).ravel()])
        kept.sort(key=lambda result: result[0], reverse=True)
        kept = kept[:20]
        selected = boxes[[index for _, _, index in kept]]
        x, y, w, h = selected.T
        coords = np.clip(np.stack([y, x, y + h, x + w], axis=-1), 0, 1)
        return coords[None], np.array([[s for s, _, _ in kept]]), np.array([[c for _, c, _ in kept]]), [len(kept)]
