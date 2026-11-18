"""V4L2/OpenCV camera discovery, capture, reconnection and simulation."""
from __future__ import annotations

import glob
import os
import threading
import time
from collections import deque
from pathlib import Path
from typing import Callable

from .config import ConfigStore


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


def discover_devices() -> list[dict]:
    """Return stable V4L2 device paths where possible, without duplicate nodes."""
    device_root = Path(os.getenv("VISION_DEVICE_ROOT", "/dev"))
    found: list[dict] = []
    seen: set[str] = set()
    for candidate in _device_candidates(device_root):
        try:
            real = os.path.realpath(candidate)
        except OSError:
            continue
        if real in seen or not Path(real).exists():
            continue
        seen.add(real)
        sysfs_name = Path("/sys/class/video4linux") / Path(real).name / "name"
        try:
            name = sysfs_name.read_text(encoding="utf-8").strip()
        except OSError:
            name = Path(candidate).name
        if not _is_camera_capture_node(name):
            continue
        found.append({"path": candidate, "name": name, "real_path": real})
    return found


class CameraWorker:
    def __init__(
        self,
        camera_id: int,
        settings_provider: Callable[[], dict],
        device_provider: Callable[[], str | None],
        simulation: bool,
    ):
        self.camera_id = camera_id
        self._settings_provider = settings_provider
        self._device_provider = device_provider
        self._simulation = simulation
        self._lock = threading.RLock()
        self._frame_ready = threading.Condition(self._lock)
        self._stop = threading.Event()
        self._restart = threading.Event()
        self._thread: threading.Thread | None = None
        self._jpeg: bytes | None = None
        self._sequence = 0
        self._status = "starting"
        self._error = ""
        self._measured_fps = 0.0
        self._width = 0
        self._height = 0
        self._device: str | None = None
        self._undistort_key: tuple | None = None
        self._undistort_maps = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run, name=f"vision-camera-{self.camera_id}", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._restart.set()
        if self._thread:
            self._thread.join(timeout=3)

    def reconfigure(self) -> None:
        self._restart.set()

    def status(self) -> dict:
        settings = self._settings_provider()
        with self._lock:
            return {
                "id": self.camera_id,
                "status": self._status,
                "connected": self._status in {"connected", "simulation"},
                "simulation": self._simulation,
                "device": self._device,
                "configured_device": settings.get("device", "auto"),
                "width": self._width or settings.get("width", 0),
                "height": self._height or settings.get("height", 0),
                "configured_fps": settings.get("fps", 0),
                "measured_fps": round(self._measured_fps, 1),
                "exposure": settings.get("exposure"),
                "error": self._error,
            }

    def frame(self, after_sequence: int | None = None, wait_seconds: float = 2.0) -> tuple[int, bytes | None]:
        with self._frame_ready:
            if self._jpeg is None or (after_sequence is not None and self._sequence <= after_sequence):
                self._frame_ready.wait_for(
                    lambda: self._jpeg is not None and (after_sequence is None or self._sequence > after_sequence),
                    timeout=wait_seconds,
                )
            return self._sequence, self._jpeg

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

    def _publish(self, frame, status: str, timestamps: deque[float]) -> None:
        import cv2

        ok, encoded = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
        if not ok:
            return
        now = time.monotonic()
        timestamps.append(now)
        while timestamps and now - timestamps[0] > 2.0:
            timestamps.popleft()
        fps = (len(timestamps) - 1) / max(0.001, timestamps[-1] - timestamps[0]) if len(timestamps) > 1 else 0.0
        with self._frame_ready:
            self._jpeg = encoded.tobytes()
            self._sequence += 1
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

        calibration = settings.get("calibration", {})
        k1 = float(calibration.get("distortion_k1", 0.0))
        k2 = float(calibration.get("distortion_k2", 0.0))
        if abs(k1) < 1e-8 and abs(k2) < 1e-8:
            return frame
        height, width = frame.shape[:2]
        key = (width, height, round(k1, 6), round(k2, 6))
        if key != self._undistort_key:
            focal = float(max(width, height))
            matrix = np.asarray([[focal, 0.0, width / 2.0], [0.0, focal, height / 2.0], [0.0, 0.0, 1.0]], dtype=np.float32)
            distortion = np.asarray([k1, k2, 0.0, 0.0, 0.0], dtype=np.float32)
            self._undistort_maps = cv2.initUndistortRectifyMap(matrix, distortion, None, matrix, (width, height), cv2.CV_32FC1)
            self._undistort_key = key
        return cv2.remap(frame, self._undistort_maps[0], self._undistort_maps[1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)

    def _simulation_frame(self, width: int, height: int, tick: int):
        import cv2
        import numpy as np

        width, height = max(320, width), max(240, height)
        frame = np.zeros((height, width, 3), dtype=np.uint8)
        frame[:] = (25, 28, 34)
        center = (width // 2, height // 2)
        radius = int(min(width, height) * 0.38)
        colors = ((45, 45, 48), (205, 220, 220))
        for index in range(20):
            cv2.ellipse(frame, center, (radius, radius), 0, index * 18 - 99, index * 18 - 81, colors[index % 2], -1)
        for ratio, color, thickness in ((162 / 170, (30, 130, 220), 3), (107 / 170, (30, 160, 90), 3), (99 / 170, (30, 160, 90), 3), (15.9 / 170, (30, 160, 90), 2), (6.35 / 170, (30, 130, 220), 2)):
            cv2.circle(frame, center, int(radius * ratio), color, thickness)
        cv2.putText(frame, f"Simulation camera {self.camera_id}", (20, 34), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (230, 235, 245), 2)
        cv2.putText(frame, time.strftime("%H:%M:%S"), (20, height - 22), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (120, 180, 255), 2)
        marker_angle = tick * 0.04 + self.camera_id
        marker = (center[0] + int(radius * 0.7 * __import__("math").cos(marker_angle)), center[1] + int(radius * 0.7 * __import__("math").sin(marker_angle)))
        cv2.circle(frame, marker, 7, (0, 210, 255), -1)
        return frame

    def _run_simulation(self) -> None:
        timestamps: deque[float] = deque()
        tick = 0
        while not self._stop.is_set():
            settings = self._settings_provider()
            fps = max(1, min(60, int(settings.get("fps", 15))))
            frame = self._simulation_frame(int(settings.get("width", 1280)), int(settings.get("height", 720)), tick)
            frame = self._correct_lens(frame, settings)
            frame = self._orient(frame, settings)
            self._device = f"simulation:{self.camera_id}"
            self._publish(frame, "simulation", timestamps)
            tick += 1
            self._restart.clear()
            self._stop.wait(1.0 / fps)

    def _run(self) -> None:
        if self._simulation:
            self._run_simulation()
            return
        import cv2

        while not self._stop.is_set():
            device = self._device_provider()
            self._device = device
            if not device:
                with self._lock:
                    self._status, self._error = "disconnected", "No camera assigned"
                self._stop.wait(2.0)
                continue
            settings = self._settings_provider()
            capture = cv2.VideoCapture(device, cv2.CAP_V4L2)
            if not capture.isOpened():
                with self._lock:
                    self._status, self._error = "disconnected", f"Cannot open {device}"
                capture.release()
                self._stop.wait(2.0)
                continue
            # Several UVC cameras on a Raspberry Pi USB bus can otherwise
            # negotiate uncompressed YUYV independently.  That exhausts USB
            # bandwidth and makes one of the otherwise healthy cameras fail
            # with VIDIOC_REQBUFS/EBUSY.  Prefer MJPEG before requesting the
            # configured dimensions and frame rate.
            capture.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
            capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            capture.set(cv2.CAP_PROP_FRAME_WIDTH, int(settings.get("width", 1280)))
            capture.set(cv2.CAP_PROP_FRAME_HEIGHT, int(settings.get("height", 720)))
            capture.set(cv2.CAP_PROP_FPS, int(settings.get("fps", 30)))
            if settings.get("exposure") is not None:
                capture.set(cv2.CAP_PROP_AUTO_EXPOSURE, 1)
                capture.set(cv2.CAP_PROP_EXPOSURE, float(settings["exposure"]))
            timestamps: deque[float] = deque()
            failures = 0
            self._restart.clear()
            while not self._stop.is_set() and not self._restart.is_set():
                ok, frame = capture.read()
                if not ok or frame is None:
                    failures += 1
                    if failures >= 5:
                        break
                    time.sleep(0.05)
                    continue
                failures = 0
                frame = self._correct_lens(frame, settings)
                frame = self._orient(frame, settings)
                self._publish(frame, "connected", timestamps)
            capture.release()
            if not self._restart.is_set():
                with self._lock:
                    self._status, self._error = "disconnected", "Camera stream stopped; reconnecting"
                self._stop.wait(1.0)
            self._restart.clear()


class CameraManager:
    def __init__(self, config: ConfigStore):
        self.config = config
        self.simulation = os.getenv("VISION_SIMULATION", "false").lower() in {"1", "true", "yes", "on"}
        self.snapshot_dir = Path(os.getenv("VISION_SNAPSHOT_DIR", "/data/snapshots"))
        self._assignment_lock = threading.RLock()
        self._auto_assignments: dict[int, str] = {}
        self.workers = {
            camera_id: CameraWorker(
                camera_id,
                lambda camera_id=camera_id: self.config.camera(camera_id),
                lambda camera_id=camera_id: self.assigned_device(camera_id),
                self.simulation,
            )
            for camera_id in range(1, 4)
        }

    def start(self) -> None:
        for worker in self.workers.values():
            worker.start()

    def stop(self) -> None:
        for worker in self.workers.values():
            worker.stop()

    def devices(self) -> list[dict]:
        if self.simulation:
            return [{"path": f"simulation:{i}", "name": f"Simulation camera {i}", "real_path": f"simulation:{i}"} for i in range(1, 4)]
        return discover_devices()

    def assigned_device(self, camera_id: int) -> str | None:
        configured = self.config.camera(camera_id).get("device", "auto")
        if self.simulation:
            return f"simulation:{camera_id}"
        with self._assignment_lock:
            devices = [item["path"] for item in self.devices()]
            available_paths = set(devices)
            if configured and configured != "auto" and configured in available_paths:
                self._auto_assignments.pop(camera_id, None)
                return configured
            # A by-path identifier is tied to the physical USB port.  If a
            # camera is unplugged and moved to another port, retaining its old
            # cached path leaves the slot permanently disconnected.  Preserve
            # assignments that still exist, but release paths that disappeared.
            self._auto_assignments = {
                assigned_camera: path
                for assigned_camera, path in self._auto_assignments.items()
                if path in available_paths
            }
            if camera_id in self._auto_assignments:
                return self._auto_assignments[camera_id]
            explicitly_used = {
                self.config.camera(other).get("device")
                for other in range(1, 4)
                if self.config.camera(other).get("device") in available_paths
            }
            used = explicitly_used | set(self._auto_assignments.values())
            available = next((path for path in devices if path not in used), None)
            if available:
                self._auto_assignments[camera_id] = available
            return available

    def statuses(self) -> list[dict]:
        return [self.workers[camera_id].status() for camera_id in range(1, 4)]

    def reconfigure(self, camera_id: int) -> None:
        with self._assignment_lock:
            self._auto_assignments.pop(camera_id, None)
        self.workers[camera_id].reconfigure()

    def snapshot(self, camera_id: int) -> Path:
        return self.workers[camera_id].snapshot(self.snapshot_dir)
