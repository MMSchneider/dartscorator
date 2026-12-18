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

"""Server-owned camera and stable-board verification."""

import json
import logging
import math
import os
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np

from src.capture import segment_score
from src.board import R_DOUBLE_OUTER, canonical_cal_points_norm, compute_homography, score_point_mm, warp_points


# OpenCV uses backend-specific units. Never scale them to a fictitious percentage.
CONTROLS = {name: getattr(cv2, "CAP_PROP_" + name.upper()) for name in
            ("brightness", "contrast", "saturation", "sharpness", "gamma", "gain", "exposure", "focus")}
SIZES = ("640x480", "800x600", "1280x720", "1280x960", "1920x1080", "2560x1440", "3840x2160")


def shaft_endpoint(points, axis, distances):
    """Estimate the point beyond a tapered shaft in 256-pixel comparison space.

    The flight occupies more pixels than the point. Infer direction from the
    two outer thirds, independently of camera rotation and entered scores.
    """
    span = float(np.ptp(distances))
    if not 22 <= span <= 100:
        return None
    along = (distances - distances.min()) / span
    if np.count_nonzero(along < .3) < np.count_nonzero(along > .7):
        along = 1 - along
        axis = -axis
    flight, shaft = points[along < .3], points[along > .7]
    if len(shaft) < 12 or len(flight) < 1.6 * len(shaft):
        return None
    # Ignore broken reflections on the barrel, but reject distant specks,
    # wide shadows and changes with two similarly broad ends.
    across = np.array([-axis[1], axis[0]])
    width = np.std(shaft @ across)
    if (width > 3 or np.std(flight @ across) < max(2.5, 1.5 * width)
            or np.diff(np.sort(along)).max() > .35):
        return None
    # Opening the mask erases the thin metal point. Extend the visible
    # barrel by roughly one diameter, bounded to avoid long extrapolations.
    end = points[along >= .93].mean(axis=0)
    view = (end + axis * np.clip(3 * width, 2, 6) + .5) / 256
    if not np.all((view > 0) & (view < 1)):
        return None
    return view


def change_shape(mask):
    """Return principal-axis ends in comparison pixels and an optional normalized tip.

    The same orientation test guards live scoring and individual X01 review.
    A symmetric or partially hidden change cannot determine the tip direction.
    """
    points = cv2.findNonZero(mask)
    if points is None or len(points) < 40:
        return None, None
    points = points.reshape(-1, 2).astype(np.float32)
    center, axes, variance = cv2.PCACompute2(points, mean=None)
    if variance[0, 0] < 4 * variance[1, 0]:
        return None, None
    distances = (points - center) @ axes[0]
    ends = center + np.array([distances.min(), distances.max()])[:, None] * axes[0]
    return ends, shaft_endpoint(points, axes[0], distances)


def jpeg(frame, quality=95):
    ok, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise ValueError("Could not encode camera frame.")
    return encoded.tobytes()


