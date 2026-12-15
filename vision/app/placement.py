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

"""Pre-calibration camera placement guidance from one frozen clear-board frame."""
from __future__ import annotations

import math

import cv2
import numpy as np

from .calibration import auto_calibration, refine_proposal
from .calibration_capture import sharpness
from .geometry import DOUBLE_OUTER_RADIUS_MM, homography_from_normalized_points


EDGE_MARGIN = .02
EDGE_NAMES = ("left", "right", "top", "bottom")
RING_SAMPLES = 90


def ellipse_ring(ellipse: dict, samples: int = RING_SAMPLES) -> np.ndarray:
    """Sample a rough `{center, axes, angle}` ellipse (OpenCV convention) as pixel points."""
    angle = math.radians(ellipse["angle"])
    half_a, half_b = ellipse["axes"][0] / 2, ellipse["axes"][1] / 2
    theta = np.linspace(0, 2 * math.pi, samples, endpoint=False)
    along, across = half_a * np.cos(theta), half_b * np.sin(theta)
    return np.stack([ellipse["center"][0] + along * math.cos(angle) - across * math.sin(angle),
                     ellipse["center"][1] + along * math.sin(angle) + across * math.cos(angle)], axis=1)


def fitted_ring(frame: np.ndarray, rough: dict) -> np.ndarray | None:
    """Sample the outer double ring from the real automatic board fit, as pixel points, or None when the fit fails.

    The rough ellipse of `auto_calibration` often latches onto the board surround or a shadow and is far larger than the
    scoring area, which made well-framed boards look cut off. The refined fit is the one calibration uses.
    """
    height, width = frame.shape[:2]
    try:
        fit = refine_proposal(frame, rough)
        matrix = homography_from_normalized_points(fit["points"], width, height, fit.get("source_points_mm"))[0]
    except (ValueError, cv2.error, np.linalg.LinAlgError):
        return None
    theta = np.linspace(0, 2 * math.pi, RING_SAMPLES, endpoint=False)
    board = np.stack([DOUBLE_OUTER_RADIUS_MM * np.cos(theta), DOUBLE_OUTER_RADIUS_MM * np.sin(theta), np.ones_like(theta)])
    projected = matrix @ board
    if not np.isfinite(projected).all() or np.any(np.abs(projected[2]) < 1e-9):
        return None
    return (projected[:2] / projected[2]).T


def ring_outline(points: np.ndarray, width: int, height: int) -> list[list[float]]:
    """Return the ring as `[x, y, near_edge]` with x and y as fractions of the image.

    `near_edge` is 1 where the ring lies closer than EDGE_MARGIN to an image edge or beyond it, so the page can mark
    exactly where the board is cut off. Coordinates may fall outside 0..1 when the ring leaves the picture.
    """
    outline = []
    for x_px, y_px in points:
        x, y = float(x_px) / width, float(y_px) / height
        near = x < EDGE_MARGIN or x > 1 - EDGE_MARGIN or y < EDGE_MARGIN or y > 1 - EDGE_MARGIN
        outline.append([round(x, 4), round(y, 4), 1 if near else 0])
    return outline


def sides_text(sides: list[str]) -> str:
    """Join side names for a sentence: 'left', 'left and top', 'left, top and right'."""
    return sides[0] if len(sides) == 1 else ", ".join(sides[:-1]) + " and " + sides[-1]


def assess_placement(frame: np.ndarray) -> dict:
    """Check one clear-board frame and return `ready`, per-check results and, once the board outline was found,
    `framing`: the sampled outer ring and the image sides it is too close to (see ring_outline). The ring comes from
    the refined board fit when that succeeds, else from the rough ellipse."""
    height, width = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    brightness = float(np.median(gray))
    detail = sharpness(frame)
    checks = []
    framing = None

    def add(label, level, message):
        checks.append({"label": label, "level": level, "message": message})

    add("Image clarity", "fail" if detail < 35 else "pass",
        "The image is blurred. Secure the camera, clean its lens and retake the view." if detail < 35
        else "The captured image has enough visible edge detail for a first fit.")
    add("Lighting", "fail" if brightness < 40 or brightness > 220 else "pass",
        "The board is too dark or washed out. Adjust the light or exposure and retake the view."
        if brightness < 40 or brightness > 220 else "The image brightness is usable.")
    try:
        rough = auto_calibration(frame)
        ring = fitted_ring(frame, rough)
        if ring is None:
            ring = ellipse_ring(rough["ellipse"])
        margins = [float(ring[:, 0].min()) / width, 1 - float(ring[:, 0].max()) / width,
                   float(ring[:, 1].min()) / height, 1 - float(ring[:, 1].max()) / height]
        edge = min(margins)
        sides = [name for name, margin in zip(EDGE_NAMES, margins) if margin < EDGE_MARGIN]
        where = f" at the {sides_text(sides)} of the image (marked on the photo)" if sides else ""
        framing = {"outline": ring_outline(ring, width, height), "sides": sides}
        add("Board in view", "fail" if edge < -.08 else "warn" if edge < EDGE_MARGIN else "pass",
            f"A scoring ring appears outside the image{where}. Aim the camera toward the board and retake."
            if edge < -.08 else f"A scoring ring is near an image edge{where}. Move the camera back or re-aim it if possible."
            if edge < EDGE_MARGIN else "The scoring ring is visible with room around it.")
        axis_a, axis_b = cv2.fitEllipse(ring.astype(np.float32))[1]
        ratio = min(axis_a, axis_b) / max(axis_a, axis_b)
        add("Viewing angle", "warn" if ratio < .38 else "pass",
            "The board is very narrow from this angle. Move the camera closer to a front-facing position if possible."
            if ratio < .38 else "The viewing angle is usable for a first fit.")
        found = True
    except (ValueError, cv2.error, np.linalg.LinAlgError):
        add("Board found", "fail", "OpenCV could not find the board outline. Center the entire scoring area, improve the light and retake.")
        found = False
    return {"ready": found and not any(check["level"] == "fail" for check in checks),
            "opencv_found": found, "checks": checks, "framing": framing,
            "measurements": {"sharpness": round(detail, 1), "brightness": round(brightness, 1)}}
