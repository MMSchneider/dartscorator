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

"""Vision 2 engine: ties camera, DeepDarts model, board calibration and throw tracking together.

A background thread takes the newest camera frame, crops the configured square around the board,
runs the network and turns its keypoints into a UI *state* (overlay data) and, via the
:class:`~app.tracker.ThrowTracker`, into throw events.  All coordinates in the state are fractions
(0..1) of the full camera frame so the browser can draw them over the preview at any size.
"""

from __future__ import annotations

import logging
import threading
import time
from collections import deque
from typing import Optional

import cv2
import numpy as np

from .camera import CameraWorker
from .config import Roi, Settings, SettingsStore, models_dir
from .model import CLASS_DART, INPUT_SIZE, DartModel, Detection
from .scoring import BoardCalibration, estimate_missing_calibration
from .tracker import Observation, ThrowTracker

log = logging.getLogger("vision2")
#: The model was trained with at most three darts on the board, so more detections are noise.
MAX_DARTS = 3


class CalibrationFilter:
    """Smooth the four calibration keypoints over the last few frames.

    The board does not move, so the median of the recent detections is steadier than any single
    frame.  A point that was not detected for ``max_missed`` frames is forgotten.
    """

    def __init__(self, window: int = 5, max_missed: int = 15):
        self.window = window
        self.max_missed = max_missed
        self.reset()

    def reset(self) -> None:
        """Forget all history (board, crop or model changed)."""
        self._history = [deque(maxlen=self.window) for _ in range(4)]
        self._missed = [0] * 4

    def update(self, points: list[Optional[tuple[float, float]]]) -> list[Optional[tuple[float, float]]]:
        """Add one frame's keypoints (``None`` for undetected) and return the smoothed four."""
        smoothed: list[Optional[tuple[float, float]]] = []
        for i, point in enumerate(points):
            if point is not None:
                self._history[i].append(point)
                self._missed[i] = 0
            else:
                self._missed[i] += 1
                if self._missed[i] > self.max_missed:
                    self._history[i].clear()
            if self._history[i]:
                x, y = np.median(np.asarray(self._history[i]), axis=0)
                smoothed.append((float(x), float(y)))
            else:
                smoothed.append(None)
        return smoothed


