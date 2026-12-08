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

"""Download pinned ThrowVision model data into local persistent storage.

This downloads model weights only. It does not execute code from the source repo.
The upstream model metadata states AGPL-3.0; review that license before use.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import urllib.request
from pathlib import Path

COMMIT = "02ec1c658b5f0456a75e8e63c0e3b838ad9e8b28"
BASE = f"https://raw.githubusercontent.com/kashiwagiren/ThrowVision/{COMMIT}/models"
MODELS = {
    "calibration": {
        "source": "calibration/y11-d-m-1280-rect-10-2-2026_openvino_model",
        "stem": "y11-d-m-1280-rect-10-2-2026",
        "blobs": {"xml": ("d6badf0bd504b1cdc0f0266b6fafcbdc5eba8136", 519406),
                  "bin": ("00c06d354da3fe3b6d8f0972af297944a6a8731b", 40187082)},
        "classes": ["20", "3", "bull", "cal", "cal1", "cal2", "cal3"],
        "keypoints": [],
    },
    "tip": {
        "source": "tip/y11-p-1280-720-26032026_openvino_model",
        "stem": "y11-p-1280-720-26032026",
        "blobs": {"xml": ("f623a03707592140735cc6a8e1b139447579e1f8", 459481),
                  "bin": ("425799a1f236f9f15f3593fccacddd6cc5adbb3d", 5540272)},
        "classes": ["tip"],
        "keypoints": ["0"],
    },
}


def install(task: str, root: Path):
    model = MODELS[task]
    destination = root / f"throwvision-{task}"
    destination.mkdir(parents=True, exist_ok=True)
    for suffix, (expected, size) in model["blobs"].items():
        source = f"{BASE}/{model['source']}/{model['stem']}.{suffix}"
        target = destination / f"model.{suffix}"
        if target.is_file() and git_blob_sha(target.read_bytes()) == expected:
            continue
        with urllib.request.urlopen(source, timeout=90) as response:
            payload = response.read(size + 1)
        if len(payload) != size or git_blob_sha(payload) != expected:
            raise ValueError(f"Downloaded {task} {suffix} failed size or integrity validation")
        temporary = target.with_suffix(".tmp")
        temporary.write_bytes(payload)
        temporary.replace(target)
    manifest = {"task": task, "format": "openvino_yolo", "file": "model.xml", "version": COMMIT[:12],
                "classes": model["classes"], "keypoints": model["keypoints"], "input_size": [736, 1280],
                "license": "AGPL-3.0 (model metadata)", "source": f"https://github.com/kashiwagiren/ThrowVision/tree/{COMMIT}/models/{model['source']}"}
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Installed {task} model data in {destination}")


def git_blob_sha(payload: bytes) -> str:
    return hashlib.sha1(f"blob {len(payload)}\0".encode() + payload).hexdigest()


if __name__ == "__main__":
    default_root = Path(os.getenv("VISION_CONFIG", "/data/config.json")).parent / "models"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=["calibration", "tip", "both"])
    parser.add_argument("--root", type=Path, default=Path(os.getenv("VISION_MODEL_DIR", default_root)))
    args = parser.parse_args()
    for item in ("calibration", "tip") if args.task == "both" else (args.task,):
        install(item, args.root)
