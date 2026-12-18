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

"""Replay independently scored visits through the same live board verifier."""

import json
from pathlib import Path

import cv2
import numpy as np

from src.board import compute_homography
from src.vision import Vision, jpeg
from src.capture import segment_score


def normalized_label(label):
    return f"S{label}" if label.isdecimal() and label != "0" else label


def replay_real_visits(folder, detectors, digest):
    manifest = Path(folder) / "visits.json"
    if not manifest.is_file():
        return None
    content = manifest.read_bytes()
    digest.update(content)
    visits = json.loads(content)["visits"]
    if not visits:
        return None
    totals = [{"correct": 0, "missed": 0, "wrong": 0, "extra": 0} for _ in detectors]
    throws = 0

    def read_image(name):
        path = (folder / name).resolve()
        if not path.is_relative_to(folder.resolve()):
            raise ValueError("Recording frame is outside its dataset.")
        data = path.read_bytes()
        digest.update(data)
        frame = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError(f"Unreadable recording frame: {name}")
        encoded = jpeg(frame)
        inference_frame = cv2.imdecode(np.frombuffer(encoded, np.uint8), cv2.IMREAD_COLOR)
        return inference_frame, encoded

    for visit in visits:
        reference, encoded = read_image(visit["reference"])
        board = visit["board"]
        ring = np.asarray(board["ring"], dtype=np.float32)
        anchors = np.asarray(board["anchors"], dtype=np.float32)
        if (ring.ndim != 2 or ring.shape[1] != 2 or len(ring) < 3
                or not np.all((ring >= 0) & (ring <= 1))
                or not np.all((anchors >= 0) & (anchors <= 1))
                or compute_homography(anchors) is None):
            raise ValueError("Invalid reference calibration in validation visit.")
        slots = []
        if not 1 <= len(visit["throws"]) <= 3:
            raise ValueError("Each validation visit must contain one through three throws.")
        for item in visit["throws"]:
            segment = item["segment"]
            if segment not in ("miss", "bounce-out"):
                segment_score(segment)
            frames = [read_image(path) for path in item["frames"]]
            if len(frames) < 3 or any(frame.shape != reference.shape for frame, _ in frames):
                raise ValueError("Each throw needs three or more same-geometry settle frames.")
            slots.append((segment, frames))
        throws += len(slots)
        for detector, counts in zip(detectors, totals):
            verifier = Vision(":memory:", "real-validation", detector, "evaluation", visit.get("crop"))
            try:
                verifier.reference = {"board": board, "revision": "evaluation",
                                      "geometry": verifier.geometry(reference)}, encoded
                tick = 0
                for _ in range(3):
                    verifier.process(reference, encoded, {"board": None, "darts": []}, tick)
                    tick += 1
                cursor = verifier.events(0)["cursor"]
                for segment, frames in slots:
                    for frame, data in frames:
                        verifier.process(frame, data, verifier.detect(frame), tick)
                        tick += 1
                    feed = verifier.events(cursor)
                    cursor = feed["cursor"]
                    hits = [normalized_label(event["tip"]["label"])
                            for event in feed["events"] if event["type"] == "dart"]
                    if segment in ("miss", "bounce-out"):
                        counts["extra"] += len(hits)
                    elif not hits:
                        counts["missed"] += 1
                    else:
                        counts["correct" if hits[0] == segment else "wrong"] += 1
                        counts["extra"] += len(hits) - 1
            finally:
                verifier.db.close()
    return {"visits": len(visits), "throws": throws, "active": totals[0], "candidate": totals[1]}
