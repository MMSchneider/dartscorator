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

"""Train DeepDarts (YOLOv4-Tiny) using TensorFlow 2.x / Keras 3."""

from __future__ import annotations

import argparse
import csv
import math
import os
import pickle
import platform
import time
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import keras
import numpy as np
import tensorflow as tf
from tqdm import tqdm

from src.board import score_from_keypoints
from src.config import ConfigDict, load_config
from src.dataloader import build_tf_dataset, load_labels_dataframe, split_dataframe
from src.loss import compute_total_loss
from src.model import build_yolov4_tiny, load_yolov4_tiny_h5_weights, postprocess_predictions


class WarmupCosineSchedule(keras.optimizers.schedules.LearningRateSchedule):
    """Linear warmup followed by cosine decay learning rate schedule."""

    def __init__(self, base_lr: float, total_steps: int, warmup_steps: int, min_lr_ratio: float = 0.01):
        super().__init__()
        self.base_lr = float(base_lr)
        self.total_steps = max(1, int(total_steps))
        self.warmup_steps = max(0, int(warmup_steps))
        self.min_lr_ratio = float(min_lr_ratio)

    def __call__(self, step):
        step_f = tf.cast(step, tf.float32)
        base = tf.constant(self.base_lr, dtype=tf.float32)
        min_lr = base * self.min_lr_ratio

        if self.warmup_steps > 0:
            warmup_f = tf.cast(self.warmup_steps, tf.float32)
            warmup_lr = base * (step_f + 1.0) / warmup_f
        else:
            warmup_lr = base

        decay_steps = tf.maximum(1.0, tf.cast(self.total_steps - self.warmup_steps, tf.float32))
        progress = tf.clip_by_value((step_f - tf.cast(self.warmup_steps, tf.float32)) / decay_steps, 0.0, 1.0)
        cosine_lr = min_lr + 0.5 * (base - min_lr) * (1.0 + tf.cos(math.pi * progress))

        return tf.where(step_f < tf.cast(self.warmup_steps, tf.float32), warmup_lr, cosine_lr)

    def get_config(self):
        return {
            "base_lr": self.base_lr,
            "total_steps": self.total_steps,
            "warmup_steps": self.warmup_steps,
            "min_lr_ratio": self.min_lr_ratio,
        }


def configure_runtime(mixed_precision: bool) -> None:
    """Configure GPU memory growth, optional mixed precision, and print environment info."""
    gpus = tf.config.list_physical_devices("GPU")
    print(f"[env] TensorFlow: {tf.__version__} | Keras: {keras.__version__} | Python: {platform.python_version()}")
    if gpus:
        for gpu in gpus:
            try:
                tf.config.experimental.set_memory_growth(gpu, True)
            except RuntimeError:
                pass
        print(f"[env] GPUs detected ({len(gpus)}): {[g.name for g in gpus]}")
    else:
        print("[env] No GPU detected by TensorFlow (running on CPU).")
        if platform.system() == "Windows":
            print(
                "[env] Note: Official TensorFlow >= 2.11 dropped native Windows GPU support.\n"
                "      To train with your NVIDIA GPU using latest TensorFlow, run inside WSL2 (Ubuntu) "
                "with `pip install tensorflow[and-cuda]`."
            )

    if mixed_precision:
        if gpus:
            keras.mixed_precision.set_global_policy("mixed_float16")
            print("[env] Mixed precision enabled: mixed_float16")
        else:
            print("[env] Ignoring --mixed-precision because no GPU is active.")


