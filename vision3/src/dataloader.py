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

"""Dataset loading, DeepDarts augmentations, and tf.data pipeline."""

from __future__ import annotations

from pathlib import Path
from typing import Any
import cv2
import numpy as np
import pandas as pd
import tensorflow as tf

from src.board import canonical_cal_points_norm, compute_homography, warp_points
from src.config import ConfigDict


def load_labels_dataframe(labels_path: str | Path, images_dir: str | Path, subset: str = "all") -> pd.DataFrame:
    """Load labels.pkl and filter to existing cropped images for the requested subset."""
    labels_path = Path(labels_path)
    images_dir = Path(images_dir)

    try:
        df = pd.read_pickle(labels_path)
    except Exception:
        from pandas.compat import pickle_compat
        with labels_path.open("rb") as f:
            df = pickle_compat.load(f)

    required_cols = {"img_folder", "img_name", "xy"}
    missing = required_cols - set(df.columns)
    if missing:
        raise ValueError(f"labels.pkl is missing expected columns: {missing}. Found: {list(df.columns)}")

    df = df.copy()
    df["img_folder"] = df["img_folder"].astype(str)
    df["img_name"] = df["img_name"].astype(str)

    subset = subset.lower()
    if subset == "d1":
        df = df[df["img_folder"].str.startswith("d1_")]
    elif subset == "d2":
        df = df[df["img_folder"].str.startswith("d2_")]
    elif subset != "all":
        raise ValueError(f"Unsupported data.subset='{subset}'. Expected 'd1', 'd2', or 'all'.")

    df["img_path"] = df.apply(lambda r: str(images_dir / r["img_folder"] / r["img_name"]), axis=1)
    exists_mask = df["img_path"].map(lambda p: Path(p).exists())
    if not exists_mask.all():
        missing_count = int((~exists_mask).sum())
        print(f"[dataloader] Warning: skipping {missing_count} entries whose image file was not found under {images_dir}.")
        df = df[exists_mask]

    df = df.reset_index(drop=True)
    if len(df) == 0:
        raise RuntimeError(f"No valid images found for subset='{subset}' under {images_dir}.")
    return df


def split_dataframe(
    df: pd.DataFrame,
    val_folders: list[str] | None = None,
    test_folders: list[str] | None = None,
    val_fraction: float = 0.15,
    seed: int = 42,
) -> dict[str, pd.DataFrame]:
    """Split dataset by session folder (`img_folder`) to prevent throw-sequence leakage."""
    all_folders = sorted(df["img_folder"].unique().tolist())
    test_set = set(test_folders or []) & set(all_folders)
    remaining = [f for f in all_folders if f not in test_set]

    if val_folders:
        val_set = set(val_folders) & set(remaining)
    else:
        rng = np.random.default_rng(seed)
        shuffled = list(remaining)
        rng.shuffle(shuffled)
        n_val = max(1, int(round(len(shuffled) * val_fraction))) if len(shuffled) > 1 else 0
        val_set = set(shuffled[:n_val])

    train_set = set(remaining) - val_set

    return {
        "train": df[df["img_folder"].isin(train_set)].reset_index(drop=True),
        "val": df[df["img_folder"].isin(val_set)].reset_index(drop=True),
        "test": df[df["img_folder"].isin(test_set)].reset_index(drop=True),
    }


def _xy_to_bboxes(xy: Any, bbox_size: float) -> np.ndarray:
    """Convert DeepDarts xy list [[x, y], ...] into (N, 5) [cx, cy, w, h, class_id] normalized."""
    pts = np.asarray(xy, dtype=np.float32)
    if pts.ndim != 2 or pts.shape[0] < 4 or pts.shape[1] != 2:
        return np.zeros((0, 5), dtype=np.float32)

    boxes = []
    # First 4 entries are calibration keypoints (classes 0..3); remaining are darts (class 4)
    for idx, (x, y) in enumerate(pts):
        if not (0.0 < x < 1.0 and 0.0 < y < 1.0):
            continue
        cls_id = idx if idx < 4 else 4
        boxes.append([float(x), float(y), bbox_size, bbox_size, float(cls_id)])

    if not boxes:
        return np.zeros((0, 5), dtype=np.float32)
    return np.asarray(boxes, dtype=np.float32)


