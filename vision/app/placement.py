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

from .calibration import auto_calibration
from .calibration_capture import sharpness


EDGE_MARGIN = .02
EDGE_NAMES = ("left", "right", "top", "bottom")


def ring_outline(center, axes, angle_degrees: float, width: int, height: int, points: int = 90) -> list[list[float]]:
    """Sample the detected outer scoring ring as `[x, y, near_edge]` with x and y as fractions of the image.

    `near_edge` is 1 where the ring lies closer than EDGE_MARGIN to an image edge or beyond it, so the page can mark
    exactly where the board is cut off. Coordinates may fall outside 0..1 when the ring leaves the picture.
    """
    angle = math.radians(angle_degrees)
    half_a, half_b = axes[0] / 2, axes[1] / 2
    outline = []
    for index in range(points):
        theta = 2 * math.pi * index / points
        along, across = half_a * math.cos(theta), half_b * math.sin(theta)
        x = (center[0] + along * math.cos(angle) - across * math.sin(angle)) / width
        y = (center[1] + along * math.sin(angle) + across * math.cos(angle)) / height
        near = x < EDGE_MARGIN or x > 1 - EDGE_MARGIN or y < EDGE_MARGIN or y > 1 - EDGE_MARGIN
        outline.append([round(x, 4), round(y, 4), 1 if near else 0])
    return outline


def sides_text(sides: list[str]) -> str:
    """Join side names for a sentence: 'left', 'left and top', 'left, top and right'."""
    return sides[0] if len(sides) == 1 else ", ".join(sides[:-1]) + " and " + sides[-1]


def assess_placement(frame: np.ndarray) -> dict:
    """Check one clear-board frame and return `ready`, per-check results and, once the board outline was found,
    `framing`: the sampled ring outline and the image sides it is too close to (see ring_outline)."""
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
        ellipse = auto_calibration(frame)["ellipse"]
        cx, cy = ellipse["center"]
        axis_a, axis_b = ellipse["axes"]
        angle = math.radians(ellipse["angle"])
        x_radius = math.hypot(axis_a * math.cos(angle), axis_b * math.sin(angle)) / 2
        y_radius = math.hypot(axis_a * math.sin(angle), axis_b * math.cos(angle)) / 2
        margins = [(cx - x_radius) / width, (width - cx - x_radius) / width,
                   (cy - y_radius) / height, (height - cy - y_radius) / height]
        edge = min(margins)
        sides = [name for name, margin in zip(EDGE_NAMES, margins) if margin < EDGE_MARGIN]
        where = f" at the {sides_text(sides)} of the image (marked on the photo)" if sides else ""
        framing = {"outline": ring_outline((cx, cy), (axis_a, axis_b), ellipse["angle"], width, height), "sides": sides}
        add("Board in view", "fail" if edge < -.08 else "warn" if edge < EDGE_MARGIN else "pass",
            f"A scoring ring appears outside the image{where}. Aim the camera toward the board and retake."
            if edge < -.08 else f"A scoring ring is near an image edge{where}. Move the camera back or re-aim it if possible."
            if edge < EDGE_MARGIN else "The scoring ring is visible with room around it.")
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
