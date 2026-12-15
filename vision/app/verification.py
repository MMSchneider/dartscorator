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

"""Camera verification lifecycle and atomic calibration reference replacement."""
from __future__ import annotations

import threading
import time
from pathlib import Path
from uuid import uuid4

import cv2
import numpy as np

from .calibration import AlignmentError, alignment_quality
from .diagnostics import log
from .identity import VERSION, connection_key, fingerprint, geometry_signature, matching_devices, physical_key, verify_calibration, view_match


def decode(payload):
    return cv2.imdecode(np.frombuffer(payload, np.uint8), cv2.IMREAD_COLOR) if payload else None


# Reasons that only the user can resolve by confirming the camera from its live preview. The camera is also still
# matched automatically from its saved board view while the board is clear, so both texts say how to wait for that.
AMBIGUOUS_CAMERA_REASON = ("This camera looks identical to another one and its USB port changed, so it cannot be "
                           "recognized automatically. Clear the board to try matching its view, or confirm which camera this is.")
UNKNOWN_CAMERA_REASON = ("This camera does not match the one saved for this slot. Clear the board to try matching its "
                         "view, or confirm which camera this is.")
IDENTIFICATION_REASONS = frozenset({AMBIGUOUS_CAMERA_REASON, UNKNOWN_CAMERA_REASON})


