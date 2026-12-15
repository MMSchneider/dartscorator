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

"""Pure Keras 3 / TensorFlow 2.x YOLOv4-Tiny model, decoder, NMS, and weight loader."""

from __future__ import annotations

from pathlib import Path
import re
import h5py
import keras
from keras import layers, regularizers
import tensorflow as tf


@keras.saving.register_keras_serializable(package="deepdarts")
class ChannelSplitHalf(layers.Layer):
    """Split input tensor along the last axis into two halves and return the second half."""

    def call(self, inputs: tf.Tensor) -> tf.Tensor:
        return tf.split(inputs, num_or_size_splits=2, axis=-1)[1]

    def compute_output_shape(self, input_shape):
        out = list(input_shape)
        if out[-1] is not None:
            out[-1] = out[-1] // 2
        return tuple(out)


def _conv_block(
    x: tf.Tensor,
    filters: int,
    kernel_size: int,
    conv_idx: int,
    strides: int = 1,
    use_bn: bool = True,
    weight_decay: float = 0.0005,
) -> tf.Tensor:
    """Darknet-style Conv2D (+ optional BatchNorm + LeakyReLU) with indexed layer names."""
    if strides == 2:
        x = layers.ZeroPadding2D(padding=((1, 0), (1, 0)), name=f"pad_{conv_idx}")(x)
        padding = "valid"
    else:
        padding = "same"

    reg = regularizers.l2(weight_decay) if weight_decay > 0 else None
    x = layers.Conv2D(
        filters=filters,
        kernel_size=kernel_size,
        strides=strides,
        padding=padding,
        use_bias=not use_bn,
        kernel_initializer="he_normal",
        kernel_regularizer=reg,
        name=f"yolo_conv2d_{conv_idx}",
    )(x)

    if use_bn:
        x = layers.BatchNormalization(name=f"yolo_bn_{conv_idx}")(x)
        x = layers.LeakyReLU(negative_slope=0.1, name=f"yolo_act_{conv_idx}")(x)
    return x


def build_yolov4_tiny(
    input_size: int = 480,
    num_classes: int = 5,
    num_anchors_per_scale: int = 3,
    weight_decay: float = 0.0005,
) -> keras.Model:
    """Build YOLOv4-Tiny (CSPDarknet53Tiny + PANetTiny + 2-scale head).

    Returns raw feature maps ordered by stride:
      - output 0: stride 16 -> shape (B, input_size // 16, input_size // 16, 3, 5 + num_classes)
      - output 1: stride 32 -> shape (B, input_size // 32, input_size // 32, 3, 5 + num_classes)
    """
    inputs = keras.Input(shape=(input_size, input_size, 3), name="image")

    # CSPDarknet53-Tiny Backbone (layers 0..14)
    x = _conv_block(inputs, 32, 3, conv_idx=0, strides=2, weight_decay=weight_decay)
    x = _conv_block(x, 64, 3, conv_idx=1, strides=2, weight_decay=weight_decay)

    # CSP Block 1
    x = _conv_block(x, 64, 3, conv_idx=2, weight_decay=weight_decay)
    route = x
    x = ChannelSplitHalf(name="split_2")(x)
    x = _conv_block(x, 32, 3, conv_idx=3, weight_decay=weight_decay)
    route_1 = x
    x = _conv_block(x, 32, 3, conv_idx=4, weight_decay=weight_decay)
    x = layers.Concatenate(axis=-1, name="concat_4_3")([x, route_1])
    x = _conv_block(x, 64, 1, conv_idx=5, weight_decay=weight_decay)
    x = layers.Concatenate(axis=-1, name="concat_2_5")([route, x])
    x = layers.MaxPooling2D(pool_size=2, strides=2, padding="same", name="pool_1")(x)

    # CSP Block 2
    x = _conv_block(x, 128, 3, conv_idx=6, weight_decay=weight_decay)
    route = x
    x = ChannelSplitHalf(name="split_6")(x)
    x = _conv_block(x, 64, 3, conv_idx=7, weight_decay=weight_decay)
    route_1 = x
    x = _conv_block(x, 64, 3, conv_idx=8, weight_decay=weight_decay)
    x = layers.Concatenate(axis=-1, name="concat_8_7")([x, route_1])
    x = _conv_block(x, 128, 1, conv_idx=9, weight_decay=weight_decay)
    x = layers.Concatenate(axis=-1, name="concat_6_9")([route, x])
    x = layers.MaxPooling2D(pool_size=2, strides=2, padding="same", name="pool_2")(x)

    # CSP Block 3
    x = _conv_block(x, 256, 3, conv_idx=10, weight_decay=weight_decay)
    route = x
    x = ChannelSplitHalf(name="split_10")(x)
    x = _conv_block(x, 128, 3, conv_idx=11, weight_decay=weight_decay)
    route_1 = x
    x = _conv_block(x, 128, 3, conv_idx=12, weight_decay=weight_decay)
    x = layers.Concatenate(axis=-1, name="concat_12_11")([x, route_1])
    x = _conv_block(x, 256, 1, conv_idx=13, weight_decay=weight_decay)
    feat_stride16 = x
    x = layers.Concatenate(axis=-1, name="concat_10_13")([route, x])
    x = layers.MaxPooling2D(pool_size=2, strides=2, padding="same", name="pool_3")(x)
    feat_stride32 = _conv_block(x, 512, 3, conv_idx=14, weight_decay=weight_decay)

    # PANet-Tiny Neck + Detection Heads (layers 15..20)
    head_channels = num_anchors_per_scale * (5 + num_classes)

    x15 = _conv_block(feat_stride32, 256, 1, conv_idx=15, weight_decay=weight_decay)
    x16 = _conv_block(x15, 512, 3, conv_idx=16, weight_decay=weight_decay)
    raw_stride32 = _conv_block(
        x16, head_channels, 1, conv_idx=17, use_bn=False, weight_decay=weight_decay
    )

    x18 = _conv_block(x15, 128, 1, conv_idx=18, weight_decay=weight_decay)
    x18_up = layers.UpSampling2D(size=2, interpolation="nearest", name="upsample_18")(x18)
    x_cat = layers.Concatenate(axis=-1, name="concat_18_13")([x18_up, feat_stride16])
    x19 = _conv_block(x_cat, 256, 3, conv_idx=19, weight_decay=weight_decay)
    raw_stride16 = _conv_block(
        x19, head_channels, 1, conv_idx=20, use_bn=False, weight_decay=weight_decay
    )

    g16 = input_size // 16
    g32 = input_size // 32
    pred_stride16 = layers.Reshape(
        (g16, g16, num_anchors_per_scale, 5 + num_classes),
        dtype="float32",
        name="head_stride16",
    )(raw_stride16)
    pred_stride32 = layers.Reshape(
        (g32, g32, num_anchors_per_scale, 5 + num_classes),
        dtype="float32",
        name="head_stride32",
    )(raw_stride32)

    return keras.Model(
        inputs=inputs,
        outputs=[pred_stride16, pred_stride32],
        name="deepdarts_yolov4_tiny",
    )


