"""Bounded structured diagnostics and on-demand OpenCV image stages."""
from __future__ import annotations

import json
import logging
import os
import threading
from collections import deque
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path

import cv2

from .calibration import rectified_frame

logger = logging.getLogger("vision.diagnostics")
logger.setLevel(logging.DEBUG)
logger.propagate = False
logger.addHandler(logging.NullHandler())
history = deque(maxlen=500)
lock = threading.Lock()
file_handler = None


def configure(directory: Path) -> None:
    global file_handler
    with lock:
        if file_handler:
            logger.removeHandler(file_handler)
            file_handler.close()
        directory.mkdir(parents=True, exist_ok=True)
        file_handler = RotatingFileHandler(directory / "vision.jsonl", maxBytes=1024 * 1024, backupCount=3, encoding="utf-8")
        logger.addHandler(file_handler)


def close() -> None:
    global file_handler
    with lock:
        if file_handler is not None:
            logger.removeHandler(file_handler)
            file_handler.close()
            file_handler = None


def log(level, stage, message, camera_id=None, **details):
    item = {"timestamp": datetime.now(timezone.utc).isoformat(), "severity": level,
            "camera_id": camera_id, "stage": stage, "message": message, "details": details}
    with lock:
        history.append(item)
        logger.log(getattr(logging, level), json.dumps(item, ensure_ascii=False))


def logs():
    with lock:
        return list(history)


def cpu_info():
    info = {"cores": os.cpu_count()}
    try:
        info["load_average"] = os.getloadavg()
    except (AttributeError, OSError):
        pass
    try:
        pages = int(Path("/proc/self/statm").read_text().split()[1])
        info["memory_rss_mb"] = round(pages * os.sysconf("SC_PAGE_SIZE") / 1048576, 1)
    except (OSError, ValueError, IndexError, AttributeError):
        pass
    return info


def processing_stage(frame, stage, calibration):
    if frame is None:
        raise ValueError("No current image is available")
    if stage == "corrected" or stage == "raw":
        return frame
    if stage == "rectified":
        return rectified_frame(frame, calibration)
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    if stage == "grayscale":
        return gray
    if stage == "threshold":
        return cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)[1]
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 35, 110)
    if stage == "canny":
        return edges
    result = frame.copy()
    if stage == "landmarks":
        height, width = result.shape[:2]
        for index, (x, y) in enumerate(calibration["points"]):
            position = (round(x * width), round(y * height))
            labels = calibration.get("point_labels") or []
            label = labels[index] if index < len(labels) else str(index + 1)
            cv2.drawMarker(result, position, (0, 220, 255))
            cv2.putText(result, f"{label} {position}", (position[0] + 8, position[1]), cv2.FONT_HERSHEY_SIMPLEX, .45, (0, 220, 255), 1)
        return result
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    contours = [contour for contour in contours if len(contour) >= 20]
    if stage == "contours":
        cv2.drawContours(result, contours, -1, (0, 220, 255), 1, cv2.LINE_AA)
    elif stage == "ellipses":
        for contour in sorted(contours, key=cv2.contourArea, reverse=True)[:12]:
            ellipse = cv2.fitEllipse(contour)
            if min(ellipse[1]) >= 5:
                cv2.ellipse(result, ellipse, (0, 220, 255), 1, cv2.LINE_AA)
    else:
        raise ValueError("Unknown processing stage")
    return result