def _augment_sample(
    img: np.ndarray,
    boxes: np.ndarray,
    aug_cfg: ConfigDict,
    rng: np.random.Generator,
) -> tuple[np.ndarray, np.ndarray]:
    """Apply DeepDarts task-specific geometric and photometric augmentations."""
    h, w = img.shape[:2]
    cal_mask = boxes[:, 4] < 4
    has_all_cal = int(np.sum(cal_mask)) == 4

    # 1. Board rotation (multiples of 36 deg) + perspective warp via homography
    do_rotate = has_all_cal and rng.random() < float(aug_cfg.get("rotate_board_prob", 0.0))
    do_persp = has_all_cal and rng.random() < float(aug_cfg.get("perspective_prob", 0.0))

    if do_rotate or do_persp:
        cal_pts = boxes[cal_mask]
        # Order calibration points by class_id 0..3
        cal_pts = cal_pts[np.argsort(cal_pts[:, 4])][:, :2].copy()
        cal_px = cal_pts * np.array([[w, h]], dtype=np.float32)
        canon_px = canonical_cal_points_norm() * np.array([[w, h]], dtype=np.float32)

        H = compute_homography(cal_px, canon_px)
        H_inv = compute_homography(canon_px, cal_px)
        if H is not None and H_inv is not None:
            if do_rotate:
                step = float(aug_cfg.get("rotate_step_deg", 36.0))
                n_steps = max(1, int(round(360.0 / step)))
                angle = float(rng.integers(0, n_steps)) * step
                rot2x3 = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), angle, 1.0)
                M_rot = np.vstack([rot2x3, [0.0, 0.0, 1.0]]).astype(np.float32)
                M_comb = (H_inv @ M_rot @ H).astype(np.float32)
                img = cv2.warpPerspective(img, M_comb, (w, h), borderMode=cv2.BORDER_REFLECT_101)

                dart_mask = boxes[:, 4] == 4
                if np.any(dart_mask):
                    dart_px = boxes[dart_mask, :2] * np.array([[w, h]], dtype=np.float32)
                    boxes[dart_mask, :2] = warp_points(dart_px, M_comb) / np.array([[w, h]], dtype=np.float32)

            if do_persp:
                rho = float(aug_cfg.get("perspective_rho", 0.15))
                src_corners = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float32)
                jitter = rng.uniform(-rho, rho, size=(4, 2)).astype(np.float32) * np.array([[w * 0.5, h * 0.5]], dtype=np.float32)
                dst_corners = src_corners + jitter
                M_p = cv2.getPerspectiveTransform(src_corners, dst_corners).astype(np.float32)
                img = cv2.warpPerspective(img, M_p, (w, h), borderMode=cv2.BORDER_REFLECT_101)
                pts_px = boxes[:, :2] * np.array([[w, h]], dtype=np.float32)
                boxes[:, :2] = warp_points(pts_px, M_p) / np.array([[w, h]], dtype=np.float32)

    # 2. Random affine scale & translation
    scale = 1.0
    tx, ty = 0.0, 0.0
    apply_affine = False
    if rng.random() < float(aug_cfg.get("scale_prob", 0.0)):
        s_lo, s_hi = aug_cfg.get("scale_range", [0.9, 1.1])
        scale = float(rng.uniform(float(s_lo), float(s_hi)))
        apply_affine = True
    if rng.random() < float(aug_cfg.get("translate_prob", 0.0)):
        max_t = float(aug_cfg.get("max_translate", 0.05))
        tx = float(rng.uniform(-max_t, max_t)) * w
        ty = float(rng.uniform(-max_t, max_t)) * h
        apply_affine = True

    if apply_affine:
        M_aff = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), 0.0, scale)
        M_aff[0, 2] += tx
        M_aff[1, 2] += ty
        img = cv2.warpAffine(img, M_aff, (w, h), borderMode=cv2.BORDER_REFLECT_101)
        pts_px = boxes[:, :2] * np.array([[w, h]], dtype=np.float32)
        ones = np.ones((len(pts_px), 1), dtype=np.float32)
        pts_hom = np.concatenate([pts_px, ones], axis=1)
        pts_new = pts_hom @ M_aff.T
        boxes[:, :2] = pts_new / np.array([[w, h]], dtype=np.float32)
        boxes[:, 2:4] *= scale

    # Filter out keypoints shifted outside the image
    valid = (boxes[:, 0] > 0.01) & (boxes[:, 0] < 0.99) & (boxes[:, 1] > 0.01) & (boxes[:, 1] < 0.99)
    boxes = boxes[valid]

    # 3. Color jitter (HSV + brightness/contrast)
    if rng.random() < float(aug_cfg.get("color_jitter_prob", 0.0)):
        b_delta = float(aug_cfg.get("brightness_delta", 0.15))
        c_lo, c_hi = aug_cfg.get("contrast_range", [0.85, 1.15])
        s_lo, s_hi = aug_cfg.get("saturation_range", [0.85, 1.15])
        h_delta = float(aug_cfg.get("hue_delta", 0.05))

        img_f = img.astype(np.float32)
        alpha = float(rng.uniform(float(c_lo), float(c_hi)))
        beta = float(rng.uniform(-b_delta, b_delta)) * 255.0
        img_f = np.clip(img_f * alpha + beta, 0, 255).astype(np.uint8)

        hsv = cv2.cvtColor(img_f, cv2.COLOR_RGB2HSV).astype(np.float32)
        hsv[..., 0] = (hsv[..., 0] + float(rng.uniform(-h_delta, h_delta)) * 180.0) % 180.0
        hsv[..., 1] = np.clip(hsv[..., 1] * float(rng.uniform(float(s_lo), float(s_hi))), 0, 255)
        img = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2RGB)

    return img, boxes


