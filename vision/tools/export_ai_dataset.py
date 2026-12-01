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

"""Export local reviewed Vision evidence with explicit annotation status."""
from __future__ import annotations

import argparse
import hashlib
import json
import zipfile
from pathlib import Path


def split_for(identifier: str) -> str:
    bucket = int(hashlib.sha256(identifier.encode()).hexdigest()[:8], 16) % 10
    return "test" if bucket == 0 else "validation" if bucket == 1 else "train"


def export_dataset(source: Path, output: Path) -> dict:
    counts = {"throws": 0, "calibrations": 0}
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for record_file in sorted(source.glob("*/event.json")):
            try:
                event = json.loads(record_file.read_text(encoding="utf-8"))
                if event.get("decision") not in {"accept", "correct"}:
                    continue
                event_id = str(event["id"])
                reviewed = event.get("correction") or event
                if not all(key in reviewed for key in ("board_x_mm", "board_y_mm", "code")):
                    continue
                for result in event.get("camera_results", []):
                    camera_id = result.get("camera_id")
                    if camera_id not in (1, 2, 3):
                        continue
                    annotation = {"schema": "dartscorator-tip-v1", "event_id": event_id, "camera_id": camera_id,
                                  "split": split_for(event_id), "confirmed_board_mm": [reviewed["board_x_mm"], reviewed["board_y_mm"]],
                                  "confirmed_score": reviewed["code"], "candidate_pixel_tip": result.get("tip"),
                                  "tip_contact_pixel": None, "pixel_tip_verified": False,
                                  "model": result.get("model"), "method": result.get("method", "opencv")}
                    archive.writestr(f"annotations/{event_id}-camera-{camera_id}.json", json.dumps(annotation, indent=2))
                for image in record_file.parent.glob("camera-*"):
                    if image.suffix in {".jpg", ".png"}:
                        archive.write(image, f"images/{event_id}/{image.name}")
                counts["throws"] += 1
            except (OSError, ValueError, KeyError, TypeError):
                continue
        for record_file in sorted(source.glob("calibration/*/annotation.json")):
            try:
                record = json.loads(record_file.read_text(encoding="utf-8"))
                calibration = record["final_calibration"]
                points = calibration["points"]
                board = calibration["source_points_mm"]
                if len(points) != len(board) or len(points) < 4:
                    continue
                name = record_file.parent.name
                archive.write(record_file, f"calibration/{name}/annotation.json")
                image = record_file.parent / "camera.jpg"
                if image.is_file():
                    archive.write(image, f"calibration/{name}/camera.jpg")
                counts["calibrations"] += 1
            except (OSError, ValueError, KeyError, TypeError):
                continue
        archive.writestr("README.txt", "Candidate pixel tips are unverified. Annotate tip_contact_pixel on the board plane before training a tip model.\n")
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Vision datasets directory")
    parser.add_argument("output", type=Path, help="Output ZIP file")
    args = parser.parse_args()
    print(export_dataset(args.source, args.output))
