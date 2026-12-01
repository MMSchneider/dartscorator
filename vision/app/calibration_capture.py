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

"""Frozen, lossless calibration photographs from the camera capture thread."""
from __future__ import annotations

import json
import threading
import time
from collections import Counter, deque
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import cv2
import numpy as np


def sharpness(image: np.ndarray) -> float:
    height, width = image.shape[:2]
    area = image[height // 8:height - height // 8, width // 8:width - width // 8]
    if max(area.shape[:2]) > 640:
        scale = 640 / max(area.shape[:2])
        area = cv2.resize(area, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(area, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (3, 3), 0)
    return float(cv2.Laplacian(blurred, cv2.CV_32F).var())


def measure_frame(image: np.ndarray, previous: np.ndarray | None = None) -> dict:
    if (not isinstance(image, np.ndarray) or image.ndim != 3 or image.shape[2] != 3
            or image.dtype != np.uint8 or min(image.shape[:2]) < 120):
        return {"accepted": False, "reasons": ["Incomplete or unsupported camera frame"]}
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    sample = cv2.resize(gray, (320, 180), interpolation=cv2.INTER_AREA)
    median = float(np.median(sample))
    dark = float(np.mean(sample < 8))
    bright = float(np.mean(sample > 247))
    detail = sharpness(image)
    noise = float(np.median(np.abs(sample.astype(np.float32) - cv2.GaussianBlur(sample, (5, 5), 0))))
    motion = None
    if previous is not None and previous.shape == image.shape:
        old = cv2.resize(cv2.cvtColor(previous, cv2.COLOR_BGR2GRAY), (320, 180), interpolation=cv2.INTER_AREA)
        motion = float(np.mean(cv2.absdiff(sample, old)))
    reasons = []
    if detail < 12:
        reasons.append("Blurred or featureless image")
    if median < 25 or dark > .60:
        reasons.append("Board is too dark")
    if median > 230 or bright > .45:
        reasons.append("Board is overexposed")
    if motion is not None and motion > 22:
        reasons.append("Camera or board moved between frames")
    return {"accepted": not reasons, "reasons": reasons, "sharpness": round(detail, 1),
            "median_brightness": round(median, 1), "dark_fraction": round(dark, 3),
            "bright_fraction": round(bright, 3), "noise": round(noise, 2),
            "frame_change": round(motion, 2) if motion is not None else None}


def sharp_image(worker):
    """Select a sharp live frame without opening another V4L2 capture."""
    deadline = time.monotonic() + 1.2
    status, sequence, _ = worker.corrected_image()
    connection = status["connection"] if status["connected"] else None
    best = None
    best_score = -1.0
    for index in range(6):
        if index:
            time.sleep(0.08)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        status, sequence, image = worker.corrected_image(sequence, wait_seconds=remaining)
        if image is None:
            break
        if connection is not None and status["connection"] != connection:
            raise ValueError("The camera reconnected during capture. Capture a new image.")
        connection = status["connection"]
        score = sharpness(image)
        if score > best_score:
            best, best_score = (status, image.copy()), score
    if best is None:
        raise ValueError("No fresh camera frames arrived. Check that the camera is streaming.")
    status = worker.status()
    if not status["connected"] or status["connection"] != connection:
        raise ValueError("The camera reconnected during capture. Capture a new image.")
    return best


def calibration_photo(worker, count: int = 8):
    """Sample consecutive full-resolution frame pairs and choose the best stable one."""
    deadline = time.monotonic() + 3.0
    status, sequence, _, _ = worker.capture_pair()
    connection = status["connection"] if status["connected"] else None
    candidates = []
    previous = None
    for _ in range(count):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        status, sequence, raw, corrected = worker.capture_pair(sequence, remaining)
        if corrected is None:
            break
        if connection is not None and status["connection"] != connection:
            raise ValueError("The camera reconnected during the calibration photo. Retake it.")
        connection = status["connection"]
        quality = measure_frame(corrected, previous)
        if raw is None or raw.ndim != 3 or raw.dtype != np.uint8 or min(raw.shape[:2]) < 120:
            quality["accepted"] = False
            quality["reasons"].append("Original sensor frame is incomplete")
        candidates.append((status, raw, corrected, quality))
        previous = corrected
    if len(candidates) < 3:
        raise ValueError("Too few fresh camera frames arrived. Check the camera connection and retake the photo.")
    accepted = [item for item in candidates if item[3]["accepted"]]
    if not accepted:
        reasons = Counter(reason for _, _, _, quality in candidates for reason in quality["reasons"])
        raise ValueError("No usable calibration photo: " + "; ".join(reason for reason, _ in reasons.most_common(2)))
    chosen = max(accepted, key=lambda item: item[3]["sharpness"] - 2 * (item[3]["frame_change"] or 0))
    latest = worker.status()
    if not latest["connected"] or latest["connection"] != connection:
        raise ValueError("The camera reconnected during the calibration photo. Retake it.")
    summary = {"selected": chosen[3], "sampled_frames": len(candidates), "accepted_frames": len(accepted),
               "rejected": dict(Counter(reason for _, _, _, quality in candidates for reason in quality["reasons"]))}
    return chosen[0], chosen[1], chosen[2], summary


@dataclass(frozen=True)
class CalibrationCapture:
    id: str
    status: dict
    image: np.ndarray
    jpeg: bytes
    raw: np.ndarray
    quality: dict
    timestamp: str
    directory: Path | None


class CalibrationCaptures:
    def __init__(self, directory: Path | None = None):
        self.directory = Path(directory) if directory is not None else None
        self._frames = {}
        self._lock = threading.Lock()

    def capture(self, worker, settings: dict | None = None) -> CalibrationCapture:
        status, raw, image, quality = calibration_photo(worker)
        ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 92])
        raw_ok, raw_png = cv2.imencode(".png", raw)
        image_ok, image_png = cv2.imencode(".png", image)
        if not (ok and raw_ok and image_ok):
            raise ValueError("Could not encode the calibration photograph")
        capture_id = uuid4().hex
        stamp = datetime.now(timezone.utc).isoformat()
        directory = self.directory / capture_id if self.directory else None
        if directory:
            directory.mkdir(parents=True, exist_ok=False)
            (directory / "raw.png").write_bytes(raw_png.tobytes())
            (directory / "corrected.png").write_bytes(image_png.tobytes())
            metadata = {"id": capture_id, "timestamp": stamp, "camera_id": status["id"],
                        "connection": status["connection"], "capture_format": status.get("capture_format"),
                        "raw_size": [raw.shape[1], raw.shape[0]], "corrected_size": [image.shape[1], image.shape[0]],
                        "quality": quality, "settings": settings or {}}
            (directory / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
        frame = CalibrationCapture(capture_id, status, image, jpeg.tobytes(), raw, quality, stamp, directory)
        with self._lock:
            self._frames.setdefault(status["id"], deque(maxlen=3)).append(frame)
        return frame

    def get(self, worker, frame_id: str) -> CalibrationCapture:
        status = worker.status()
        with self._lock:
            frame = next((item for item in self._frames.get(status["id"], ()) if item.id == frame_id), None)
        if frame is None or not status["connected"] or frame.status["connection"] != status["connection"]:
            raise ValueError("The calibration image is no longer current. Capture a new image and check the landmarks.")
        return frame

    def sessions(self, camera_id: int | None = None, limit: int = 60) -> list[dict]:
        """List persisted photographs for offline diagnostics and comparisons."""
        if self.directory is None or not self.directory.is_dir():
            return []
        records = []
        for path in sorted(self.directory.glob("*/metadata.json"), key=lambda item: item.stat().st_mtime, reverse=True):
            if len(records) >= limit:
                break
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                if data.get("id") != path.parent.name or (camera_id is not None and data.get("camera_id") != camera_id):
                    continue
                records.append({key: data.get(key) for key in (
                    "id", "timestamp", "camera_id", "raw_size", "corrected_size", "capture_format", "quality")})
            except (OSError, ValueError, TypeError):
                continue
        return records

    def persisted(self, frame_id: str) -> tuple[dict, Path]:
        if len(frame_id) != 32 or any(character not in "0123456789abcdef" for character in frame_id) or self.directory is None:
            raise ValueError("Diagnostic photograph not found")
        directory = self.directory / frame_id
        try:
            metadata = json.loads((directory / "metadata.json").read_text(encoding="utf-8"))
            image = directory / "corrected.png"
            if metadata.get("id") != frame_id or not image.is_file():
                raise ValueError("Diagnostic photograph not found")
            return metadata, image
        except (OSError, ValueError) as exc:
            raise ValueError("Diagnostic photograph not found") from exc
