"""Thread-safe JSON persistence for camera and calibration settings."""
from __future__ import annotations

import json
import os
import threading
from copy import deepcopy
from pathlib import Path

DEFAULT_CALIBRATION = {
    "points": [[0.18, 0.12], [0.82, 0.12], [0.82, 0.88], [0.18, 0.88]],
    "source_points_mm": [[-170.0, -170.0], [170.0, -170.0], [170.0, 170.0], [-170.0, 170.0]],
    "point_labels": ["TL", "TR", "BR", "BL"],
    "opacity": 0.72,
    "tolerance_mm": 1.0,
    "distortion_k1": 0.0,
    "distortion_k2": 0.0,
}


def _camera_default(camera_id: int) -> dict:
    return {
        "id": camera_id,
        "device": "auto",
        "width": 1280,
        "height": 720,
        "fps": 30,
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

    def _defaults(self) -> dict:
        return {"cameras": [_camera_default(i) for i in range(1, 4)]}

    def _load(self) -> dict:
        defaults = self._defaults()
        if not self.path.is_file():
            return defaults
        try:
            loaded = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return defaults
        by_id = {int(item.get("id", 0)): item for item in loaded.get("cameras", []) if isinstance(item, dict)}
        for camera in defaults["cameras"]:
            incoming = by_id.get(camera["id"], {})
            calibration = incoming.pop("calibration", {}) if incoming else {}
            camera.update({key: value for key, value in incoming.items() if key in camera})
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

    def camera(self, camera_id: int) -> dict:
        if camera_id not in (1, 2, 3):
            raise KeyError(camera_id)
        with self._lock:
            return deepcopy(self._data["cameras"][camera_id - 1])

    def update_camera(self, camera_id: int, changes: dict) -> dict:
        allowed = {"device", "width", "height", "fps", "exposure", "rotation", "flip_horizontal", "flip_vertical"}
        with self._lock:
            camera = self._data["cameras"][camera_id - 1]
            camera.update({key: value for key, value in changes.items() if key in allowed})
            self._save()
            return deepcopy(camera)

    def calibration(self, camera_id: int) -> dict:
        return self.camera(camera_id)["calibration"]

    def update_calibration(self, camera_id: int, calibration: dict) -> dict:
        with self._lock:
            current = self._data["cameras"][camera_id - 1]["calibration"]
            current.update({key: value for key, value in calibration.items() if key in DEFAULT_CALIBRATION})
            self._save()
            return deepcopy(current)
