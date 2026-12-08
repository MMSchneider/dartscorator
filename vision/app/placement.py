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


def assess_placement(frame: np.ndarray) -> dict:
    height, width = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    brightness = float(np.median(gray))
    detail = sharpness(frame)
    checks = []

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
        add("Board in view", "fail" if edge < -.08 else "warn" if edge < .02 else "pass",
            "A scoring ring appears outside the image. Aim the camera toward the board and retake."
            if edge < -.08 else "A scoring ring is near an image edge. Move the camera back or re-aim it if possible."
            if edge < .02 else "The scoring ring is visible with room around it.")
        ratio = min(axis_a, axis_b) / max(axis_a, axis_b)
        add("Viewing angle", "warn" if ratio < .38 else "pass",
            "The board is very narrow from this angle. Move the camera closer to a front-facing position if possible."
            if ratio < .38 else "The viewing angle is usable for a first fit.")
        found = True
    except (ValueError, cv2.error, np.linalg.LinAlgError):
        add("Board found", "fail", "OpenCV could not find the board outline. Center the entire scoring area, improve the light and retake.")
        found = False
    return {"ready": found and not any(check["level"] == "fail" for check in checks),
            "opencv_found": found, "checks": checks,
            "measurements": {"sharpness": round(detail, 1), "brightness": round(brightness, 1)}}