class Vision:
    def __init__(self, path, camera, detector, model, region=None, resolution=None):
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS reference (id INTEGER PRIMARY KEY, metadata TEXT, image BLOB);
            CREATE TABLE IF NOT EXISTS corrected_reference (
                camera TEXT PRIMARY KEY, revision TEXT NOT NULL, image BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS observations (id INTEGER PRIMARY KEY, payload TEXT);
            CREATE TABLE IF NOT EXISTS throws (
                observation INTEGER PRIMARY KEY, metadata TEXT, before_image BLOB, after_image BLOB
            );
            CREATE TABLE IF NOT EXISTS skips (reason TEXT PRIMARY KEY, count INTEGER);
            CREATE TABLE IF NOT EXISTS confirmed_labels (
                observation INTEGER PRIMARY KEY, game TEXT, turn TEXT, metadata TEXT
            );
            CREATE TABLE IF NOT EXISTS context (id TEXT PRIMARY KEY, payload TEXT);
            CREATE TABLE IF NOT EXISTS samples (id TEXT PRIMARY KEY, metadata TEXT, image BLOB);
        """)
        self.lock = threading.Lock()
        self.frame_lock = threading.Lock()
        # The reader replaces an immutable (sequence, frame) pair. Preview encoding
        # never holds the detection lock and is shared by concurrent viewers.
        self.preview_lock = threading.Lock()
        self.live_frame = None
        self.live_sequence = 0
        self.live_cache = None
        self.game = self.turn = None
        for (payload,) in self.db.execute("SELECT payload FROM context ORDER BY rowid"):
            self.apply_context(json.loads(payload))
        self.configured_camera = camera
        self.default_region = region
        saved = self.db.execute("SELECT value FROM settings WHERE key='game_camera'").fetchone()
        self.discover_default = saved is None and camera is None and sys.platform == "linux"
        self.preferred = int(saved[0]) if saved else (camera if isinstance(camera, int) else 0)
        # Keep calibration keys stable when Linux enumerates USB cameras in a different order.
        slots = self.db.execute("SELECT value FROM settings WHERE key='linux_camera_slots'").fetchone()
        self.linux_slots = json.loads(slots[0]) if slots else {}
        if sys.platform == "linux":
            self.remember_devices()
        policy = self.db.execute("SELECT value FROM settings WHERE key='camera_policy'").fetchone()
        self.mode = policy[0] if policy else ("configured" if camera is not None else "auto")
        self.camera = self.preferred if self.mode == "manual" else camera if self.mode == "configured" else None
        # Request Full HD for physical devices. Leave file inputs at their native size.
        self.resolution = resolution
        self.load_setup()
        self.detector = detector
        self.model = model
        self.load_framing()
        self.capture_board = self.capture_projection = None
        self.session = uuid.uuid4().hex
        # Older installations have one reference and a global invalidation flag.
        with self.db:
            if self.db.execute("SELECT 1 FROM settings WHERE key='reference_invalid' AND value='true'").fetchone():
                self.db.execute("UPDATE reference SET metadata=json_set(metadata,'$.invalid',1)")
            self.db.execute("DELETE FROM settings WHERE key='reference_invalid'")
        self.load_reference()
        self.empty = self.last = self.previous = None
        self.last_image = None
        self.last_timestamp = None
        self.pending = None
        self.stable = 0
        self.darts = []
        self.ready = False
        self.latest = {}
        self.images = {}
        self.debug_frame = self.debug_context = None
        self.preview = None
        self.frame_size = None
        self.state = "Reference needed"
        self.armed = False
        self.stop = threading.Event()
        # Camera power is independent of the lifetime of the training worker.
        self.learning = None
        self.camera_stop = threading.Event()
        # Guided setup checks the reference and then reuses change_camera atomically.
        self.power_lock = threading.RLock()
        self.enabled = False
        self.thread = None

    def start(self, *, managed=False):
        """Restore the user's choice. Only a fresh standalone worker defaults to enabled."""
        row = self.db.execute("SELECT value FROM settings WHERE key='vision_enabled'").fetchone()
        self.set_enabled(json.loads(row[0]) if row else not managed, persist=False)

    def set_enabled(self, enabled, *, persist=True):
        """Serialize power changes. Startup and shutdown must leave the user's choice intact."""
        with self.power_lock:
            if enabled and not self.enabled:
                self.camera_stop.clear()
                if self.camera is not None:
                    self.thread = threading.Thread(target=self.run, daemon=True)
                    self.thread.start()
            elif not enabled and self.thread:
                self.camera_stop.set()
                self.thread.join(timeout=8)
                if self.thread.is_alive():
                    raise RuntimeError("Vision 3 is still releasing the camera. Retry shortly.")
                self.thread = None
                if self.mode == "auto":
                    self.camera = None
            if persist:
                with self.lock, self.db:
                    self.db.execute("INSERT OR REPLACE INTO settings VALUES ('vision_enabled', ?)",
                                    (json.dumps(enabled),))
            self.enabled = enabled
            return enabled

    @staticmethod
    def linux_devices(root=Path("/sys/class/video4linux"), dev=Path("/dev")):
        """Follow Vision 2's sysfs convention and flag nodes inaccessible to the worker user."""
        devices = {}
        blocked = []
        for node in root.glob("video*"):
            if not node.name[5:].isdecimal():
                continue
            index = int(node.name[5:])
            path = dev / node.name
            try:
                if not path.exists() or (node / "index").read_text().strip() != "0":
                    continue
                name = (node / "name").read_text(errors="replace").strip()
            except OSError:
                continue  # Hot unplug during enumeration.
            if name.casefold().endswith("isp") or any(
                word in name.casefold() for word in ("codec", "decoder", "encoder", "hevc", "metadata")
            ):
                continue
            devices[index] = f"{name} · {path}"
            if not os.access(path, os.R_OK | os.W_OK):
                blocked.append(index)
                devices[index] += " · permission denied"
        return devices, blocked

    @staticmethod
    def linux_ids(root=Path("/dev/v4l/by-id")):
        """Map stable V4L capture links to current numeric indices, tolerating hot unplug."""
        result = {}
        for link in root.glob("*-video-index0"):
            try:
                node = link.resolve(strict=True).name
            except OSError:
                continue
            if node.startswith("video") and node[5:].isdecimal():
                result[link.name] = int(node[5:])
        return result

    def remember_devices(self):
        """Reserve logical camera IDs for USB devices, including temporarily absent ones."""
        current = self.linux_ids()
        with self.lock, self.db:
            slots = self.linux_slots.copy()
            for name, index in sorted(current.items()):
                if name in slots:
                    continue
                if index in slots.values():
                    index = max([*slots.values(), *current.values()]) + 1
                slots[name] = index
            if slots != self.linux_slots:
                self.db.execute("INSERT OR REPLACE INTO settings VALUES ('linux_camera_slots', ?)",
                                (json.dumps(slots),))
                self.linux_slots = slots

    def capture_source(self):
        """Resolve the saved profile on each open. Wait if its USB device is missing."""
        if sys.platform == "linux" and isinstance(self.camera, int):
            for name, slot in self.linux_slots.items():
                if slot == self.camera:
                    return self.linux_ids().get(name)
        return self.camera

    def devices(self):
        """List local capture devices without opening streams. Keep manual indices available."""
        devices = {}
        preferred = self.preferred
        try:
            if sys.platform == "linux":
                self.remember_devices()
                devices, blocked = self.linux_devices()
                ids = self.linux_ids()
                profiles = {ids[name]: slot for name, slot in self.linux_slots.items() if name in ids}
                devices = {profiles.get(i, i): label for i, label in devices.items()
                           if i in profiles or i not in self.linux_slots.values()}
                blocked = [profiles.get(i, i) for i in blocked]
                if self.discover_default:
                    preferred = min(devices.keys() - set(blocked), default=preferred)
            elif sys.platform == "darwin":
                # AVFoundation orders capture indices by unique ID. Avoid a dependency on PyObjC.
                raw = subprocess.check_output(
                    ["/usr/sbin/system_profiler", "SPCameraDataType", "-json"], timeout=6
                )
                cameras = json.loads(raw)["SPCameraDataType"]
                cameras.sort(key=lambda item: item.get("spcamera_unique-id", ""))
                devices = {i: item["_name"] for i, item in enumerate(cameras)}
            else:
                from cv2_enumerate_cameras import enumerate_cameras

                # Windows CAP_ANY indices encode the backend.
                for device in enumerate_cameras():
                    devices[device.index] = device.name
        except Exception:
            logging.warning("Camera enumeration unavailable", exc_info=True)
        return {"devices": devices, "preferred": preferred, "mode": self.mode,
                "configured": self.configured_camera is not None}

    def change_camera(self, mode, index=None):
        """Switch host sources under the power lock. Only numeric device IDs are accepted over HTTP."""
        if mode not in ("manual", "auto", "off", "configured"):
            raise ValueError("Invalid camera mode.")
        if mode == "configured" and self.configured_camera is None:
            raise ValueError("No startup camera configured.")
        if mode in ("manual", "auto") and (type(index) is not int or not 0 <= index <= 9999):
            raise ValueError("Invalid camera index.")
        with self.power_lock:
            if not self.enabled:
                raise RuntimeError("Enable Vision 3 first.")
            target = self.configured_camera if mode == "configured" else index if mode == "manual" else None
            # Reuse an existing stream when another client selects the same host device.
            if target != self.camera or (target is not None and not (self.thread and self.thread.is_alive())):
                self._switch(target)
            self.mode = mode
            with self.lock, self.db:
                if mode in ("off", "auto", "manual"):
                    self.db.execute("INSERT OR REPLACE INTO settings VALUES ('camera_policy', ?)", (mode,))
                else:
                    self.db.execute("DELETE FROM settings WHERE key='camera_policy'")
                if mode in ("manual", "auto"):
                    self.db.execute("INSERT OR REPLACE INTO settings VALUES ('game_camera', ?)", (str(index),))
                    self.discover_default = False
                    self.preferred = index
                if self.camera is None:
                    self.load_setup()
                    self.load_framing()
                    self.load_reference()

    def learning_reference(self, *, preview=False):
        """Identify a saved calibration for this device even while X01 is in standby.

        The live referenceReady flag is deliberately false when no frames are flowing.
        A saved revision still has to pass the geometry check on the next live frame.
        Only preview clients can keep using the old projection during a stable recapture.
        """
        device = self.camera if self.camera is not None else self.preferred
        if not self.reference or self.reference_invalid or (self.pending is not None and not preview):
            return None
        record = self.reference[0]
        if record["geometry"]["cameraId"] != str(device):
            return None
        if self.camera is not None and not (self.ready and self.empty is not None):
            return None
        return record["revision"]

    def enable_learning(self, revision):
        """Apply the X01 preset to a calibrated camera without altering detector training.

        Device paths are startup-only sources. Keep them running rather than silently
        replacing them with a numbered webcam. Existing review decisions are retained.
        """
        with self.power_lock:
            with self.lock:
                if not self.enabled or not self.learning:
                    raise RuntimeError("Enable Vision 3 and check the local learning worker.")
                if not revision or revision != self.learning_reference():
                    raise RuntimeError("Camera or calibration changed. Check Camera setup and retry.")
                if self.learning.base != self.model:
                    raise RuntimeError("Restart Vision 3 to load the current detector for learning.")
                device = self.camera if self.camera is not None else self.preferred
            if isinstance(device, int) and self.mode != "auto":
                self.change_camera("auto", device)
            self.learning.configure({"collection": True, "training": True, "review": False})

    def load_setup(self):
        """Load capture requests for this source only. Readbacks belong to one open stream."""
        device = self.camera if self.camera is not None else self.preferred
        row = self.db.execute("SELECT value FROM settings WHERE key=?", (f"hardware:{device}",)).fetchone()
        self.setup = json.loads(row[0]) if row else {"size": "", "controls": {}}
        self.readback = {}
        self.rejected = []

    def configure(self, camera_id, size, controls):
        """Restart the active camera with validated overrides while retaining its power policy."""
        if size not in ("", *SIZES) or not isinstance(controls, dict):
            raise ValueError("Invalid resolution or controls.")
        for name, value in controls.items():
            if name not in CONTROLS or type(value) not in (int, float) or not -65535 <= value <= 65535:
                raise ValueError("Invalid camera control or value.")
        setup = {"size": size, "controls": controls}
        with self.power_lock:
            if not self.enabled or self.camera is None or str(self.camera) != camera_id:
                raise RuntimeError("Camera changed. Start the intended camera and retry.")
            if setup != self.setup:
                self._switch(self.camera, setup)

    def _switch(self, target, setup=None):
        """Release before reopening and discard stale geometry, previews and learning frames."""
        self.camera_stop.set()
        if self.thread:
            self.thread.join(timeout=8)
            if self.thread.is_alive():
                raise RuntimeError("Camera is still releasing. Retry shortly.")
        with self.frame_lock, self.lock:
            self.thread = None
            self.camera = target
            self.load_reference()
            if setup is not None:
                # A changed field of view or exposure invalidates the empty-board comparison.
                with self.db:
                    self.db.execute("INSERT OR REPLACE INTO settings VALUES (?,?)",
                                    (f"hardware:{target}", json.dumps(setup)))
                    self.invalidate_reference()
            self.load_setup()
            self.ready = False
            self.previous = self.capture_board = None
            self.reset_tracking()
            self.load_framing()
            if self.learning:
                self.learning.disconnect()
        if target is not None:
            self.camera_stop.clear()
            self.thread = threading.Thread(target=self.run, daemon=True)
            self.thread.start()

    def game_camera(self, start):
        """Gameplay may only acquire and release a camera in automatic mode."""
        with self.power_lock:
            if self.enabled and self.mode == "auto" and start != (self.camera is not None):
                if start and self.discover_default:
                    self.preferred = self.devices()["preferred"]
                self._switch(self.preferred if start else None)

    def apply_setup(self, camera):
        """Request capture properties on the reader thread and report driver refusals and rounding."""
        size = self.resolution
        if self.setup["size"]:
            size = tuple(map(int, self.setup["size"].split("x")))
        if not size and (isinstance(self.camera, int) or str(self.camera).startswith("/dev/video")):
            size = (1920, 1080)
        if size:
            camera.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
            camera.set(cv2.CAP_PROP_FRAME_WIDTH, size[0])
            camera.set(cv2.CAP_PROP_FRAME_HEIGHT, size[1])
        values, rejected = {}, []
        for name, prop in CONTROLS.items():
            requested = self.setup["controls"].get(name)
            try:
                accepted = requested is None or camera.set(prop, requested)
                actual = camera.get(prop)
                if math.isfinite(actual):
                    values[name] = round(actual, 4)
                if requested is not None and (not accepted or not math.isclose(actual, requested, abs_tol=.0001)):
                    rejected.append(name)
            except cv2.error:
                if requested is not None:
                    rejected.append(name)
        with self.lock:
            self.readback, self.rejected = values, rejected

    def comparison_views(self, revision):
        """Render both sides from one immutable snapshot without holding the detector lock."""
        with self.lock:
            current = self.live_frame
            correction = self.rectification
            if (not current or not revision or revision != self.learning_reference(preview=True) or not correction
                    or self.geometry(current[1]) != self.reference[0]["geometry"]):
                return None
        views = {}
        for key, region in (("original", correction["crop"]), ("corrected", correction)):
            view = self.framed(current[1], region)[0]
            scale = min(1, 640 / max(view.shape[:2]))
            if scale < 1:
                view = cv2.resize(view, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
            views[key] = jpeg(view, 88)
        return views

    def preview_jpeg(self, after, revision=None):
        """Return (sequence, JPEG) for the latest unseen frame, or None when idle or unchanged."""
        with self.preview_lock:
            current = self.live_frame
            if current is None or str(current[0]) == after:
                return None
            # Setup and Live throw request the same revision when displaying a corrected board.
            correction = None
            if revision:
                with self.lock:
                    if (not self.perspective or not self.rectification or revision != self.learning_reference(preview=True)
                            or self.geometry(current[1]) != self.reference[0]["geometry"]):
                        return None
                    correction = self.rectification
            key = current[0], revision
            if self.live_cache is None or self.live_cache[0] != key:
                view = self.framed(current[1], correction)[0]
                self.live_cache = key, jpeg(view, quality=85)
            return current[0], self.live_cache[1]

    def analyze_frame(self, frame, timestamp):
        """Keep detection, full-quality capture and learning on the same timestamped frame."""
        encoded = jpeg(frame)
        with self.frame_lock:
            result = self.detect(frame)
            with self.lock:
                self.ready = True
                result = self.process(frame, encoded, result, timestamp)
            if self.learning:
                self.learning.observe(encoded, result, timestamp, time.time() - timestamp)

    def run(self):
        """Drain the device continuously, allowing at most one inference in flight per camera."""
        while not self.camera_stop.is_set():
            source = self.capture_source()
            if source is None:
                self.camera_stop.wait(1)
                continue
            camera = cv2.VideoCapture(source)
            try:
                self.apply_setup(camera)
                physical = isinstance(self.camera, int) or str(self.camera).startswith("/dev/video")
                # Join the detector before switching cameras. Never queue a backlog
                # of old frames, and keep file playback sequential for replay tests.
                with ThreadPoolExecutor(max_workers=1, thread_name_prefix="vision3-detect") as detector:
                    pending = None
                    while not self.camera_stop.is_set():
                        ok, frame = camera.read()
                        if not ok:
                            break
                        timestamp = time.time()
                        self.live_sequence += 1
                        self.live_frame = self.live_sequence, frame
                        if not physical:
                            self.analyze_frame(frame, timestamp)
                        elif pending is None or pending.done():
                            if pending is not None:
                                pending.result()
                            pending = detector.submit(self.analyze_frame, frame, timestamp)
                    if pending is not None:
                        pending.result()
            except Exception:
                logging.exception("Camera processing failed")
            finally:
                self.live_frame = None
                with self.preview_lock:
                    self.live_cache = None
                camera.release()
                if self.learning:
                    self.learning.disconnect()
                with self.lock:
                    self.ready = False
                    self.previous = None
                    self.stable = 0
                    self.armed = False
                    if self.pending is not None:
                        self.pending = None
                        self.latest["message"] = "The camera disconnected during reference capture."
            self.camera_stop.wait(2)

    def reset_tracking(self):
        """Discard transient camera comparisons without losing saved reference images."""
        self.empty = self.last = self.previous = None
        self.last_image = self.last_timestamp = None
        self.armed = False
        self.stable = 0
        self.pending = None
        self.darts.clear()
        self.latest = {}
        self.images = {}
        self.noise_frames.clear()
        self.debug_frame = self.debug_context = None
        self.preview = None
        self.frame_size = None
        self.state = "Waiting for board to settle" if self.reference else "Reference needed"

    def reference_gray(self, correction):
        """Restore the exact corrected baseline, or project a legacy full-size reference once."""
        metadata, raw = self.reference
        if correction:
            row = self.db.execute("""SELECT image FROM corrected_reference
                WHERE camera=? AND revision=?""", (str(self.camera), metadata["revision"])).fetchone()
            if row:
                return self.gray(cv2.imdecode(np.frombuffer(row[0], np.uint8), cv2.IMREAD_COLOR))
        source = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        return self.gray(self.framed(source, correction)[0])

    def load_reference(self):
        """Load the selected device's original empty JPEG, including legacy single-row archives."""
        device = str(self.camera if self.camera is not None else self.preferred)
        row = self.db.execute("""SELECT metadata,image FROM reference
            WHERE json_extract(metadata,'$.geometry.cameraId')=?""", (device,)).fetchone()
        self.reference = (json.loads(row[0]), row[1]) if row else None
        self.reference_invalid = bool(row and self.reference[0].get("invalid"))
        saved = self.db.execute("SELECT value FROM settings WHERE key=?", ("perspective:" + device,)).fetchone()
        self.perspective = bool(saved and json.loads(saved[0]))
        self.rectification = self.build_rectification()

    def invalidate_reference(self):
        """Invalidate only this calibration, leaving other camera positions intact."""
        self.db.execute("""UPDATE reference SET metadata=json_set(metadata,'$.invalid',1)
            WHERE json_extract(metadata,'$.geometry.cameraId')=?""", (str(self.camera),))
        self.reference_invalid = True
        self.rectification = None

    def build_rectification(self):
        """Map full-frame normalized landmarks to a square with the double ring at 75% width.

        Reject folded, singular or clipped scoring regions. Store the normalized matrix
        alongside each visit so a future calibration never changes its archived view.
        """
        if not self.reference or self.reference_invalid:
            return None
        record = self.reference[0]
        geometry = record["geometry"]
        anchors = np.asarray(record["board"]["anchors"], dtype=np.float32)
        matrix = compute_homography(anchors, canonical_cal_points_norm())
        if matrix is None or not cv2.isContourConvex(anchors[[0, 3, 1, 2]]):
            return None
        inverse = np.linalg.inv(matrix)
        corners = np.array([[0, 0], [1, 0], [1, 1], [0, 1]])
        depth = corners @ inverse[2, :2] + inverse[2, 2]
        if depth.min() <= 0 <= depth.max():
            return None
        width, height = geometry["resolution"]
        crop = geometry["crop"]
        crop = crop if isinstance(crop, list) else None
        left, top, w, h = self.bounds(width, height, crop)
        angles = np.linspace(0, 2 * np.pi, 96, endpoint=False)
        ring = .5 + .375 * np.column_stack((np.cos(angles), np.sin(angles)))
        pixels = warp_points(ring, inverse) * [width, height] - [left, top]
        if (not np.isfinite(pixels).all() or np.any(pixels < -1) or
                np.any(pixels > np.array([w, h]) + 1)):
            return None
        return dict(matrix=matrix.tolist(), side=min(w, h, 1080), crop=crop)

    def set_perspective(self, camera, revision, enabled):
        """Commit a per-device preference between frames and reset only transient comparisons."""
        if type(enabled) is not bool:
            raise ValueError("Choose whether to use perspective correction.")
        if (self.camera is None or camera != str(self.camera) or not self.ready or self.pending is not None
                or revision != self.learning_reference() or (enabled and not (revision and self.rectification))):
            raise ValueError("Camera or calibration changed. Check the empty board and try again.")
        if enabled == self.perspective:
            return
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO settings VALUES (?,?)",
                            ("perspective:" + camera, json.dumps(enabled)))
        self.perspective = enabled
        self.reset_tracking()
        self.ready = False
        if self.learning:
            self.learning.disconnect()

    @staticmethod
    def bounds(width, height, region):
        """Return source pixel bounds for legacy square crops or centered digital zoom."""
        if region is None:
            return 0, 0, width, height
        if len(region) == 3:
            from src.live import square_crop

            x, y, scale = region
            return square_crop(width, height, x * width, y * height, scale * min(width, height))
        w, h = max(1, round(width * region[2])), max(1, round(height * region[3]))
        return (width - w) // 2, (height - h) // 2, w, h

    @staticmethod
    def framed(frame, region):
        """Render the saved detector view. Rectified points require inverse projection, not offsets."""
        height, width = frame.shape[:2]
        warp = isinstance(region, dict)
        left, top, w, h = Vision.bounds(width, height, region["crop"] if warp else region)
        source = frame[top:top + h, left:left + w]
        if not warp:
            return source, left, top
        side = region["side"]
        normalized = np.array([[1 / width, 0, left / width], [0, 1 / height, top / height], [0, 0, 1]])
        transform = np.diag([side, side, 1]) @ region["matrix"] @ normalized
        return cv2.warpPerspective(source, transform, (side, side)), 0, 0


    def detect(self, frame):
        """Detect within the saved view, then project landmarks and tips into full-frame coordinates."""
        correction = self.rectification if (self.perspective and self.rectification and
            self.reference[0]["geometry"] == self.geometry(frame)) else None
        view, left, top = self.framed(frame, correction or self.region)
        result = self.detector.detect(view, manual=True)
        if correction:
            inverse = np.linalg.inv(correction["matrix"])
            result["_correction"] = correction
            result["_comparison"] = self.gray(view)
            if result["board"]:
                for name in ("anchors", "ring"):
                    result["board"][name] = warp_points(np.asarray(result["board"][name]), inverse).tolist()
            for dart in result["darts"]:
                tip = warp_points(np.array([[dart["x"], dart["y"]]]), inverse)[0]
                dart["x"], dart["y"] = tip.tolist()
            return result
        if self.region is None:
            return result
        height, width = frame.shape[:2]
        h, w = view.shape[:2]

        def project(point):
            """Map a normalized detector point back onto the full camera image."""
            return [(left + point[0] * w) / width, (top + point[1] * h) / height]

        if result["board"]:
            for name in ("anchors", "ring"):
                result["board"][name] = [project(point) for point in result["board"][name]]
        for dart in result["darts"]:
            dart["x"], dart["y"] = project((dart["x"], dart["y"]))
        return result

    def geometry(self, frame):
        """Identify raw reference compatibility independently of reversible perspective correction."""
        return {"cameraId": str(self.camera), "resolution": list(frame.shape[1::-1]),
                "rotation": 0, "crop": list(self.region) if self.region else "full camera frame",
                "preprocessing": "jpeg-bgr-gray256-blur5-v1",
                "modelInputSize": getattr(self.detector, "size", None)}

    @staticmethod
    def gray(frame):
        """Reduce a BGR camera frame to the shared, denoised 256 × 256 comparison space."""
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        return cv2.GaussianBlur(cv2.resize(gray, (256, 256)), (5, 5), 0)

    @staticmethod
    def difference(a, b, threshold=18, kernel=3):
        """Return a 0/1 mask. Threshold is in gray levels and kernel is an odd pixel width."""
        mask = (cv2.absdiff(a, b) > threshold).astype(np.uint8)
        return cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((kernel, kernel), np.uint8))

    def debug_device(self):
        """Use the same per-camera key during standby and active capture."""
        return str(self.camera if self.camera is not None else self.preferred)

    def filter_context(self):
        """Bind automatic noise suppression to this reference and projection only."""
        return [self.learning_reference(), bool(getattr(self, "comparison_view", None))] if self.empty is not None else None

    def save_filters(self, payload):
        """Persist preview controls. Only measured filters can affect small live changes."""
        if payload.get("cameraId") != self.debug_device():
            raise ValueError("Camera changed. Refresh Camera debug.")
        settings = self.filters.copy()
        if payload.get("auto") is True:
            if (not self.ready or self.pending is not None or self.darts or self.empty is None
                    or self.reference_invalid or not self.filter_context()[0]
                    or payload.get("context") != self.filter_context() or len(self.noise_frames) < 8):
                raise ValueError("Clear the board and wait for eight stable frames with a saved reference.")
            area = self.debug_context[1]
            threshold, kernel = self.measure_noise(self.noise_frames, self.empty, area)
            settings.update(threshold=threshold, kernel=kernel, baseline="empty",
                            measured=[threshold, kernel], context=self.filter_context())
        elif payload.get("reset") is True:
            settings = dict(threshold=18, kernel=3, baseline="empty", highlight=True)
        else:
            threshold, kernel = payload.get("threshold"), payload.get("kernel")
            if (type(threshold) is not int or not 1 <= threshold <= 100
                    or type(kernel) is not int or kernel not in (1, 3, 5, 7)
                    or payload.get("baseline") not in ("active", "empty")
                    or type(payload.get("highlight")) is not bool):
                raise ValueError("Invalid mask controls.")
            settings.update(threshold=threshold, kernel=kernel, baseline=payload["baseline"],
                            highlight=payload["highlight"])
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO settings VALUES (?,?)",
                            ("debug:" + self.debug_device(), json.dumps(settings)))
        self.filters = settings
        return settings

    @staticmethod
    def measure_noise(frames, baseline, area):
        """Find the least aggressive bounded opening that clears all eight stable masks.

        Reject coherent changes instead of learning a stationary dart or a shifted board.
        A grayscale opening followed by thresholding equals opening each binary mask.
        """
        if area is None or not area.any() or len(frames) < 8:
            raise ValueError("Wait for a stable, calibrated board.")
        peaks = {3: 18, 5: 18}
        for frame in frames:
            delta = cv2.absdiff(frame, baseline)
            if not Vision.specks(Vision.difference(frame, baseline) & area):
                raise ValueError("Large change detected. Remove darts or recapture the empty board in Camera setup.")
            for size in peaks:
                opened = cv2.morphologyEx(delta, cv2.MORPH_OPEN, np.ones((size, size), np.uint8))
                peaks[size] = max(peaks[size], int(opened[area != 0].max()) + 2)
        choices = [(value, size) for size, value in peaks.items() if value <= 36]
        if not choices:
            raise ValueError("Too much variation. Check lighting and capture a fresh empty board.")
        return min(choices, key=lambda pair: pair[0] + 3 * (pair[1] - 3))

    @staticmethod
    def specks(mask):
        """Limit live suppression to sparse islands smaller than a plausible dart silhouette."""
        if np.count_nonzero(mask) >= 100:
            return False
        return all(size < 40 for size in cv2.connectedComponentsWithStats(mask)[2][1:, 4])

    def live_mask(self, raw, gray, baseline, area):
        """Suppress calibrated specks only. Never erase a coherent change with preview sliders."""
        if (raw.any() and self.filters.get("measured") and self.filters.get("context") == self.filter_context()
                and self.specks(raw)):
            return self.difference(gray, baseline, *self.filters["measured"]) & area
        return raw

    def load_framing(self):
        """Restore legacy square crops and the independent viewport zoom for this host camera."""
        device = self.camera if self.camera is not None else self.preferred
        saved = self.db.execute("SELECT value FROM settings WHERE key=?", ("debug:" + str(device),)).fetchone()
        self.filters = json.loads(saved[0]) if saved else dict(threshold=18, kernel=3, baseline="empty", highlight=True)
        # Retain grayscale frames only, bounded to 512 KiB per active camera.
        self.noise_frames = deque(maxlen=8)
        self.noise_context = None
        row = self.db.execute("SELECT value FROM settings WHERE key=?", (f"crop:{device}",)).fetchone()
        self.manual_region = json.loads(row[0]) if row else self.default_region
        zoom = self.db.execute("SELECT value FROM settings WHERE key=?", (f"zoom:{device}",)).fetchone()
        self.zoom = float(zoom[0]) if zoom else 1
        # An explicit square takes precedence over the centered digital zoom, as in cameraView().
        self.region = self.manual_region or ([0.5, 0.5, 1 / self.zoom, 1 / self.zoom] if self.zoom > 1 else None)

    def set_region(self, region, zoom=1):
        """Save normalized center/side and preview magnification together under the frame lock."""
        previous = self.region
        with self.db:
            self.db.executemany("INSERT OR REPLACE INTO settings VALUES (?, ?)", [
                (f"crop:{self.camera}", json.dumps(region)), (f"zoom:{self.camera}", str(zoom))
            ])
            self.load_framing()
            if previous == self.region:
                return
            self.invalidate_reference()
        if self.learning:
            self.learning.disconnect()
        self.previous = self.capture_board = None
        self.reset_tracking()

    def capture(self, anchors=None):
        """Refresh a corrected baseline without recalibrating against the warped board.

        New landmarks must be entered in camera space with correction off.
        """
        if not self.ready:
            raise ValueError("The configured camera is unavailable.")
        if self.pending is not None:
            raise ValueError("An empty-board capture is already in progress.")
        self.capture_board = self.capture_projection = None
        if self.perspective and self.rectification:
            if anchors is not None:
                raise ValueError("Turn off correction before setting new landmarks.")
            if not self.learning_reference():
                raise ValueError("Wait for the corrected preview before capturing.")
            self.capture_board = self.reference[0]["board"]
            self.capture_projection = self.rectification
        if anchors is not None:
            if not isinstance(anchors, list) or len(anchors) != 4:
                raise ValueError("Provide four calibration landmarks.")
            from src.capture import point

            anchors = np.asarray([point(anchor) for anchor in anchors], dtype=np.float32)
            transform = compute_homography(anchors)
            outline = anchors[[0, 3, 1, 2]]
            if transform is None or not cv2.isContourConvex(outline) or cv2.contourArea(outline) < .02:
                raise ValueError("The four landmarks do not define a usable board.")
            angles = np.linspace(0, 2 * np.pi, 48, endpoint=False)
            circle = R_DOUBLE_OUTER * np.column_stack((np.cos(angles), np.sin(angles)))
            ring = warp_points(circle, np.linalg.inv(transform))
            if not np.all(np.isfinite(ring)) or np.any(ring < 0) or np.any(ring > 1):
                raise ValueError("Fit the full double ring inside the frame.")
            self.capture_board = {"anchors": anchors.tolist(), "ring": ring.tolist(), "manual": True}
        self.pending = time.monotonic() + 10
        self.stable = 0
        self.latest["message"] = ""

    def set_collection(self, enabled):
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO settings VALUES ('collection', ?)",
                            (json.dumps(enabled),))

    def collecting(self):
        row = self.db.execute("SELECT value FROM settings WHERE key='collection'").fetchone()
        return bool(row and json.loads(row[0]))

    def apply_context(self, payload):
        kind = payload["type"]
        if kind == "game_started":
            self.game, self.turn = payload["gameId"], None
        elif kind == "turn_started":
            self.turn = payload["turnId"]
        elif kind == "turn_ended":
            self.turn = None
        elif kind == "game_ended":
            self.game = self.turn = None

    def submit_context(self, payload):
        kind = payload.get("type")
        lifecycle = ("game_started", "game_ended", "turn_started", "turn_ended")
        if kind not in (*lifecycle, "score", "undo"):
            raise ValueError("Invalid event type.")
        allowed = {"eventId", "gameId", "type"}
        if kind not in ("game_started", "game_ended"):
            allowed.add("turnId")
        for field in allowed - {"type"}:
            value = payload.get(field)
            if not isinstance(value, str) or not value.strip() or len(value) > 128:
                raise ValueError(f"Invalid {field}.")
        if kind in ("score", "undo"):
            allowed.add("throwOrder")
            if type(payload.get("throwOrder")) is not int or not 1 <= payload["throwOrder"] <= 3:
                raise ValueError("throwOrder must be 1, 2, or 3.")
        if kind == "score":
            allowed.add("segment")
            if payload.get("segment") not in ("miss", "bounce-out"):
                segment_score(payload.get("segment"))
        if payload.keys() != allowed:
            raise ValueError("Unexpected event fields.")
        encoded = json.dumps(payload, sort_keys=True)
        existing = self.db.execute(
            "SELECT payload FROM context WHERE id = ?", (payload["eventId"],)
        ).fetchone()
        if existing:
            if existing[0] != encoded:
                raise FileExistsError("Event ID was already used with a different payload.")
            return {"eventId": payload["eventId"], "duplicate": True}
        if kind == "game_started" and self.game is not None:
            raise ValueError("End the current game before starting another.")
        if kind in ("game_ended", "turn_started", "turn_ended") and self.game != payload["gameId"]:
            raise ValueError("Event does not match the current game.")
        if kind == "turn_started" and self.turn is not None:
            raise ValueError("End the current turn before starting another.")
        if kind == "turn_ended" and self.turn != payload["turnId"]:
            raise ValueError("Event does not match the current turn.")
        with self.db:
            self.db.execute("INSERT INTO context VALUES (?, ?)", (payload["eventId"], encoded))
            if kind in ("score", "undo", "turn_ended"):
                self.match_turn(payload["gameId"], payload["turnId"])
        self.apply_context(payload)
        return {"eventId": payload["eventId"], "duplicate": False}

    def match_turn(self, game, turn):
        events = self.db.execute("""
            SELECT payload FROM context
            WHERE json_extract(payload, '$.gameId')=? AND json_extract(payload, '$.turnId')=?
            ORDER BY rowid
        """, (game, turn))
        scores = {}
        closed = False
        for (encoded,) in events:
            event = json.loads(encoded)
            if event["type"] == "score":
                scores[event["throwOrder"]] = event["segment"]
            elif event["type"] == "undo":
                scores.pop(event["throwOrder"], None)
            elif event["type"] == "turn_ended":
                closed = True
        existing = self.db.execute("""
            SELECT observation, metadata FROM confirmed_labels WHERE game=? AND turn=?
        """, (game, turn)).fetchone()
        replacement = None
        if scores and (closed or len(scores) == 3) and sorted(scores) == list(range(1, len(scores) + 1)):
            physical = [(order, segment) for order, segment in sorted(scores.items())
                        if segment not in ("miss", "bounce-out")]
            throws = self.db.execute("""
                SELECT t.observation, t.metadata, o.payload FROM throws t
                JOIN observations o ON o.id=t.observation
                WHERE json_extract(t.metadata, '$.gameId')=? AND json_extract(t.metadata, '$.turnId')=?
                ORDER BY t.observation
            """, (game, turn)).fetchall()
            if physical and len(physical) == len(throws) and physical[0][0] == 1:
                matched = []
                for index, ((order, segment), (observation, metadata, recorded)) in enumerate(
                        zip(physical, throws), 1):
                    sample = json.loads(metadata)
                    tip = json.loads(recorded)["tip"]
                    projected = tip["label"]
                    if projected.isdecimal() and projected != "0":
                        projected = f"S{projected}"
                    if sample["throwOrder"] != index or projected != segment:
                        break
                    matched.append((observation, sample, tip))
                if len(matched) == len(throws):
                    observation, sample, tip = matched[0]
                    if "anchors" in sample:
                        sample.update(labelSource="confirmed individual score",
                                      xy=[*sample["anchors"], [tip["x"], tip["y"]]],
                                      segment=physical[0][1])
                        replacement = observation, json.dumps(sample, sort_keys=True)
        if existing == replacement:
            return
        with self.db:
            self.db.execute("DELETE FROM confirmed_labels WHERE game=? AND turn=?", (game, turn))
            if replacement:
                self.db.execute("INSERT INTO confirmed_labels VALUES (?, ?, ?, ?)",
                                (replacement[0], game, turn, replacement[1]))
            if existing and self.db.execute("""
                    SELECT 1 FROM sqlite_master WHERE name='training_job_labels'
                    """).fetchone():
                self.db.execute("""
                    UPDATE training_jobs SET phase='Evidence invalidated', updated=?,
                    detail='A confirmed score used by this run was corrected or undone.'
                    WHERE id IN (SELECT job FROM training_job_labels WHERE observation=?)
                """, (time.time(), existing[0]))

    def split(self):
        return "held-out" if int(self.session[:8], 16) % 5 == 0 else "training"

    def emit(self, event_type, timestamp, **fields):
        payload = {"type": event_type, "captureTimestamp": timestamp,
                   "cameraId": str(self.camera), "modelVersion": self.model,
                   "gameId": self.game, "turnId": self.turn, **fields}
        with self.db:
            return self.db.execute(
                "INSERT INTO observations(payload) VALUES (?)", (json.dumps(payload),)
            ).lastrowid

    def events(self, cursor):
        rows = self.db.execute(
            "SELECT id, payload FROM observations WHERE id > ? ORDER BY id LIMIT 200", (cursor,)
        ).fetchall()
        return {"events": [{"id": number, **json.loads(data)} for number, data in rows],
                "cursor": rows[-1][0] if rows else cursor}

    def skip(self, reason):
        with self.db:
            self.db.execute("""
                INSERT INTO skips VALUES (?, 1)
                ON CONFLICT(reason) DO UPDATE SET count = count + 1
            """, (reason,))

    def collect(self, gray, encoded, darts, timestamp, geometry):
        metadata, _ = self.reference
        fingerprint = cv2.resize(gray, (16, 16)).astype(int).ravel()
        rows = self.db.execute(
            "SELECT metadata FROM samples WHERE json_extract(metadata, '$.geometry.cameraId') = ?",
            (geometry["cameraId"],),
        )
        for (row,) in rows:
            if np.mean(np.abs(fingerprint - json.loads(row)["fingerprint"])) < 3:
                self.skip("Near duplicate")
                return
        record = {"referenceRevision": metadata["revision"], "session": self.session,
                  "split": self.split(), "modelVersion": self.model, "labelSource": "stable empty reference",
                  "geometry": geometry, "xy": metadata["board"]["anchors"],
                  "dartTips": [], "phantoms": darts, "captureTimestamp": timestamp,
                  "inferenceThreshold": getattr(self.detector, "threshold", None),
                  "fingerprint": fingerprint.tolist()}
        with self.db:
            self.db.execute("INSERT INTO samples VALUES (?, ?, ?)",
                            (uuid.uuid4().hex, json.dumps(record), encoded))

    def status(self):
        """Report fresh landmark detection separately from the usable shared board geometry."""
        return {"boardSource": self.latest.get("boardSource", "none") if self.ready else "none",
                "landmarksDetected": bool(self.ready and self.latest.get("landmarksDetected")),
                "resolution": self.frame_size if self.ready else None,
                "cameraSetup": {**self.setup, "sizes": SIZES, "values": self.readback,
                                "names": list(CONTROLS), "rejected": self.rejected},
                "cameraMode": self.mode, "preferredCamera": self.preferred,
                "cameraReady": self.ready, "cameraId": str(self.camera) if self.camera is not None else None,
                "learningReference": self.learning_reference(),
                "perspective": self.perspective,
                "previewReference": self.learning_reference(preview=True),
                "perspectiveAvailable": bool(self.rectification and self.learning_reference(preview=True)),
                "correctedSize": self.rectification["side"] if self.rectification else None,
                "startupPath": self.mode == "configured" and isinstance(self.camera, str),
                "referenceReady": self.empty is not None, "calibrationReady": self.empty is not None,
                "cameraConfigured": self.camera is not None, "visionAvailable": self.ready and self.empty is not None, "state": self.state,
                "capturePending": self.pending is not None, "modelVersion": self.model,
                "collection": self.collecting(), "skips": dict(self.db.execute("SELECT reason, count FROM skips")),
                "confirmedPositives": dict(self.db.execute(
                    "SELECT json_extract(metadata, '$.split'), count(*) FROM confirmed_labels GROUP BY 1")),
                "samples": dict(self.db.execute(
                    "SELECT json_extract(metadata, '$.split'), count(*) FROM samples GROUP BY 1"))}

    def previous_candidates(self, darts):
        pairs = sorted((np.hypot(dart["x"] - old["x"], dart["y"] - old["y"]), index, prior)
                       for index, dart in enumerate(darts) for prior, old in enumerate(self.darts))
        used = set()
        matched = set()
        for distance, index, prior in pairs:
            if distance < 0.035 and index not in matched and prior not in used:
                matched.add(index)
                used.add(prior)
        return matched

    def process(self, frame, encoded, result, timestamp):
        """Verify one frame and return the shared board projection for gameplay learning.

        Only the current detector response supplies heatmaps and tips. A compatible empty
        reference may supply geometry when an angled view obscures individual landmarks.
        """
        correction = result.get("_correction")
        # Never compare a rectified mask with a raw one, including during recapture.
        if correction != getattr(self, "comparison_view", None):
            self.previous = self.last = self.empty = None
            self.stable = 0
            self.darts.clear()
            self.armed = False
            self.comparison_view = correction
        gray = result.pop("_comparison") if correction else self.gray(frame)
        geometry = self.geometry(frame)
        if self.previous is not None and np.mean(self.difference(gray, self.previous)) < 0.001:
            self.stable += 1
        else:
            self.stable = 0
        self.previous = gray
        message = ""
        if self.pending is not None:
            if time.monotonic() > self.pending:
                self.pending = None
                message = "Capture timed out. Check calibration and wait for the board to settle."
            elif self.capture_projection != correction:
                self.pending = None
                message = "Camera geometry changed. Recalibrate before capturing."
            elif self.stable >= 2 and (self.capture_board or result["board"]):
                metadata = {"geometry": geometry, "board": self.capture_board or result["board"],
                            "revision": uuid.uuid4().hex, "captureTimestamp": timestamp}
                # Keep the source for camera-space labels and future edits. A lossless
                # corrected copy restores the exact detector pixels after a restart.
                corrected = None
                if correction:
                    view = self.framed(frame, correction)[0]
                    corrected = cv2.imencode(".png", view, [cv2.IMWRITE_PNG_COMPRESSION, 1])[1].tobytes()
                with self.db:
                    self.db.execute("DELETE FROM corrected_reference WHERE camera=?", (str(self.camera),))
                    if corrected is not None:
                        self.db.execute("INSERT INTO corrected_reference VALUES (?,?,?)",
                                        (str(self.camera), metadata["revision"], corrected))
                    self.db.execute("DELETE FROM reference WHERE json_extract(metadata,'$.geometry.cameraId')=?",
                                    (str(self.camera),))
                    self.db.execute("INSERT INTO reference(metadata,image) VALUES (?,?)",
                                    (json.dumps(metadata), encoded))
                self.reference = metadata, encoded
                self.reference_invalid = False
                self.rectification = self.build_rectification()
                self.empty = self.last = gray
                self.last_image = encoded
                self.last_timestamp = timestamp
                self.darts.clear()
                self.pending = None
                message = "Corrected empty board saved." if correction else "Empty-board reference captured."
        elif self.latest.get("message"):
            message = self.latest["message"]

        state = "Reference needed"
        comparison = None
        area = comparison_gray = None
        mask = np.zeros_like(gray)
        accepted = None
        comparison_image = None
        darts = [dict(dart) for dart in result["darts"]]
        for dart in darts:
            dart.update(accepted=False, reason="No verified new change")
        if self.reference and not self.reference_invalid:
            reference_geometry = self.reference[0]["geometry"]
            compatible = reference_geometry == geometry
            if compatible and self.stable >= 2 and result["board"] and not self.reference[0]["board"].get("manual"):
                shift = np.asarray(result["board"]["anchors"]) - self.reference[0]["board"]["anchors"]
                compatible = np.median(np.linalg.norm(shift, axis=1)) <= 0.045
            if not compatible:
                with self.db:
                    self.invalidate_reference()
        if self.reference and not self.reference_invalid and self.reference[0]["geometry"] == geometry:
            metadata, reference_image = self.reference
            if self.empty is None:
                self.last_image = reference_image
                self.last_timestamp = metadata.get("captureTimestamp")
                self.empty = self.last = self.reference_gray(correction)
            board = metadata["board"]
            area = np.zeros_like(gray)
            ring = np.asarray(board["ring"])
            if correction:
                ring = warp_points(ring, np.asarray(correction["matrix"]))
            cv2.fillPoly(area, [np.rint(ring * 255).astype(np.int32)], 1)
            identity = self.filter_context()
            if self.stable < 2 or self.pending is not None or identity != self.noise_context:
                self.noise_frames.clear()
                self.noise_context = identity
            if self.stable >= 2 and self.pending is None:
                self.noise_frames.append(gray)
            raw_empty = self.difference(gray, self.empty) & area
            empty_mask = self.live_mask(raw_empty, gray, self.empty, area)
            mask = empty_mask if self.last is self.empty else self.live_mask(
                self.difference(gray, self.last) & area, gray, self.last, area)
            comparison = "Last accepted stable board" if self.darts else "Empty board"
            comparison_gray = self.last
            comparison_image = self.last_image
            changed = np.count_nonzero(mask) / np.count_nonzero(area)
            transform = compute_homography(np.asarray(board["anchors"]))
            for dart in darts:
                x, y = warp_points(np.array([[dart["x"], dart["y"]]]), transform)[0]
                if np.isfinite([x, y]).all():
                    dart["score"], dart["label"] = score_point_mm(float(x), float(y))
            if self.pending is not None or self.stable < 2:
                state = "Waiting for board to settle"
            elif changed > 0.12 or np.mean(self.difference(gray, self.empty)) > 0.14:
                state = "Inconclusive"
            elif not empty_mask.any():
                state = "Empty board"
                comparison, mask = "Empty board", empty_mask
                comparison_gray = self.empty
                comparison_image = reference_image
                self.armed = True
                self.last = self.empty
                self.last_image = encoded
                self.last_timestamp = timestamp
                self.darts.clear()
                for dart in darts:
                    dart["reason"] = "Rejected on empty board"
                # A suppressed change is never evidence for a negative detector label.
                if darts and not raw_empty.any() and self.collecting():
                    self.collect(gray, encoded, darts, timestamp, geometry)
            elif not self.armed:
                state = "Inconclusive"
            elif not mask.any():
                state = "Occupied and unchanged"
            else:
                state = "New change detected"
                # Require a coherent patch near a tip. Several isolated bright
                # specks should never vote together for a stationary false positive.
                _, regions, stats, _ = cv2.connectedComponentsWithStats(mask)
                coherent = ((stats[:, 4] >= 40)[regions] & (mask != 0)).astype(np.uint8)
                near = cv2.dilate(coherent, np.ones((13, 13), np.uint8))
                ends, endpoint = change_shape(mask)
                candidates = []
                old_candidates = self.previous_candidates(darts)
                for index, dart in enumerate(darts):
                    point = np.array([[dart["x"], dart["y"]]])
                    if correction:
                        point = warp_points(point, np.asarray(correction["matrix"]))
                    x, y = np.clip(np.rint(point[0] * 255), 0, 255).astype(int)
                    if index in old_candidates:
                        dart["reason"] = "Already accepted"
                    elif endpoint is not None and np.linalg.norm(point[0] - endpoint) * 256 > 10:
                        dart["reason"] = "Prediction is away from the narrow end of the shaft"
                    elif ends is not None and endpoint is None and np.min(
                            np.linalg.norm(ends - point[0] * 256, axis=1)) > 10:
                        dart["reason"] = "Prediction is in the middle of the shaft"
                    elif not near[y, x] or "label" not in dart:
                        dart["reason"] = "Outside localized change or missing projection"
                    else:
                        candidates.append(dart)
                if len(candidates) == 1 and len(self.darts) < 3:
                    accepted = candidates[0]
                    accepted.update(accepted=True, reason="Matches localized change")
                    self.darts.append(accepted)
                    self.last = gray
                else:
                    state = "Inconclusive"
                    for dart in candidates:
                        dart["reason"] = "Ambiguous change or turn full"
        else:
            self.empty = self.last = None
            self.armed = False
            self.darts.clear()
            if self.pending is not None:
                state = "Waiting for board to settle"

        if darts and state in ("Inconclusive", "Reference needed", "Waiting for board to settle"):
            if self.collecting():
                self.skip(state)
        if state != self.state:
            self.emit("board", timestamp, state=state)
            self.state = state
        if accepted:
            observation = self.emit("dart", timestamp, tip=accepted,
                                    coordinateSystem="normalized camera frame",
                                    throwOrder=len(self.darts))
            if self.collecting():
                record = {"session": self.session, "referenceRevision": self.reference[0]["revision"],
                          "geometry": geometry, "modelVersion": self.model,
                          "captureTimestamp": timestamp, "beforeTimestamp": self.last_timestamp,
                          "gameId": self.game, "turnId": self.turn,
                          "throwOrder": len(self.darts), "labelSource": None,
                          "split": self.split(), "anchors": self.reference[0]["board"]["anchors"]}
                with self.db:
                    self.db.execute("INSERT INTO throws VALUES (?, ?, ?, ?)",
                                    (observation, json.dumps(record), self.last_image, encoded))
                if self.game is not None and self.turn is not None:
                    self.match_turn(self.game, self.turn)
            self.last_image = encoded
            self.last_timestamp = timestamp
        frame_id = uuid.uuid4().hex
        # Hold one snapshot. Only debug clients need two additional full-resolution JPEGs.
        self.debug_frame = (frame, mask, darts)
        # Keep the actual comparison before a newly accepted throw advances self.last.
        self.debug_context = (gray, area, comparison_gray, self.empty, correction or self.region)
        self.images = {"frame": encoded}
        # Preserve the original JPEG for existing JSON preview clients.
        self.preview = encoded
        self.frame_size = list(frame.shape[1::-1])
        if comparison_image is not None:
            self.images["comparison"] = comparison_image
        calibration = self.reference[0]["board"] if self.reference and not self.reference_invalid else None
        shared_board = calibration or result["board"]
        source = "reference" if calibration else "detector" if shared_board else "none"
        self.latest = {"board": shared_board, "boardSource": source, "landmarksDetected": bool(result["board"]),
                       "frameId": frame_id, "captureTimestamp": timestamp, "comparison": comparison,
                       "candidates": darts, "acceptedDarts": self.darts.copy(), "message": message}
        # Never pass accumulated throw history or unprojected tips as current observations.
        return {**result, "board": shared_board, "darts": [d for d in darts if "label" in d],
                "referenceRevision": self.reference[0]["revision"] if calibration else None}

    @staticmethod
    def framed_debug(snapshot, context, threshold, kernel, use_empty):
        """Render a read-only OpenCV experiment on one snapshot outside the scoring lock.

        Recompute the requested comparison in its saved space, then crop raw masks for display.
        """
        frame, _, darts = snapshot
        gray, area, previous, empty, region = context
        view, left, top = Vision.framed(frame, region)
        h, w = view.shape[:2]
        scale = min(1, 900 / max(h, w))
        size = (max(1, round(w * scale)), max(1, round(h * scale)))
        raw = cv2.resize(view, size, interpolation=cv2.INTER_AREA)
        ai = raw.copy()
        for dart in darts:
            x = round((dart["x"] * frame.shape[1] - left) * scale)
            y = round((dart["y"] * frame.shape[0] - top) * scale)
            if isinstance(region, dict):
                tip = warp_points(np.array([[dart["x"], dart["y"]]]), np.asarray(region["matrix"]))[0]
                x, y = map(round, tip * size)
            color = (0, 220, 0) if dart["accepted"] else (0, 160, 255)
            cv2.circle(ai, (x, y), 6, color, 2)
            cv2.putText(ai, dart.get("label", "?"), (x+8, y), cv2.FONT_HERSHEY_SIMPLEX, .5, color, 1)
        images = {"frame": jpeg(raw, 85), "ai": jpeg(ai, 85)}
        baseline = empty if use_empty else previous
        if baseline is None or area is None:
            return images, None
        mask = Vision.difference(gray, baseline, threshold, kernel) & area

        def project(source):
            """Map OpenCV pixels into the displayed crop without a full camera-sized allocation."""
            if isinstance(region, dict):
                return cv2.resize(source, size, interpolation=cv2.INTER_NEAREST)
            transform = np.array([[256 * w / frame.shape[1] / size[0], 0, left * 256 / frame.shape[1]],
                                  [0, 256 * h / frame.shape[0] / size[1], top * 256 / frame.shape[0]]])
            return cv2.warpAffine(source, transform, size, flags=cv2.WARP_INVERSE_MAP | cv2.INTER_NEAREST)

        visible = project(mask) != 0
        overlay = raw.copy()
        overlay[visible] = (0, 180, 255)
        images.update(mask=jpeg(overlay, 85), binary=jpeg(visible.astype(np.uint8) * 255),
                      comparison=jpeg(project(baseline), 85))
        fraction = np.count_nonzero(visible) / max(1, np.count_nonzero(project(area)))
        return images, round(fraction * 100, 3)

    def debug_images(self):
        """Under the vision lock, render overlays once per requested frame for all debug clients."""
        if self.debug_frame is None or "ai" in self.images:
            return dict(self.images)
        frame, mask, darts = self.debug_frame
        overlay = frame.copy()
        # Legacy debug clients display the raw frame, so map corrected changes back to it.
        region = self.debug_context[-1] if self.debug_context else None
        if isinstance(region, dict):
            width, height = frame.shape[1::-1]
            to_mask = np.diag([256, 256, 1]) @ region["matrix"] @ np.diag([1 / width, 1 / height, 1])
            changed_pixels = cv2.warpPerspective(mask, to_mask, (width, height),
                flags=cv2.WARP_INVERSE_MAP | cv2.INTER_NEAREST) != 0
        else:
            changed_pixels = cv2.resize(mask, frame.shape[1::-1], interpolation=cv2.INTER_NEAREST) != 0
        overlay[changed_pixels] = (0, 180, 255)
        ai = frame.copy()
        for dart in darts:
            height, width = ai.shape[:2]
            point = (round(dart["x"] * width), round(dart["y"] * height))
            color = (0, 220, 0) if dart["accepted"] else (0, 160, 255)
            cv2.circle(ai, point, 6, color, 2)
            cv2.putText(ai, f'{dart.get("label", "?")} {dart["confidence"]:.0%}', point,
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 1)
        self.images.update(mask=jpeg(overlay), ai=jpeg(ai))
        return dict(self.images)
