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

"""YOLOv4 CIoU + focal objectness + BCE classification loss for DeepDarts."""

from __future__ import annotations

import math
import tensorflow as tf

from src.model import decode_yolo_head


def bbox_iou(boxes1: tf.Tensor, boxes2: tf.Tensor) -> tf.Tensor:
    """Compute standard IoU between boxes1 and boxes2 in [cx, cy, w, h] format."""
    b1_xy = boxes1[..., :2]
    b1_wh = boxes1[..., 2:4]
    b2_xy = boxes2[..., :2]
    b2_wh = boxes2[..., 2:4]

    b1_min = b1_xy - b1_wh * 0.5
    b1_max = b1_xy + b1_wh * 0.5
    b2_min = b2_xy - b2_wh * 0.5
    b2_max = b2_xy + b2_wh * 0.5

    inter_min = tf.maximum(b1_min, b2_min)
    inter_max = tf.minimum(b1_max, b2_max)
    inter_wh = tf.maximum(inter_max - inter_min, 0.0)
    inter_area = inter_wh[..., 0] * inter_wh[..., 1]

    b1_area = tf.maximum(b1_wh[..., 0], 0.0) * tf.maximum(b1_wh[..., 1], 0.0)
    b2_area = tf.maximum(b2_wh[..., 0], 0.0) * tf.maximum(b2_wh[..., 1], 0.0)
    union_area = b1_area + b2_area - inter_area + 1e-7
    return inter_area / union_area


def bbox_ciou(boxes1: tf.Tensor, boxes2: tf.Tensor) -> tf.Tensor:
    """Compute Complete IoU (CIoU) between predicted and target boxes in [cx, cy, w, h] format."""
    b1_xy = boxes1[..., :2]
    b1_wh = tf.maximum(boxes1[..., 2:4], 1e-6)
    b2_xy = boxes2[..., :2]
    b2_wh = tf.maximum(boxes2[..., 2:4], 1e-6)

    b1_min = b1_xy - b1_wh * 0.5
    b1_max = b1_xy + b1_wh * 0.5
    b2_min = b2_xy - b2_wh * 0.5
    b2_max = b2_xy + b2_wh * 0.5

    inter_min = tf.maximum(b1_min, b2_min)
    inter_max = tf.minimum(b1_max, b2_max)
    inter_wh = tf.maximum(inter_max - inter_min, 0.0)
    inter_area = inter_wh[..., 0] * inter_wh[..., 1]

    b1_area = b1_wh[..., 0] * b1_wh[..., 1]
    b2_area = b2_wh[..., 0] * b2_wh[..., 1]
    union_area = b1_area + b2_area - inter_area + 1e-7
    iou = inter_area / union_area

    enclose_min = tf.minimum(b1_min, b2_min)
    enclose_max = tf.maximum(b1_max, b2_max)
    enclose_wh = tf.maximum(enclose_max - enclose_min, 0.0)
    c2 = tf.reduce_sum(tf.square(enclose_wh), axis=-1) + 1e-7

    rho2 = tf.reduce_sum(tf.square(b1_xy - b2_xy), axis=-1)
    diou = iou - rho2 / c2

    v = (4.0 / (math.pi ** 2)) * tf.square(
        tf.atan(b2_wh[..., 0] / b2_wh[..., 1]) - tf.atan(b1_wh[..., 0] / b1_wh[..., 1])
    )
    alpha = tf.stop_gradient(v / tf.maximum(1.0 - iou + v, 1e-7))
    ciou = diou - alpha * v
    return tf.clip_by_value(ciou, -1.0, 1.0)


