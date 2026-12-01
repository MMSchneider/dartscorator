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

"""Select the newly arrived dart contact keypoint from local AI predictions."""
from __future__ import annotations

import numpy as np


def new_dart_tip(detections, motion_mask):
    height, width = motion_mask.shape[:2]
    choices = []
    for item in detections:
        if item.get("class") not in {"tip", "dart"}:
            continue
        keypoint = next((point for point in item.get("keypoints", []) if point.get("name") in {"tip", "0"}), None)
        if keypoint is None or keypoint.get("confidence", 0) < .35:
            continue
        x, y = float(keypoint["x"]), float(keypoint["y"])
        if not 0 <= x < width or not 0 <= y < height:
            continue
        radius = max(8, round(min(width, height) * .018))
        crop = motion_mask[max(0, round(y) - radius):min(height, round(y) + radius + 1),
                           max(0, round(x) - radius):min(width, round(x) + radius + 1)]
        changed = int(np.count_nonzero(crop))
        if changed < max(10, round(crop.size * .025)):
            continue
        choices.append((float(item["confidence"]) * float(keypoint["confidence"]), changed, item, (x, y)))
    if not choices:
        return None
    confidence, changed, item, tip = max(choices, key=lambda choice: (choice[0], choice[1]))
    return {"tip": tip, "ai_tip": tip, "ai_confidence": round(confidence, 3),
            "ai_keypoints": item["keypoints"], "ai_box": item["box"], "changed_pixels": changed,
            "method": "ai", "axis": [0.0, 0.0], "endpoints": [tip, tip], "elongation": 0.0}


def combine_tip(ai_candidate, opencv_candidate, mode, tolerance_px=28):
    if mode == "opencv":
        return opencv_candidate
    if mode == "comparison":
        if opencv_candidate is None:
            return None
        if ai_candidate is None:
            return {**opencv_candidate, "method": "opencv", "ai_missed": True}
        distance = float(np.linalg.norm(np.asarray(ai_candidate["tip"]) - np.asarray(opencv_candidate["tip"])))
        return {**opencv_candidate, "method": "opencv", "opencv_tip": opencv_candidate["tip"],
                "ai_tip": ai_candidate["tip"], "ai_confidence": ai_candidate["ai_confidence"],
                "tip_difference_px": round(distance, 2), "ai_disagreement": distance > tolerance_px}
    if ai_candidate is None:
        return opencv_candidate if mode == "hybrid" else None
    if opencv_candidate is None:
        return ai_candidate
    distance = float(np.linalg.norm(np.asarray(ai_candidate["tip"]) - np.asarray(opencv_candidate["tip"])))
    if distance <= tolerance_px:
        return {**opencv_candidate, **ai_candidate, "method": "hybrid" if mode == "hybrid" else "ai",
                "opencv_tip": opencv_candidate["tip"], "tip_difference_px": round(distance, 2)}
    if mode == "hybrid":
        return {**opencv_candidate, "method": "opencv", "ai_tip": ai_candidate["tip"],
                "ai_confidence": ai_candidate["ai_confidence"], "tip_difference_px": round(distance, 2),
                "ai_disagreement": True, "opencv_tip": opencv_candidate["tip"]}
    return {**ai_candidate, "opencv_tip": opencv_candidate["tip"], "tip_difference_px": round(distance, 2),
            "ai_disagreement": True}
