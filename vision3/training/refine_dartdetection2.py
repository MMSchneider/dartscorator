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

"""Refine the D2 dart confidence heads with DartDetectionv2 pose labels."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from refine_d2_empty import (
    ROOT, HeadRefinement, keras, load_config, load_empty_photos, load_labels_dataframe,
    split_dataframe, tf,
)
from predict import extract_keypoints_from_nms
from src.live import LiveDetector
from src.model import decode_yolo_head


def pose_records(root, split):
    rows = []
    for path in sorted((root / split / "images").glob("*.jpg")):
        label = root / split / "labels" / (path.stem + ".txt")
        tips = []
        complete = True
        for line in label.read_text().splitlines():
            if not line.strip():
                continue
            fields = list(map(float, line.split()))
            if len(fields) != 14 or fields[0] != 0:
                raise ValueError(f"Unexpected dart pose format in {label}")
            # Point 0 is the flight, point 1 meets the board, point 2 is on the shaft.
            x, y, visible = fields[8:11]
            if visible != 2 or not (0 < x < 1 and 0 < y < 1):
                complete = False
                break
            tips.append([x, y])
        if complete and 0 < len(tips) <= 3:
            rows.append((path, np.asarray(tips, np.float32)))
    return rows


def batch_input(rows, size):
    images = []
    for path, _ in rows:
        image = cv2.imread(str(path))
        if image is None:
            raise ValueError(f"Could not read {path}")
        image = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        images.append(cv2.resize(image, (size, size)))
    return np.asarray(images, np.float32) / 255


def cache(run, rows, name):
    groups = [[], []]
    for start in range(0, len(rows), 8):
        batch = batch_input(rows[start:start + 8], run.cfg.data.input_size)
        for group, values in zip(groups, run.feature_batch(batch)):
            group.append(values.numpy().astype(np.float16))
        if start % 160 == 0:
            print(f"{name}: {min(start + 8, len(rows))}/{len(rows)}", flush=True)
    return tuple(np.concatenate(group) for group in groups)


def tips_metrics(run, features, records):
    true = missed = extra = phantom = 0
    for start in range(0, len(records), 16):
        batch = tuple(part[start:start + 16] for part in features)
        results = [output.numpy() for output in run.predict(batch)]
        for idx, (_, points) in enumerate(records[start:start + 16]):
            _, detected, _ = extract_keypoints_from_nms(
                results[0][idx], results[1][idx], results[2][idx], int(results[3][idx]))
            pairs = sorted((float(np.linalg.norm(dart - point)), i, j)
                           for i, dart in enumerate(detected) for j, point in enumerate(points))
            used_darts, used_points = set(), set()
            for distance, i, j in pairs:
                if distance <= .025 and i not in used_darts and j not in used_points:
                    used_darts.add(i)
                    used_points.add(j)
            true += len(used_points)
            missed += len(points) - len(used_points)
            extra += len(detected) - len(used_darts)
            phantom += not len(points) and bool(len(detected))
    return {"images": len(records), "matched_tips": true, "missed_tips": missed,
            "extra_tips": extra, "phantom_images": phantom}


def export_onnx(run, template, output, test_rows):
    import onnx
    from onnx import numpy_helper

    model = onnx.load(template)
    weights = {item.name: item for item in model.graph.initializer}
    for number in (17, 20):
        layer = run.model.get_layer(f"yolo_conv2d_{number}")
        kernel, bias = layer.get_weights()
        nodes = [node for node in model.graph.node if node.op_type == "Conv" and layer.name + "/" in node.name]
        if len(nodes) != 1:
            raise ValueError(f"Could not find the matching ONNX node for {layer.name}")
        node = nodes[0]
        for name, array in zip(node.input[1:], (kernel.transpose(3, 2, 0, 1), bias)):
            weights[name].CopyFrom(numpy_helper.from_array(array, name))
    onnx.checker.check_model(model)
    onnx.save(model, output)
    net = cv2.dnn.readNetFromONNX(str(output))
    for row in test_rows:
        batch = batch_input([row], run.cfg.data.input_size)
        net.setInput(np.ascontiguousarray(batch.transpose(0, 3, 1, 2)))
        actual = sorted(net.forward(net.getUnconnectedOutLayersNames()), key=lambda x: x.shape[1])
        expected = sorted(run.model(batch, training=False), key=lambda x: x.shape[1])
        for a, b in zip(actual, expected):
            np.testing.assert_allclose(a, b.numpy(), atol=.02, rtol=.003)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--poses", type=Path, default=ROOT / "training/DartDetectionv2.v8i.yolov8")
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--smoke", action="store_true", help="Use a small dataset to check the toolchain")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    cfg = load_config(ROOT / "configs/deepdarts_d2.yaml")
    keras.utils.set_random_seed(42)
    rng = np.random.default_rng(42)
    baseline = ROOT / "runs/deepdarts_d2_empty"
    run = HeadRefinement(cfg, baseline / "candidate.weights.h5")
    run.optimizer.learning_rate.assign(.0003)
    poses = {split: pose_records(args.poses, split) for split in ("train", "valid", "test")}
    held_out = {path.name.split(".rf.")[0] for split in ("valid", "test") for path, _ in poses[split]}
    groups = {}
    for row in poses["train"]:
        source = row[0].name.split(".rf.")[0]
        if source not in held_out:
            groups.setdefault(source, []).append(row)
    train_poses = [rows[int(rng.integers(len(rows)))] for rows in groups.values()]
    original = load_labels_dataframe(ROOT / "training/labels/labels.pkl", ROOT / "training/d2 images", subset="d2")
    splits = split_dataframe(original, cfg.data.val_folders, cfg.data.test_folders)
    empty = [(Path(path), np.empty((0, 2), np.float32)) for path in
             load_empty_photos(ROOT / "training/empty-board")["img_path"]]

    def original_records(split):
        rows = []
        for row in splits[split].itertuples():
            tips = np.asarray(row.xy, np.float32)[4:]
            rows.append((Path(row.img_path), tips[np.all((tips > 0) & (tips < 1), axis=1)]))
        return rows

    train = original_records("train") + train_poses
    if args.smoke:
        train = original_records("train")[:8] + train_poses[:8]
        empty = empty[:4]
        poses["valid"], poses["test"] = poses["valid"][:8], poses["test"][:8]
    records = train + empty
    features = cache(run, records, "Train")
    validation_sets = {"new_validation": poses["valid"],
                       "d2_validation": original_records("val")[:8] if args.smoke else original_records("val"),
                       "training_empty_diagnostic": empty}
    validation = {name: cache(run, rows, name) for name, rows in validation_sets.items()}

    @tf.function(reduce_retracing=True)
    def step(inputs, tips, valid):
        with tf.GradientTape() as tape:
            loss = 0.
            for index, (head, values) in enumerate(zip(run.heads, inputs)):
                raw = head(values)
                geometry, confidence, _ = decode_yolo_head(raw, cfg.model.scaled_anchors[index],
                                                            cfg.model.strides[index], cfg.model.xyscale[index])
                centers = geometry[..., :2] / cfg.data.input_size
                distance = tf.norm(centers[..., None, :] - tips[:, None, None, None], axis=-1)
                distance = tf.reduce_min(tf.where(valid[:, None, None, None, :], distance, 10.), axis=-1)
                positive = distance < .022
                negative = distance > .035
                confidence = tf.stop_gradient(tf.squeeze(confidence, -1))
                dart_logits = raw[..., 9]
                foreground = tf.nn.softplus(-dart_logits) * tf.cast(positive, tf.float32) * confidence
                background = tf.nn.softplus(dart_logits) * tf.cast(negative, tf.float32) * confidence ** 2
                loss += (tf.reduce_sum(foreground) / (tf.reduce_sum(tf.cast(positive, tf.float32)) + 1.)
                         + 2. * tf.reduce_sum(background) / (tf.reduce_sum(confidence ** 2) + 1.))
        gradients = tape.gradient(loss, run.variables)
        run.optimizer.apply_gradients(zip(gradients, run.variables))
        return loss

    def validation_metrics():
        return {name: tips_metrics(run, validation[name], rows) for name, rows in validation_sets.items()}

    base_metrics = validation_metrics()
    print("Baseline:", base_metrics, flush=True)
    baseline_weights = [head.get_weights() for head in run.heads]
    best_epoch, best_rank, selected = 0, None, baseline_weights
    padded = np.zeros((len(records), 3, 2), np.float32)
    visible = np.zeros((len(records), 3), bool)
    for index, (_, tips) in enumerate(records):
        kept = tips[:3]
        padded[index, :len(kept)] = kept
        visible[index, :len(kept)] = ((kept > 0) & (kept < 1)).all(axis=1)
    history = []
    for epoch in range(1, args.epochs + 1):
        ids = rng.permutation([*range(len(train)), *list(range(len(train), len(records))) * 5])
        losses = []
        for start in range(0, len(ids), 16):
            indices = ids[start:start + 16]
            losses.append(float(step(tuple(values[indices] for values in features),
                                     padded[indices], visible[indices])))
        metrics = validation_metrics()
        print(f"Epoch {epoch} loss {np.mean(losses):.4f}: {metrics}", flush=True)
        history.append({"epoch": epoch, "loss": float(np.mean(losses)), **metrics})
        d2 = metrics["d2_validation"]
        new = metrics["new_validation"]
        baseline_d2 = base_metrics["d2_validation"]
        rank = (new["missed_tips"] + new["extra_tips"]
                + d2["missed_tips"] + d2["extra_tips"]
                + 2 * metrics["training_empty_diagnostic"]["phantom_images"])
        if (d2["matched_tips"] >= baseline_d2["matched_tips"] - max(1, d2["images"] // 30)
                and (best_rank is None or rank < best_rank)):
            best_epoch, best_rank = epoch, rank
            selected = [head.get_weights() for head in run.heads]
    if best_epoch == 0:
        best_epoch = args.epochs
        selected = [head.get_weights() for head in run.heads]
        print("No epoch passed the D2 validation guard. Exporting the last epoch for analysis only.", flush=True)

    d2_test = splits["test"].iloc[:8] if args.smoke else splits["test"]
    d2_features = cache(run, [(Path(row.img_path), row.xy) for row in d2_test.itertuples()], "D2 test")
    pose_features = cache(run, poses["test"], "Pose test")
    holdout_dir = ROOT / "training/holdout-dartmac-empty/20261212-181004"
    crop = json.loads((holdout_dir / "evaluation.json").read_text())["fixed_crop_xywh"]
    left, top, width, height = crop
    holdout = [cv2.imread(str(path))[top:top+height, left:left+width]
               for path in sorted(holdout_dir.glob("empty-*.jpg"))]

    def evaluate(detector):
        counts = [len(detector.detect(frame, manual=True)["darts"]) for frame in holdout]
        return {"d2_score": run.metrics(d2_features, d2_test["xy"].tolist()),
                "new_pose": tips_metrics(run, pose_features, poses["test"]),
                "empty_holdout": {"frames": len(counts), "phantom_frames": sum(bool(n) for n in counts),
                                  "phantom_tips": sum(counts), "per_frame": counts}}

    for head, weights in zip(run.heads, baseline_weights):
        head.set_weights(weights)
    before = evaluate(LiveDetector(baseline / "candidate.onnx", cfg))
    for head, weights in zip(run.heads, selected):
        head.set_weights(weights)
    run.model.save(args.out / "candidate.keras")
    run.model.save_weights(args.out / "candidate.weights.h5")
    export_onnx(run, baseline / "candidate.onnx", args.out / "candidate.onnx",
                [poses["test"][0], empty[0]])
    after = evaluate(LiveDetector(args.out / "candidate.onnx", cfg))
    report = {"smoke": args.smoke, "selected_epoch": best_epoch, "validation_guard_passed": best_rank is not None,
              "score_threshold": cfg.eval.score_threshold, "training_poses": len(train_poses),
              "training_empty": len(empty), "training_unique_images": len(records),
              "baseline_validation": base_metrics, "epochs": history,
              "baseline": before, "candidate": after}
    (args.out / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
