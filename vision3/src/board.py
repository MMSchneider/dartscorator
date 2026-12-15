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

"""Dartboard geometry, homography calibration, and scoring utilities."""

from __future__ import annotations

import math
from typing import Iterable
import cv2
import numpy as np

# Standard clock dartboard sectors clockwise starting from 12 o'clock (20)
SECTORS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]

# Official BDO/WDF regulation dartboard radii in millimeters
R_INNER_BULL = 6.35
R_OUTER_BULL = 15.9
R_TRIPLE_INNER = 99.0
R_TRIPLE_OUTER = 107.0
R_DOUBLE_INNER = 162.0
R_DOUBLE_OUTER = 170.0

# Calibration point angles clockwise from 12 o'clock (in degrees):
# 0: 5/20 (-9 deg), 1: 17/3 (171 deg), 2: 8/11 (261 deg), 3: 13/6 (81 deg)
CAL_ANGLES_DEG = np.array([-9.0, 171.0, 261.0, 81.0], dtype=np.float32)

# Canonical calibration points in millimeter plane (origin = bullseye, +x right, +y down)
CAL_POINTS_MM = np.stack(
    [
        R_DOUBLE_OUTER * np.sin(np.deg2rad(CAL_ANGLES_DEG)),
        -R_DOUBLE_OUTER * np.cos(np.deg2rad(CAL_ANGLES_DEG)),
    ],
    axis=-1,
).astype(np.float32)


def canonical_cal_points_norm(center: tuple[float, float] = (0.5, 0.5), radius: float = 0.375) -> np.ndarray:
    """Return canonical [4, 2] calibration points in normalized [0, 1] image space."""
    cx, cy = center
    pts = np.stack(
        [
            cx + radius * np.sin(np.deg2rad(CAL_ANGLES_DEG)),
            cy - radius * np.cos(np.deg2rad(CAL_ANGLES_DEG)),
        ],
        axis=-1,
    )
    return pts.astype(np.float32)


def compute_homography(src_cal_xy: np.ndarray, dst_cal_xy: np.ndarray = CAL_POINTS_MM) -> np.ndarray | None:
    """Compute 3x3 perspective transform from 4 detected calibration points to target plane."""
    if src_cal_xy.shape != (4, 2) or dst_cal_xy.shape != (4, 2):
        return None
    if not np.all(np.isfinite(src_cal_xy)):
        return None
    try:
        H = cv2.getPerspectiveTransform(
            src_cal_xy.astype(np.float32),
            dst_cal_xy.astype(np.float32),
        )
    except cv2.error:
        return None
    if not np.all(np.isfinite(H)) or abs(float(np.linalg.det(H))) < 1e-8:
        return None
    return H


def warp_points(points_xy: np.ndarray, H: np.ndarray) -> np.ndarray:
    """Apply a 3x3 homography matrix to an (N, 2) array of points."""
    if len(points_xy) == 0:
        return np.zeros((0, 2), dtype=np.float32)
    pts = points_xy.reshape(-1, 1, 2).astype(np.float32)
    warped = cv2.perspectiveTransform(pts, H.astype(np.float32))
    return warped.reshape(-1, 2)


def score_point_mm(x_mm: float, y_mm: float) -> tuple[int, str]:
    """Score a single dart tip in millimeter board coordinates (origin=bullseye, +y down)."""
    r = math.hypot(x_mm, y_mm)
    if r <= R_INNER_BULL:
        return 50, "DB"
    if r <= R_OUTER_BULL:
        return 25, "B"
    if r > R_DOUBLE_OUTER:
        return 0, "0"

    angle_deg = (math.degrees(math.atan2(x_mm, -y_mm)) + 9.0) % 360.0
    sector_idx = int(angle_deg // 18.0) % 20
    base = SECTORS[sector_idx]

    if R_TRIPLE_INNER <= r <= R_TRIPLE_OUTER:
        return 3 * base, f"T{base}"
    if R_DOUBLE_INNER <= r <= R_DOUBLE_OUTER:
        return 2 * base, f"D{base}"
    return base, str(base)


def score_from_keypoints(
    cal_xy: np.ndarray,
    dart_xy: np.ndarray,
) -> tuple[int | None, list[tuple[int, str]]]:
    """Map dart coordinates via the 4 calibration points and compute total score.

    Returns (total_score, [(score, label), ...]). Returns (None, []) if homography fails.
    """
    H = compute_homography(cal_xy, CAL_POINTS_MM)
    if H is None:
        return None, []
    darts_mm = warp_points(dart_xy, H)
    individual = [score_point_mm(float(x), float(y)) for x, y in darts_mm]
    return sum(s for s, _ in individual), individual


def compute_pcs(
    gt_scores: Iterable[int],
    pred_scores: Iterable[int | None],
) -> float:
    """Compute Percentage of Correct Scores (PCS) in [0, 100]."""
    gt_list = list(gt_scores)
    pred_list = list(pred_scores)
    if not gt_list:
        return 0.0
    correct = sum(1 for g, p in zip(gt_list, pred_list) if p is not None and g == p)
    return 100.0 * correct / len(gt_list)