def encode_yolo_targets(
    boxes_norm: np.ndarray,
    input_size: int,
    strides: list[int],
    scaled_anchors: np.ndarray,
    num_classes: int,
    max_boxes: int = 10,
    anchor_iou_thresh: float = 0.3,
    label_smoothing: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Encode normalized [cx, cy, w, h, cls_id] boxes into 2-scale YOLOv4-tiny targets."""
    num_levels = len(strides)
    anchors_per_level = scaled_anchors.shape[1]

    labels = [
        np.zeros((input_size // s, input_size // s, anchors_per_level, 5 + num_classes), dtype=np.float32)
        for s in strides
    ]
    gt_bboxes = [np.zeros((max_boxes, 4), dtype=np.float32) for _ in range(num_levels)]
    box_counts = [0] * num_levels

    if len(boxes_norm) == 0:
        return labels[0], gt_bboxes[0], labels[1], gt_bboxes[1]

    # Convert to pixel coordinates [0, input_size]
    boxes_px = boxes_norm.copy()
    boxes_px[:, 0:4] *= float(input_size)

    for box in boxes_px[:max_boxes]:
        cx, cy, bw, bh, cls_id = box
        cls_int = int(cls_id)

        one_hot = np.zeros(num_classes, dtype=np.float32)
        one_hot[cls_int] = 1.0
        if label_smoothing > 0.0:
            one_hot = one_hot * (1.0 - label_smoothing) + (label_smoothing / num_classes)

        iou_list = []
        exist_positive = False

        for lvl in range(num_levels):
            stride = strides[lvl]
            grid_size = input_size // stride
            anchors_lvl = scaled_anchors[lvl] / float(stride)

            cx_s, cy_s = cx / stride, cy / stride
            bw_s, bh_s = bw / stride, bh / stride

            # Centered box IoU against anchors at this scale
            inter_w = np.minimum(bw_s, anchors_lvl[:, 0])
            inter_h = np.minimum(bh_s, anchors_lvl[:, 1])
            inter_area = inter_w * inter_h
            union_area = bw_s * bh_s + anchors_lvl[:, 0] * anchors_lvl[:, 1] - inter_area + 1e-8
            ious = inter_area / union_area
            iou_list.append(ious)

            gx = int(np.clip(np.floor(cx_s), 0, grid_size - 1))
            gy = int(np.clip(np.floor(cy_s), 0, grid_size - 1))

            for a_idx in np.where(ious > anchor_iou_thresh)[0]:
                labels[lvl][gy, gx, a_idx, 0:4] = [cx, cy, bw, bh]
                labels[lvl][gy, gx, a_idx, 4] = 1.0
                labels[lvl][gy, gx, a_idx, 5:] = one_hot
                if box_counts[lvl] < max_boxes:
                    gt_bboxes[lvl][box_counts[lvl]] = [cx, cy, bw, bh]
                    box_counts[lvl] += 1
                exist_positive = True

        # Fallback: assign single best-IoU anchor across both scales
        if not exist_positive:
            flat_ious = np.concatenate(iou_list, axis=0)
            best_idx = int(np.argmax(flat_ious))
            best_lvl = best_idx // anchors_per_level
            best_anchor = best_idx % anchors_per_level
            stride = strides[best_lvl]
            grid_size = input_size // stride
            gx = int(np.clip(np.floor(cx / stride), 0, grid_size - 1))
            gy = int(np.clip(np.floor(cy / stride), 0, grid_size - 1))

            labels[best_lvl][gy, gx, best_anchor, 0:4] = [cx, cy, bw, bh]
            labels[best_lvl][gy, gx, best_anchor, 4] = 1.0
            labels[best_lvl][gy, gx, best_anchor, 5:] = one_hot
            if box_counts[best_lvl] < max_boxes:
                gt_bboxes[best_lvl][box_counts[best_lvl]] = [cx, cy, bw, bh]
                box_counts[best_lvl] += 1

    return labels[0], gt_bboxes[0], labels[1], gt_bboxes[1]


def _pad_xy_array(xy: Any, max_boxes: int) -> np.ndarray:
    """Pad variable-length xy keypoints to fixed (max_boxes, 2) with -1.0 sentinel."""
    out = np.full((max_boxes, 2), -1.0, dtype=np.float32)
    pts = np.asarray(xy, dtype=np.float32)
    if pts.ndim == 2 and pts.shape[1] == 2 and pts.shape[0] > 0:
        n = min(pts.shape[0], max_boxes)
        out[:n] = pts[:n]
    return out


def build_tf_dataset(
    df: pd.DataFrame,
    cfg: ConfigDict,
    is_training: bool = True,
    *,
    drop_remainder: bool | None = None,
) -> tf.data.Dataset:
    """Create a parallelized, prefetched tf.data.Dataset yielding (images, targets)."""
    input_size = int(cfg.data.input_size)
    bbox_size = float(cfg.data.bbox_size)
    num_classes = int(cfg.data.num_classes)
    max_boxes = int(cfg.data.max_boxes_per_image)
    strides = [int(s) for s in cfg.model.strides]
    scaled_anchors = np.asarray(cfg.model.scaled_anchors, dtype=np.float32)
    anchor_iou_thresh = float(cfg.model.anchor_iou_thresh)
    label_smoothing = float(cfg.model.get("label_smoothing", 0.0))
    batch_size = int(cfg.train.batch_size)
    seed = int(cfg.train.seed)
    shuffle_buffer = int(cfg.train.get("shuffle_buffer", 1024))
    aug_enabled = bool(cfg.augmentation.enabled) and is_training
    aug_cfg = cfg.augmentation

    img_paths = df["img_path"].to_numpy(dtype=str)
    xy_padded = np.stack([_pad_xy_array(xy, max_boxes) for xy in df["xy"].tolist()], axis=0)

    g0 = input_size // strides[0]
    g1 = input_size // strides[1]
    n_anchors = scaled_anchors.shape[1]
    depth = 5 + num_classes

    def _load_and_encode_np(path_bytes: bytes, xy_arr: np.ndarray):
        path_str = path_bytes.decode("utf-8") if isinstance(path_bytes, (bytes, bytearray)) else str(path_bytes)
        img_bgr = cv2.imread(path_str)
        if img_bgr is None:
            raise FileNotFoundError(f"Failed to read image: {path_str}")
        img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)

        valid_pts = xy_arr[(xy_arr[:, 0] >= 0.0) & (xy_arr[:, 1] >= 0.0)]
        boxes = _xy_to_bboxes(valid_pts, bbox_size)

        if aug_enabled and len(boxes) > 0:
            rng = np.random.default_rng()
            img_rgb, boxes = _augment_sample(img_rgb, boxes, aug_cfg, rng)

        if img_rgb.shape[0] != input_size or img_rgb.shape[1] != input_size:
            img_rgb = cv2.resize(img_rgb, (input_size, input_size), interpolation=cv2.INTER_LINEAR)

        img_norm = img_rgb.astype(np.float32) / 255.0
        l0, b0, l1, b1 = encode_yolo_targets(
            boxes_norm=boxes,
            input_size=input_size,
            strides=strides,
            scaled_anchors=scaled_anchors,
            num_classes=num_classes,
            max_boxes=max_boxes,
            anchor_iou_thresh=anchor_iou_thresh,
            label_smoothing=label_smoothing,
        )
        return img_norm, l0, b0, l1, b1

    def _tf_map(path_tensor: tf.Tensor, xy_tensor: tf.Tensor):
        img_norm, l0, b0, l1, b1 = tf.numpy_function(
            _load_and_encode_np,
            [path_tensor, xy_tensor],
            [tf.float32, tf.float32, tf.float32, tf.float32, tf.float32],
        )
        img_norm.set_shape((input_size, input_size, 3))
        l0.set_shape((g0, g0, n_anchors, depth))
        b0.set_shape((max_boxes, 4))
        l1.set_shape((g1, g1, n_anchors, depth))
        b1.set_shape((max_boxes, 4))
        return img_norm, (l0, b0, l1, b1)

    ds = tf.data.Dataset.from_tensor_slices((img_paths, xy_padded))
    if is_training:
        ds = ds.shuffle(buffer_size=min(shuffle_buffer, len(img_paths)), seed=seed, reshuffle_each_iteration=True)
    ds = ds.map(_tf_map, num_parallel_calls=tf.data.AUTOTUNE)
    ds = ds.batch(batch_size, drop_remainder=is_training if drop_remainder is None else drop_remainder)
    ds = ds.prefetch(tf.data.AUTOTUNE)
    return ds
