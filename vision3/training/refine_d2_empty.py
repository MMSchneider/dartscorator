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

"""Fine-tune the D2 detection heads on the original D2 split and home empty boards."""

import argparse
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
if os.name == "nt":
    os.environ.setdefault("TF_ENABLE_ONEDNN_OPTS", "0")

import keras
import numpy as np
import pandas as pd
import tensorflow as tf

from predict import extract_keypoints_from_nms
from src.board import score_from_keypoints
from src.config import load_config
from src.dataloader import build_tf_dataset, load_labels_dataframe, split_dataframe
from src.loss import compute_total_loss
from src.model import build_yolov4_tiny, postprocess_predictions


def load_empty_photos(directory):
    with (directory / "calibration-draft.json").open(encoding="utf-8") as handle:
        draft = json.load(handle)
    if draft["calibration_order"] != ["5/20", "17/3", "8/11", "13/6"]:
        raise ValueError("Unexpected calibration point order.")
    records = []
    for row in draft["images"]:
        points = np.asarray(row["xy"], dtype=np.float32)
        path = directory / row["file"]
        if points.shape != (4, 2) or not np.all((points > 0) & (points < 1)):
            raise ValueError(f"Bad calibration points for {path.name}")
        if not path.is_file():
            raise FileNotFoundError(path)
        records.append({"img_path": str(path), "xy": points})
    return pd.DataFrame(records)


