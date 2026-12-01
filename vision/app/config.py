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

"""Thread-safe JSON persistence for camera and calibration settings."""
from __future__ import annotations

import json
import os
import threading
from uuid import uuid4
from copy import deepcopy
from pathlib import Path
from .geometry import BOARD_CORNERS_MM

DEFAULT_CALIBRATION = {
    "points": [[0.18, 0.12], [0.82, 0.12], [0.82, 0.88], [0.18, 0.88]],
    "source_points_mm": [list(point) for point in BOARD_CORNERS_MM],
    "point_labels": ["TL", "TR", "BR", "BL"],
    "opacity": 0.72,
    "tolerance_mm": 1.0,
    "distortion_k1": 0.0,
    "distortion_k2": 0.0,
    "lens_matrix": None,
    "lens_coefficients": None,
    "reference": None,
    "reference_identity": {},
    "geometry_signature": {},
    "verification_version": 0,
}


def _camera_default(camera_id: int) -> dict:
    return {
        "id": camera_id,
        "uuid": str(uuid4()),
        "identity": {},
        "device": "auto",
        "width": 1280,
        "height": 720,
        "fps": 30,
        "pixel_format": "MJPG",
        "controls": {},
        "display_zoom": 1.0,
        "display_pan": [0.5, 0.5],
        "lens": None,
        "exposure": None,
        "rotation": 0,
        "flip_horizontal": False,
        "flip_vertical": False,
        "calibration": deepcopy(DEFAULT_CALIBRATION),
    }


class ConfigStore:
    def __init__(self, path: str | Path | None = None):
        self.path = Path(path or os.getenv("VISION_CONFIG", "/data/config.json"))
        self._lock = threading.RLock()
        self._data = self._load()

    def ensure_persisted(self) -> None:
        with self._lock:
            if not self.path.is_file() or self._needs_migration:
                self._save()
                self._needs_migration = False

    def _defaults(self) -> dict:
        return {"enabled": False, "cameras": [_camera_default(i) for i in range(1, 4)]}

    def _load(self) -> dict:
        defaults = self._defaults()
        self._needs_migration = False
        if not self.path.is_file():
            return defaults
        try:
            loaded = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return defaults
        if not isinstance(loaded, dict) or not isinstance(loaded.get("cameras"), list):
            return defaults
        # Existing installations already had Vision running on startup. Preserve that
        # behavior until the user explicitly switches it off.
        defaults["enabled"] = loaded.get("enabled", True) is True
        self._needs_migration = "enabled" not in loaded
        by_id = {str(item.get("id")): item for item in loaded["cameras"] if isinstance(item, dict)}
        for camera in defaults["cameras"]:
            incoming = by_id.get(str(camera["id"]), {})
            self._needs_migration |= not bool(incoming.get("uuid"))
            calibration = incoming.get("calibration")
            camera.update({key: value for key, value in incoming.items() if key in camera and key not in {"id", "calibration"}})
            if not camera["uuid"]:
                camera["uuid"] = str(uuid4())
            for field in ("identity", "controls"):
                if not isinstance(camera[field], dict):
                    camera[field] = {}
            if isinstance(calibration, dict):
                camera["calibration"].update({key: value for key, value in calibration.items() if key in camera["calibration"]})
        return defaults

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self._data, indent=2) + "\n", encoding="utf-8")
        temporary.replace(self.path)

    def all(self) -> dict:
        with self._lock:
            return deepcopy(self._data)

    def enabled(self) -> bool:
        with self._lock:
            return self._data["enabled"]

    def set_enabled(self, enabled: bool) -> bool:
        with self._lock:
            self._commit(self._data, {"enabled": enabled})
            return self._data["enabled"]

    def camera(self, camera_id: int) -> dict:
        if camera_id not in (1, 2, 3):
            raise KeyError(camera_id)
        with self._lock:
            return deepcopy(self._data["cameras"][camera_id - 1])

    def update_camera(self, camera_id: int, changes: dict) -> dict:
        allowed = set(_camera_default(camera_id)) - {"id", "uuid", "calibration"}
        with self._lock:
            camera = self._data["cameras"][camera_id - 1]
            self._commit(camera, {key: value for key, value in changes.items() if key in allowed})
            return deepcopy(camera)

    def calibration(self, camera_id: int) -> dict:
        return self.camera(camera_id)["calibration"]

    def update_calibration(self, camera_id: int, calibration: dict) -> dict:
        with self._lock:
            current = self._data["cameras"][camera_id - 1]["calibration"]
            self._commit(current, {key: value for key, value in calibration.items() if key in DEFAULT_CALIBRATION})
            return deepcopy(current)

    def save_calibration_identity(self, camera_id: int, calibration: dict, identity: dict) -> dict:
        """Persist a calibration and its physical camera assignment together."""
        with self._lock:
            camera = self._data["cameras"][camera_id - 1]
            previous_calibration = deepcopy(camera["calibration"])
            previous_identity = deepcopy(camera["identity"])
            camera["calibration"].update({key: value for key, value in calibration.items() if key in DEFAULT_CALIBRATION})
            camera["identity"] = deepcopy(identity)
            try:
                self._save()
            except OSError:
                camera["calibration"] = previous_calibration
                camera["identity"] = previous_identity
                raise
            return deepcopy(camera["calibration"])

    def _commit(self, target: dict, changes: dict) -> None:
        previous = dict(target)
        target.update(changes)
        try:
            self._save()
        except OSError:
            target.clear()
            target.update(previous)
            raise
