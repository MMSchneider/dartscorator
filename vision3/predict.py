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

"""Evaluate DeepDarts (PCS, calibration rate, localization error) or run inference on images."""

from __future__ import annotations

import argparse
import os
import pickle
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import cv2
import numpy as np

from src.board import compute_pcs, score_from_keypoints
from src.config import load_config


def load_trained_model(weights_path: str | Path, input_size: int, num_classes: int):
    """Load either a full .keras model or build YOLOv4-Tiny and load .weights.h5."""
    import keras

    from src.model import build_yolov4_tiny

    path = Path(weights_path)
    if not path.exists():
        raise FileNotFoundError(f"Weights/model file not found: {path}")
    if path.suffix == ".keras":
        return keras.models.load_model(path, compile=False)
    model = build_yolov4_tiny(input_size=input_size, num_classes=num_classes)
    model.load_weights(str(path))
    return model


def extract_keypoints_from_nms(
    boxes: np.ndarray,
    scores: np.ndarray,
    classes: np.ndarray,
    n_valid: int,
    max_darts: int = 3,
) -> tuple[np.ndarray | None, np.ndarray, np.ndarray]:
    """Parse NMS detections into (cal_xy [4, 2] or None, dart_xy [M, 2], dart_scores [M])."""
    det_boxes = boxes[:n_valid]
    det_scores = scores[:n_valid]
    det_classes = classes[:n_valid].astype(int)

    cal_pts = np.zeros((4, 2), dtype=np.float32)
    cal_ok = True
    for c_id in range(4):
        mask = det_classes == c_id
        if not np.any(mask):
            cal_ok = False
            break
        best = int(np.argmax(det_scores[mask]))
        y1, x1, y2, x2 = det_boxes[mask][best]
        cal_pts[c_id] = [0.5 * (x1 + x2), 0.5 * (y1 + y2)]

    dart_mask = det_classes == 4
    d_boxes = det_boxes[dart_mask]
    d_scores = det_scores[dart_mask]
    if len(d_boxes) > max_darts:
        top_idx = np.argsort(-d_scores)[:max_darts]
        d_boxes = d_boxes[top_idx]
        d_scores = d_scores[top_idx]

    dart_pts = np.array(
        [[0.5 * (b[1] + b[3]), 0.5 * (b[0] + b[2])] for b in d_boxes],
        dtype=np.float32,
    ).reshape(-1, 2)
    return (cal_pts if cal_ok else None), dart_pts, d_scores