class HeadRefinement:
    def __init__(self, cfg, checkpoint=ROOT / "runs/deepdarts_d2/best.weights.h5"):
        self.cfg = cfg
        self.model = build_yolov4_tiny(
            input_size=cfg.data.input_size, num_classes=cfg.data.num_classes,
            weight_decay=cfg.train.weight_decay,
        )
        self.model.load_weights(checkpoint)
        # Cache the inputs to the last two convolutions. All preceding layers keep their weights.
        convs = [self.model.get_layer(name) for name in ("yolo_conv2d_20", "yolo_conv2d_17")]
        self.features = keras.Model(self.model.input, [conv.input for conv in convs])
        self.heads = [
            keras.Sequential([conv, self.model.get_layer(f"head_stride{stride}")])
            for conv, stride in zip(convs, cfg.model.strides)
        ]
        self.variables = [variable for head in self.heads for variable in head.trainable_variables]
        self.optimizer = keras.optimizers.Adam(learning_rate=3e-5, clipnorm=10)
        self.prediction_options = {
            "scaled_anchors": cfg.model.scaled_anchors, "strides": cfg.model.strides,
            "xyscale": cfg.model.xyscale, "input_size": cfg.data.input_size,
        }

    @tf.function(reduce_retracing=True)
    def feature_batch(self, images):
        return self.features(images, training=False)

    def cache(self, data, training, name):
        inputs, labels = ([], []), ([], [], [], [])
        for index, (images, targets) in enumerate(build_tf_dataset(data, self.cfg, is_training=training, drop_remainder=False), 1):
            for group, values in zip(inputs, self.feature_batch(images)):
                group.append(values.numpy().astype(np.float16))
            for group, values in zip(labels, targets):
                group.append(values.numpy())
            if index % 20 == 0:
                print(f"{name}: cached {index} batches", flush=True)
        return tuple(np.concatenate(group) for group in inputs), tuple(np.concatenate(group) for group in labels)

    @tf.function(reduce_retracing=True)
    def train_step(self, features, targets):
        with tf.GradientTape() as tape:
            outputs = [head(values) for head, values in zip(self.heads, features)]
            loss = compute_total_loss(
                outputs, targets, **self.prediction_options, iou_loss_thresh=self.cfg.model.iou_loss_thresh,
            )["loss"]
        gradients = tape.gradient(loss, self.variables)
        self.optimizer.apply_gradients(zip(gradients, self.variables))
        return loss

    @tf.function(reduce_retracing=True)
    def predict(self, features):
        outputs = [head(values) for head, values in zip(self.heads, features)]
        return postprocess_predictions(
            outputs, **self.prediction_options, score_threshold=self.cfg.eval.score_threshold,
            iou_threshold=self.cfg.eval.iou_threshold,
        )

    def metrics(self, inputs, labels):
        correct = calibrated = false_positive_images = tips = 0
        for offset in range(0, len(labels), self.cfg.train.batch_size):
            end = offset + self.cfg.train.batch_size
            features = tuple(x[offset:end] for x in inputs)
            boxes, scores, classes, counts = [result.numpy() for result in self.predict(features)]
            for i, ground_truth in enumerate(labels[offset:end]):
                points = np.asarray(ground_truth, dtype=np.float32)
                points = points[np.all(points > 0, axis=1)]
                target, _ = score_from_keypoints(points[:4], points[4:])
                anchors, darts, _ = extract_keypoints_from_nms(boxes[i], scores[i], classes[i], counts[i])
                prediction = None if anchors is None else score_from_keypoints(anchors, darts)[0]
                calibrated += prediction is not None
                correct += prediction is not None and prediction == target
                false_positive_images += len(points) == 4 and len(darts) > 0
                tips += len(darts)
        return {
            "images": len(labels), "correct_scores": correct, "calibrated": calibrated,
            "false_positive_empty_images": false_positive_images, "tips": tips,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "runs/deepdarts_d2_empty")
    args = parser.parse_args()
    cfg = load_config(ROOT / "configs/deepdarts_d2.yaml")
    keras.utils.set_random_seed(cfg.train.seed)
    rng = np.random.default_rng(cfg.train.seed)
    original = load_labels_dataframe(ROOT / "training/labels/labels.pkl", ROOT / "training/d2 images", subset="d2")
    splits = split_dataframe(original, cfg.data.val_folders, cfg.data.test_folders)
    empty = load_empty_photos(ROOT / "training/empty-board")
    train = pd.concat([splits["train"], *([empty] * 4)], ignore_index=True)
    print(f"D2 photos: {len(original)}. Train: {len(splits['train'])}, val: {len(splits['val'])}, test: {len(splits['test'])}, home empty: {len(empty)}.", flush=True)
    args.out.mkdir(parents=True, exist_ok=False)

    run = HeadRefinement(cfg)
    train_features, train_targets = run.cache(train, True, "Train")
    val_features, _ = run.cache(splits["val"], False, "Validation")
    empty_features, _ = run.cache(empty, False, "Home empty")
    baseline_val = run.metrics(val_features, splits["val"]["xy"].tolist())
    baseline_empty = run.metrics(empty_features, empty["xy"].tolist())
    print("Baseline:", baseline_val, baseline_empty, flush=True)
    min_correct = baseline_val["correct_scores"] - max(1, round(0.02 * len(splits["val"])))
    best_rank = (baseline_empty["false_positive_empty_images"], baseline_empty["tips"], -baseline_val["correct_scores"])
    baseline_weights = [head.get_weights() for head in run.heads]
    best_weights = baseline_weights
    best_epoch = 0
    history = []
    for epoch, learning_rate in enumerate((3e-5, 6e-5, 6e-5, 1e-4, 1e-4, 1e-4, 7e-5, 4e-5), 1):
        run.optimizer.learning_rate.assign(learning_rate)
        shuffled = rng.permutation(len(train_features[0]))
        for start in range(0, len(shuffled), cfg.train.batch_size):
            batch = shuffled[start:start + cfg.train.batch_size]
            run.train_step(tuple(x[batch] for x in train_features), tuple(x[batch] for x in train_targets))
        val_metrics = run.metrics(val_features, splits["val"]["xy"].tolist())
        empty_metrics = run.metrics(empty_features, empty["xy"].tolist())
        history.append({"epoch": epoch, "validation": val_metrics, "home_empty": empty_metrics})
        print(f"Epoch {epoch}:", val_metrics, empty_metrics, flush=True)
        rank = (empty_metrics["false_positive_empty_images"], empty_metrics["tips"], -val_metrics["correct_scores"])
        if val_metrics["correct_scores"] >= min_correct and rank < best_rank:
            best_rank, best_epoch = rank, epoch
            best_weights = [head.get_weights() for head in run.heads]

    test_features, _ = run.cache(splits["test"], False, "Test")
    for head, weights in zip(run.heads, baseline_weights):
        head.set_weights(weights)
    test_labels = splits["test"]["xy"].tolist()
    baseline_test = run.metrics(test_features, test_labels)
    candidate_test = None
    if best_epoch:
        for head, weights in zip(run.heads, best_weights):
            head.set_weights(weights)
        candidate_test = run.metrics(test_features, test_labels)
        run.model.save(args.out / "candidate.keras")
        run.model.save_weights(args.out / "candidate.weights.h5")
    report = {
        "score_threshold": cfg.eval.score_threshold,
        "home_empty_is_training_data": True,
        "selected_epoch": best_epoch,
        "baseline": {"validation": baseline_val, "home_empty": baseline_empty, "test": baseline_test},
        "candidate_test": candidate_test,
        "epochs": history,
    }
    (args.out / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"Selected epoch: {best_epoch}. Report: {args.out / 'report.json'}", flush=True)


if __name__ == "__main__":
    main()
