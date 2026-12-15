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

"""Authoritative steel-tip dartboard geometry and homography helpers."""
from __future__ import annotations

import math
from functools import lru_cache
from dataclasses import dataclass
from typing import Sequence

INNER_BULL_RADIUS_MM = 6.35
OUTER_BULL_RADIUS_MM = 15.9
TRIPLE_INNER_RADIUS_MM = 99.0
TRIPLE_OUTER_RADIUS_MM = 107.0
DOUBLE_INNER_RADIUS_MM = 162.0
DOUBLE_OUTER_RADIUS_MM = 170.0
SECTOR_ANGLE_DEGREES = 18.0
RECTIFIED_MARGIN = 0.08
SECTOR_ORDER = (20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5)
BOARD_CORNERS_MM = ((-170.0, -170.0), (170.0, -170.0), (170.0, 170.0), (-170.0, 170.0))
RING_BOUNDARIES_MM = (
    INNER_BULL_RADIUS_MM,
    OUTER_BULL_RADIUS_MM,
    TRIPLE_INNER_RADIUS_MM,
    TRIPLE_OUTER_RADIUS_MM,
    DOUBLE_INNER_RADIUS_MM,
    DOUBLE_OUTER_RADIUS_MM,
)


@dataclass(frozen=True)
class ScoreResult:
    code: str
    score: int
    sector: int | None
    multiplier: int
    board_x_mm: float
    board_y_mm: float
    radius_mm: float
    uncertain: bool = False
    boundary_mm: float = 0.0

    def as_dict(self) -> dict:
        return {
            "code": self.code,
            "score": self.score,
            "sector": self.sector,
            "multiplier": self.multiplier,
            "board_x_mm": round(self.board_x_mm, 3),
            "board_y_mm": round(self.board_y_mm, 3),
            "radius_mm": round(self.radius_mm, 3),
            "uncertain": self.uncertain,
            "boundary_mm": round(self.boundary_mm, 3),
        }


def _distance_to_sector_wire(angle_degrees: float) -> float:
    """Shortest angular distance in degrees to an 18-degree sector boundary."""
    shifted = (angle_degrees + 9.0) % SECTOR_ANGLE_DEGREES
    return min(shifted, SECTOR_ANGLE_DEGREES - shifted)


