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

"""Measured camera quality and conservative one-control preview proposals."""
from __future__ import annotations

import cv2
import numpy as np

from .calibration_capture import measure_frame


def analyze_image(image: np.ndarray) -> dict:
    measured = measure_frame(image)
    if "sharpness" not in measured:
        raise ValueError("Capture a complete camera image before optimization")
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    area = gray[gray.shape[0] // 5:-gray.shape[0] // 5,
                gray.shape[1] // 5:-gray.shape[1] // 5]
    reduced = cv2.resize(area, (320, 180), interpolation=cv2.INTER_AREA)
    gradient = cv2.magnitude(cv2.Sobel(reduced, cv2.CV_32F, 1, 0),
                             cv2.Sobel(reduced, cv2.CV_32F, 0, 1))
    contrast = float(np.percentile(gradient, 85))
    measured["edge_contrast"] = round(contrast, 1)
    measured["score"] = round(min(measured["sharpness"], 300) * .12 + min(contrast, 150) * .25
                              - measured["dark_fraction"] * 45 - measured["bright_fraction"] * 45
                              - (measured["frame_change"] or 0) * 2, 1)
    advice = []
    if measured["median_brightness"] < 55 or measured["dark_fraction"] > .35:
        advice.append({"problem": "Board is dark", "measurement": measured["median_brightness"],
                       "action": "Increase light or test a longer exposure.",
                       "tradeoff": "Long exposure may blur moving darts; retest sharpness."})
    if measured["median_brightness"] > 190 or measured["bright_fraction"] > .35:
        advice.append({"problem": "Bright areas may hide wires", "measurement": measured["bright_fraction"],
                       "action": "Reduce glare or test a shorter exposure.",
                       "tradeoff": "Short exposure can add noise; compare the wire edges."})
    if measured["sharpness"] < 70:
        advice.append({"problem": "Fine detail is weak", "measurement": measured["sharpness"],
                       "action": "Check focus, lens cleanliness and camera stability.",
                       "tradeoff": "Electronic sharpness can amplify noise; compare a new photo."})
    if contrast < 24:
        advice.append({"problem": "Scoring edges have low contrast", "measurement": round(contrast, 1),
                       "action": "Try more even light or a small contrast adjustment.",
                       "tradeoff": "Too much contrast can hide dark and bright wire edges."})
    if measured["frame_change"] is not None and measured["frame_change"] > 12:
        advice.append({"problem": "Scene changed between frames", "measurement": measured["frame_change"],
                       "action": "Secure the camera and wait for movement to stop.",
                       "tradeoff": "A longer wait delays calibration but yields a steadier photo."})
    return {"measurements": measured, "recommendations": advice}


def quality_stage(image: np.ndarray, stage: str) -> np.ndarray:
    """Measured quality maps from one frozen corrected camera image."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    if stage == "exposure":
        result = image.copy()
        result[gray < 12] = (180, 60, 20)
        result[gray > 245] = (20, 40, 230)
        return result
    if stage == "edges":
        edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 35, 110)
        return cv2.cvtColor(edges, cv2.COLOR_GRAY2BGR)
    if stage == "sharpness":
        laplacian = cv2.Laplacian(gray, cv2.CV_32F)
        magnitude = np.clip(np.abs(laplacian) * 3, 0, 255).astype(np.uint8)
        return cv2.applyColorMap(magnitude, cv2.COLORMAP_TURBO)
    if stage == "noise":
        residual = cv2.absdiff(gray, cv2.GaussianBlur(gray, (5, 5), 0))
        magnitude = np.clip(residual.astype(np.float32) * 6, 0, 255).astype(np.uint8)
        return cv2.applyColorMap(magnitude, cv2.COLORMAP_TURBO)
    raise ValueError("Unknown camera quality stage")


def candidate_control(report: dict, controls: dict) -> dict | None:
    """Choose one reversible supported control; never guess a private UVC write."""
    data = report["measurements"]

    def shifted(name, direction, fraction=.1):
        control = controls.get(name)
        if not control or control.get("inactive") or control.get("type") not in {"int", "intmenu"}:
            return None
        minimum, maximum = control.get("min", 0), control.get("max", 0)
        step = max(1, control.get("step", 1))
        distance = max(step, round((maximum - minimum) * fraction / step) * step)
        value = max(minimum, min(maximum, control["value"] + direction * distance))
        if value == control["value"]:
            return None
        return {"name": name, "before": control["value"], "after": value}

    exposure = next((name for name in ("exposure_absolute", "exposure_time_absolute")
                     if name in controls and not controls[name].get("inactive")), None)
    if data["median_brightness"] > 190 or data["bright_fraction"] > .35:
        return shifted(exposure, -1) if exposure else shifted("brightness", -1)
    if data["median_brightness"] < 55 or data["dark_fraction"] > .35:
        return shifted(exposure, 1) if exposure else shifted("brightness", 1)
    if data["edge_contrast"] < 24:
        return shifted("contrast", 1, .05)
    if data["sharpness"] < 70:
        return shifted("sharpness", 1, .05)
    frequency = controls.get("power_line_frequency")
    if frequency and not frequency.get("inactive"):
        target = next((value for value, label in frequency.get("options", {}).items()
                       if "50" in str(label) and "hz" in str(label).lower()), None)
        if target is not None and target != frequency["value"]:
            return {"name": "power_line_frequency", "before": frequency["value"], "after": target}
    return None
