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

"""Persistent Vision 2 settings (camera, board crop, model) stored as a small JSON file."""

from __future__ import annotations

import json
import os
import threading
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Optional

#: Folder of this module's project (``vision2/``).
ROOT = Path(__file__).resolve().parent.parent


def data_dir() -> Path:
    """Folder for settings; ``VISION2_DATA_DIR`` overrides the default ``vision2/data``."""
    return Path(os.getenv("VISION2_DATA_DIR", ROOT / "data"))


def models_dir() -> Path:
    """Folder with the ONNX models; ``VISION2_MODEL_DIR`` overrides the default ``vision2/models``."""
    return Path(os.getenv("VISION2_MODEL_DIR", ROOT / "models"))


@dataclass
class Roi:
    """Square board crop given relative to the camera frame.

    ``cx``/``cy`` are the centre as fractions of the frame width/height; ``size`` is the side
    length as a fraction of the shorter frame side.  The crop must contain the whole board
    including the number ring, like the training images did.
    """

    cx: float = 0.5
    cy: float = 0.5
    size: float = 1.0

    def clamped(self) -> "Roi":
        """A copy with ``size`` in 0.1..1 and the centre within 0..1."""
        return Roi(min(max(self.cx, 0.0), 1.0), min(max(self.cy, 0.0), 1.0), min(max(self.size, 0.1), 1.0))

    def pixels(self, width: int, height: int) -> tuple[int, int, int]:
        """Return ``(x0, y0, side)`` of the square crop in pixels, shifted to lie inside the frame."""
        roi = self.clamped()
        side = max(8, int(round(roi.size * min(width, height))))
        x0 = int(round(roi.cx * width - side / 2))
        y0 = int(round(roi.cy * height - side / 2))
        return min(max(x0, 0), width - side), min(max(y0, 0), height - side), side


@dataclass
class Settings:
    """All user-adjustable Vision 2 settings."""

    enabled: bool = False  # Vision 2 is switched on in Settings; off = no camera and no recognition (Vision 1 and 2 never run together)
    camera: Optional[str] = None  # camera id from discover_cameras(); None = off
    width: int = 1280
    height: int = 720
    model: str = "deepdarts_d2"  # stem of a models/*.onnx file
    max_fps: float = 5.0  # inference rate limit
    roi: Roi = field(default_factory=Roi)

    def as_dict(self) -> dict:
        """JSON-friendly representation."""
        return asdict(self)


class SettingsStore:
    """Load/save :class:`Settings` atomically; safe to use from several threads."""

    def __init__(self, path: Optional[Path] = None):
        self.path = path or data_dir() / "settings.json"
        self._lock = threading.Lock()
        self.settings = self._load()

    def _load(self) -> Settings:
        """Read the file, ignoring unknown keys and falling back to defaults if it is damaged."""
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            roi = raw.pop("roi", {}) or {}
            known = {k: v for k, v in raw.items() if k in Settings.__dataclass_fields__ and k != "roi"}
            # Installations from before the on/off switch keep running when they had a camera selected
            known["enabled"] = bool(raw["enabled"]) if "enabled" in raw else bool(raw.get("camera"))
            return Settings(**known, roi=Roi(**{k: v for k, v in roi.items() if k in ("cx", "cy", "size")}))
        except (OSError, ValueError, TypeError):
            return Settings()

    def save(self) -> None:
        """Write the settings via a temporary file so a crash cannot leave a half-written file."""
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temp = self.path.with_suffix(".tmp")
            temp.write_text(json.dumps(self.settings.as_dict(), indent=2), encoding="utf-8")
            temp.replace(self.path)
