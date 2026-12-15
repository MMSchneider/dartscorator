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

"""Board geometry: calibration homography and dart scoring (port of DeepDarts' ``get_dart_scores``).

The four calibration keypoints sit on the outer edge of the double ring, on the wires between
20|5 (top), 3|17 (bottom), 11|14 (left) and 13|6 (right).  A perspective transform maps them onto
a perfect cross around their centre, which removes the camera angle.  In that frame a dart's
distance and angle from the centre give its ring and sector.  The frame's axes run along the
calibration wires, so sector wires lie at multiples of 18 degrees and arc ``k`` (``k*18`` ..
``(k+1)*18`` degrees, counter-clockwise from the right) maps to ``SECTOR_BY_ARC[k]``.
"""

from __future__ import annotations

from dataclasses import dataclass, asdict
from typing import Optional, Sequence

import cv2
import numpy as np

# Dimensions in millimetres (BDO standard), same values as the reference configuration.
R_DOUBLE = 170.0  # centre to the outside of the double wire
R_TREBLE = 107.4  # centre to the outside of the treble wire
R_OUTER_BULL = 15.9
R_INNER_BULL = 6.35
W_DOUBLE_TREBLE = 10.0  # ring width used by the reference to separate double/treble from single

SECTOR_BY_ARC = (13, 4, 18, 1, 20, 5, 12, 9, 14, 11, 8, 16, 7, 19, 3, 17, 2, 15, 10, 6)


@dataclass(frozen=True)
class DartScore:
    """Scoring result for one dart.

    ``x_mm``/``y_mm`` are the tip position relative to the bull on the board plane (x right,
    y up, millimetres); ``radius_mm`` is its distance from the bull.
    """

    label: str  # S20, D20, T20, SB, DB or MISS
    ring: str  # single, double, treble, outer_bull, inner_bull or miss
    number: int  # sector number 1..20, 25 for bull, 0 for a miss
    multiplier: int
    score: int
    x_mm: float
    y_mm: float
    radius_mm: float

    def as_dict(self) -> dict:
        """JSON-friendly representation."""
        return asdict(self)


def estimate_missing_calibration(points: Sequence[Optional[Sequence[float]]]) -> Optional[list[list[float]]]:
    """Fill in at most one missing calibration point.

    ``points`` holds the four keypoints (top, bottom, left, right) or ``None``.  A missing point
    is mirrored through the centre of the opposite pair's partner, like the reference does.
    Returns ``None`` when more than one point is missing.
    """
    missing = [i for i, point in enumerate(points) if point is None]
    if not missing:
        return [list(map(float, p)) for p in points]  # type: ignore[arg-type]
    if len(missing) > 1:
        return None
    index = missing[0]
    pair = (0, 1) if index in (0, 1) else (2, 3)
    other = (2, 3) if index in (0, 1) else (0, 1)
    centre = np.mean([points[other[0]], points[other[1]]], axis=0)  # type: ignore[arg-type]
    partner = points[pair[1] if index == pair[0] else pair[0]]
    estimate = 2 * centre - np.asarray(partner, dtype=float)
    result = [None if p is None else list(map(float, p)) for p in points]
    result[index] = [float(estimate[0]), float(estimate[1])]
    return result  # type: ignore[return-value]


class BoardCalibration:
    """Perspective model of the board built from the four calibration keypoints (any pixel unit)."""

    def __init__(self, points: Sequence[Sequence[float]]):
        """``points``: top, bottom, left, right keypoints as ``(x, y)``; must be four distinct points."""
        src = np.asarray(points, dtype=np.float32)
        if src.shape != (4, 2):
            raise ValueError("Four calibration points are required")
        self.source = src
        self.centre = src.mean(axis=0)
        self.radius = float(np.mean(np.linalg.norm(src - self.centre, axis=1)))
        if self.radius < 1e-6:
            raise ValueError("Calibration points collapse into one point")
        cx, cy = self.centre
        r = self.radius
        dst = np.array([[cx, cy - r], [cx, cy + r], [cx - r, cy], [cx + r, cy]], dtype=np.float32)
        self._matrix = cv2.getPerspectiveTransform(src, dst)
        self._inverse = np.linalg.inv(self._matrix)

    def to_board_mm(self, points: np.ndarray) -> np.ndarray:
        """Map image points (N, 2) to board-plane millimetres, x right and y up, origin at the bull."""
        pts = np.asarray(points, dtype=np.float32).reshape(-1, 1, 2)
        flat = cv2.perspectiveTransform(pts, self._matrix).reshape(-1, 2)
        mm = (flat - self.centre) / self.radius * R_DOUBLE
        mm[:, 1] *= -1
        return mm

    def from_board_mm(self, mm: np.ndarray) -> np.ndarray:
        """Inverse of :meth:`to_board_mm`: board millimetres (N, 2) to image points."""
        mm = np.asarray(mm, dtype=np.float64).reshape(-1, 2).copy()
        mm[:, 1] *= -1
        flat = (mm / R_DOUBLE * self.radius + self.centre).astype(np.float32)
        return cv2.perspectiveTransform(flat.reshape(-1, 1, 2), self._inverse).reshape(-1, 2)

    def score(self, point: Sequence[float]) -> DartScore:
        """Score a dart tip at image position ``point``."""
        x, y = self.to_board_mm(np.asarray([point]))[0]
        return score_from_board_mm(float(x), float(y))

    def overlay(self) -> dict:
        """Ring and wire polylines (image coordinates) to draw the calibrated board over the camera image."""
        angles = np.linspace(0, 2 * np.pi, 96, endpoint=False)
        rings = {}
        for name, radius in (("double", R_DOUBLE), ("treble", R_TREBLE), ("outer_bull", R_OUTER_BULL)):
            circle = np.column_stack([np.cos(angles), np.sin(angles)]) * radius
            rings[name] = self.from_board_mm(circle).tolist()
        spokes = []
        for k in range(20):
            # In the calibrated frame the sector wires lie at multiples of 18 degrees.
            angle = np.deg2rad(18 * k)
            direction = np.array([np.cos(angle), np.sin(angle)])
            spokes.append(self.from_board_mm(np.array([direction * R_OUTER_BULL, direction * R_DOUBLE])).tolist())
        return {"rings": rings, "spokes": spokes}


def score_from_board_mm(x: float, y: float) -> DartScore:
    """Score a dart given board-plane millimetres (x right, y up, origin at the bull)."""
    distance = float(np.hypot(x, y))
    if distance > R_DOUBLE:
        return DartScore("MISS", "miss", 0, 0, 0, x, y, distance)
    if distance <= R_INNER_BULL:
        return DartScore("DB", "inner_bull", 25, 2, 50, x, y, distance)
    if distance <= R_OUTER_BULL:
        return DartScore("SB", "outer_bull", 25, 1, 25, x, y, distance)
    angle = float(np.degrees(np.arctan2(y, x))) % 360.0
    number = SECTOR_BY_ARC[int(angle / 18) % 20]
    if distance > R_DOUBLE - W_DOUBLE_TREBLE:
        ring, multiplier, prefix = "double", 2, "D"
    elif R_TREBLE - W_DOUBLE_TREBLE < distance <= R_TREBLE:
        ring, multiplier, prefix = "treble", 3, "T"
    else:
        ring, multiplier, prefix = "single", 1, "S"
    return DartScore(f"{prefix}{number}", ring, number, multiplier, number * multiplier, x, y, distance)
