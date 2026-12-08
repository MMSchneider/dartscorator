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

"""Conservative camera-image rotation proposals from numbered AI board marks."""
from __future__ import annotations

import math


def oriented_point(point, rotation=0, flip_horizontal=False, flip_vertical=False):
    x, y = point
    x, y = {0: (x, y), 90: (1 - y, x), 180: (1 - x, 1 - y),
            270: (y, 1 - x)}[rotation]
    return (1 - x if flip_horizontal else x, 1 - y if flip_vertical else y)


def composed_settings(current: dict, relative_rotation: int) -> dict:
    """Return settings equivalent to rotating the already corrected view."""
    probes = ((.1, .2), (.8, .3), (.2, .9))
    desired = [oriented_point(oriented_point(point, current.get("rotation", 0),
        current.get("flip_horizontal", False), current.get("flip_vertical", False)), relative_rotation)
        for point in probes]
    matches = []
    for rotation in (0, 90, 180, 270):
        for flip_horizontal in (False, True):
            for flip_vertical in (False, True):
                actual = [oriented_point(point, rotation, flip_horizontal, flip_vertical) for point in probes]
                if all(max(abs(a[i] - b[i]) for i in (0, 1)) < 1e-9 for a, b in zip(actual, desired)):
                    matches.append((flip_horizontal + flip_vertical, rotation, flip_horizontal, flip_vertical))
    if matches:
        _, rotation, flip_horizontal, flip_vertical = min(matches)
        return {"rotation": rotation, "flip_horizontal": flip_horizontal,
                "flip_vertical": flip_vertical}
    raise ValueError("Could not compose the camera orientation")


def propose_orientation(detections: list[dict], width: int, height: int, current: dict) -> dict:
    """Use printed 20/3 marks and bull; ring shape alone has no orientation."""
    def strongest(name):
        return max((item for item in detections if item.get("class") == name and
                    item.get("confidence", 0) >= .55), key=lambda item: item["confidence"], default=None)

    twenty, three, bull = (strongest(name) for name in ("20", "3", "bull"))
    if not all((twenty, three, bull)):
        return {"status": "manual", "reason": "The AI model did not clearly find the printed 20, 3 and bull. Set rotation and flips by eye, then confirm the numbered field during calibration."}
    points = [(item["x"] / width, item["y"] / height) for item in (twenty, three, bull)]
    if any(not all(math.isfinite(value) for value in point) for point in points):
        return {"status": "manual", "reason": "The numbered landmarks were outside the camera image."}
    scored = []
    for rotation in (0, 90, 180, 270):
        top, bottom, center = [oriented_point(point, rotation) for point in points]
        vt = (top[0] - center[0], top[1] - center[1])
        vb = (bottom[0] - center[0], bottom[1] - center[1])
        lt, lb = math.hypot(*vt), math.hypot(*vb)
        if min(lt, lb) < .08:
            continue
        score = -vt[1] / lt + vb[1] / lb - .35 * (abs(vt[0]) / lt + abs(vb[0]) / lb)
        scored.append((score, rotation))
    if len(scored) < 2:
        return {"status": "manual", "reason": "The numbered marks are too close to the bull to infer rotation."}
    scored.sort(reverse=True)
    best, rotation = scored[0]
    margin = best - scored[1][0]
    if best < .5 or margin < .35:
        return {"status": "manual", "reason": "The numbered marks do not give a confident image rotation. Confirm rotation and flips manually."}
    return {"status": "proposal", "relative_rotation": rotation,
            "settings": composed_settings(current, rotation), "confidence": round(min(1.0, margin / 2), 2),
            "reason": "Printed 20 is above the bull and 3 is below it in the proposed view. Check the preview before applying. Mirror flips still need visual confirmation."}
