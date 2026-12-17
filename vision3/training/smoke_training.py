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

"""Run one D2 training step and verify the Keras export in the live runtime."""

import argparse
import os
import math
import sys
import tempfile
from pathlib import Path

from refine_d2_empty import ROOT, HeadRefinement, load_empty_photos, load_config
from refine_d2_empty import load_labels_dataframe, tf
from src.live import LiveDetector
import cv2


def main():
    """Exercise a mounted private pack or the standalone worker's installed files."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", type=Path, default=ROOT)
    pack = parser.parse_args().pack
    cfg = load_config(ROOT / "configs/deepdarts_d2.yaml")
    checkpoint = pack / "runs/deepdarts_d2/best.weights.h5"
    negatives = load_empty_photos(pack / "training/empty-board")
    positives = load_labels_dataframe(
        pack / "training/labels/labels.pkl", pack / "training/d2 images", subset="d2"
    )
    if positives.empty or negatives.empty:
        raise RuntimeError("The smoke test needs at least one labeled positive and negative.")
    print(f"GPU devices: {tf.config.list_physical_devices('GPU')}", flush=True)
    print(f"Checkpoint: {checkpoint}", flush=True)
    print(f"Available positives: {len(positives)}, negatives: {len(negatives)}", flush=True)
    refinement = HeadRefinement(cfg, checkpoint)
    features, targets = refinement.cache(negatives.iloc[:1], False, "Smoke test")
    loss = float(refinement.train_step(features, targets))
    if not math.isfinite(loss):
        raise RuntimeError("Training smoke test returned a non-finite loss")
    with tempfile.TemporaryDirectory() as work:
        candidate = Path(work) / "smoke.keras"
        refinement.model.save(candidate)
        detector = LiveDetector(candidate, cfg)
        image = cv2.imread(negatives.iloc[0]["img_path"])
        result = detector.detect(image, manual=True)
        if os.environ.get("VISION3_EXPORT_ONNX") == "1":
            from export_d2 import export_heads
            target = Path(work) / "smoke.onnx"
            stats = export_heads(refinement.model, ROOT / "models/deepdarts_d2.onnx", target, image)
            LiveDetector(target, cfg).detect(image, manual=True)
            print("OpenCV export verified", stats, flush=True)
        print(f"Training loss: {loss:.4f}; export: {candidate}; result: {result}", flush=True)


if __name__ == "__main__":
    sys.exit(main())
