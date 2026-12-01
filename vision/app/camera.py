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

"""OpenCV camera discovery, capture, reconnection and simulation."""
from __future__ import annotations

import glob
import os
import sys
import threading
import time
from hashlib import sha256
from uuid import uuid4
from collections import deque
from functools import lru_cache
from pathlib import Path
from typing import Callable

from .config import ConfigStore
from .diagnostics import log
from .geometry import RING_BOUNDARIES_MM, SECTOR_ANGLE_DEGREES, SECTOR_ORDER
from .hardware import capture_endpoint, read_text, set_controls, usb_metadata, v4l2
from .identity import connection_key, fingerprint, matching_devices, physical_key


_NON_CAMERA_DEVICE_NAMES = (
    "codec",
    "decoder",
    "encoder",
    "hevc",
    "isp",
    "metadata",
    "pisp",
)


def _is_camera_capture_node(name: str) -> bool:
    """Reject V4L2 processing nodes which OpenCV cannot use as cameras."""
    normalized = name.casefold()
    return not any(token in normalized for token in _NON_CAMERA_DEVICE_NAMES)


def _device_candidates(device_root: Path) -> list[str]:
    """Return camera candidates in stable-preference order.

    Some inexpensive UVC cameras all report the same USB serial number.  In
    that case udev can expose only one ``by-id`` symlink even though multiple
    video devices exist.  Keep the by-id preference, but merge in by-path and
    numeric video nodes so those additional cameras remain discoverable.
    """
    tiers = (
        sorted(glob.glob(str(device_root / "v4l/by-id/*video-index0"))),
        sorted(glob.glob(str(device_root / "v4l/by-path/*video-index0"))),
        sorted(glob.glob(str(device_root / "video*"))),
    )
    return [candidate for tier in tiers for candidate in tier]


def discover_devices(probes: dict | None = None) -> list[dict]:
    """Inventory actual USB capture endpoints and preserve udev path aliases."""
    device_root = Path(os.getenv("VISION_DEVICE_ROOT", "/dev"))
    sys_root = Path(os.getenv("VISION_SYS_VIDEO_ROOT", "/sys/class/video4linux"))
    endpoints: dict[str, list[str]] = {}
    for candidate in _device_candidates(device_root):
        if not Path(candidate).exists():
            continue
        real = os.path.realpath(candidate)
        endpoints.setdefault(real, []).append(candidate)
    found = []
    active_probes = {}
    for real, aliases in endpoints.items():
        node = sys_root / Path(real).name
        name = read_text(node / "name")
        usb = usb_metadata(node)
        if not usb or not _is_camera_capture_node(name):
            continue
        item = {"path": aliases[0], "real_path": real, "name": name or usb["product"], "usb": usb, "aliases": aliases}
        key = connection_key(item)
        info = (probes or {}).get(key)
        if info is None:
            try:
                info = v4l2(real, "--info")
            except ValueError:
                continue
        active_probes[key] = info
        if capture_endpoint(info):
            item["v4l2"] = info
            found.append(item)
    if probes is not None:
        probes.clear()
        probes.update(active_probes)
    for device in found:
        matches = matching_devices(fingerprint(device), found)
        device["duplicate_identity"] = len({physical_key(other) for other in matches}) > 1
        usb = device["usb"]
        serial = tuple(usb[key] for key in ("vid", "pid", "serial"))
        same_serial = {physical_key(other) for other in found
                       if tuple(other["usb"][key] for key in ("vid", "pid", "serial")) == serial}
        device["duplicate_serial"] = bool(usb["serial"]) and len(same_serial) > 1
        if device["duplicate_identity"] or not device["usb"]["serial"]:
            device["path"] = next((alias for alias in device["aliases"] if "/by-path/" in alias), device["real_path"])
    return found


def discover_windows_devices() -> list[dict]:
    import cv2
    from cv2_enumerate_cameras import enumerate_cameras

    devices = []
    for camera in enumerate_cameras(cv2.CAP_DSHOW):
        if not camera.path:
            continue
        path = "windows:" + sha256(camera.path.casefold().encode()).hexdigest()
        devices.append({"path": path, "real_path": path, "name": camera.name, "capture_index": camera.index})
    return devices


