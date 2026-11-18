"""Automatic board-boundary proposal for assisted camera calibration."""
from __future__ import annotations

from typing import Any

import cv2
import numpy as np


def _ordered_corners(points: np.ndarray) -> np.ndarray:
    """Return quadrilateral points as top-left, top-right, bottom-right, bottom-left."""
    ordered = np.zeros((4, 2), dtype=np.float32)
    sums = points.sum(axis=1)
    differences = np.diff(points, axis=1).reshape(-1)
    ordered[0] = points[np.argmin(sums)]
    ordered[2] = points[np.argmax(sums)]
    ordered[1] = points[np.argmin(differences)]
    ordered[3] = points[np.argmax(differences)]
    return ordered


def auto_calibration(frame: np.ndarray) -> dict[str, Any]:
    """Find a likely outer-double ellipse and return a four-point proposal.

    The ellipse gives an affine approximation of the board plane.  The user
    still refines the four points against the wire overlay before saving.
    """
    if frame is None or frame.size == 0:
        raise ValueError("No camera frame is available")
    height, width = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (7, 7), 1.5)
    edges = cv2.Canny(gray, 35, 110)
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    image_area = float(width * height)
    best: tuple[float, tuple] | None = None
    for contour in contours:
        if len(contour) < 20:
            continue
        area = abs(float(cv2.contourArea(contour)))
        if not image_area * 0.025 <= area <= image_area * 0.9:
            continue
        ellipse = cv2.fitEllipse(contour)
        (cx, cy), (axis_a, axis_b), _ = ellipse
        major, minor = max(axis_a, axis_b), min(axis_a, axis_b)
        if minor < min(width, height) * 0.16 or minor / max(major, 1.0) < 0.28:
            continue
        ellipse_area = np.pi * axis_a * axis_b / 4.0
        support = min(1.0, area / max(ellipse_area, 1.0))
        centre_penalty = np.hypot(cx - width / 2.0, cy - height / 2.0) / np.hypot(width / 2.0, height / 2.0)
        size_score = min(1.0, ellipse_area / (image_area * 0.25))
        score = support * 0.45 + size_score * 0.45 + max(0.0, 1.0 - centre_penalty) * 0.1
        if best is None or score > best[0]:
            best = (score, ellipse)
    if best is None:
        raise ValueError("Could not find a dartboard boundary; improve lighting or use manual calibration")

    score, ellipse = best
    (cx, cy), (axis_a, axis_b), angle = ellipse
    radians = np.deg2rad(angle)
    axis_x = np.array([np.cos(radians), np.sin(radians)], dtype=np.float32) * (axis_a / 2.0)
    axis_y = np.array([-np.sin(radians), np.cos(radians)], dtype=np.float32) * (axis_b / 2.0)
    centre = np.array([cx, cy], dtype=np.float32)
    corners = _ordered_corners(np.asarray([
        centre - axis_x - axis_y,
        centre + axis_x - axis_y,
        centre + axis_x + axis_y,
        centre - axis_x + axis_y,
    ]))
    normalized = [[float(np.clip(x / width, 0.0, 1.0)), float(np.clip(y / height, 0.0, 1.0))] for x, y in corners]
    return {
        "points": normalized,
        "confidence": round(float(np.clip(score, 0.0, 1.0)), 3),
        "ellipse": {"center": [round(float(cx), 1), round(float(cy), 1)], "axes": [round(float(axis_a), 1), round(float(axis_b), 1)], "angle": round(float(angle), 1)},
    }