def score_board_point(x_mm: float, y_mm: float, tolerance_mm: float = 1.0) -> ScoreResult:
    """Score a point in board coordinates; +x is right and +y is down."""
    radius = math.hypot(x_mm, y_mm)
    tolerance_mm = max(0.0, float(tolerance_mm))
    ring_distance = min(abs(radius - boundary) for boundary in RING_BOUNDARIES_MM)
    ring_uncertain = ring_distance <= tolerance_mm

    if radius > DOUBLE_OUTER_RADIUS_MM:
        return ScoreResult("Miss", 0, None, 0, x_mm, y_mm, radius, ring_uncertain, ring_distance)
    if radius <= INNER_BULL_RADIUS_MM:
        return ScoreResult("Bull", 50, None, 2, x_mm, y_mm, radius, ring_uncertain, ring_distance)
    if radius <= OUTER_BULL_RADIUS_MM:
        return ScoreResult("Outer Bull", 25, None, 1, x_mm, y_mm, radius, ring_uncertain, ring_distance)

    # Clockwise angle from twelve o'clock. Sector 20 is centered at zero degrees.
    angle = math.degrees(math.atan2(x_mm, -y_mm)) % 360.0
    index = int(((angle + 9.0) % 360.0) // SECTOR_ANGLE_DEGREES)
    sector = SECTOR_ORDER[index]
    multiplier = 1
    prefix = "S"
    if TRIPLE_INNER_RADIUS_MM <= radius <= TRIPLE_OUTER_RADIUS_MM:
        multiplier, prefix = 3, "T"
    elif DOUBLE_INNER_RADIUS_MM <= radius <= DOUBLE_OUTER_RADIUS_MM:
        multiplier, prefix = 2, "D"

    offset = math.radians(_distance_to_sector_wire(angle))
    projection = max(OUTER_BULL_RADIUS_MM, radius * math.cos(offset))
    wire_distance_mm = math.hypot(radius * math.sin(offset), radius * math.cos(offset) - projection)
    boundary = min(ring_distance, wire_distance_mm)
    return ScoreResult(f"{prefix}{sector}", multiplier * sector, sector, multiplier, x_mm, y_mm, radius, boundary <= tolerance_mm, boundary)


def score_for_code(code: str) -> dict:
    """Return `{code, score, sector, multiplier}` for a field name such as "T20", "D16", "S5", "Outer Bull", "Bull" or "Miss".

    Raises ValueError for anything that is not a field of the board. The result has no position, so it describes
    what a person says was hit rather than where.
    """
    text = str(code or "").strip()
    fixed = {"Miss": (0, None, 0), "Outer Bull": (25, None, 1), "Bull": (50, None, 2)}
    if text in fixed:
        score, sector, multiplier = fixed[text]
        return {"code": text, "score": score, "sector": sector, "multiplier": multiplier}
    if len(text) >= 2 and text[0] in "SDT" and text[1:].isdigit() and 1 <= int(text[1:]) <= 20:
        multiplier = {"S": 1, "D": 2, "T": 3}[text[0]]
        sector = int(text[1:])
        return {"code": text, "score": multiplier * sector, "sector": sector, "multiplier": multiplier}
    raise ValueError("Choose a field of the board, for example T20, D16, S5, Outer Bull, Bull or Miss")


def homography_from_normalized_points(
    normalized_points: Sequence[Sequence[float]], width: int, height: int,
    source_points_mm: Sequence[Sequence[float]] | None = None,
):
    """Return board->pixel and pixel->board homographies using OpenCV."""
    if len(normalized_points) < 4:
        raise ValueError("Calibration requires at least four perspective points")
    source_values = source_points_mm or BOARD_CORNERS_MM
    if len(source_values) != len(normalized_points):
        raise ValueError("Calibration source and image point counts differ")
    return _fit_homography(tuple(map(tuple, normalized_points)), width, height, tuple(map(tuple, source_values)))


@lru_cache(maxsize=64)
def _fit_homography(normalized_points, width, height, source_values):
    try:
        import cv2
        import numpy as np
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError("OpenCV and NumPy are required for homography operations") from exc

    source = np.asarray(source_values, dtype=np.float32)
    destination = np.asarray(
        [[float(point[0]) * width, float(point[1]) * height] for point in normalized_points],
        dtype=np.float32,
    )
    if source.shape != destination.shape or source.shape[1] != 2 or not np.isfinite(source).all() or not np.isfinite(destination).all():
        raise ValueError("Invalid calibration coordinates")
    board_to_pixel, _ = cv2.findHomography(source, destination, method=0)
    if board_to_pixel is None or not np.isfinite(board_to_pixel).all() or np.linalg.matrix_rank(board_to_pixel) < 3:
        raise ValueError("Calibration points cannot produce a homography")
    corners = np.asarray(BOARD_CORNERS_MM)
    denominators = corners @ board_to_pixel[2, :2] + board_to_pixel[2, 2]
    if np.any(denominators <= 1e-8) and np.any(denominators >= -1e-8):
        raise ValueError("Calibration plane folds across the board")
    pixel_to_board = np.linalg.inv(board_to_pixel)
    board_to_pixel.flags.writeable = pixel_to_board.flags.writeable = False
    return board_to_pixel, pixel_to_board


def transform_point(matrix, x: float, y: float) -> tuple[float, float]:
    try:
        import numpy as np
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError("NumPy is required for homography operations") from exc
    vector = matrix @ np.asarray([x, y, 1.0], dtype=float)
    if abs(vector[2]) < 1e-12:
        raise ValueError("Calibration homography maps the point to infinity")
    return float(vector[0] / vector[2]), float(vector[1] / vector[2])


def board_to_rectified_matrix(size: int):
    """Board millimeters to pixels in the square front-facing preview."""
    import numpy as np

    scale = size * (1 - 2 * RECTIFIED_MARGIN) / (2 * DOUBLE_OUTER_RADIUS_MM)
    return np.asarray([[scale, 0, size / 2], [0, scale, size / 2], [0, 0, 1]], dtype=float)


@dataclass(frozen=True)
class BoardProjection:
    """Board/corrected-image projection shared by validation, preview and scoring.

    Calibration points are normalized coordinates in the lens-corrected and
    oriented image. Raw sensor pixels first pass through CameraWorker exactly
    once. Display zoom and pan never alter this coordinate space.
    """

    width: int
    height: int
    board_to_image_matrix: object
    image_to_board_matrix: object

    @classmethod
    def from_calibration(cls, calibration: dict, width: int, height: int):
        forward, inverse = homography_from_normalized_points(
            calibration["points"], width, height, calibration.get("source_points_mm"))
        return cls(width, height, forward, inverse)

    def board_to_image(self, x_mm: float, y_mm: float):
        return transform_point(self.board_to_image_matrix, x_mm, y_mm)

    def image_to_board(self, x_px: float, y_px: float):
        return transform_point(self.image_to_board_matrix, x_px, y_px)

    def board_to_rectified(self, x_mm: float, y_mm: float, size: int):
        return transform_point(board_to_rectified_matrix(size), x_mm, y_mm)

    def rectified_to_board(self, x_px: float, y_px: float, size: int):
        import numpy as np

        return transform_point(np.linalg.inv(board_to_rectified_matrix(size)), x_px, y_px)

    def image_to_rectified_matrix(self, size: int):
        return board_to_rectified_matrix(size) @ self.image_to_board_matrix

    def score_image(self, x_px: float, y_px: float, tolerance_mm: float = 1.0):
        return score_board_point(*self.image_to_board(x_px, y_px), tolerance_mm)

    def score_rectified(self, x_px: float, y_px: float, size: int, tolerance_mm: float = 1.0):
        return score_board_point(*self.rectified_to_board(x_px, y_px, size), tolerance_mm)

    def payload(self, size: int) -> dict:
        return {"space": "lens-corrected-oriented", "image_size": [self.width, self.height],
                "rectified_size": size, "board_to_image": self.board_to_image_matrix.tolist(),
                "image_to_board": self.image_to_board_matrix.tolist(),
                "board_to_rectified": board_to_rectified_matrix(size).tolist()}


def score_camera_point(
    x_px: float,
    y_px: float,
    normalized_points: Sequence[Sequence[float]],
    width: int,
    height: int,
    tolerance_mm: float = 1.0,
    source_points_mm: Sequence[Sequence[float]] | None = None,
) -> ScoreResult:
    projection = BoardProjection.from_calibration(
        {"points": normalized_points, "source_points_mm": source_points_mm}, width, height)
    return projection.score_image(x_px, y_px, tolerance_mm)


def geometry_payload() -> dict:
    return {
        "inner_bull_radius_mm": INNER_BULL_RADIUS_MM,
        "outer_bull_radius_mm": OUTER_BULL_RADIUS_MM,
        "triple_inner_radius_mm": TRIPLE_INNER_RADIUS_MM,
        "triple_outer_radius_mm": TRIPLE_OUTER_RADIUS_MM,
        "double_inner_radius_mm": DOUBLE_INNER_RADIUS_MM,
        "double_outer_radius_mm": DOUBLE_OUTER_RADIUS_MM,
        "sector_angle_degrees": SECTOR_ANGLE_DEGREES,
        "rectified_margin": RECTIFIED_MARGIN,
        "sector_order": list(SECTOR_ORDER),
        "board_corners_mm": [list(point) for point in BOARD_CORNERS_MM],
    }