class CameraWorker:
    def __init__(
        self,
        camera_id: int,
        settings_provider: Callable[[], dict],
        device_provider: Callable[[], dict | None],
        simulation: bool,
    ):
        self.camera_id = camera_id
        self._settings_provider = settings_provider
        self._device_provider = device_provider
        self._simulation = simulation
        self._lock = threading.RLock()
        self._frame_ready = threading.Condition(self._lock)
        self._encode_lock = threading.Lock()
        self._stop = threading.Event()
        self._restart = threading.Event()
        self._thread: threading.Thread | None = None
        self._jpeg: bytes | None = None
        self._jpeg_sequence = -1
        self._raw_frame = None
        self._sequence = 0
        self._status = "starting"
        self._error = ""
        self._measured_fps = 0.0
        self._width = 0
        self._height = 0
        self._device: str | None = None
        self._attachment: tuple = ()
        self._connection = uuid4().hex
        self._capture_format = None
        self._corrected_frame = None
        self._dropped = 0
        self._last_frame_at = 0.0
        self._undistort_key: tuple | None = None
        self._undistort_maps = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name=f"vision-camera-{self.camera_id}", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._restart.set()
        if self._thread:
            self._thread.join(timeout=3)
        self._invalidate("disabled", "Vision is off")

    def reconfigure(self) -> None:
        self._restart.set()
        self._invalidate("starting", "Restarting camera")

    def _invalidate(self, status: str, reason: str) -> None:
        with self._lock:
            previous = self._status
            self._connection = uuid4().hex
            self._jpeg = None
            self._jpeg_sequence = -1
            self._raw_frame = None
            self._corrected_frame = None
            self._measured_fps = 0.0
            self._status, self._error = status, reason
            if previous != status:
                log("INFO", "capture", reason or status, self.camera_id, device=self._device)

    def raw_frame(self):
        with self._lock:
            return self._raw_frame

    def corrected_image(self, after_sequence=None, wait_seconds=0):
        """Read the oriented capture before JPEG encoding, with its connection."""
        with self._frame_ready:
            ready = lambda: self._corrected_frame is not None and (
                after_sequence is None or self._sequence > after_sequence
            )
            if not self._frame_ready.wait_for(ready, timeout=wait_seconds):
                return self.status(), self._sequence, None
            status = self.status()
            return status, self._sequence, self._corrected_frame if status["connected"] else None

    def capture_pair(self, after_sequence=None, wait_seconds=0):
        """Copy raw and corrected frames from one capture generation atomically."""
        with self._frame_ready:
            ready = lambda: self._corrected_frame is not None and (
                after_sequence is None or self._sequence > after_sequence
            )
            if not self._frame_ready.wait_for(ready, timeout=wait_seconds):
                return self.status(), self._sequence, None, None
            status = self.status()
            if not status["connected"]:
                return status, self._sequence, None, None
            corrected = self._corrected_frame.copy()
            raw = self._raw_frame.copy() if self._raw_frame is not None else corrected.copy()
            return status, self._sequence, raw, corrected

    def status(self) -> dict:
        settings = self._settings_provider()
        with self._lock:
            return {
                "id": self.camera_id,
                "status": self._status,
                "connected": self._status in {"connected", "simulation"} and not self._restart.is_set() and time.monotonic() - self._last_frame_at < 2.0,
                "simulation": self._simulation,
                "device": self._device,
                "connection": self._connection,
                "capture_attachment": self._attachment,
                "capture_format": self._capture_format,
                "dropped_frames": self._dropped,
                "configured_device": settings.get("device", "auto"),
                "width": self._width or settings.get("width", 0),
                "height": self._height or settings.get("height", 0),
                "requested_width": settings.get("width", 0),
                "requested_height": settings.get("height", 0),
                "configured_fps": settings.get("fps", 0),
                "measured_fps": round(self._measured_fps, 1),
                "exposure": settings.get("exposure"),
                "error": self._error,
            }

    def frame(self, after_sequence: int | None = None, wait_seconds: float = 2.0) -> tuple[int, bytes | None]:
        import cv2

        status, sequence, image = self.corrected_image(after_sequence, wait_seconds)
        if image is None:
            return sequence, None
        connection = status["connection"]
        # Viewers share encoded frames. Capture runs independently of JPEG encoding.
        with self._encode_lock:
            with self._lock:
                if connection != self._connection or self._restart.is_set():
                    return sequence, None
                if self._jpeg_sequence >= sequence:
                    return self._jpeg_sequence, self._jpeg
            ok, encoded = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 85])
            if not ok:
                return sequence, None
            with self._lock:
                if connection != self._connection or self._restart.is_set():
                    return sequence, None
                self._jpeg_sequence = sequence
                self._jpeg = encoded.tobytes()
                return sequence, self._jpeg

    def jpeg(self, wait_seconds: float = 2.0) -> bytes | None:
        return self.frame(wait_seconds=wait_seconds)[1]

    def snapshot(self, directory: Path) -> Path:
        jpeg = self.jpeg()
        if not jpeg:
            raise RuntimeError("No frame is available")
        directory.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y%m%d-%H%M%S")
        path = directory / f"camera-{self.camera_id}-{stamp}.jpg"
        path.write_bytes(jpeg)
        return path

    def _publish(self, frame, status: str, timestamps: deque[float], raw_frame=None) -> None:
        now = time.monotonic()
        timestamps.append(now)
        while timestamps and now - timestamps[0] > 2.0:
            timestamps.popleft()
        fps = (len(timestamps) - 1) / max(0.001, timestamps[-1] - timestamps[0]) if len(timestamps) > 1 else 0.0
        with self._frame_ready:
            if self._restart.is_set() or self._stop.is_set():
                return
            if self._status != status:
                log("INFO", "capture", "Capture started", self.camera_id, device=self._device, format=self._capture_format)
            self._raw_frame = raw_frame
            self._corrected_frame = frame
            self._sequence += 1
            self._last_frame_at = now
            self._height, self._width = frame.shape[:2]
            self._measured_fps = fps
            self._status = status
            self._error = ""
            self._frame_ready.notify_all()

    @staticmethod
    def _orient(frame, settings: dict):
        import cv2

        rotation = int(settings.get("rotation", 0))
        if rotation == 90:
            frame = cv2.rotate(frame, cv2.ROTATE_90_CLOCKWISE)
        elif rotation == 180:
            frame = cv2.rotate(frame, cv2.ROTATE_180)
        elif rotation == 270:
            frame = cv2.rotate(frame, cv2.ROTATE_90_COUNTERCLOCKWISE)
        if settings.get("flip_horizontal") and settings.get("flip_vertical"):
            frame = cv2.flip(frame, -1)
        elif settings.get("flip_horizontal"):
            frame = cv2.flip(frame, 1)
        elif settings.get("flip_vertical"):
            frame = cv2.flip(frame, 0)
        return frame

    def _correct_lens(self, frame, settings: dict):
        import cv2
        import numpy as np

        calibration = settings.get("lens") or settings.get("calibration", {})
        k1 = float(calibration.get("distortion_k1", 0.0))
        k2 = float(calibration.get("distortion_k2", 0.0))
        height, width = frame.shape[:2]
        lens_matrix = calibration.get("lens_matrix")
        coefficients = calibration.get("lens_coefficients")
        if abs(k1) < 1e-8 and abs(k2) < 1e-8 and not lens_matrix:
            return frame
        key = (width, height, k1, k2, str(lens_matrix), str(coefficients))
        if key != self._undistort_key:
            focal = float(max(width, height))
            matrix = np.asarray([[focal, 0.0, width / 2.0], [0.0, focal, height / 2.0], [0.0, 0.0, 1.0]], dtype=np.float32)
            distortion = np.asarray([k1, k2, 0.0, 0.0, 0.0], dtype=np.float32)
            if lens_matrix and coefficients:
                matrix = np.asarray(lens_matrix, dtype=np.float32)
                distortion = np.asarray(coefficients, dtype=np.float32)
            self._undistort_maps = cv2.initUndistortRectifyMap(matrix, distortion, None, matrix, (width, height), cv2.CV_32FC1)
            self._undistort_key = key
        return cv2.remap(frame, self._undistort_maps[0], self._undistort_maps[1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)

    @lru_cache(maxsize=6)
    def _simulation_frame(self, width: int, height: int):
        import cv2
        import numpy as np

        width, height = max(320, width), max(240, height)
        frame = np.zeros((height, width, 3), dtype=np.uint8)
        frame[:] = (25, 28, 34)
        center = (width // 2, height // 2)
        radius = int(min(width, height) * 0.38)
        colors = ((45, 45, 48), (205, 220, 220))
        red, green = (32, 46, 180), (60, 138, 33)
        scale = radius / RING_BOUNDARIES_MM[-1]
        for index, sector in enumerate(SECTOR_ORDER):
            angle = index * SECTOR_ANGLE_DEGREES
            half = SECTOR_ANGLE_DEGREES / 2
            color = colors[index % 2]
            ring_color = (red, green)[index % 2]
            for ring, fill in zip(RING_BOUNDARIES_MM[:1:-1], (ring_color, color, ring_color, color)):
                r = round(ring * scale)
                cv2.ellipse(frame, center, (r, r), 0, angle - 90 - half, angle - 90 + half, fill, -1)
            theta = np.deg2rad(angle)
            x, y = np.array(center) + radius * 1.1 * np.array([np.sin(theta), -np.cos(theta)])
            cv2.putText(frame, str(sector), (round(x - 9), round(y + 5)), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (230, 235, 245), 1)
        cv2.circle(frame, center, round(RING_BOUNDARIES_MM[1] * scale), green, -1)
        cv2.circle(frame, center, round(RING_BOUNDARIES_MM[0] * scale), red, -1)
        random = np.random.default_rng(self.camera_id)
        for x, y in random.integers([center[0] - radius, center[1] - radius], [center[0] + radius, center[1] + radius], (2400, 2)):
            if np.hypot(x - center[0], y - center[1]) < radius:
                color = tuple(map(int, np.clip(frame[y, x].astype(int) + random.choice([-33, 33]), 0, 255)))
                cv2.circle(frame, (int(x), int(y)), int(random.integers(1, 4)), color, -1)
        cv2.putText(frame, f"Simulation camera {self.camera_id}", (20, 34), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (230, 235, 245), 2)
        return frame

    def _run_simulation(self) -> None:
        self._invalidate("starting", "Starting simulation")
        timestamps: deque[float] = deque()
        while not self._stop.is_set():
            self._restart.clear()
            settings = self._settings_provider()
            fps = max(1, min(60, int(settings.get("fps", 15))))
            record = self._device_provider()
            if not record:
                self._invalidate("disconnected", "No camera assigned")
                self._stop.wait(.5)
                continue
            attachment = connection_key(record)
            if attachment != self._attachment:
                self._invalidate("starting", "Simulation assignment changed")
            self._device = record["path"]
            self._attachment = attachment
            raw = self._simulation_frame(int(settings.get("width", 1280)), int(settings.get("height", 720)))
            frame = self._correct_lens(raw, settings)
            frame = self._orient(frame, settings)
            self._publish(frame, "simulation", timestamps, raw)
            self._stop.wait(1.0 / fps)

    def _run(self) -> None:
        if self._simulation:
            self._run_simulation()
            return
        import cv2

        while not self._stop.is_set():
            self._restart.clear()
            record = self._device_provider()
            with self._lock:
                self._device = record["path"] if record else None
                self._attachment = connection_key(record)
                self._invalidate("starting" if record else "disconnected", "Opening camera" if record else "No camera assigned")
            if not record:
                self._stop.wait(2.0)
                continue
            device = record["real_path"]
            settings = self._settings_provider()
            windows = "capture_index" in record
            capture = (cv2.VideoCapture(record["capture_index"], cv2.CAP_DSHOW) if windows
                       else cv2.VideoCapture(device, cv2.CAP_V4L2))
            try:
                if not capture.isOpened():
                    raise ValueError(f"Cannot open {device}")
                self._capture(capture, None if windows else device, settings)
                reason = "Camera stream stopped. Reconnecting"
            except (ValueError, cv2.error) as exc:
                reason = str(exc)
            finally:
                capture.release()
            if not self._restart.is_set() and not self._stop.is_set():
                self._invalidate("disconnected", reason)
                self._stop.wait(1.0)

    def _capture(self, capture, device: str | None, settings: dict) -> None:
        import cv2

        # Request the pixel format before dimensions and FPS to avoid defaulting
        # to uncompressed capture on a bus shared by several USB cameras.
        capture.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*settings.get("pixel_format", "MJPG")))
        capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        capture.set(cv2.CAP_PROP_FRAME_WIDTH, int(settings.get("width", 1280)))
        capture.set(cv2.CAP_PROP_FRAME_HEIGHT, int(settings.get("height", 720)))
        capture.set(cv2.CAP_PROP_FPS, float(settings.get("fps", 30)))
        reported_format = capture.get(cv2.CAP_PROP_FOURCC)
        fourcc = int(reported_format) if reported_format > 0 else 0
        self._capture_format = "".join(chr((fourcc >> (8 * i)) & 255) for i in range(4)) if fourcc else None
        if device is not None and settings.get("exposure") is not None:
            capture.set(cv2.CAP_PROP_AUTO_EXPOSURE, 1)
            capture.set(cv2.CAP_PROP_EXPOSURE, float(settings["exposure"]))
        if device is not None:
            try:
                set_controls(device, settings.get("controls", {}))
            except ValueError as exc:
                log("WARNING", "settings", str(exc), self.camera_id)
        timestamps: deque[float] = deque()
        failures = 0
        while not self._stop.is_set() and not self._restart.is_set():
            ok, raw = capture.read()
            if not ok or raw is None:
                failures += 1
                self._dropped += 1
                if failures >= 5:
                    break
                time.sleep(0.05)
                continue
            failures = 0
            frame = self._orient(self._correct_lens(raw, settings), settings)
            self._publish(frame, "connected", timestamps, raw)


