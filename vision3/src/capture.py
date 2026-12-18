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

"""Store a labeled webcam image and its training coordinates together."""

import base64
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import re
import tempfile
import uuid

import cv2
import numpy as np


CALIBRATION_ORDER = ["5/20", "17/3", "8/11", "13/6"]
MAX_CAPTURE_REQUEST = 8 * 1024 * 1024


def point(value):
    if not isinstance(value, list) or len(value) != 2 or any(
        type(coordinate) not in (int, float)
        or not math.isfinite(coordinate)
        or not 0 < coordinate < 1
        for coordinate in value
    ):
        raise ValueError("Place each point inside the photo.")
    return value


def segment_score(segment):
    specials = {"B": 25, "DB": 50, "0": 0}
    if not isinstance(segment, str):
        raise ValueError("Choose a segment for each dart.")
    if segment in specials:
        return specials[segment]
    if not re.fullmatch(r"[SDT](?:[1-9]|1[0-9]|20)", segment):
        raise ValueError("Invalid dart segment.")
    return {"S": 1, "D": 2, "T": 3}[segment[0]] * int(segment[1:])


def save_capture(root, payload):
    try:
        capture_id = str(uuid.UUID(payload["id"], version=4))
        if capture_id != payload["id"]:
            raise ValueError("Invalid capture ID.")
        image = base64.b64decode(payload["image"], validate=True)
        calibration = payload["calibration"]
        darts = payload["darts"]
        empty = payload["empty"]
    except (AttributeError, KeyError, TypeError, OverflowError) as error:
        raise ValueError("Invalid capture data.") from error
    if not image.startswith(b"\xff\xd8\xff"):
        raise ValueError("Expected a JPEG photo.")
    if not isinstance(calibration, list) or len(calibration) != 4:
        raise ValueError("Mark all four calibration points.")
    anchors = [point(value) for value in calibration]
    outline = np.asarray([anchors[i] for i in (0, 3, 1, 2)], dtype=np.float32)
    if not cv2.isContourConvex(outline) or cv2.contourArea(outline) < 0.001:
        raise ValueError("Check the four calibration points and their order.")
    if not isinstance(darts, list) or len(darts) > 3 or type(empty) is not bool or empty != (len(darts) == 0):
        raise ValueError("Mark one to three darts or confirm an empty board.")

    labeled_darts = []
    for dart in darts:
        if not isinstance(dart, dict):
            raise ValueError("Invalid dart label.")
        xy = point(dart.get("xy"))
        segment = dart.get("segment")
        labeled_darts.append({"xy": xy, "segment": segment, "score": segment_score(segment)})
    if len({tuple(dart["xy"]) for dart in labeled_darts}) != len(labeled_darts):
        raise ValueError("Give each dart its own tip location.")
    photo = cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION)
    if photo is None or min(photo.shape[:2]) < 32 or max(photo.shape[:2]) > 4096:
        raise ValueError("Invalid photo dimensions.")
    height, width = photo.shape[:2]
    labels = {
        "id": capture_id,
        "image": "image.jpg",
        "width": width,
        "height": height,
        "coordinate_space": "normalized_image_xy",
        "calibration_order": CALIBRATION_ORDER,
        "xy": anchors + [dart["xy"] for dart in labeled_darts],
        "empty": empty,
        "darts": labeled_darts,
        "total": sum(dart["score"] for dart in labeled_darts),
    }

    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    destination = root / capture_id
    with tempfile.TemporaryDirectory(prefix=".capture-", dir=root) as staging:
        pending = Path(staging) / capture_id
        pending.mkdir()
        (pending / "image.jpg").write_bytes(image)
        saved = {**labels, "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        (pending / "labels.json").write_text(json.dumps(saved, indent=2) + "\n", encoding="utf-8")
        try:
            pending.rename(destination)
        except OSError:
            if not destination.is_dir():
                raise
            previous = json.loads((destination / "labels.json").read_text(encoding="utf-8"))
            previous.pop("saved_at", None)
            if previous != labels or (destination / "image.jpg").read_bytes() != image:
                raise ValueError("This capture was already saved with different labels.")
    return {"id": capture_id, "total": labels["total"]}
