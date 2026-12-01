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

"""Bounded camera correction from reviewed, frozen dart detections."""
from __future__ import annotations

import math

import cv2
import numpy as np

from .geometry import BOARD_CORNERS_MM, homography_from_normalized_points, score_board_point, score_camera_point, transform_point


def propose_camera_tuning(camera_id: int, observations: list[dict], calibration: dict) -> dict:
    """Fit a small similarity correction to a camera's existing board projection.

    Each observation contains a camera tip and an independently marked actual
    board point. The proposal is never saved here.
    """
    if len(observations) < 4:
        raise ValueError("Mark at least four dart positions for this camera")
    predicted, expected = [], []
    for item in observations:
        width, height = item["image_size"]
        _, inverse = homography_from_normalized_points(calibration["points"], width, height, calibration.get("source_points_mm"))
        predicted.append(transform_point(inverse, *item["tip"]))
        expected.append(item["target"])
    predicted = np.asarray(predicted, dtype=np.float64)
    expected = np.asarray(expected, dtype=np.float64)
    if not np.isfinite(predicted).all() or not np.isfinite(expected).all():
        raise ValueError("The reviewed dart positions are invalid")
    if np.ptp(expected, axis=0).min() < 45 or np.linalg.svd(expected - expected.mean(axis=0), compute_uv=False)[-1] < 35:
        raise ValueError("Throw darts around different parts of the board, including left/right and top/bottom")

    # A similarity fit has four degrees of freedom and cannot arbitrarily bend
    # the board to match four noisy dart tips.
    centre_from, centre_to = predicted.mean(axis=0), expected.mean(axis=0)
    x, y = predicted - centre_from, expected - centre_to
    covariance = x.T @ y
    u, _, vt = np.linalg.svd(covariance)
    reflection = np.diag([1.0, np.linalg.det(u @ vt)])
    rotation = u @ reflection @ vt
    scale = float(np.trace((x @ rotation).T @ y) / np.sum(x * x))
    offset = centre_to - scale * centre_from @ rotation
    angle = math.degrees(math.atan2(rotation[0, 1], rotation[0, 0]))
    if not .92 <= scale <= 1.08 or abs(angle) > 5:
        raise ValueError("The throws suggest a large geometry change. Run the board setup wizard instead")
    grid = np.array(BOARD_CORNERS_MM + ((0.0, 0.0),), dtype=float)
    corrections = np.linalg.norm(scale * grid @ rotation + offset - grid, axis=1)
    if max(corrections) > 22:
        raise ValueError("The proposed correction is too large. Run the board setup wizard instead")

    similarity = np.eye(3)
    similarity[:2, :2] = scale * rotation.T
    similarity[:2, 2] = offset
    width, height = observations[0]["image_size"]
    board_to_pixel, _ = homography_from_normalized_points(calibration["points"], width, height, calibration.get("source_points_mm"))
    corrected = board_to_pixel @ np.linalg.inv(similarity)
    points = [
        [transform_point(corrected, *corner)[0] / width, transform_point(corrected, *corner)[1] / height]
        for corner in BOARD_CORNERS_MM
    ]
    if any(not 0 <= value <= 1 for point in points for value in point):
        raise ValueError("The proposed board outline leaves the camera image")
    candidate = {**calibration, "points": points, "source_points_mm": [list(point) for point in BOARD_CORNERS_MM],
                 "point_labels": ["Top left", "Top right", "Bottom right", "Bottom left"]}
    replay = []
    for item in observations:
        w, h = item["image_size"]
        tip = item["tip"]
        before = score_camera_point(*tip, calibration["points"], w, h, source_points_mm=calibration.get("source_points_mm"))
        after = score_camera_point(*tip, points, w, h, source_points_mm=candidate["source_points_mm"])
        target = score_board_point(*item["target"])
        replay.append({"event_id": item["event_id"], "before": before.code, "after": after.code,
                       "expected": target.code, "before_error_mm": round(float(np.linalg.norm(predicted[len(replay)] - expected[len(replay)])), 2),
                       "after_error_mm": round(float(np.linalg.norm(np.array([after.board_x_mm, after.board_y_mm]) - expected[len(replay)])), 2)})
    before_error = float(np.mean([item["before_error_mm"] for item in replay]))
    after_error = float(np.mean([item["after_error_mm"] for item in replay]))
    if after_error >= before_error - 1 or after_error > 8 or sum(item["after"] == item["expected"] for item in replay) < len(replay) - 1:
        raise ValueError("The marked dart positions do not improve enough with one calibration change. Check the marks or run board setup")
    return {"camera_id": camera_id, "proposal": candidate, "replay": replay,
            "before_error_mm": round(before_error, 2), "after_error_mm": round(after_error, 2)}
