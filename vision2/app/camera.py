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

"""Camera discovery and a background capture worker for the single Vision 2 camera.

Cameras are V4L2 devices on Linux.  For development and tests, still images or video files
listed in ``VISION2_TEST_SOURCES`` (separated by ``os.pathsep``) appear as extra cameras with the
id ``file:<path>``; a still image is repeated at a fixed rate.
"""

from __future__ import annotations

import glob
import os
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import cv2
import numpy as np

#: Node names exposed by ISP/codec/metadata V4L2 devices which cannot deliver camera images.
_NON_CAMERA_NAMES = ("codec", "decoder", "encoder", "hevc", "isp", "metadata", "pisp")
RESOLUTIONS = ((640, 480), (1280, 720), (1920, 1080))
FILE_PREFIX = "file:"


def _sysfs_text(path: Path) -> str:
    """Read a small sysfs attribute, returning '' if it does not exist."""
    try:
        return path.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return ""


def discover_cameras() -> list[dict]:
    """List selectable cameras as ``{"id", "name"}`` dictionaries.

    On Linux every V4L2 capture node (``index`` 0 of a device) is listed with its stable
    ``/dev/v4l/by-id`` alias when the kernel provides one.  Elsewhere the first few OpenCV indices
    are probed, which is only meant for development.
    """
    cameras: list[dict] = []
    if sys.platform.startswith("linux"):
        sys_root = Path(os.getenv("VISION2_SYS_VIDEO_ROOT", "/sys/class/video4linux"))
        device_root = Path(os.getenv("VISION2_DEVICE_ROOT", "/dev"))
        by_id = {os.path.realpath(p): p for p in sorted(glob.glob(str(device_root / "v4l/by-id/*-video-index0")))}
        for node in sorted(sys_root.glob("video*"), key=lambda p: (len(p.name), p.name)):
            name = _sysfs_text(node / "name")
            if _sysfs_text(node / "index") not in ("", "0"):
                continue  # secondary nodes (metadata streams) of the same device
            if any(token in name.casefold() for token in _NON_CAMERA_NAMES):
                continue
            device = device_root / node.name
            cameras.append({"id": by_id.get(os.path.realpath(device), str(device)), "name": name or node.name})
    else:
        for index in range(4):
            capture = cv2.VideoCapture(index)
            if capture.isOpened():
                cameras.append({"id": f"index:{index}", "name": f"Camera {index}"})
            capture.release()
    for source in filter(None, os.getenv("VISION2_TEST_SOURCES", "").split(os.pathsep)):
        cameras.append({"id": FILE_PREFIX + source, "name": "Test source: " + Path(source).name})
    return cameras


@dataclass
class Frame:
    """A captured BGR image with a monotonically increasing ``id`` and its capture time."""

    image: np.ndarray
    id: int
    time: float


class CameraWorker:
    """Reads one camera continuously in a background thread and keeps only the newest frame.

    Failed reads trigger re-opening every two seconds so unplugging and replugging a USB camera
    recovers by itself.  ``status`` is updated for the UI: ``stopped``, ``starting``, ``running``
    or ``error`` with a human-readable ``message``.
    """

    def __init__(self):
        self._thread: Optional[threading.Thread] = None
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._frame: Optional[Frame] = None
        self._counter = 0
        self.status = "stopped"
        self.message = ""
        self.device: Optional[str] = None
        self.requested = (0, 0)
        self.actual = (0, 0)
        self.fps = 0.0

    def start(self, device: str, width: int = 1280, height: int = 720) -> None:
        """(Re)start capturing from ``device`` (a camera id from :func:`discover_cameras`)."""
        self.stop()
        self._stop = threading.Event()
        self.device, self.requested = device, (width, height)
        self.status, self.message, self.fps = "starting", "", 0.0
        self._thread = threading.Thread(target=self._run, args=(self._stop, device, width, height),
                                        name="vision2-camera", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Stop capturing and release the device; the last frame is discarded."""
        self._stop.set()
        if self._thread and self._thread is not threading.current_thread():
            self._thread.join(timeout=5)
        self._thread = None
        with self._lock:
            self._frame = None
        self.device = None
        self.status, self.message, self.fps = "stopped", "", 0.0

    def latest(self) -> Optional[Frame]:
        """The newest frame, or ``None`` while nothing has been captured."""
        with self._lock:
            return self._frame

    def _publish(self, image: np.ndarray) -> None:
        """Store ``image`` as the newest frame."""
        with self._lock:
            self._counter += 1
            self._frame = Frame(image, self._counter, time.time())

    def _open(self, device: str, width: int, height: int):
        """Open a V4L2 / OpenCV device and request MJPG at the wanted resolution."""
        if device.startswith("index:"):
            capture = cv2.VideoCapture(int(device[6:]))
        elif sys.platform.startswith("linux"):
            # OpenCV's V4L2 backend cannot open the /dev/v4l/by-id symlinks by name, only the real node.
            capture = cv2.VideoCapture(os.path.realpath(device), cv2.CAP_V4L2)
        else:
            capture = cv2.VideoCapture(device)
        if capture.isOpened():
            capture.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
            capture.set(cv2.CAP_PROP_FRAME_WIDTH, width)
            capture.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
            capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        return capture

    def _run(self, stop: threading.Event, device: str, width: int, height: int) -> None:
        """Thread body: capture until ``stop`` is set, reconnecting after failures."""
        if device.startswith(FILE_PREFIX):
            self._run_file(stop, Path(device[len(FILE_PREFIX):]))
            return
        while not stop.is_set():
            capture = self._open(device, width, height)
            if not capture.isOpened():
                capture.release()
                self.status = "error"
                self.message = ("Camera cannot be opened. Another program may be using it, for example Vision 1: "
                                "turn Vision off in Settings > Vision. Or it is unplugged.")
                stop.wait(2.0)
                continue
            failures, stamps = 0, []
            while not stop.is_set():
                ok, image = capture.read()
                if not ok or image is None:
                    failures += 1
                    if failures > 30:
                        self.status, self.message = "error", "Camera stopped delivering images"
                        break
                    time.sleep(0.02)
                    continue
                failures = 0
                now = time.time()
                self.actual = (image.shape[1], image.shape[0])
                self.status, self.message = "running", ""
                self._publish(image)
                stamps = [t for t in stamps + [now] if t > now - 2.0]
                self.fps = (len(stamps) - 1) / 2.0 if len(stamps) > 1 else 0.0
            capture.release()
            stop.wait(2.0)

    def _run_file(self, stop: threading.Event, path: Path) -> None:
        """Replay a still image (10 fps) or loop a video file; used for development and tests."""
        still = cv2.imread(str(path)) if path.suffix.lower() in (".jpg", ".jpeg", ".png", ".bmp") else None
        capture = None if still is not None else cv2.VideoCapture(str(path))
        if still is None and not (capture and capture.isOpened()):
            self.status, self.message = "error", f"Cannot read {path.name}"
            return
        while not stop.is_set():
            if still is not None:
                image = still.copy()
            else:
                ok, image = capture.read()
                if not ok:
                    capture.set(cv2.CAP_PROP_POS_FRAMES, 0)
                    continue
            self.actual = (image.shape[1], image.shape[0])
            self.status, self.message, self.fps = "running", "", 10.0
            self._publish(image)
            stop.wait(0.1)
        if capture:
            capture.release()
