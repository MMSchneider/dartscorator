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

"""Estimate where each calibrated camera stands around the board and judge how evenly the cameras cover it.

Scoring does not depend on which slot (1, 2 or 3) a camera uses. Where the cameras stand does matter: a dart tip
is only reliable when at least two cameras see it from clearly different directions, so cameras that are bunched up
leave part of the board covered by a single viewpoint. The position comes from the saved calibration: the board-to-image
homography H = K [r1 r2 t] gives the camera centre, and its direction around the board is independent of how the image
is rotated or mirrored. The lens is unknown, so a typical wide-angle focal length is assumed and the result is an estimate.
"""
from __future__ import annotations

import math

import numpy as np

# Horizontal field of view of a common wide-angle USB camera, about 80 degrees, expressed as focal length / image width.
ASSUMED_FOCAL_RATIO = 0.6
# A camera seeing the board this flat can hardly separate a dart's tip from its barrel.
SHALLOW_ELEVATION_DEGREES = 15.0


def estimate_camera_position(board_to_image, width: int, height: int, focal_ratio: float = ASSUMED_FOCAL_RATIO) -> dict | None:
    """Return the camera's azimuth around the board and its elevation above the board plane, in degrees.

    Azimuth 0 is straight above the 20 (12 o'clock), 90 is on the right, 180 below the board and 270 on the left, as
    seen when facing the board. Elevation is 90 for a camera looking straight at the board and near 0 for one level with
    it. None is returned when the homography cannot describe a camera in front of the board.
    """
    matrix = np.asarray(board_to_image, dtype=float)
    if matrix.shape != (3, 3) or not np.isfinite(matrix).all():
        return None
    focal = focal_ratio * width
    intrinsics = np.array([[focal, 0, width / 2], [0, focal, height / 2], [0, 0, 1]])
    normalized = np.linalg.inv(intrinsics) @ matrix
    first, second, third = normalized[:, 0], normalized[:, 1], normalized[:, 2]
    scale = 2.0 / (np.linalg.norm(first) + np.linalg.norm(second))
    if not math.isfinite(scale):
        return None
    if (scale * third)[2] < 0:
        scale = -scale
    r1, r2, translation = scale * first, scale * second, scale * third
    rotation = np.column_stack((r1, r2, np.cross(r1, r2)))
    left, _, right = np.linalg.svd(rotation)
    rotation = left @ right
    centre = -rotation.T @ translation
    around = math.hypot(centre[0], centre[1])
    if around < 1e-6 and abs(centre[2]) < 1e-6:
        return None
    return {"azimuth_deg": round(math.degrees(math.atan2(centre[0], -centre[1])) % 360, 1),
            "elevation_deg": round(math.degrees(math.atan2(abs(centre[2]), around)), 1)}


def clock_position(azimuth_degrees: float) -> str:
    """Name a direction around the board like a clock face, with 12 above the 20."""
    hour = round(azimuth_degrees / 30) % 12 or 12
    return f"{hour} o'clock"


def judge_layout(positions: list[dict]) -> dict:
    """Describe the spacing of the cameras and say in plain words what to change.

    `positions` holds dictionaries with `camera_id` and `azimuth_deg`, and optionally `elevation_deg`. The result has a
    `status` of "ok", "uneven", "too_few" or "unknown", the `ideal_spacing_deg` for the number of cameras, the `gaps`
    between neighbouring cameras, and `advice` sentences.
    """
    known = sorted((item for item in positions if item.get("azimuth_deg") is not None), key=lambda item: item["azimuth_deg"])
    advice: list[str] = []
    for item in known:
        if item.get("elevation_deg") is not None and item["elevation_deg"] < SHALLOW_ELEVATION_DEGREES:
            advice.append(f"Camera {item['camera_id']} sees the board at a very shallow angle. Raise it or move it further back "
                          "so the dart tips stay visible.")
    if not known:
        return {"status": "unknown", "ideal_spacing_deg": None, "gaps": [], "advice": advice}
    if len(known) == 1:
        advice.insert(0, "One camera sees every dart from a single direction, so tips hidden behind the barrel are missed. "
                         "Use two cameras about 180° apart or three about 120° apart.")
        return {"status": "too_few", "ideal_spacing_deg": 360, "gaps": [], "advice": advice}
    ideal = 360 / len(known)
    gaps = []
    for index, item in enumerate(known):
        following = known[(index + 1) % len(known)]
        gap = (following["azimuth_deg"] - item["azimuth_deg"]) % 360 or 360.0
        gaps.append({"from": item["camera_id"], "to": following["camera_id"], "degrees": round(gap, 1)})
    widest = max(gaps, key=lambda gap: gap["degrees"])
    narrowest = min(gaps, key=lambda gap: gap["degrees"])
    uneven = widest["degrees"] > ideal * 1.4 or narrowest["degrees"] < ideal * 0.6
    if uneven:
        start = next(item for item in known if item["camera_id"] == widest["from"])["azimuth_deg"]
        middle = clock_position(start + widest["degrees"] / 2)
        advice.insert(0, f"Cameras {narrowest['from']} and {narrowest['to']} are only {narrowest['degrees']:.0f}° apart while "
                         f"the side around {middle} has no camera. Spread the cameras evenly, about {ideal:.0f}° apart.")
    return {"status": "uneven" if uneven else "ok", "ideal_spacing_deg": round(ideal), "gaps": gaps, "advice": advice}
