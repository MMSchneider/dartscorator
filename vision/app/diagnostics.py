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


_cpu_sample = None
_cpu_sample_lock = threading.Lock()


def _cpu_counters(contents: str):
    fields = contents.splitlines()[0].split()
    if fields[0] != "cpu" or len(fields) < 5:
        raise ValueError("CPU counters are unavailable")
    values = [int(value) for value in fields[1:]]
    return sum(values), values[3] + (values[4] if len(values) > 4 else 0)


def _memory_usage(contents: str):
    values = {line.split(":", 1)[0]: int(line.split(":", 1)[1].split()[0])
              for line in contents.splitlines() if ":" in line}
    total = values["MemTotal"]
    available = values["MemAvailable"]
    return {"memory_used_mb": round((total - available) / 1024),
            "memory_total_mb": round(total / 1024),
            "memory_percent": round(100 * (total - available) / total, 1)}


def cpu_info():
    global _cpu_sample
    info = {"cores": os.cpu_count()}
    try:
        info["load_average"] = os.getloadavg()
    except (AttributeError, OSError):
        pass
    try:
        sample = _cpu_counters(Path("/proc/stat").read_text())
        with _cpu_sample_lock:
            previous, _cpu_sample = _cpu_sample, sample
        if previous:
            elapsed = sample[0] - previous[0]
            if elapsed > 0:
                info["usage_percent"] = round(100 * (1 - (sample[1] - previous[1]) / elapsed), 1)
    except (OSError, ValueError, IndexError):
        pass
    try:
        info.update(_memory_usage(Path("/proc/meminfo").read_text()))
    except (OSError, ValueError, KeyError, ZeroDivisionError):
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

