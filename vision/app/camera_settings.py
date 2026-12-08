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

"""Camera settings inventory and reversible V4L2 control previews."""
from __future__ import annotations

import threading
import time
from uuid import uuid4

from .diagnostics import log
from .hardware import parse_controls, parse_modes, set_controls, v4l2
from .identity import connection_key, physical_key


class CameraSettingsManager:
    def __init__(self, cameras, config):
        self.cameras = cameras
        self.config = config
        self._lock = threading.RLock()
        self._previews = {}

    def _device(self, camera_id):
        status = self.cameras.workers[camera_id].status()
        device = self.cameras.find_device(status["device"], self.cameras.devices())
        if not status["connected"] or not device or connection_key(device) != status["capture_attachment"]:
            raise ValueError("Wait for the camera to connect")
        return status, device

    def _controls(self, device):
        if self.cameras.simulation or "capture_index" in device:
            return {}
        return parse_controls(v4l2(device["real_path"], "--list-ctrls-menus"))

    def capabilities(self, camera_id, path=None):
        with self._lock:
            devices = self.cameras.devices()
            device = self.cameras.find_device(path or self.cameras.workers[camera_id].status()["device"], devices)
            if not device or self.cameras.simulation or "capture_index" in device:
                return {"modes": [], "controls": {}, "device": device}
            modes = parse_modes(v4l2(device["real_path"], "--list-formats-ext"))
            return {"modes": modes, "controls": self._controls(device), "device": device}

    def begin(self, camera_id):
        with self._lock:
            if camera_id in self._previews:
                raise ValueError("A camera settings preview is already open")
            status, device = self._device(camera_id)
            controls = self._controls(device)
            token = uuid4().hex
            self._previews[camera_id] = {
                "token": token, "generation": status["connection"], "key": connection_key(device),
                "device": device["real_path"], "original": {name: control["value"] for name, control in controls.items()},
                "changed": set(), "expires": time.monotonic() + 90,
            }
            return {"token": token, "controls": controls}

    def _session(self, camera_id, token):
        preview = self._previews.get(camera_id)
        if not preview or preview["token"] != token:
            raise ValueError("Camera settings preview expired. Open it again.")
        status, device = self._device(camera_id)
        if status["connection"] != preview["generation"] or connection_key(device) != preview["key"]:
            raise ValueError("Camera reconnected during the preview. Reopen its settings.")
        preview["expires"] = time.monotonic() + 90
        return preview

    def preview(self, camera_id, token, values):
        with self._lock:
            preview = self._session(camera_id, token)
            if not preview["original"]:
                if values:
                    raise ValueError("This camera has no adjustable hardware controls")
                return {}
            if values:
                self.cameras.verification.suspend(camera_id, True)
                preview["changed"].update(name for name in values if name in preview["original"])
                set_controls(preview["device"], values)
            return parse_controls(v4l2(preview["device"], "--list-ctrls-menus"))

    def cancel(self, camera_id, token):
        with self._lock:
            preview = self._previews.get(camera_id)
            if not preview or preview["token"] != token:
                return
            try:
                self._session(camera_id, token)
                set_controls(preview["device"], {key: preview["original"][key] for key in preview["changed"]}, restore=True)
            finally:
                self._previews.pop(camera_id, None)
                self.cameras.verification.suspend(camera_id, False)

    def apply(self, camera_id, changes, token=None):
        with self._lock:
            preview = self._session(camera_id, token) if token else None
            if not token and camera_id in self._previews:
                raise ValueError("Close the active settings preview first")
            previous = self.config.camera(camera_id)
            device_changed = "device" in changes and changes["device"] != previous["device"]
            current = self.cameras.workers[camera_id].status()
            requested = changes.get("device", previous["device"])
            devices = self.cameras.devices()
            target = self.cameras.find_device(requested, devices)
            if device_changed and requested not in ("auto", "disabled"):
                if not target:
                    raise ValueError("The selected camera is no longer available")
                for other_slot, worker in self.cameras.workers.items():
                    other = self.cameras.find_device(worker.status()["device"], devices)
                    if other_slot != camera_id and other and physical_key(other) == physical_key(target):
                        raise ValueError(f"This camera is in slot {other_slot}. Release that slot before reassigning it.")
            if not target and requested == "auto":
                target = self.cameras.find_device(current["device"], devices)
            if target and not self.cameras.simulation and "capture_index" not in target:
                mode_keys = ("pixel_format", "width", "height", "fps")
                if device_changed or any(key in changes and changes[key] != previous[key] for key in mode_keys):
                    modes = parse_modes(v4l2(target["real_path"], "--list-formats-ext"))
                    fmt, width, height, fps = (changes.get(key, previous[key]) for key in mode_keys)
                    if modes and not any((item["pixel_format"], item["width"], item["height"]) == (fmt, width, height)
                               and (not item["fps"] or any(abs(fps - rate) < 0.1 for rate in item["fps"])) for item in modes):
                        raise ValueError("Choose a supported pixel format, resolution and frame rate")
                if preview and not device_changed and preview["changed"]:
                    current_controls = self._controls(target)
                    changes["controls"] = {**previous["controls"], **{
                        key: current_controls[key]["value"] for key in preview["changed"] if key in current_controls
                    }}
            if device_changed:
                if requested != "disabled":
                    changes["identity"] = {**previous["identity"], "requires_confirmation": True}
                if preview:
                    self.cancel(camera_id, token)
                changes["controls"] = {}
                changes["exposure"] = None
            if previous["lens"] is None and changes.get("lens") == {
                name: previous["calibration"][name] for name in ("distortion_k1", "distortion_k2", "lens_matrix", "lens_coefficients")
            }:
                changes.pop("lens")
            restart = any(key not in ("display_zoom", "display_pan", "controls") and previous.get(key) != value for key, value in changes.items())
            if restart:
                self.cameras.verification.suspend(camera_id, True)
            try:
                updated = self.config.update_camera(camera_id, changes)
                if restart:
                    self.cameras.reconfigure(camera_id)
                self._previews.pop(camera_id, None)
            finally:
                if restart or preview:
                    self.cameras.verification.suspend(camera_id, camera_id in self._previews)
            log("INFO", "settings", "Camera settings applied", camera_id, restarted=restart)
            return updated

    def expire(self):
        with self._lock:
            for camera_id, preview in list(self._previews.items()):
                if preview["expires"] <= time.monotonic() or self.cameras.workers[camera_id].status()["connection"] != preview["generation"]:
                    try:
                        self.cancel(camera_id, preview["token"])
                    except ValueError as exc:
                        log("WARNING", "settings", str(exc), camera_id)

    def close(self):
        with self._lock:
            for camera_id, preview in list(self._previews.items()):
                try:
                    self.cancel(camera_id, preview["token"])
                except ValueError as exc:
                    log("WARNING", "settings", str(exc), camera_id)