class Engine:
    """Owns the camera, model and tracker and runs the inference thread."""

    _EMPTY_STATE = {"calibration": {"ok": False, "points": [None] * 4, "overlay": None}, "darts": []}

    def __init__(self, store: Optional[SettingsStore] = None, camera: Optional[CameraWorker] = None):
        self.store = store or SettingsStore()
        self.camera = camera or CameraWorker()
        self.tracker = ThrowTracker()
        self._calibration_filter = CalibrationFilter()
        self._overlay_cache: tuple = (None, None)
        self._model: Optional[DartModel] = None
        self._model_name: Optional[str] = None
        self.model_error = ""
        self._state: dict = dict(self._EMPTY_STATE)
        self.state_version = 0
        self.inference_ms = 0.0
        self.inference_fps = 0.0
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._lock = threading.RLock()

    # -- lifecycle ---------------------------------------------------------------------------

    def start(self) -> None:
        """Start the inference thread and, when Vision 2 is switched on, re-open the camera used last time."""
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="vision2-inference", daemon=True)
        self._thread.start()
        settings = self.store.settings
        if settings.enabled and settings.camera:
            self.camera.start(settings.camera, settings.width, settings.height)

    def shutdown(self) -> None:
        """Stop the inference thread and release the camera."""
        self._stop.set()
        self.camera.stop()
        if self._thread:
            self._thread.join(timeout=5)

    # -- settings ----------------------------------------------------------------------------

    @property
    def settings(self) -> Settings:
        """The current settings (do not mutate directly; use the ``set_*`` methods)."""
        return self.store.settings

    def set_enabled(self, enabled: bool) -> None:
        """Switch Vision 2 on or off. Off releases the camera but keeps the selection for the next start."""
        with self._lock:
            if self.settings.enabled == enabled:
                return
            self.settings.enabled = enabled
            self.store.save()
            self._reset_scene()
            settings = self.settings
        if not enabled:
            self.camera.stop()
        elif settings.camera:
            self.camera.start(settings.camera, settings.width, settings.height)

    def set_camera(self, camera_id: str, width: int, height: int) -> None:
        """Select the camera, remember it and (re)start capturing."""
        with self._lock:
            self.settings.camera, self.settings.width, self.settings.height = camera_id, width, height
            self.store.save()
            self._reset_scene()
            enabled = self.settings.enabled
        if enabled:
            self.camera.start(camera_id, width, height)

    def stop_camera(self) -> None:
        """Stop capturing and forget the selected camera."""
        with self._lock:
            self.settings.camera = None
            self.store.save()
            self._reset_scene()
        self.camera.stop()

    def set_roi(self, roi: Roi) -> None:
        """Change the board crop; calibration history is discarded because the view changed."""
        with self._lock:
            self.settings.roi = roi.clamped()
            self.store.save()
            self._reset_scene()

    def set_model(self, name: str) -> None:
        """Select a model by file stem; raises ``KeyError`` if there is no such ONNX file."""
        if name not in self.list_models():
            raise KeyError(name)
        with self._lock:
            self.settings.model = name
            self.store.save()
            self._reset_scene()

    def set_max_fps(self, value: float) -> None:
        """Limit how many frames per second are analysed (0.5 .. 30)."""
        with self._lock:
            self.settings.max_fps = min(max(float(value), 0.5), 30.0)
            self.store.save()

    def reset_round(self) -> None:
        """Manually start a new round (clears the darts counted so far)."""
        self.tracker.reset(time.time(), "manual")

    def _reset_scene(self) -> None:
        """Forget calibration and tracked darts after a change of view or model."""
        self._calibration_filter.reset()
        self.tracker.reset(time.time(), "settings_changed")
        self._overlay_cache = (None, None)
        self._state = dict(self._EMPTY_STATE)
        self.state_version += 1

    @staticmethod
    def list_models() -> list[str]:
        """Names (file stems) of the ONNX models available in the models folder."""
        return sorted(p.stem for p in models_dir().glob("*.onnx"))

    # -- inference ---------------------------------------------------------------------------

    def _current_model(self) -> Optional[DartModel]:
        """Load (or reuse) the selected model; records ``model_error`` when it cannot be loaded."""
        name = self.settings.model
        if self._model is not None and self._model_name == name:
            return self._model
        try:
            self._model = DartModel(models_dir() / f"{name}.onnx")
            self._model_name = name
            self.model_error = ""
        except (FileNotFoundError, cv2.error, OSError) as error:
            self._model, self._model_name = None, name
            self.model_error = str(error).splitlines()[0]
        return self._model

    def _loop(self) -> None:
        """Inference thread: analyse the newest frame whenever one is available and the rate allows."""
        last_id, last_run, rates = 0, 0.0, deque(maxlen=10)
        while not self._stop.is_set():
            frame = self.camera.latest()
            interval = 1.0 / self.settings.max_fps
            if frame is None or frame.id == last_id or time.time() - last_run < interval:
                self._stop.wait(0.02)
                continue
            last_id, last_run = frame.id, time.time()
            model = self._current_model()
            if model is None:
                self._stop.wait(0.5)
                continue
            try:
                started = time.time()
                x0, y0, side = self.settings.roi.pixels(frame.image.shape[1], frame.image.shape[0])
                crop = frame.image[y0:y0 + side, x0:x0 + side]
                detections = model.detect(crop)
                self.inference_ms = (time.time() - started) * 1000
                rates.append(last_run)
                if len(rates) > 1:
                    self.inference_fps = (len(rates) - 1) / max(rates[-1] - rates[0], 1e-6)
                self.process(detections, frame.image.shape[1], frame.image.shape[0], time.time())
            except Exception:  # keep analysing; a single bad frame must not stop recognition
                log.exception("Frame analysis failed")

    def process(self, detections: list[Detection], width: int, height: int, now: float) -> dict:
        """Update calibration, state and throw tracking from one frame's detections.

        ``detections`` are in crop fractions; ``width``/``height`` are the camera frame size.
        Returns the new state (also stored for :meth:`state`).
        """
        x0, y0, side = self.settings.roi.pixels(width, height)

        def to_frame(fx: float, fy: float) -> list[float]:
            """Crop fraction -> fraction of the full frame."""
            return [(x0 + fx * side) / width, (y0 + fy * side) / height]

        best: dict[int, Detection] = {}
        for det in detections:  # sorted by score, so the first one per class wins
            if det.cls != CLASS_DART:
                best.setdefault(det.cls, det)
        raw = [(best[c].x * INPUT_SIZE, best[c].y * INPUT_SIZE) if c in best else None for c in (1, 2, 3, 4)]
        smoothed = self._calibration_filter.update(raw)
        completed = estimate_missing_calibration(smoothed)
        estimated = next((i for i, p in enumerate(smoothed) if p is None), None) if completed else None
        calibration = None
        if completed:
            try:
                calibration = BoardCalibration(completed)
            except ValueError:
                calibration = None

        darts_state, observations = [], []
        for det in [d for d in detections if d.cls == CLASS_DART][:MAX_DARTS]:
            fx, fy = to_frame(det.x, det.y)
            entry = {"x": fx, "y": fy, "confidence": det.score}
            if calibration:
                score = calibration.score((det.x * INPUT_SIZE, det.y * INPUT_SIZE))
                entry.update(label=score.label, score=score.score)
                observations.append(Observation(score.x_mm, score.y_mm, det.score, entry["x"], entry["y"]))
            darts_state.append(entry)

        overlay = None
        if calibration:
            key = tuple(map(tuple, calibration.source.round(1).tolist()))
            if self._overlay_cache[0] != key:
                scaled = calibration.overlay()
                convert = lambda pts: [to_frame(p[0] / INPUT_SIZE, p[1] / INPUT_SIZE) for p in pts]
                self._overlay_cache = (key, {
                    "rings": {name: convert(pts) for name, pts in scaled["rings"].items()},
                    "spokes": [convert(s) for s in scaled["spokes"]]})
            overlay = self._overlay_cache[1]
            self.tracker.update(now, observations)

        state = {
            "time": now,
            "frame": {"width": width, "height": height},
            "roi": {"x": x0 / width, "y": y0 / height, "w": side / width, "h": side / height},
            "calibration": {
                "ok": calibration is not None, "estimated": estimated, "overlay": overlay,
                "points": [to_frame(p[0] / INPUT_SIZE, p[1] / INPUT_SIZE) if p else None for p in (completed or smoothed)],
            },
            "darts": darts_state,
            "model": self._model_name,
            "inference_ms": round(self.inference_ms, 1),
        }
        with self._lock:
            self._state = state
            self.state_version += 1
        return state

    # -- queries -----------------------------------------------------------------------------

    def state(self) -> dict:
        """The latest overlay state (see module docstring for the coordinate convention)."""
        with self._lock:
            return self._state

    def status(self) -> dict:
        """Camera, model and performance information for the UI."""
        camera, settings = self.camera, self.settings
        return {
            "enabled": settings.enabled,
            "camera": {"id": camera.device or settings.camera, "status": camera.status, "message": camera.message,
                       "width": camera.actual[0], "height": camera.actual[1], "fps": round(camera.fps, 1),
                       "requested_width": settings.width, "requested_height": settings.height},
            "model": {"name": settings.model, "available": self.list_models(), "error": self.model_error},
            "inference": {"ms": round(self.inference_ms, 1), "fps": round(self.inference_fps, 1),
                          "max_fps": settings.max_fps},
            "roi": settings.roi.clamped().__dict__,
            "round": self.tracker.round,
            "last_seq": self.tracker.last_seq,
        }
