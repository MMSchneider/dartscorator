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

"""Physical assignment and independent board alignment verification."""
from __future__ import annotations

import cv2
import numpy as np

from .geometry import DOUBLE_OUTER_RADIUS_MM, homography_from_normalized_points
from .hardware import USB_FIELDS

VERSION = 1
GEOMETRY_FIELDS = ("width", "height", "pixel_format", "rotation", "flip_horizontal", "flip_vertical")


def fingerprint(device: dict | None) -> dict:
    if not device:
        return {}
    if device["path"].startswith("simulation:"):
        return {"simulation": device["path"]}
    if "capture_index" in device:
        return {"windows": device["path"]}
    usb = device.get("usb") or {}
    return {key: usb.get(key, "") for key in USB_FIELDS} if usb.get("vid") and usb.get("pid") else {}


def physical_key(device: dict) -> str:
    return (device.get("usb") or {}).get("topology") or device.get("real_path") or device["path"]


def connection_key(device: dict | None) -> tuple:
    if device is None:
        return ()
    if "capture_index" in device:
        return (physical_key(device), device["capture_index"])
    usb = device.get("usb") or {}
    return (physical_key(device), usb.get("bus"), usb.get("address"), device.get("real_path"))


def matching_devices(profile: dict, devices: list[dict]) -> list[dict]:
    return [device for device in devices if profile and fingerprint(device) == profile]


def raw_view_match(reference, frame) -> bool:
    """Recognize the same physical viewpoint before comparing rectified board geometry."""
    if reference is None or frame is None or reference.shape != frame.shape:
        return False
    height, width = frame.shape[:2]
    scale = min(1.0, 640 / max(height, width))
    size = (round(width * scale), round(height * scale))
    old, live = [cv2.cvtColor(cv2.resize(image, size), cv2.COLOR_BGR2GRAY) for image in (reference, frame)]
    orb = cv2.ORB_create(nfeatures=1000, fastThreshold=12)
    old_points, old_desc = orb.detectAndCompute(old, None)
    live_points, live_desc = orb.detectAndCompute(live, None)
    if old_desc is None or live_desc is None:
        return False
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    forward = matcher.knnMatch(old_desc, live_desc, k=2)
    reverse = matcher.knnMatch(live_desc, old_desc, k=2)

    def distinct(pairs):
        return {match.queryIdx: match.trainIdx for match, other in (pair for pair in pairs if len(pair) == 2)
                if match.distance < other.distance * .72}

    backward = distinct(reverse)
    matches = [(a, b) for a, b in distinct(forward).items() if backward.get(b) == a]
    if len(matches) < 24:
        return False
    source = np.float32([old_points[a].pt for a, _ in matches])
    target = np.float32([live_points[b].pt for _, b in matches])
    matrix, inliers = cv2.findHomography(source, target, cv2.RANSAC, 3.0)
    if matrix is None or inliers is None or inliers.sum() < 20 or inliers.mean() < .55:
        return False
    probes = np.float32([[[size[0] * x, size[1] * y] for x, y in ((.2, .2), (.8, .2), (.5, .5), (.2, .8), (.8, .8))]])
    movement = np.linalg.norm(cv2.perspectiveTransform(probes, matrix) - probes, axis=2).max()
    return bool(np.isfinite(movement) and movement <= max(5, size[0] * .01))


def geometry_signature(settings: dict, capture: dict, calibration: dict) -> dict:
    return {
        **{key: settings[key] for key in GEOMETRY_FIELDS},
        "capture": [capture.get(key) for key in ("width", "height", "capture_format")],
        "distortion": [calibration.get("distortion_k1", 0), calibration.get("distortion_k2", 0)],
        "lens_matrix": calibration.get("lens_matrix"),
        "lens_coefficients": calibration.get("lens_coefficients"),
        "optics": {name: value for name, value in settings.get("controls", {}).items() if "zoom" in name or "focus" in name},
    }


def view_match(reference, frame, calibration: dict) -> dict:
    """Measure viewpoint agreement on the board plane in millimeters."""
    from .calibration import rectified_frame

    if reference is None or frame is None or reference.shape != frame.shape:
        return {"ok": False, "reason": "Reference frame or capture dimensions are unavailable"}
    size = 480
    ref, live = [rectified_frame(image, calibration, size=size, draw_grid=False) for image in (reference, frame)]
    mask = np.zeros((size, size), np.uint8)
    cv2.circle(mask, (size // 2, size // 2), round(size * 0.405), 255, -1)
    orb = cv2.ORB_create(nfeatures=1400, fastThreshold=12)
    ref_kp, ref_desc = orb.detectAndCompute(ref, mask)
    live_kp, live_desc = orb.detectAndCompute(live, mask)
    if ref_desc is None or live_desc is None:
        return {"ok": False, "reason": "Too few visible board features. Check lighting and obstructions."}
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    forward = matcher.knnMatch(ref_desc, live_desc, k=2)
    reverse = matcher.knnMatch(live_desc, ref_desc, k=2)

    def distinct(pairs):
        return {match.queryIdx: match.trainIdx for match, other in (pair for pair in pairs if len(pair) == 2)
                if match.distance < other.distance * 0.75}

    reverse_matches = distinct(reverse)
    matches = [(a, b) for a, b in distinct(forward).items() if reverse_matches.get(b) == a]
    if len(matches) < 16:
        return {"ok": False, "reason": "Reference and live board have too few matching landmarks", "matches": len(matches)}
    source = np.float32([ref_kp[a].pt for a, _ in matches])
    target = np.float32([live_kp[b].pt for _, b in matches])
    matrix, inliers = cv2.findHomography(source, target, cv2.RANSAC, 2.5)
    if matrix is None:
        return {"ok": False, "reason": "Matching landmarks do not describe a consistent board plane"}
    keep = inliers.ravel().astype(bool)
    coverage = cv2.contourArea(cv2.convexHull(source[keep])) / (np.pi * (size * 0.405) ** 2)
    probes = np.float32([[[240, 240]], [[240, 52]], [[428, 240]], [[240, 428]], [[52, 240]]])
    shift = np.linalg.norm(cv2.perspectiveTransform(probes, matrix) - probes, axis=2).max()
    drift = float(shift * 2 * DOUBLE_OUTER_RADIUS_MM / (size * 0.84))
    ok = np.isfinite(drift) and drift <= 2.5 and coverage >= 0.22 and keep.sum() >= 16 and keep.mean() >= 0.55
    return {
        "ok": bool(ok), "matches": int(keep.sum()), "coverage": round(coverage, 3),
        "drift_mm": round(drift, 2) if np.isfinite(drift) else None,
        "reason": "Board landmarks match the saved reference" if ok else "Saved landmarks moved or cover too little of the board",
    }


def verify_calibration(settings, status, frame, reference) -> dict:
    from .calibration import alignment_quality

    calibration = settings["calibration"]
    if calibration.get("verification_version") != VERSION or reference is None:
        return {"ok": False, "reason": "Save a verified calibration and reference image"}
    if calibration["geometry_signature"] != geometry_signature(settings, status, calibration):
        return {"ok": False, "reason": "Capture geometry changed. Align the calibration to the current image."}
    try:
        homography_from_normalized_points(calibration["points"], status["width"], status["height"], calibration["source_points_mm"])
        match = view_match(reference, frame, calibration)
        if not match["ok"]:
            return match
        quality = alignment_quality(frame, calibration)
        return {**match, **quality}
    except (ValueError, RuntimeError, cv2.error, np.linalg.LinAlgError):
        return {"ok": False, "reason": "Saved calibration data is invalid or cannot be projected"}