class CameraManager:
    def __init__(self, config: ConfigStore):
        self.config = config
        self.simulation = os.getenv("VISION_SIMULATION", "false").lower() in {"1", "true", "yes", "on"}
        self.snapshot_dir = Path(os.getenv("VISION_SNAPSHOT_DIR", "/data/snapshots"))
        self._assignment_lock = threading.RLock()
        self._auto_assignments: dict[int, str] = {}
        self._visual_assignments: dict[int, str] = {}
        self._visual_checked_at = 0.0
        self._visual_last_connections = ()
        self._visual_last_scan = 0.0
        self._inventory_lock = threading.Lock()
        self._inventory: list[dict] = []
        self._inventory_at = 0.0
        self._probes: dict = {}
        self._monitor_stop = threading.Event()
        self._monitor = None
        self.workers = {
            camera_id: CameraWorker(
                camera_id,
                lambda camera_id=camera_id: self.config.camera(camera_id),
                lambda camera_id=camera_id: self.assigned_record(camera_id),
                self.simulation,
            )
            for camera_id in range(1, 4)
        }
        from .verification import VerificationManager
        from .camera_settings import CameraSettingsManager

        self.verification = VerificationManager(self, config)
        self.settings = CameraSettingsManager(self, config)

    def start(self) -> None:
        if self._monitor and self._monitor.is_alive():
            return
        self._monitor_stop.clear()
        for worker in self.workers.values():
            worker.start()
        self._monitor = threading.Thread(target=self._monitor_connections, name="vision-identity", daemon=True)
        self._monitor.start()

    def stop(self) -> None:
        self._monitor_stop.set()
        if self._monitor:
            self._monitor.join(timeout=3)
        self.settings.close()
        for worker in self.workers.values():
            worker.stop()

    def devices(self) -> list[dict]:
        if self.simulation:
            return [{"path": f"simulation:{i}", "name": f"Simulation camera {i}", "real_path": f"simulation:{i}"} for i in range(1, 4)]
        with self._inventory_lock:
            if time.monotonic() - self._inventory_at >= 1.0:
                self._inventory = discover_windows_devices() if sys.platform == "win32" else discover_devices(self._probes)
                self._inventory_at = time.monotonic()
            return self._inventory

    @staticmethod
    def find_device(path, devices):
        return next((item for item in devices if path and path in {item["path"], item.get("real_path"), *item.get("aliases", [])}), None)

    def _monitor_connections(self):
        while not self._monitor_stop.wait(0.5):
            try:
                self.settings.expire()
                devices = self.devices()
                with self._assignment_lock:
                    assignments = self._assign(devices)
                if time.monotonic() - self._visual_checked_at >= 10.0:
                    self._visual_checked_at = time.monotonic()
                    self._reconcile_viewpoints(devices)
                    with self._assignment_lock:
                        assignments = self._assign(devices)
                for camera_id, worker in self.workers.items():
                    status = worker.status()
                    device = self.find_device(status["device"], devices)
                    connection = connection_key(device)
                    if not status["connected"]:
                        continue
                    if status["device"] != assignments.get(camera_id) or status["capture_attachment"] != connection:
                        self.reconfigure(camera_id)
                        continue
                    self.verification.refresh(camera_id, device, devices)
            except (OSError, ValueError, RuntimeError) as exc:
                log("ERROR", "verification", str(exc))

    def assigned_device(self, camera_id: int) -> str | None:
        device = self.assigned_record(camera_id)
        return device["path"] if device else None

    def assigned_record(self, camera_id: int) -> dict | None:
        with self._assignment_lock:
            devices = self.devices()
            return self.find_device(self._assign(devices).get(camera_id), devices)

    def _assign(self, devices):
        settings = {item["id"]: item for item in self.config.all()["cameras"]}
        assigned = {}
        used = set()

        def claim(slot, item):
            if settings[slot]["device"] != "disabled" and slot not in assigned and item and physical_key(item) not in used:
                assigned[slot] = item["path"]
                used.add(physical_key(item))

        for slot, path in self._visual_assignments.items():
            claim(slot, self.find_device(path, devices))
        for slot, camera in settings.items():
            profile = camera["identity"]
            if profile.get("fingerprint") and profile.get("topology"):
                claim(slot, next((item for item in devices if fingerprint(item) == profile["fingerprint"]
                                  and physical_key(item) == profile["topology"]), None))
        for slot, camera in settings.items():
            profile = camera["identity"]
            matches = matching_devices(profile.get("fingerprint", {}), devices)
            competing = sum(other["identity"].get("fingerprint") == profile.get("fingerprint")
                            for other in settings.values()) > 1
            if not competing and len({physical_key(device) for device in matches}) == 1:
                claim(slot, matches[0])
        for slot, camera in settings.items():
            claim(slot, self.find_device(camera["device"], devices))
        for slot in settings:
            claim(slot, self.find_device(self._auto_assignments.get(slot), devices))
        for slot in settings:
            claim(slot, next((device for device in devices if physical_key(device) not in used), None))
        self._auto_assignments = assigned
        return assigned

    def _reconcile_viewpoints(self, devices):
        """Match saved views after a camera moves between ports or identical modules swap."""
        import cv2
        import numpy as np
        from .identity import raw_view_match, view_match
        connections = tuple((slot, worker.status()["connection"], worker.status()["device"])
                            for slot, worker in self.workers.items() if worker.status()["connected"])
        if connections == self._visual_last_connections:
            if time.monotonic() - self._visual_last_scan < 60 or len(self._visual_assignments) >= len(connections):
                return
        self._visual_last_connections = connections
        self._visual_last_scan = time.monotonic()
        settings = {item["id"]: item for item in self.config.all()["cameras"]}
        proposals = {}
        for worker in self.workers.values():
            status = worker.status()
            device = self.find_device(status["device"], devices)
            raw = worker.raw_frame() if status["connected"] else None
            if device is None or raw is None:
                continue
            signature = fingerprint(device)
            candidates = []
            for slot, target in settings.items():
                calibration = target["calibration"]
                if (not calibration.get("reference") or calibration.get("reference_identity") != signature
                        or calibration.get("verification_version") != 1):
                    continue
                reference = self.verification.reference_image(slot)
                if reference is None:
                    continue
                try:
                    frame = self._correct_for_slot(raw, target)
                    if not raw_view_match(reference, frame):
                        continue
                    result = view_match(reference, frame, calibration)
                    if result["ok"]:
                        candidates.append((slot, result))
                except (ValueError, RuntimeError, cv2.error, np.linalg.LinAlgError):
                    continue
            if len(candidates) == 1:
                slot, result = candidates[0]
                if worker.status()["connection"] != status["connection"]:
                    continue
                proposals.setdefault(slot, []).append((device["path"], result))
        unique = {slot: items[0][0] for slot, items in proposals.items() if len(items) == 1}
        present = {device["path"] for device in devices}
        with self._assignment_lock:
            retained = {slot: path for slot, path in self._visual_assignments.items()
                        if path in present and path not in unique.values() and slot not in unique}
            resolved = {**retained, **unique}
            if resolved != self._visual_assignments:
                self._visual_assignments = resolved
                log("INFO", "identity", "Matched cameras to saved board views", assignments=resolved)

    @staticmethod
    def _correct_for_slot(raw, settings):
        """Apply a saved slot's image correction to a candidate camera without altering its worker."""
        import cv2
        import numpy as np
        lens = settings.get("lens") or settings["calibration"]
        k1, k2 = float(lens.get("distortion_k1", 0)), float(lens.get("distortion_k2", 0))
        matrix, coefficients = lens.get("lens_matrix"), lens.get("lens_coefficients")
        image = raw
        if matrix and coefficients:
            image = cv2.undistort(image, np.asarray(matrix, np.float32), np.asarray(coefficients, np.float32))
        elif abs(k1) > 1e-8 or abs(k2) > 1e-8:
            height, width = image.shape[:2]
            focal = float(max(width, height))
            camera_matrix = np.asarray([[focal, 0, width / 2], [0, focal, height / 2], [0, 0, 1]], np.float32)
            image = cv2.undistort(image, camera_matrix, np.asarray([k1, k2, 0, 0, 0], np.float32))
        return CameraWorker._orient(image, settings)

    def statuses(self) -> list[dict]:
        return [{**worker.status(), "verification": self.verification.status(camera_id)} for camera_id, worker in self.workers.items()]

    def reconfigure(self, camera_id: int) -> None:
        with self._assignment_lock:
            self._auto_assignments.pop(camera_id, None)
        self.workers[camera_id].reconfigure()

    def snapshot(self, camera_id: int) -> Path:
        return self.workers[camera_id].snapshot(self.snapshot_dir)

    def confirm_identity(self, camera_id: int, device_path: str) -> dict:
        """Bind the previewed physical camera to its persistent logical profile."""
        from datetime import datetime, timezone
        from .identity import fingerprint, physical_key

        with self._assignment_lock:
            worker = self.workers[camera_id]
            status = worker.status()
            devices = self.devices()
            device = self.find_device(device_path, devices)
            if not status["connected"] or not device or not self.find_device(status["device"], devices) == device:
                raise ValueError("Show the live camera preview before confirming its identity")
            if connection_key(device) != status["capture_attachment"]:
                raise ValueError("The camera connection changed. Refresh the preview and try again")
            for other_id, other in self.workers.items():
                if other_id == camera_id or not other.status()["connected"]:
                    continue
                other_device = self.find_device(other.status()["device"], devices)
                if other_device and physical_key(other_device) == physical_key(device):
                    raise ValueError("This physical camera is already assigned to another profile")
            previous = self.config.camera(camera_id)["identity"]
            identity = {**previous, "fingerprint": fingerprint(device), "topology": physical_key(device),
                        "requires_confirmation": False,
                        "confirmed_at": datetime.now(timezone.utc).isoformat()}
            self.config.update_camera(camera_id, {"identity": identity})
            self._visual_assignments[camera_id] = device["path"]
            self.verification.invalidate(camera_id)
            log("INFO", "identity", "Camera identity confirmed from live preview", camera_id)
            return {"camera_id": camera_id, "uuid": self.config.camera(camera_id)["uuid"], "identity": identity}