class VerificationManager:
    def __init__(self, cameras, config):
        self.cameras = cameras
        self.config = config
        self.directory = config.path.parent / "references"
        self._lock = threading.RLock()
        self._states = {}
        self._suspended = set()
        self._references = {}

    def reference_path(self, camera_id):
        name = self.config.calibration(camera_id).get("reference")
        if name and Path(name).name == name:
            return self.directory / name
        return None

    def _reference(self, camera_id):
        path = self.reference_path(camera_id)
        cached = self._references.get(camera_id)
        if cached is None or cached[0] != path:
            frame = decode(path.read_bytes()) if path and path.is_file() else None
            cached = self._references[camera_id] = (path, frame)
        return cached[1]

    def reference_image(self, camera_id):
        with self._lock:
            return self._reference(camera_id)

    def _physical_identity(self, camera_id, status, device, devices, settings):
        signature = fingerprint(device)
        profile = settings["identity"]
        if profile.get("requires_confirmation"):
            if self.cameras._visual_assignments.get(camera_id) == device["path"]:
                return True, "Camera matched to its saved board view"
            return False, "Identify this camera from its live preview before scoring"
        matches = matching_devices(signature, devices)
        duplicate = len({physical_key(item) for item in matches}) > 1
        shared_profile = sum(camera["identity"].get("fingerprint") == signature for camera in self.config.all()["cameras"]) > 1
        if not settings["calibration"].get("reference"):
            return True, "New camera assigned automatically"
        if profile.get("fingerprint") == signature and signature:
            if not duplicate and not shared_profile:
                return True, "Camera matched by USB identity"
            if self.cameras._visual_assignments.get(camera_id) == device["path"]:
                return True, "Camera matched to its saved board view"
            if profile.get("topology") == physical_key(device):
                return True, "Camera returned to its saved USB port"
            return False, AMBIGUOUS_CAMERA_REASON
        return False, UNKNOWN_CAMERA_REASON

    def status(self, camera_id):
        with self._lock:
            status = self.cameras.workers[camera_id].status()
            if not status["connected"]:
                return {"state": "matching", "reason": "Connect a camera and wait for the live preview"}
            if camera_id in self._suspended:
                return {"state": "recalibration_required", "reason": "Camera settings are being previewed"}
            entry = self._states.get(camera_id)
            if entry and entry[0] == status["connection"] and time.monotonic() - entry[1] < 15:
                return dict(entry[2])
            return {"state": "matching", "reason": "Matching camera and checking board alignment"}

    def token(self, camera_id):
        with self._lock:
            if self.status(camera_id)["state"] == "verified":
                entry = self._states[camera_id]
                return entry[0], entry[3]
        return None

    def invalidate(self, camera_id):
        with self._lock:
            self._states.pop(camera_id, None)

    def validate_frame(self, camera_id, status, frame):
        with self._lock:
            token = self.token(camera_id)
            if not token or token[0] != status["connection"]:
                return False
            settings = self.config.camera(camera_id)
            reference = self._reference(camera_id)
            devices = self.cameras.devices()
            device = self.cameras.find_device(status["device"], devices)
            if connection_key(device) != status["capture_attachment"] or not self._physical_identity(camera_id, status, device, devices, settings)[0]:
                return False
        return verify_calibration(settings, status, frame, reference)["ok"] and self.token(camera_id) == token

    def suspend(self, camera_id, active):
        with self._lock:
            if active:
                self._suspended.add(camera_id)
            else:
                self._suspended.discard(camera_id)
            self.invalidate(camera_id)

    def refresh(self, camera_id, device, devices):
        worker = self.cameras.workers[camera_id]
        status, _, frame = worker.corrected_image()
        generation = status["connection"]
        if not status["connected"] or frame is None:
            return
        with self._lock:
            previous = self._states.get(camera_id)
            interval = 8 if previous and previous[2]["state"] == "verified" else 12
            if camera_id in self._suspended or (previous and previous[0] == generation and time.monotonic() - previous[1] < interval):
                return
            settings = self.config.camera(camera_id)
            identified, reason = self._physical_identity(camera_id, status, device, devices, settings)
            calibration = settings["calibration"]
            reference = self._reference(camera_id)
        if not identified:
            needs_identification = settings["identity"].get("requires_confirmation") or reason in IDENTIFICATION_REASONS
            state = {"state": "identification_required" if needs_identification else "matching", "reason": reason}
        elif not calibration.get("reference"):
            state = {"state": "recalibration_required", "reason": "Save a verified calibration and reference image"}
        elif calibration.get("reference_identity") != fingerprint(device):
            state = {"state": "recalibration_required", "reason": "The saved reference belongs to a different camera"}
        else:
            quality = verify_calibration(settings, status, frame, reference)
            state = {"state": "verified" if quality["ok"] else "recalibration_required", **quality}
        state["identity_confirmed"] = identified
        with self._lock:
            current = self.config.camera(camera_id)
            if worker.status()["connection"] != generation or current["identity"] != settings["identity"] or current["calibration"] != calibration or camera_id in self._suspended:
                return
            if not previous or previous[0] != generation or previous[2]["state"] != state["state"] or previous[2]["reason"] != state["reason"]:
                log("INFO" if state["state"] == "verified" else "WARNING", "verification", state["reason"], camera_id, state=state["state"])
            stamp = previous[3] if previous and previous[0] == generation and previous[2]["state"] == state["state"] else uuid4().hex
            self._states[camera_id] = generation, time.monotonic(), state, stamp

    def save(self, camera_id, payload, expected_connection=None, *, capture=None, live=None):
        with self._lock:
            status, _, image = self.cameras.workers[camera_id].corrected_image()
            devices = self.cameras.devices()
            device = self.cameras.find_device(status["device"], devices)
            settings = self.config.camera(camera_id)
            if (not status["connected"] or image is None or not device or connection_key(device) != status["capture_attachment"]
                    or (expected_connection and expected_connection != status["connection"])):
                raise ValueError("Wait for the current camera preview before saving calibration")
            if camera_id in self._suspended:
                raise ValueError("Apply or cancel the camera settings preview before saving")
            identified, reason = self._physical_identity(camera_id, status, device, devices, settings)
            if not identified:
                raise ValueError(reason)
            applied_lens = settings.get("lens") or settings["calibration"]
            lens_fields = ("distortion_k1", "distortion_k2", "lens_matrix", "lens_coefficients")
            if any(payload.get(key) != applied_lens.get(key) for key in lens_fields):
                raise ValueError("Apply lens settings and align the landmarks on the resulting live image before saving")
            image = capture.image if capture else image
            if capture:
                live_status, live_image = live
                if any(item["connection"] != status["connection"] or item["capture_attachment"] != status["capture_attachment"]
                       for item in (capture.status, live_status)):
                    raise ValueError("The camera reconnected. Capture a new calibration image.")
            quality = alignment_quality(image, payload)
            if not quality["ok"]:
                log("WARNING", "calibration", quality["reason"], camera_id, **{"quality": quality})
                raise AlignmentError(quality)
            features = view_match(image, live_image if capture else image, payload)
            if not features["ok"]:
                log("WARNING", "calibration", features["reason"], camera_id, quality=features)
                if capture:
                    raise ValueError("The live board no longer matches the frozen image. Capture a new image and check focus and alignment.")
                raise ValueError("The board has too little matching detail. Improve lighting, focus, or clear obstructions.")
            old = self.reference_path(camera_id)
            if capture:
                jpeg = capture.jpeg
            else:
                encoded, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 95])
                if not encoded:
                    raise ValueError("Could not encode the calibration reference")
                jpeg = data.tobytes()
            self.directory.mkdir(parents=True, exist_ok=True)
            path = self.directory / f"{settings['uuid']}-{uuid4().hex}.jpg"
            path.write_bytes(jpeg)
            try:
                if self.cameras.workers[camera_id].status()["connection"] != status["connection"]:
                    raise ValueError("Camera reconnected during calibration. Check the current preview.")
                saved = self.config.save_calibration_identity(camera_id, {
                    **payload, "reference": path.name, "reference_identity": fingerprint(device),
                    "verification_version": VERSION, "geometry_signature": geometry_signature(settings, status, payload),
                }, {"fingerprint": fingerprint(device), "topology": physical_key(device)})
            except (OSError, ValueError):
                path.unlink(missing_ok=True)
                raise
            self.invalidate(camera_id)
            if old and old != path:
                try:
                    old.unlink(missing_ok=True)
                except OSError as exc:
                    log("WARNING", "calibration", str(exc), camera_id)
            log("INFO", "calibration", "Saved calibration and board reference", camera_id, quality=quality)
            return saved, quality