def load_yolov4_tiny_h5_weights(model: keras.Model, h5_path: str | Path) -> tuple[int, int]:
    """Load pretrained COCO backbone & neck weights (layers 0..16, 18, 19) from yolov4-tiny.h5.

    Skips detection head layers (17, 20) whose output channels differ (80 COCO vs 5 DeepDarts).
    Returns (loaded_layers_count, skipped_layers_count).
    """
    h5_path = Path(h5_path)
    if not h5_path.exists():
        raise FileNotFoundError(f"Pretrained weights file not found: {h5_path}")

    # Collect all HDF5 datasets indexed by yolo_conv2d(_N)
    grouped: dict[int, dict[str, tf.Tensor]] = {}
    conv_re = re.compile(r"yolo_conv2d(?:_(\d+))?$")

    with h5py.File(h5_path, "r") as f:
        def _visitor(name: str, obj):
            if not isinstance(obj, h5py.Dataset):
                return
            parts = name.split("/")
            conv_idx = None
            for part in parts:
                m = conv_re.match(part)
                if m:
                    conv_idx = int(m.group(1)) if m.group(1) is not None else 0
                    break
            if conv_idx is None:
                return
            weight_name = parts[-1].split(":")[0]
            grouped.setdefault(conv_idx, {})[weight_name] = obj[()]

        f.visititems(_visitor)

    loaded = 0
    skipped = 0
    for idx in range(21):
        conv_layer = model.get_layer(f"yolo_conv2d_{idx}")
        weights = grouped.get(idx, {})
        if idx in (17, 20):
            # Detection head shape mismatch (80 COCO classes -> 5 DeepDarts classes)
            skipped += 1
            continue

        if "kernel" in weights:
            target_shape = tuple(conv_layer.kernel.shape)
            if tuple(weights["kernel"].shape) == target_shape:
                conv_weights = [weights["kernel"]]
                if conv_layer.use_bias and "bias" in weights:
                    conv_weights.append(weights["bias"])
                conv_layer.set_weights(conv_weights)
                loaded += 1
            else:
                skipped += 1

        try:
            bn_layer = model.get_layer(f"yolo_bn_{idx}")
        except ValueError:
            bn_layer = None

        if bn_layer is not None:
            bn_keys = ("gamma", "beta", "moving_mean", "moving_variance")
            if all(k in weights for k in bn_keys):
                bn_layer.set_weights([weights[k] for k in bn_keys])
                loaded += 1
            else:
                skipped += 1

    return loaded, skipped