def evaluate_val_pcs(
    model: keras.Model,
    val_df,
    cfg: ConfigDict,
    max_eval_images: int = 250,
) -> tuple[float, float]:
    """Quick validation PCS and calibration detection rate on a subset of val_df."""
    import cv2

    input_size = int(cfg.data.input_size)
    score_thresh = float(cfg.eval.score_threshold)
    iou_thresh = float(cfg.eval.iou_threshold)
    max_darts = int(cfg.eval.max_darts)
    strides = [int(s) for s in cfg.model.strides]
    xyscale = [float(x) for x in cfg.model.xyscale]
    scaled_anchors = cfg.model.scaled_anchors

    sample_df = val_df.iloc[:max_eval_images]
    gt_scores: list[int] = []
    pred_scores: list[int | None] = []
    cal_found_count = 0

    batch_size = int(cfg.train.batch_size)
    paths = sample_df["img_path"].tolist()
    xys = sample_df["xy"].tolist()

    for start in range(0, len(paths), batch_size):
        batch_paths = paths[start : start + batch_size]
        batch_xys = xys[start : start + batch_size]
        imgs = []
        for p in batch_paths:
            bgr = cv2.imread(p)
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            if rgb.shape[0] != input_size or rgb.shape[1] != input_size:
                rgb = cv2.resize(rgb, (input_size, input_size))
            imgs.append(rgb.astype(np.float32) / 255.0)
        batch_arr = np.stack(imgs, axis=0)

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

        for b_idx, gt_xy in enumerate(batch_xys):
            gt_pts = np.asarray(gt_xy, dtype=np.float32)
            gt_total, _ = score_from_keypoints(gt_pts[:4], gt_pts[4:])
            if gt_total is None:
                continue
            gt_scores.append(gt_total)

            n_det = int(valid_np[b_idx])
            det_boxes = boxes_np[b_idx, :n_det]
            det_scores = scores_np[b_idx, :n_det]
            det_classes = classes_np[b_idx, :n_det].astype(int)

            # Extract highest-confidence detection for each calibration class 0..3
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

            if not cal_ok:
                pred_scores.append(None)
                continue

            cal_found_count += 1
            dart_mask = det_classes == 4
            dart_boxes = det_boxes[dart_mask]
            dart_scores = det_scores[dart_mask]
            if len(dart_boxes) > max_darts:
                top_idx = np.argsort(-dart_scores)[:max_darts]
                dart_boxes = dart_boxes[top_idx]
            dart_pts = np.array(
                [[0.5 * (b[1] + b[3]), 0.5 * (b[0] + b[2])] for b in dart_boxes],
                dtype=np.float32,
            ).reshape(-1, 2)

            pred_total, _ = score_from_keypoints(cal_pts, dart_pts)
            pred_scores.append(pred_total)

    if not gt_scores:
        return 0.0, 0.0
    pcs = 100.0 * sum(1 for g, p in zip(gt_scores, pred_scores) if p is not None and g == p) / len(gt_scores)
    cal_rate = 100.0 * cal_found_count / len(gt_scores)
    return pcs, cal_rate


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train DeepDarts YOLOv4-Tiny with TensorFlow 2.x")
    parser.add_argument("--cfg", type=str, default="configs/deepdarts_d1.yaml", help="Path to YAML config")
    parser.add_argument("--epochs", type=int, default=None, help="Override train.epochs")
    parser.add_argument("--batch-size", type=int, default=None, help="Override train.batch_size")
    parser.add_argument("--lr", type=float, default=None, help="Override train.learning_rate")
    parser.add_argument("--input-size", type=int, default=None, help="Override data.input_size")
    parser.add_argument("--output-dir", type=str, default=None, help="Override train.output_dir")
    parser.add_argument("--resume-weights", type=str, default=None, help="Path to .weights.h5 or .keras to resume/fine-tune")
    parser.add_argument("--no-pretrained", action="store_true", help="Train from scratch without yolov4-tiny.h5")
    parser.add_argument("--mixed-precision", action="store_true", help="Enable float16 mixed precision on GPU")
    parser.add_argument("--max-samples", type=int, default=None, help="Limit dataset size for quick smoke tests")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    cfg = load_config(args.cfg)

    if args.epochs is not None:
        cfg.train.epochs = args.epochs
    if args.batch_size is not None:
        cfg.train.batch_size = args.batch_size
    if args.lr is not None:
        cfg.train.learning_rate = args.lr
    if args.input_size is not None:
        cfg.data.input_size = args.input_size
        base_size = float(cfg.model.get("anchors_base_size", 416))
        scale = float(args.input_size) / base_size
        cfg.model.scaled_anchors = [
            [[w * scale, h * scale] for (w, h) in level] for level in cfg.model.anchors
        ]
    if args.output_dir is not None:
        cfg.train.output_dir = str(Path(args.output_dir).resolve())
    if args.mixed_precision:
        cfg.train.mixed_precision = True

    tf.keras.utils.set_random_seed(int(cfg.train.seed))
    configure_runtime(bool(cfg.train.mixed_precision))

    out_dir = Path(cfg.train.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    tb_dir = out_dir / "tb"
    tb_dir.mkdir(parents=True, exist_ok=True)

    # Load and split dataset
    df = load_labels_dataframe(cfg.data.labels_path, cfg.data.images_dir, subset=cfg.data.subset)
    if args.max_samples is not None:
        df = df.iloc[: args.max_samples].reset_index(drop=True)

    splits = split_dataframe(
        df,
        val_folders=list(cfg.data.get("val_folders", [])),
        test_folders=list(cfg.data.get("test_folders", [])),
        val_fraction=float(cfg.data.get("val_fraction", 0.15)),
        seed=int(cfg.train.seed),
    )
    train_df, val_df, test_df = splits["train"], splits["val"], splits["test"]
    print(
        f"[data] Subset={cfg.data.subset} | Train={len(train_df)} ({train_df['img_folder'].nunique()} folders) | "
        f"Val={len(val_df)} ({val_df['img_folder'].nunique()} folders) | "
        f"Test={len(test_df)} ({test_df['img_folder'].nunique()} folders)"
    )
    if len(train_df) == 0:
        raise RuntimeError("Training split is empty. Check data.subset, val_folders, and test_folders in config.")

    train_ds = build_tf_dataset(train_df, cfg, is_training=True)
    val_ds = build_tf_dataset(val_df, cfg, is_training=False) if len(val_df) > 0 else None

    # Build model
    input_size = int(cfg.data.input_size)
    num_classes = int(cfg.data.num_classes)
    weight_decay = float(cfg.train.weight_decay)
    model = build_yolov4_tiny(
        input_size=input_size,
        num_classes=num_classes,
        weight_decay=weight_decay,
    )

    if args.resume_weights:
        rw_path = Path(args.resume_weights)
        if not rw_path.exists():
            raise FileNotFoundError(f"Resume weights not found: {rw_path}")
        if rw_path.suffix == ".keras":
            model = keras.models.load_model(rw_path, compile=False)
        else:
            model.load_weights(str(rw_path))
        print(f"[model] Loaded weights from {rw_path}")
    elif not args.no_pretrained and cfg.model.get("pretrained_weights"):
        pw_path = Path(cfg.model.pretrained_weights)
        if pw_path.exists():
            loaded, skipped = load_yolov4_tiny_h5_weights(model, pw_path)
            print(f"[model] Loaded pretrained COCO weights from {pw_path} (loaded={loaded}, skipped_heads={skipped})")
        else:
            print(f"[model] Warning: pretrained_weights not found at {pw_path}; training from random init.")

    # Optimizer & LR schedule
    epochs = int(cfg.train.epochs)
    batch_size = int(cfg.train.batch_size)
    steps_per_epoch = max(1, len(train_df) // batch_size)
    total_steps = epochs * steps_per_epoch
    warmup_steps = int(cfg.train.warmup_epochs) * steps_per_epoch

    lr_schedule = WarmupCosineSchedule(
        base_lr=float(cfg.train.learning_rate),
        total_steps=total_steps,
        warmup_steps=warmup_steps,
        min_lr_ratio=float(cfg.train.min_lr_ratio),
    )
    grad_clip_norm = float(cfg.train.grad_clip_norm)
    optimizer = keras.optimizers.Adam(
        learning_rate=lr_schedule,
        clipnorm=grad_clip_norm if grad_clip_norm > 0 else None,
    )
    use_mp = keras.mixed_precision.global_policy().name == "mixed_float16"
    if use_mp:
        optimizer = keras.optimizers.LossScaleOptimizer(optimizer)

    strides = [int(s) for s in cfg.model.strides]
    xyscale = [float(x) for x in cfg.model.xyscale]
    scaled_anchors = cfg.model.scaled_anchors
    iou_loss_thresh = float(cfg.model.iou_loss_thresh)

    @tf.function
    def train_step(images, targets):
        with tf.GradientTape() as tape:
            preds = model(images, training=True)
            loss_dict = compute_total_loss(
                preds,
                targets,
                scaled_anchors=scaled_anchors,
                strides=strides,
                xyscale=xyscale,
                input_size=input_size,
                iou_loss_thresh=iou_loss_thresh,
            )
            reg_loss = tf.add_n(model.losses) if model.losses else tf.constant(0.0, dtype=tf.float32)
            total_loss = loss_dict["loss"] + tf.cast(reg_loss, tf.float32)
            scaled_loss = optimizer.scale_loss(total_loss) if use_mp else total_loss

        grads = tape.gradient(scaled_loss, model.trainable_variables)
        optimizer.apply_gradients(zip(grads, model.trainable_variables))
        return loss_dict

    @tf.function
    def val_step(images, targets):
        preds = model(images, training=False)
        return compute_total_loss(
            preds,
            targets,
            scaled_anchors=scaled_anchors,
            strides=strides,
            xyscale=xyscale,
            input_size=input_size,
            iou_loss_thresh=iou_loss_thresh,
        )

    try:
        import tensorboard  # noqa: F401
        tb_writer = tf.summary.create_file_writer(str(tb_dir))
    except ImportError:
        tb_writer = None
        print("[train] Warning: tensorboard not installed; skipping TensorBoard event logging.")
    metric_keys = ("loss", "output_1_loss", "output_2_loss", "ciou_loss", "conf_loss", "prob_loss")
    history: dict[str, list[float]] = {k: [] for k in metric_keys}
    for k in metric_keys:
        history[f"val_{k}"] = []
    history["val_pcs"] = []
    history["val_cal_rate"] = []

    best_val_loss = float("inf")
    val_steps = max(1, math.ceil(len(val_df) / batch_size)) if val_df is not None else 0
    eval_pcs_every = int(cfg.train.get("eval_pcs_every_n_epochs", 5))

    print(f"[train] Starting training for {epochs} epochs ({steps_per_epoch} steps/epoch) -> {out_dir}")
    for epoch in range(1, epochs + 1):
        t0 = time.perf_counter()
        train_sums = {k: 0.0 for k in metric_keys}
        n_train_batches = 0

        pbar = tqdm(train_ds, total=steps_per_epoch, desc=f"Epoch {epoch}/{epochs}", unit="batch")
        for images, targets in pbar:
            losses = train_step(images, targets)
            n_train_batches += 1
            for k in metric_keys:
                train_sums[k] += float(losses[k].numpy())
            pbar.set_postfix(
                loss=f"{train_sums['loss'] / n_train_batches:.3f}",
                ciou=f"{train_sums['ciou_loss'] / n_train_batches:.3f}",
                conf=f"{train_sums['conf_loss'] / n_train_batches:.3f}",
            )

        train_avgs = {k: train_sums[k] / max(1, n_train_batches) for k in metric_keys}
        for k in metric_keys:
            history[k].append(train_avgs[k])

        val_avgs = {k: float("nan") for k in metric_keys}
        if val_ds is not None:
            val_sums = {k: 0.0 for k in metric_keys}
            n_val_batches = 0
            for images, targets in tqdm(val_ds, total=val_steps, desc="  Val", leave=False, unit="batch"):
                losses = val_step(images, targets)
                n_val_batches += 1
                for k in metric_keys:
                    val_sums[k] += float(losses[k].numpy())
            val_avgs = {k: val_sums[k] / max(1, n_val_batches) for k in metric_keys}

        for k in metric_keys:
            history[f"val_{k}"].append(val_avgs[k])

        pcs_val = float("nan")
        cal_rate = float("nan")
        if val_df is not None and len(val_df) > 0 and (epoch % eval_pcs_every == 0 or epoch == epochs):
            pcs_val, cal_rate = evaluate_val_pcs(model, val_df, cfg)
        history["val_pcs"].append(pcs_val)
        history["val_cal_rate"].append(cal_rate)

        elapsed = time.perf_counter() - t0
        msg = (
            f"Epoch {epoch:03d}/{epochs:03d} ({elapsed:.1f}s) | "
            f"loss={train_avgs['loss']:.4f} (ciou={train_avgs['ciou_loss']:.3f}, conf={train_avgs['conf_loss']:.3f}, prob={train_avgs['prob_loss']:.3f})"
        )
        if val_ds is not None:
            msg += f" | val_loss={val_avgs['loss']:.4f}"
        if not math.isnan(pcs_val):
            msg += f" | val_PCS={pcs_val:.2f}% (cal={cal_rate:.1f}%)"
        print(msg)

        if tb_writer is not None:
            with tb_writer.as_default():
                for k in metric_keys:
                    tf.summary.scalar(f"train/{k}", train_avgs[k], step=epoch)
                    if not math.isnan(val_avgs[k]):
                        tf.summary.scalar(f"val/{k}", val_avgs[k], step=epoch)
                if not math.isnan(pcs_val):
                    tf.summary.scalar("val/pcs", pcs_val, step=epoch)
                    tf.summary.scalar("val/cal_rate", cal_rate, step=epoch)

        # Save checkpoints
        model.save_weights(str(out_dir / "last.weights.h5"))
        monitor_loss = val_avgs["loss"] if not math.isnan(val_avgs["loss"]) else train_avgs["loss"]
        if monitor_loss < best_val_loss:
            best_val_loss = monitor_loss
            model.save_weights(str(out_dir / "best.weights.h5"))
            model.save(str(out_dir / "best_model.keras"))
            print(f"  -> Saved new best checkpoint (val_loss={best_val_loss:.4f})")

        with (out_dir / "history.pkl").open("wb") as f:
            pickle.dump(history, f)

        csv_keys = list(history.keys())
        with (out_dir / "history.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(["epoch"] + csv_keys)
            for ep_idx in range(len(history["loss"])):
                writer.writerow([ep_idx + 1] + [history[k][ep_idx] for k in csv_keys])

    model.save(str(out_dir / "last_model.keras"))
    print(f"[train] Complete. Best val_loss={best_val_loss:.4f}. Artifacts saved to {out_dir}")


if __name__ == "__main__":
    main()
