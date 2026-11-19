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


class VerificationManager:
    def __init__(self, cameras, config):
        self.cameras = cameras
        self.config = config
        self.directory = config.path.parent / "references"
        self._lock = threading.RLock()
        self._states = {}
        self._manual = {}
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

    def _physical_identity(self, camera_id, status, device, devices, settings):
        signature = fingerprint(device)
        profile = settings["identity"]
        matches = matching_devices(signature, devices)
        duplicate = len({physical_key(item) for item in matches}) > 1
        if duplicate and profile.get("fingerprint") == signature and not profile.get("ambiguous"):
            profile["ambiguous"] = True
            self.config.update_camera(camera_id, {"identity": profile})
        if self._manual.get(camera_id) == (status["connection"], connection_key(device)):
            return True, "Assignment confirmed for this connection"
        shared_profile = sum(camera["identity"].get("fingerprint") == signature for camera in self.config.all()["cameras"]) > 1
        has_serial = signature.get("serial") or signature.get("simulation")
        if signature and has_serial and not (duplicate or shared_profile or profile.get("ambiguous") or profile.get("requires_confirmation")) and profile.get("fingerprint") == signature:
            return True, "Unique USB descriptor combination matched"
        if duplicate or shared_profile or profile.get("ambiguous"):
            return False, "Duplicate USB identity. Compare the live view and confirm the slot."
        return False, "Compare the live view with the reference and confirm the slot"

    def status(self, camera_id):
        with self._lock:
            status = self.cameras.workers[camera_id].status()
            if not status["connected"]:
                return {"state": "identification_required", "reason": "Connect a camera and wait for the live preview"}
            if camera_id in self._suspended:
                return {"state": "recalibration_required", "reason": "Camera settings are being previewed"}
            entry = self._states.get(camera_id)
            if entry and entry[0] == status["connection"] and time.monotonic() - entry[1] < 15:
                return dict(entry[2])
            return {"state": "identification_required", "reason": "Checking assignment and board alignment"}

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

    def candidate_viewpoints(self, camera_id, expected_connection):
        status, _, frame = self.cameras.workers[camera_id].corrected_image()
        if not status["connected"] or status["connection"] != expected_connection or frame is None:
            raise ValueError("The camera connection changed")
        with self._lock:
            profiles = [(slot, self._reference(slot), self.config.calibration(slot)) for slot in (1, 2, 3)]
        results = []
        for slot, reference, calibration in profiles:
            if reference is None or calibration.get("verification_version") != VERSION:
                continue
            try:
                results.append({"camera_id": slot, **view_match(reference, frame, calibration)})
            except (cv2.error, ValueError, RuntimeError):
                continue
        return sorted(results, key=lambda result: (result["ok"], result.get("matches", 0)), reverse=True)

    def suspend(self, camera_id, active):
        with self._lock:
            if active:
                self._suspended.add(camera_id)
            else:
                self._suspended.discard(camera_id)
            self.invalidate(camera_id)

    def confirm(self, camera_id, expected_connection):
        with self._lock:
            status = self.cameras.workers[camera_id].status()
            devices = self.cameras.devices()
            device = self.cameras.find_device(status["device"], devices)
            if (not device or not status["connected"] or expected_connection != status["connection"]
                    or connection_key(device) != status["capture_attachment"]):
                raise ValueError("The camera connection changed. Check the live view and confirm again.")
            previous = self.config.camera(camera_id)["identity"]
            signature = fingerprint(device)
            ambiguous = device.get("duplicate_identity", False) or (
                previous.get("fingerprint") == signature and previous.get("ambiguous", False)
            )
            self.config.update_camera(camera_id, {
                "identity": {"fingerprint": signature, "ambiguous": ambiguous, "topology": physical_key(device)},
            })
            self._manual[camera_id] = status["connection"], connection_key(device)
            self.invalidate(camera_id)
            log("INFO", "identity", "Camera assignment confirmed for the current connection", camera_id, path=device["path"])
        self.refresh(camera_id, device, devices)
        return self.status(camera_id)

    def refresh(self, camera_id, device, devices):
        worker = self.cameras.workers[camera_id]
        status, _, frame = worker.corrected_image()
        generation = status["connection"]
        if not status["connected"] or frame is None:
            return
        with self._lock:
            previous = self._states.get(camera_id)
            if camera_id in self._suspended or (previous and previous[0] == generation and time.monotonic() - previous[1] < 3):
                return
            settings = self.config.camera(camera_id)
            identified, reason = self._physical_identity(camera_id, status, device, devices, settings)
            calibration = settings["calibration"]
            reference = self._reference(camera_id)
        if not identified:
            state = {"state": "identification_required", "reason": reason}
            if reference is not None and calibration["verification_version"] == VERSION:
                try:
                    state["viewpoint"] = view_match(reference, frame, calibration)
                except (cv2.error, ValueError, RuntimeError):
                    state["viewpoint"] = {"ok": False, "reason": "Saved viewpoint cannot be compared"}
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
                saved = self.config.update_calibration(camera_id, {
                    **payload, "reference": path.name, "reference_identity": fingerprint(device),
                    "verification_version": VERSION, "geometry_signature": geometry_signature(settings, status, payload),
                })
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

