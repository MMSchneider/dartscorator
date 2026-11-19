"""Short sharpness-sampled camera captures for a calibration draft."""
from __future__ import annotations

import threading
import time
from collections import deque
from dataclasses import dataclass
from uuid import uuid4

import cv2
import numpy as np


def sharpness(image: np.ndarray) -> float:
    height, width = image.shape[:2]
    # Prefer detail in the central board area and reduce noise before measuring edges.
    area = image[height // 8:height - height // 8, width // 8:width - width // 8]
    if max(area.shape[:2]) > 640:
        scale = 640 / max(area.shape[:2])
        area = cv2.resize(area, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(area, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (3, 3), 0)
    return float(cv2.Laplacian(blurred, cv2.CV_32F).var())


def sharp_image(worker):
    """Sample through the running capture without opening a second V4L2 stream."""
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
            best, best_score = (status, image), score
    if best is None:
        raise ValueError("No fresh camera frames arrived. Check that the camera is streaming.")
    status = worker.status()
    if not status["connected"] or status["connection"] != connection:
        raise ValueError("The camera reconnected during capture. Capture a new image.")
    return best


@dataclass(frozen=True)
class CalibrationCapture:
    id: str
    status: dict
    image: np.ndarray
    jpeg: bytes


class CalibrationCaptures:
    def __init__(self):
        self._frames = {}
        self._lock = threading.Lock()

    def capture(self, worker) -> CalibrationCapture:
        status, image = sharp_image(worker)
        ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 95])
        if not ok:
            raise ValueError("Could not encode the calibration image")
        frame = CalibrationCapture(uuid4().hex, status, image, jpeg.tobytes())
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