def decode_yolo_head(
    raw_pred: tf.Tensor,
    anchors_px: tf.Tensor,
    stride: int,
    xyscale: float,
) -> tuple[tf.Tensor, tf.Tensor, tf.Tensor]:
    """Decode raw YOLO head tensor (B, G, G, A, 5+C) into pixel xywh, conf, probs."""
    raw_pred = tf.cast(raw_pred, tf.float32)
    shape = tf.shape(raw_pred)
    batch_size = shape[0]
    grid_h = shape[1]
    grid_w = shape[2]
    num_anchors = shape[3]

    raw_xy = raw_pred[..., 0:2]
    raw_wh = raw_pred[..., 2:4]
    raw_conf = raw_pred[..., 4:5]
    raw_prob = raw_pred[..., 5:]

    grid_x = tf.range(grid_w, dtype=tf.float32)
    grid_y = tf.range(grid_h, dtype=tf.float32)
    gx, gy = tf.meshgrid(grid_x, grid_y)
    xy_grid = tf.stack([gx, gy], axis=-1)
    xy_grid = tf.reshape(xy_grid, (1, grid_h, grid_w, 1, 2))
    xy_grid = tf.tile(xy_grid, [batch_size, 1, 1, num_anchors, 1])

    pred_xy = (tf.sigmoid(raw_xy) * xyscale - 0.5 * (xyscale - 1.0) + xy_grid) * float(stride)
    pred_wh = tf.exp(tf.clip_by_value(raw_wh, -10.0, 10.0)) * tf.reshape(anchors_px, (1, 1, 1, num_anchors, 2))
    pred_xywh = tf.concat([pred_xy, pred_wh], axis=-1)

    pred_conf = tf.sigmoid(raw_conf)
    pred_prob = tf.sigmoid(raw_prob)
    return pred_xywh, pred_conf, pred_prob


def postprocess_predictions(
    raw_outputs: list[tf.Tensor],
    scaled_anchors: list[list[list[float]]],
    strides: list[int],
    xyscale: list[float],
    input_size: int,
    score_threshold: float = 0.25,
    iou_threshold: float = 0.3,
    max_detections: int = 20,
) -> tuple[tf.Tensor, tf.Tensor, tf.Tensor, tf.Tensor]:
    """Decode multi-scale predictions and run batched NMS.

    Returns (boxes_xyxy_norm, scores, classes, valid_counts) from tf.image.combined_non_max_suppression.
    """
    decoded_boxes = []
    decoded_scores = []

    for lvl in range(len(raw_outputs)):
        anchors_t = tf.constant(scaled_anchors[lvl], dtype=tf.float32)
        pred_xywh, pred_conf, pred_prob = decode_yolo_head(
            raw_outputs[lvl],
            anchors_px=anchors_t,
            stride=int(strides[lvl]),
            xyscale=float(xyscale[lvl]),
        )
        b = tf.shape(pred_xywh)[0]
        # Convert pixel [cx, cy, w, h] -> normalized [ymin, xmin, ymax, xmax] for TF NMS
        cx = pred_xywh[..., 0] / float(input_size)
        cy = pred_xywh[..., 1] / float(input_size)
        hw = pred_xywh[..., 2] / (2.0 * float(input_size))
        hh = pred_xywh[..., 3] / (2.0 * float(input_size))
        yxyx = tf.stack([cy - hh, cx - hw, cy + hh, cx + hw], axis=-1)
        yxyx = tf.reshape(yxyx, (b, -1, 1, 4))

        cls_scores = pred_conf * pred_prob
        cls_scores = tf.reshape(cls_scores, (b, -1, tf.shape(pred_prob)[-1]))

        decoded_boxes.append(yxyx)
        decoded_scores.append(cls_scores)

    boxes = tf.concat(decoded_boxes, axis=1)
    scores = tf.concat(decoded_scores, axis=1)

    nms_boxes, nms_scores, nms_classes, valid_detections = tf.image.combined_non_max_suppression(
        boxes=boxes,
        scores=scores,
        max_output_size_per_class=max_detections,
        max_total_size=max_detections,
        iou_threshold=iou_threshold,
        score_threshold=score_threshold,
        clip_boxes=True,
    )
    return nms_boxes, nms_scores, nms_classes, valid_detections
