"""OpenCV-based Phase 2 dart detection and multi-camera scoring.

The detector is deliberately model-free: it uses a stable-board reference,
frame differencing and elongated-contour geometry.  A later AI detector can
replace ``detect_tip`` without changing the API or scoring pipeline.
"""
from __future__ import annotations

import json
import threading
import time
import uuid
from collections import deque
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .camera import CameraManager
from .config import ConfigStore
from .geometry import score_camera_point


DEFAULT_SETTINGS = {
    "sensitivity": 30,
    "stabilization_seconds": 0.65,
    "poll_seconds": 0.12,
    "min_area": 80,
    "debug": False,
    "record_dataset": False,
    "mode": "preview",
}


def decode_jpeg(payload: bytes | None) -> np.ndarray | None:
    if not payload:
        return None
    image = cv2.imdecode(np.frombuffer(payload, dtype=np.uint8), cv2.IMREAD_COLOR)
    return image if image is not None and image.size else None


def difference_mask(before: np.ndarray, after: np.ndarray, sensitivity: int = 30) -> np.ndarray:
    """Return a cleaned binary mask of changed pixels."""
    if before.shape != after.shape:
        after = cv2.resize(after, (before.shape[1], before.shape[0]))
    old = cv2.cvtColor(before, cv2.COLOR_BGR2GRAY)
    new = cv2.cvtColor(after, cv2.COLOR_BGR2GRAY)
    delta = cv2.absdiff(old, new)
    mask = cv2.threshold(delta, max(1, int(sensitivity)), 255, cv2.THRESH_BINARY)[1]
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    return cv2.morphologyEx(cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel), cv2.MORPH_CLOSE, kernel)


def detect_tip(mask: np.ndarray, min_area: int = 80) -> dict[str, Any] | None:
    """Estimate the board-facing endpoint of the strongest elongated contour."""
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidates = []
    for contour in contours:
        area = cv2.contourArea(contour)
        if area < min_area:
            continue
        rect = cv2.minAreaRect(contour)
        width, height = rect[1]
        long_side, short_side = max(width, height), min(width, height)
        if short_side < 2 or long_side / short_side < 2.2:
            continue
        vx, vy, x0, y0 = cv2.fitLine(contour, cv2.DIST_L2, 0, 0.01, 0.01).flatten()
        projection = contour.reshape(-1, 2) @ np.array([vx, vy])
        ends = [contour.reshape(-1, 2)[int(np.argmin(projection))], contour.reshape(-1, 2)[int(np.argmax(projection))]]
        # The endpoint is refined later using the calibrated board centre.
        candidates.append({"area": float(area), "elongation": round(float(long_side / short_side), 2), "axis": [round(float(vx), 5), round(float(vy), 5)], "endpoints": [[int(p[0]), int(p[1])] for p in ends]})
    if not candidates:
        return None
    return max(candidates, key=lambda item: item["area"])


def choose_tip(candidate: dict[str, Any], width: int, height: int) -> tuple[float, float]:
    """Choose the endpoint nearest the calibrated board centre (image centre fallback)."""
    centre = np.array([width / 2.0, height / 2.0])
    endpoints = [np.array(point, dtype=float) for point in candidate["endpoints"]]
    point = min(endpoints, key=lambda item: float(np.linalg.norm(item - centre)))
    return float(point[0]), float(point[1])


