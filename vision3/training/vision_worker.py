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

"""Run an isolated D2 candidate job from a frozen collection manifest."""

import argparse
import os
import hashlib
import json
import sqlite3
from pathlib import Path

import cv2
import numpy as np
import pandas as pd

from refine_d2_empty import (
    HeadRefinement, keras, load_config, load_empty_photos, load_labels_dataframe,
    split_dataframe, tf,
)
from src.live import LiveDetector
from src.vision import Vision, jpeg
from replay_validation import replay_real_visits


def main():
    """Train and evaluate a candidate from the immutable job snapshot."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", type=Path)
    args = parser.parse_args()
    folder = args.job
    worker_lock = sqlite3.connect(folder.parent / "worker-lock.sqlite3", timeout=0)
    worker_lock.execute("BEGIN EXCLUSIVE")
    settings = json.loads((folder / "manifest.json").read_text())
    cfg = load_config(folder / "config.yaml")
    cfg.eval.score_threshold = settings["scoreThreshold"]
    keras.utils.set_random_seed(cfg.train.seed)
    device = "GPU" if tf.config.list_physical_devices("GPU") else "CPU"
    corpus = folder / "corpus"
    original = load_labels_dataframe(corpus / "labels.pkl", corpus / "d2 images", subset="d2")
    splits = split_dataframe(original, cfg.data.val_folders, cfg.data.test_folders)
    positive = splits["train"]
    older = load_empty_photos(corpus / "empty-board")
    collected = []
    for sample in settings["samples"]:
        xy = np.asarray(sample["xy"], dtype=np.float32)
        path = folder / (sample["id"] + ".jpg")
        image = cv2.imread(str(path))
        crop = sample["geometry"]["crop"]
        if isinstance(crop, list):
            height, width = image.shape[:2]
            # Apply the same square crop or four-value digital zoom as the camera.
            left, top, w, h = Vision.bounds(width, height, crop)
            xy = (xy * [width, height] - [left, top]) / [w, h]
            path = folder / (sample["id"] + "-input.png")
            cv2.imwrite(str(path), image[top:top + h, left:left + w])
        if xy.shape not in ((4, 2), (5, 2)) or not np.all((0 < xy) & (xy < 1)):
            continue
        collected.append({"img_path": str(path), "xy": xy})
    if positive.empty or not collected:
        raise RuntimeError("Need labeled D2 positives and eligible collected examples.")
    train = pd.concat([positive, older, pd.DataFrame(collected)], ignore_index=True)
    checkpoint = folder / "base.weights.h5"
    run = HeadRefinement(cfg, checkpoint)
    progress_path = folder / "progress.json"
    progress = {"device": device, "datasetSize": len(train), "epochs": []}

    def report(phase, **fields):
        progress.update(phase=phase, **fields)
        temp = progress_path.with_suffix(".tmp")
        temp.write_text(json.dumps(progress))
        temp.replace(progress_path)

    report("Preparing dataset")
    features, targets = run.cache(train, True, "Train")
    rng = np.random.default_rng(cfg.train.seed)
    for epoch in range(settings["epochs"]):
        report(f"Epoch {epoch + 1} of {settings['epochs']}")
        losses = []
        order = rng.permutation(len(train))
        for start in range(0, len(order), cfg.train.batch_size):
            batch = order[start:start + cfg.train.batch_size]
            losses.append(float(run.train_step(tuple(x[batch] for x in features),
                                               tuple(x[batch] for x in targets))))
        progress["epochs"].append({"epoch": epoch + 1, "loss": float(np.mean(losses))})
    report("Exporting and evaluating")
    candidate = folder / "candidate.keras"
    run.model.save(candidate)
    run.model.save_weights(folder / "candidate.weights.h5")
    comparison = None
    if os.environ.get("VISION3_EXPORT_ONNX") == "1":
        from export_d2 import compare_validation, export_heads
        template = Path(__file__).resolve().parents[1] / "models/deepdarts_d2.onnx"
        progress["onnx"] = export_heads(run.model, template, folder / "candidate.onnx",
                                        cv2.imread(collected[0]["img_path"]))
        with (folder / "candidate.weights.h5").open("rb") as weights:
            progress["weightsSha256"] = hashlib.file_digest(weights, "sha256").hexdigest()
        report("Checking ONNX tip accuracy on held-out D2 images")
        comparison = compare_validation(splits["val"], template, folder / "candidate.onnx", cfg)
        # Compare the same exports that the OpenCV scoring host would actually run.
        active = LiveDetector(template, cfg)
        refined = LiveDetector(folder / "candidate.onnx", cfg)
    else:
        active = LiveDetector(checkpoint, cfg)
        refined = LiveDetector(candidate, cfg)
    dataset_dir = corpus / "holdout"
    description = json.loads((dataset_dir / "evaluation.json").read_text())
    paths = sorted(dataset_dir.glob("empty-*.jpg"))
    if not paths:
        raise RuntimeError("Held-out empty recordings are missing.")
    left, top, width, height = description["fixed_crop_xywh"]
    digest = hashlib.sha256()
    digest.update(json.dumps(description["fixed_crop_xywh"]).encode())
    raw_counts = [0, 0]
    recordings = []
    for path in paths:
        digest.update(path.read_bytes())
        image = cv2.imread(str(path))[top:top + height, left:left + width]
        encoded = jpeg(image)
        image = cv2.imdecode(np.frombuffer(encoded, np.uint8), cv2.IMREAD_COLOR)
        results = [detector.detect(image, manual=True) for detector in (active, refined)]
        for index, result in enumerate(results):
            raw_counts[index] += bool(result["darts"])
        recordings.append((image, encoded, results))
    reference = next((index for index, (_, _, results) in enumerate(recordings)
                      if results[0]["board"]), None)
    accepted_counts = None
    empty_matches = None
    replayed = 0
    if reference is not None:
        accepted_counts = [0, 0]
        empty_matches = [0, 0]
        replayed = len(recordings) - 1
        ref_image, ref_encoded, reference_results = recordings[reference]
        for model_index in range(2):
            verifier = Vision(":memory:", "held-out", None, str(model_index))
            verifier.reference = {"board": reference_results[0]["board"],
                                  "revision": "evaluation", "geometry": verifier.geometry(ref_image)}, ref_encoded
            for tick in range(3):
                verifier.process(ref_image, ref_encoded, {"board": None, "darts": []}, tick)
            for index, (image, encoded, results) in enumerate(recordings):
                if index == reference:
                    continue
                for tick in range(4):
                    verifier.process(image, encoded, results[model_index], index * 4 + tick + 3)
                empty_matches[model_index] += verifier.state == "Empty board"
            accepted_counts[model_index] = verifier.db.execute("""
                SELECT count(*) FROM observations WHERE json_extract(payload, '$.type')='dart'
            """).fetchone()[0]
            verifier.db.close()
    real = replay_real_visits(folder / "real-validation", (active, refined), digest)
    reduction = (raw_counts[0] - raw_counts[1]) / len(paths)
    minimum = settings["minimumReduction"]
    if reduction < minimum:
        phase = "Rejected"
        decision = f"Raw phantom reduction of {reduction:.1%} is below {minimum:.1%}."
    elif accepted_counts and accepted_counts[1]:
        phase = "Rejected"
        decision = "The candidate accepted a phantom on the held-out empty photo replay."
    elif comparison and not comparison["passed"]:
        phase = "Rejected"
        decision = "Held-out D2 scoring or tip localization regressed."
    elif not real or accepted_counts is None:
        phase = "Awaiting real-throw validation"
        decision = "Independently scored real-throw and calibrated empty recordings are required."
    else:
        regressions = [metric for metric in ("missed", "wrong", "extra")
                       if real["candidate"][metric] > real["active"][metric]]
        phase = "Rejected" if regressions else "Approved"
        decision = ("Real-throw regressions: " + ", ".join(regressions) if regressions
                    else "Met the raw phantom, accepted phantom, and real-throw criteria.")
    with candidate.open("rb") as model_file:
        artifact = hashlib.file_digest(model_file, "sha256").hexdigest()
    report(phase, artifactSha256=artifact, evaluation={
        "set": "holdout-dartmac-empty/20261212-181004", "version": digest.hexdigest()[:12], "emptyFrames": len(paths),
        "activeRawPhantoms": raw_counts[0], "candidateRawPhantoms": raw_counts[1],
        "acceptedPhantoms": accepted_counts, "emptyReplayFrames": replayed,
        "emptyMatches": empty_matches, "realThrows": real, "d2": comparison,
        "decision": decision, "minimumReduction": minimum,
    })
    worker_lock.close()


if __name__ == "__main__":
    main()