def draw_prediction_overlay(
    img_bgr: np.ndarray,
    cal_pts: np.ndarray | None,
    dart_pts: np.ndarray,
    dart_labels: list[tuple[int, str]],
    total_score: int | None,
    gt_score: int | None = None,
) -> np.ndarray:
    """Draw predicted calibration points, dart tips, and board score onto image."""
    vis = img_bgr.copy()
    h, w = vis.shape[:2]

    if cal_pts is not None:
        cal_names = ["5/20", "17/3", "8/11", "13/6"]
        for i, (nx, ny) in enumerate(cal_pts):
            px, py = int(round(nx * w)), int(round(ny * h))
            cv2.circle(vis, (px, py), 6, (255, 180, 0), -1)
            cv2.putText(vis, cal_names[i], (px + 8, py - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 180, 0), 2)

    for idx, (nx, ny) in enumerate(dart_pts):
        px, py = int(round(nx * w)), int(round(ny * h))
        cv2.circle(vis, (px, py), 7, (0, 255, 0), 2)
        cv2.circle(vis, (px, py), 2, (0, 0, 255), -1)
        if idx < len(dart_labels):
            lbl = dart_labels[idx][1]
            cv2.putText(vis, lbl, (px + 8, py + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 255, 0), 2)

    header = f"Pred: {total_score}" if total_score is not None else "Pred: N/A (cal missing)"
    if gt_score is not None:
        header += f" | GT: {gt_score}"
    cv2.rectangle(vis, (8, 8), (340, 42), (0, 0, 0), -1)
    cv2.putText(vis, header, (16, 32), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
    return vis


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Evaluate or run inference with DeepDarts")
    parser.add_argument("--cfg", type=str, default="configs/deepdarts_d1.yaml", help="Path to YAML config")
    parser.add_argument("--weights", type=str, required=True, help="Path to .weights.h5 or .keras checkpoint")
    parser.add_argument("--split", type=str, default="test", choices=["train", "val", "test"], help="Dataset split to evaluate")
    parser.add_argument("--image", type=str, default=None, help="Run inference on a single image path instead of dataset split")
    parser.add_argument("--score-thresh", type=float, default=None, help="Override eval.score_threshold")
    parser.add_argument("--iou-thresh", type=float, default=None, help="Override eval.iou_threshold")
    parser.add_argument("--batch-size", type=int, default=16, help="Batch size for split evaluation")
    parser.add_argument("--save-vis", action="store_true", help="Save annotated prediction images")
    parser.add_argument("--vis-count", type=int, default=20, help="Max visualization images to save in split mode")
    parser.add_argument("--out-dir", type=str, default=None, help="Directory to save results.pkl / visualizations")
    return parser.parse_args()


def main() -> None:
    import tensorflow as tf

    from src.model import postprocess_predictions

    for gpu in tf.config.list_physical_devices("GPU"):
        try:
            tf.config.experimental.set_memory_growth(gpu, True)
        except RuntimeError:
            pass

    args = parse_args()
    cfg = load_config(args.cfg)
    input_size = int(cfg.data.input_size)
    num_classes = int(cfg.data.num_classes)
    score_thresh = float(args.score_thresh if args.score_thresh is not None else cfg.eval.score_threshold)
    iou_thresh = float(args.iou_thresh if args.iou_thresh is not None else cfg.eval.iou_threshold)
    max_darts = int(cfg.eval.max_darts)
    strides = [int(s) for s in cfg.model.strides]
    xyscale = [float(x) for x in cfg.model.xyscale]
    scaled_anchors = cfg.model.scaled_anchors

    model = load_trained_model(args.weights, input_size=input_size, num_classes=num_classes)
    out_dir = Path(args.out_dir) if args.out_dir else Path(cfg.train.output_dir) / f"eval_{args.split}"
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.image:
        img_path = Path(args.image)
        bgr = cv2.imread(str(img_path))
        if bgr is None:
            raise FileNotFoundError(f"Could not read image: {img_path}")
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        resized = cv2.resize(rgb, (input_size, input_size)) if rgb.shape[:2] != (input_size, input_size) else rgb
        batch = np.expand_dims(resized.astype(np.float32) / 255.0, axis=0)

        raw_out = model(batch, training=False)
        boxes, scores, classes, valid_cnt = postprocess_predictions(
            raw_out,
            scaled_anchors=scaled_anchors,
            strides=strides,
            xyscale=xyscale,
            input_size=input_size,
            score_threshold=score_thresh,
            iou_threshold=iou_thresh,
            max_detections=20,
        )
        cal_pts, dart_pts, _ = extract_keypoints_from_nms(
            boxes.numpy()[0], scores.numpy()[0], classes.numpy()[0], int(valid_cnt.numpy()[0]), max_darts=max_darts
        )
        if cal_pts is not None:
            total, individual = score_from_keypoints(cal_pts, dart_pts)
            print(f"Image: {img_path}")
            print(f"Calibration points (norm xy): {np.round(cal_pts, 4).tolist()}")
            print(f"Detected darts ({len(dart_pts)}): {[lbl for _, lbl in individual]} | Total score: {total}")
        else:
            individual = []
            total = None
            print(f"Image: {img_path} -> Failed to detect all 4 calibration keypoints.")

        if args.save_vis:
            vis = draw_prediction_overlay(bgr, cal_pts, dart_pts, individual, total)
            vis_path = out_dir / f"pred_{img_path.name}"
            cv2.imwrite(str(vis_path), vis)
            print(f"Saved visualization to {vis_path}")
        return

    # Dataset split evaluation
    from tqdm import tqdm

    from src.dataloader import load_labels_dataframe, split_dataframe

    df = load_labels_dataframe(cfg.data.labels_path, cfg.data.images_dir, subset=cfg.data.subset)
    splits = split_dataframe(
        df,
        val_folders=list(cfg.data.get("val_folders", [])),
        test_folders=list(cfg.data.get("test_folders", [])),
        val_fraction=float(cfg.data.get("val_fraction", 0.15)),
        seed=int(cfg.train.seed),
    )
    eval_df = splits[args.split]
    if len(eval_df) == 0:
        raise RuntimeError(f"Split '{args.split}' is empty.")

    print(f"[eval] Evaluating {len(eval_df)} images from split='{args.split}' (subset={cfg.data.subset})...")
    img_paths = eval_df["img_path"].tolist()
    gt_xys = eval_df["xy"].tolist()

    gt_scores: list[int] = []
    pred_scores: list[int | None] = []
    cal_errors_px: list[float] = []
    cal_detected = 0
    saved_vis = 0
    records = []

    for start in tqdm(range(0, len(img_paths), args.batch_size), unit="batch"):
        batch_paths = img_paths[start : start + args.batch_size]
        batch_xys = gt_xys[start : start + args.batch_size]
        imgs_rgb = []
        imgs_bgr = []
        for p in batch_paths:
            bgr = cv2.imread(p)
            imgs_bgr.append(bgr)
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            if rgb.shape[:2] != (input_size, input_size):
                rgb = cv2.resize(rgb, (input_size, input_size))
            imgs_rgb.append(rgb.astype(np.float32) / 255.0)
        batch_arr = np.stack(imgs_rgb, axis=0)

        raw_out = model(batch_arr, training=False)
        boxes, scores, classes, valid_cnt = postprocess_predictions(
            raw_out,
            scaled_anchors=scaled_anchors,
            strides=strides,
            xyscale=xyscale,
            input_size=input_size,
            score_threshold=score_thresh,
            iou_threshold=iou_thresh,
            max_detections=20,
        )
        boxes_np = boxes.numpy()
        scores_np = scores.numpy()
        classes_np = classes.numpy()
        valid_np = valid_cnt.numpy()

        for i, (p, gt_xy) in enumerate(zip(batch_paths, batch_xys)):
            gt_pts = np.asarray(gt_xy, dtype=np.float32)
            gt_total, gt_ind = score_from_keypoints(gt_pts[:4], gt_pts[4:])
            if gt_total is None:
                continue

            cal_pts, dart_pts, _ = extract_keypoints_from_nms(
                boxes_np[i], scores_np[i], classes_np[i], int(valid_np[i]), max_darts=max_darts
            )
            if cal_pts is not None:
                cal_detected += 1
                err_px = np.linalg.norm((cal_pts - gt_pts[:4]) * float(input_size), axis=-1)
                cal_errors_px.extend(err_px.tolist())
                pred_total, pred_ind = score_from_keypoints(cal_pts, dart_pts)
            else:
                pred_total, pred_ind = None, []

            gt_scores.append(gt_total)
            pred_scores.append(pred_total)
            records.append(
                {
                    "img_path": p,
                    "gt_score": gt_total,
                    "pred_score": pred_total,
                    "gt_darts": gt_ind,
                    "pred_darts": pred_ind,
                    "cal_pts": cal_pts,
                    "dart_pts": dart_pts,
                }
            )

            if args.save_vis and saved_vis < args.vis_count:
                vis = draw_prediction_overlay(imgs_bgr[i], cal_pts, dart_pts, pred_ind, pred_total, gt_score=gt_total)
                vis_dir = out_dir / "vis"
                vis_dir.mkdir(exist_ok=True)
                cv2.imwrite(str(vis_dir / f"{saved_vis:03d}_{Path(p).name}"), vis)
                saved_vis += 1

    pcs = compute_pcs(gt_scores, pred_scores)
    cal_rate = 100.0 * cal_detected / max(1, len(gt_scores))
    mean_cal_err = float(np.mean(cal_errors_px)) if cal_errors_px else float("nan")

    print("\n=== Evaluation Summary ===")
    print(f"Samples evaluated     : {len(gt_scores)}")
    print(f"Calibration detected  : {cal_rate:.2f}% ({cal_detected}/{len(gt_scores)})")
    print(f"Mean cal error (@{input_size}px): {mean_cal_err:.2f} px")
    print(f"PCS (Correct Score)   : {pcs:.2f}%")

    with (out_dir / "results.pkl").open("wb") as f:
        pickle.dump(
            {
                "pcs": pcs,
                "cal_rate": cal_rate,
                "mean_cal_err_px": mean_cal_err,
                "records": records,
            },
            f,
        )
    print(f"Saved evaluation results to {out_dir / 'results.pkl'}")


if __name__ == "__main__":
    main()