class DetectionManager:
    def __init__(self, cameras: CameraManager, config: ConfigStore):
        self.cameras = cameras
        self.config = config
        self.dataset_dir = Path(__import__("os").getenv("VISION_DATASET_DIR", "/data/datasets"))
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._running = False
        self._settings = dict(DEFAULT_SETTINGS)
        self._references: dict[int, np.ndarray] = {}
        self._last_frames: dict[int, np.ndarray] = {}
        self._motion_started: float | None = None
        self._last_event: dict[str, Any] | None = None
        self._history: deque[dict[str, Any]] = deque(maxlen=20)
        self._subscribers: set[Any] = set()
        self._frames_processed = 0
        self._last_motion = 0.0
        self._last_cycle = 0.0
        self._last_error = ""

    def settings(self) -> dict:
        with self._lock:
            return dict(self._settings)

    def update_settings(self, changes: dict) -> dict:
        with self._lock:
            for key, value in changes.items():
                if key not in DEFAULT_SETTINGS:
                    continue
                if key == "mode" and value not in {"preview", "game"}:
                    continue
                self._settings[key] = value
            return dict(self._settings)

    def status(self) -> dict:
        with self._lock:
            last = self._last_event
            return {"running": self._running, "settings": dict(self._settings), "cameras": self.cameras.statuses(), "latest": last, "history_count": len(self._history), "references": sorted(self._references), "frames_processed": self._frames_processed, "last_motion": round(self._last_motion, 5), "last_cycle": self._last_cycle, "last_error": self._last_error}

    def start(self) -> dict:
        with self._lock:
            self._references = {camera_id: decode_jpeg(worker.jpeg(0.2)) for camera_id, worker in self.cameras.workers.items()}
            self._references = {key: value for key, value in self._references.items() if value is not None}
            self._last_frames.clear()
            self._motion_started = None
            self._last_error = ""
            self._running = True
            if not self._thread or not self._thread.is_alive():
                self._stop.clear()
                self._thread = threading.Thread(target=self._run, name="vision-detection", daemon=True)
                self._thread.start()
            return self.status()

    def stop(self) -> dict:
        with self._lock:
            self._running = False
            self._references.clear()
            self._stop.set()
            thread = self._thread
        if thread and thread.is_alive():
            thread.join(timeout=2)
        return self.status()

    def reset(self) -> dict:
        with self._lock:
            self._references = {camera_id: decode_jpeg(worker.jpeg(0.2)) for camera_id, worker in self.cameras.workers.items()}
            self._references = {key: value for key, value in self._references.items() if value is not None}
            self._motion_started = None
            self._last_error = ""
            return self.status()

    def subscribe(self, queue: Any) -> None:
        with self._lock:
            self._subscribers.add(queue)

    def unsubscribe(self, queue: Any) -> None:
        with self._lock:
            self._subscribers.discard(queue)

    def events(self) -> list[dict]:
        with self._lock:
            return list(self._history)

    def event_action(self, event_id: str, action: str, correction: dict | None = None) -> dict:
        with self._lock:
            event = next((item for item in self._history if item["id"] == event_id), None)
            if not event:
                raise KeyError(event_id)
            event["decision"] = action
            if correction:
                event["correction"] = correction
            self._persist_dataset(event)
            return event

    def _run(self) -> None:
        """Keep the detector alive and expose worker exceptions to the UI."""
        while not self._stop.is_set():
            try:
                self._run_loop()
            except Exception as exc:  # detector errors must not fail silently
                with self._lock:
                    self._last_error = f"{type(exc).__name__}: {exc}"
                self._stop.wait(1.0)

    def _run_loop(self) -> None:
        while not self._stop.wait(float(self._settings["poll_seconds"])):
            with self._lock:
                if not self._running:
                    continue
                settings = dict(self._settings)
                references = dict(self._references)
            current: dict[int, np.ndarray] = {}
            masks: dict[int, np.ndarray] = {}
            candidates: dict[int, dict[str, Any]] = {}
            motion = 0.0
            for camera_id, worker in self.cameras.workers.items():
                frame = decode_jpeg(worker.jpeg(0.05))
                if frame is None:
                    continue
                current[camera_id] = frame
                previous = references.get(camera_id)
                if previous is None:
                    with self._lock:
                        self._references[camera_id] = frame
                    continue
                mask = difference_mask(previous, frame, int(settings["sensitivity"]))
                masks[camera_id] = mask
                motion = max(motion, float(np.count_nonzero(mask)) / mask.size)
                candidate = detect_tip(mask, int(settings["min_area"]))
                if candidate:
                    candidate["tip"] = choose_tip(candidate, frame.shape[1], frame.shape[0])
                    candidates[camera_id] = candidate
            with self._lock:
                self._frames_processed += len(current)
                self._last_motion = motion
                self._last_cycle = time.time()
            now = time.monotonic()
            if motion > 0.003:
                self._motion_started = self._motion_started or now
            elif self._motion_started and now - self._motion_started >= float(settings["stabilization_seconds"]):
                if candidates:
                    self._emit_event(self._score_candidates(candidates, current, masks), current, references, masks)
                with self._lock:
                    self._references.update(current)
                    self._motion_started = None
            if motion < 0.001 and current and not candidates:
                with self._lock:
                    self._references.update({key: value for key, value in current.items() if key not in self._references})

    def _score_candidates(self, candidates: dict[int, dict[str, Any]], frames: dict[int, np.ndarray], masks: dict[int, np.ndarray]) -> dict[str, Any]:
        results = []
        for camera_id, candidate in candidates.items():
            frame = frames[camera_id]
            calibration = self.config.calibration(camera_id)
            x, y = candidate["tip"]
            try:
                result = score_camera_point(x, y, calibration["points"], frame.shape[1], frame.shape[0], calibration.get("tolerance_mm", 1.0))
                item = {"camera_id": camera_id, "tip": [round(x, 2), round(y, 2)], "axis": candidate["axis"], "endpoints": candidate["endpoints"], "quality": min(1.0, candidate["elongation"] / 8.0), "mask_pixels": int(np.count_nonzero(masks[camera_id])), **result.as_dict()}
            except (ValueError, RuntimeError) as exc:
                item = {"camera_id": camera_id, "tip": [round(x, 2), round(y, 2)], "quality": 0.0, "rejected": str(exc)}
            results.append(item)
        valid = [item for item in results if "code" in item]
        codes = {item["code"] for item in valid}
        quality = sum(item["quality"] for item in valid) / len(valid) if valid else 0.0
        if len(valid) == 1:
            confidence = "uncertain"
        elif len(codes) == 1:
            confidence = "confirmed" if len(valid) >= 2 else "uncertain"
        else:
            confidence = "disputed"
        chosen = max(valid, key=lambda item: item["quality"]) if valid else {"code": "Miss", "score": 0}
        return {"id": uuid.uuid4().hex, "timestamp": time.time(), "code": chosen["code"], "score": chosen["score"], "quality": round(quality, 3), "confidence": confidence, "camera_results": results, "decision": "pending", "mode": self._settings["mode"]}

    def _emit_event(self, event: dict, frames: dict[int, np.ndarray], references: dict[int, np.ndarray], masks: dict[int, np.ndarray]) -> None:
        with self._lock:
            self._last_event = event
            self._history.append(event)
            self._persist_dataset(event, frames, references, masks)
            subscribers = list(self._subscribers)
        for queue in subscribers:
            try:
                queue.put_nowait(event)
            except Exception:
                pass

    def _persist_dataset(self, event: dict, frames: dict[int, np.ndarray] | None = None, references: dict[int, np.ndarray] | None = None, masks: dict[int, np.ndarray] | None = None) -> None:
        if not self._settings["record_dataset"] and not self._settings["debug"] and not event.get("decision") in {"accept", "correct", "reject"}:
            return
        directory = self.dataset_dir / str(event["id"])
        directory.mkdir(parents=True, exist_ok=True)
        diagnostics = event.setdefault("diagnostics", {})
        if frames and references and masks:
            for camera_id, frame in frames.items():
                after_name = f"camera-{camera_id}-after.jpg"
                before_name = f"camera-{camera_id}-before.jpg"
                mask_name = f"camera-{camera_id}-mask.png"
                annotated_name = f"camera-{camera_id}-annotated.jpg"
                cv2.imwrite(str(directory / f"camera-{camera_id}-after.jpg"), frame)
                if camera_id in references:
                    cv2.imwrite(str(directory / f"camera-{camera_id}-before.jpg"), references[camera_id])
                if camera_id in masks:
                    cv2.imwrite(str(directory / f"camera-{camera_id}-mask.png"), masks[camera_id])
                annotated = frame.copy()
                result = next((item for item in event.get("camera_results", []) if item.get("camera_id") == camera_id), None)
                if result and result.get("endpoints"):
                    endpoints = np.asarray(result["endpoints"], dtype=np.int32)
                    cv2.line(annotated, tuple(endpoints[0]), tuple(endpoints[1]), (0, 180, 255), 3)
                    tip = tuple(int(value) for value in result["tip"])
                    cv2.drawMarker(annotated, tip, (0, 0, 255), cv2.MARKER_CROSS, 32, 3)
                    cv2.putText(annotated, f"tip {tip[0]}, {tip[1]}", (tip[0] + 12, tip[1] - 12), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 255), 2)
                cv2.imwrite(str(directory / annotated_name), annotated)
                diagnostics[str(camera_id)] = {"before": before_name, "after": after_name, "mask": mask_name, "annotated": annotated_name}
        (directory / "event.json").write_text(json.dumps(event, indent=2) + "\n", encoding="utf-8")
