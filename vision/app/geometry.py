"""Authoritative steel-tip dartboard geometry and homography helpers."""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Sequence

INNER_BULL_RADIUS_MM = 6.35
OUTER_BULL_RADIUS_MM = 15.9
TRIPLE_INNER_RADIUS_MM = 99.0
TRIPLE_OUTER_RADIUS_MM = 107.0
DOUBLE_INNER_RADIUS_MM = 162.0
DOUBLE_OUTER_RADIUS_MM = 170.0
SECTOR_ANGLE_DEGREES = 18.0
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
        }


def _distance_to_sector_wire(angle_degrees: float) -> float:
    """Shortest angular distance in degrees to an 18-degree sector boundary."""
    shifted = (angle_degrees + 9.0) % SECTOR_ANGLE_DEGREES
    return min(shifted, SECTOR_ANGLE_DEGREES - shifted)


def score_board_point(x_mm: float, y_mm: float, tolerance_mm: float = 1.0) -> ScoreResult:
    """Score a point in board coordinates; +x is right and +y is down."""
    radius = math.hypot(x_mm, y_mm)
    tolerance_mm = max(0.0, float(tolerance_mm))
    ring_uncertain = any(abs(radius - boundary) <= tolerance_mm for boundary in RING_BOUNDARIES_MM)

    if radius > DOUBLE_OUTER_RADIUS_MM:
        return ScoreResult("Miss", 0, None, 0, x_mm, y_mm, radius, ring_uncertain)
    if radius <= INNER_BULL_RADIUS_MM:
        return ScoreResult("Bull", 50, None, 2, x_mm, y_mm, radius, ring_uncertain)
    if radius <= OUTER_BULL_RADIUS_MM:
        return ScoreResult("Outer Bull", 25, None, 1, x_mm, y_mm, radius, ring_uncertain)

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

    # Convert angular wire distance to an arc distance at the hit radius.
    wire_distance_mm = math.radians(_distance_to_sector_wire(angle)) * radius
    uncertain = ring_uncertain or wire_distance_mm <= tolerance_mm
    return ScoreResult(f"{prefix}{sector}", multiplier * sector, sector, multiplier, x_mm, y_mm, radius, uncertain)


def homography_from_normalized_points(
    normalized_points: Sequence[Sequence[float]], width: int, height: int,
    source_points_mm: Sequence[Sequence[float]] | None = None,
):
    """Return board->pixel and pixel->board homographies using OpenCV."""
    if len(normalized_points) < 4:
        raise ValueError("Calibration requires at least four perspective points")
    try:
        import cv2
        import numpy as np
    except ImportError as exc:  # pragma: no cover - exercised in the container
        raise RuntimeError("OpenCV and NumPy are required for homography operations") from exc
    source_values = source_points_mm or BOARD_CORNERS_MM
    if len(source_values) != len(normalized_points):
        raise ValueError("Calibration source and image point counts differ")
    source = np.asarray(source_values, dtype=np.float32)
    destination = np.asarray(
        [[float(point[0]) * width, float(point[1]) * height] for point in normalized_points],
        dtype=np.float32,
    )
    board_to_pixel, _ = cv2.findHomography(source, destination, method=0)
    if board_to_pixel is None:
        raise ValueError("Calibration points cannot produce a homography")
    pixel_to_board = np.linalg.inv(board_to_pixel)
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


def score_camera_point(
    x_px: float,
    y_px: float,
    normalized_points: Sequence[Sequence[float]],
    width: int,
    height: int,
    tolerance_mm: float = 1.0,
    source_points_mm: Sequence[Sequence[float]] | None = None,
) -> ScoreResult:
    _, inverse = homography_from_normalized_points(normalized_points, width, height, source_points_mm)
    board_x, board_y = transform_point(inverse, x_px, y_px)
    return score_board_point(board_x, board_y, tolerance_mm)


def geometry_payload() -> dict:
    return {
        "inner_bull_radius_mm": INNER_BULL_RADIUS_MM,
        "outer_bull_radius_mm": OUTER_BULL_RADIUS_MM,
        "triple_inner_radius_mm": TRIPLE_INNER_RADIUS_MM,
        "triple_outer_radius_mm": TRIPLE_OUTER_RADIUS_MM,
        "double_inner_radius_mm": DOUBLE_INNER_RADIUS_MM,
        "double_outer_radius_mm": DOUBLE_OUTER_RADIUS_MM,
        "sector_angle_degrees": SECTOR_ANGLE_DEGREES,
        "sector_order": list(SECTOR_ORDER),
        "board_corners_mm": [list(point) for point in BOARD_CORNERS_MM],
    }