def compute_scale_loss(
    raw_pred: tf.Tensor,
    label: tf.Tensor,
    gt_bboxes: tf.Tensor,
    anchors_px: tf.Tensor,
    stride: int,
    xyscale: float,
    input_size: int,
    iou_loss_thresh: float = 0.5,
) -> tuple[tf.Tensor, tf.Tensor, tf.Tensor, tf.Tensor]:
    """Compute (total_loss, ciou_loss, conf_loss, prob_loss) for a single YOLO scale."""
    raw_pred = tf.cast(raw_pred, tf.float32)
    label = tf.cast(label, tf.float32)
    gt_bboxes = tf.cast(gt_bboxes, tf.float32)

    pred_xywh, pred_conf, _ = decode_yolo_head(raw_pred, anchors_px, stride, xyscale)
    raw_conf = raw_pred[..., 4:5]
    raw_prob = raw_pred[..., 5:]

    label_xywh = label[..., 0:4]
    respond_bbox = label[..., 4:5]
    label_prob = label[..., 5:]

    # 1. CIoU box regression loss (weighted toward small keypoint boxes)
    ciou = tf.expand_dims(bbox_ciou(pred_xywh, label_xywh), axis=-1)
    bbox_loss_scale = 2.0 - (label_xywh[..., 2:3] * label_xywh[..., 3:4]) / float(input_size ** 2)
    ciou_loss = respond_bbox * bbox_loss_scale * (1.0 - ciou)

    # 2. Ignore mask for background predictions overlapping any GT box above iou_loss_thresh
    # pred_xywh: (B, G, G, A, 4) -> (B, G, G, A, 1, 4)
    # gt_bboxes: (B, M, 4) -> (B, 1, 1, 1, M, 4)
    iou = bbox_iou(
        tf.expand_dims(pred_xywh, axis=-2),
        tf.reshape(gt_bboxes, (-1, 1, 1, 1, tf.shape(gt_bboxes)[1], 4)),
    )
    max_iou = tf.expand_dims(tf.reduce_max(iou, axis=-1), axis=-1)
    respond_bgd = (1.0 - respond_bbox) * tf.cast(max_iou < iou_loss_thresh, tf.float32)

    # Focal weighting on objectness confidence
    conf_focal = tf.square(respond_bbox - pred_conf)
    conf_bce = tf.nn.sigmoid_cross_entropy_with_logits(labels=respond_bbox, logits=raw_conf)
    conf_loss = conf_focal * (respond_bbox * conf_bce + respond_bgd * conf_bce)

    # 3. Class probability BCE loss (only on positive anchor cells)
    prob_bce = tf.nn.sigmoid_cross_entropy_with_logits(labels=label_prob, logits=raw_prob)
    prob_loss = respond_bbox * prob_bce

    # Sum over spatial, anchor, and channel dimensions; mean over batch
    ciou_loss = tf.reduce_mean(tf.reduce_sum(ciou_loss, axis=[1, 2, 3, 4]))
    conf_loss = tf.reduce_mean(tf.reduce_sum(conf_loss, axis=[1, 2, 3, 4]))
    prob_loss = tf.reduce_mean(tf.reduce_sum(prob_loss, axis=[1, 2, 3, 4]))
    total_loss = ciou_loss + conf_loss + prob_loss
    return total_loss, ciou_loss, conf_loss, prob_loss


def compute_total_loss(
    raw_outputs: list[tf.Tensor],
    targets: tuple[tf.Tensor, tf.Tensor, tf.Tensor, tf.Tensor],
    scaled_anchors: list[list[list[float]]],
    strides: list[int],
    xyscale: list[float],
    input_size: int,
    iou_loss_thresh: float = 0.5,
) -> dict[str, tf.Tensor]:
    """Compute DeepDarts YOLOv4-Tiny loss summed across both detection heads."""
    l0, b0, l1, b1 = targets
    anchors_0 = tf.constant(scaled_anchors[0], dtype=tf.float32)
    anchors_1 = tf.constant(scaled_anchors[1], dtype=tf.float32)

    t0, ciou0, conf0, prob0 = compute_scale_loss(
        raw_outputs[0], l0, b0, anchors_0, int(strides[0]), float(xyscale[0]), input_size, iou_loss_thresh
    )
    t1, ciou1, conf1, prob1 = compute_scale_loss(
        raw_outputs[1], l1, b1, anchors_1, int(strides[1]), float(xyscale[1]), input_size, iou_loss_thresh
    )

    return {
        "loss": t0 + t1,
        "output_1_loss": t0,
        "output_2_loss": t1,
        "ciou_loss": ciou0 + ciou1,
        "conf_loss": conf0 + conf1,
        "prob_loss": prob0 + prob1,
    }
