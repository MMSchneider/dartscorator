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

"""Local OpenCV/AI dart detection and multi-camera scoring."""
from __future__ import annotations

import json
import threading
import time
import uuid
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .camera import CameraManager
from .config import ConfigStore
from .diagnostics import log
from .geometry import BoardProjection, score_board_point, score_for_code
from .tuning import propose_camera_tuning
from .ai_tip import combine_tip, new_dart_tip
from .temporal import fuse_ai_tips, fuse_candidates, vote_tolerance, votes_needed


DEFAULT_SETTINGS = {
    "sensitivity": 30,
    "stabilization_seconds": 0.65,
    "poll_seconds": 0.12,
    "min_area": 80,
    "debug": False,
    "record_dataset": False,
    "mode": "preview",
}
TEST_DART_LIMIT = 3
# A full test turn restarts after the board has looked empty for this long without movement.
CLEAR_BOARD_SECONDS = 1.0
CLEAR_MOTION_LIMIT = 0.001
# Video analysis: pictures kept per camera, AI inferences per camera and throw, and how an unexplained change is
# watched. A change that no camera could turn into a dart is looked at again every RECHECK_INTERVAL seconds, and is
# only accepted as the new empty-board reference after RECHECK_SECONDS.
VIDEO_WINDOW = 8
VIDEO_AI_PICTURES = 2
RECHECK_INTERVAL = 0.6
RECHECK_SECONDS = 4.0
# A recheck gives up on the empty-board snapshot when more than this share of the picture differs from it.
RECHECK_MAX_CLEAR_DIFFERENCE = 0.05
# Returned by `_ai_decide` for a camera whose model run failed, so the OpenCV candidate stays as it is.
_KEEP_OPENCV = object()
# AI and OpenCV tips farther apart than this (pixels) count as disagreeing.
AI_TOLERANCE_PX = 28.0


def ai_disagrees(ai_candidate: dict | None, opencv_candidate: dict | None) -> bool:
    """True when the model and OpenCV do not clearly agree: only one found a dart, or their tips are far apart."""
    if (ai_candidate is None) != (opencv_candidate is None):
        return True
    if ai_candidate is None:
        return False
    distance = float(np.linalg.norm(np.asarray(ai_candidate["tip"]) - np.asarray(opencv_candidate["tip"])))
    return distance > AI_TOLERANCE_PX
# A camera needs this many reviewed throws, spread over the board, before a correction is proposed.
MIN_REVIEWS_PER_CAMERA = 5
# A camera whose every reviewed throw landed this close to the true spot needs no correction.
ACCURATE_ERROR_MM = 3.0
REVIEW_SAMPLE_LIMIT = 150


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


def has_motion(mask: np.ndarray) -> bool:
    """True when the difference mask contains at least one changed pixel."""
    return cv2.countNonZero(mask) > 0


def motion_crop(frame: np.ndarray, mask: np.ndarray) -> tuple[np.ndarray, tuple[int, int]]:
    """Keep full camera resolution around the changed dart, with context."""
    points = cv2.findNonZero(mask)
    if points is None:
        return frame, (0, 0)
    x, y, width, height = cv2.boundingRect(points)
    side = max(320, width + 120, height + 120)
    side = min(side, max(frame.shape[:2]))
    center_x, center_y = x + width // 2, y + height // 2
    left = max(0, min(frame.shape[1] - min(side, frame.shape[1]), center_x - side // 2))
    top = max(0, min(frame.shape[0] - min(side, frame.shape[0]), center_y - side // 2))
    right = min(frame.shape[1], left + side)
    bottom = min(frame.shape[0], top + side)
    return frame[top:bottom, left:right], (left, top)


def restore_prediction_coordinates(predictions: list[dict], offset: tuple[int, int]) -> list[dict]:
    """Translate crop detections back to the corrected full-frame coordinate space."""
    left, top = offset
    restored = []
    for item in predictions:
        box = item.get("box", [])
        restored.append({**item,
                         "box": [box[0] + left, box[1] + top, box[2] + left, box[3] + top] if len(box) == 4 else box,
                         "keypoints": [{**point, "x": point["x"] + left, "y": point["y"] + top}
                                       for point in item.get("keypoints", [])]})
    return restored


def tip_overlay(frame: np.ndarray, point, label: str) -> np.ndarray:
    """Annotate a recorded tip coordinate without rerunning or inventing inference."""
    image = frame.copy()
    x, y = (round(float(value)) for value in point)
    cv2.drawMarker(image, (x, y), (0, 220, 255), cv2.MARKER_CROSS, 28, 2, cv2.LINE_AA)
    cv2.circle(image, (x, y), 13, (0, 220, 255), 2, cv2.LINE_AA)
    cv2.putText(image, label, (max(5, x + 16), max(20, y - 16)),
                cv2.FONT_HERSHEY_SIMPLEX, .7, (0, 220, 255), 2, cv2.LINE_AA)
    return image


def sensitivity_threshold(sensitivity: int) -> int:
    """Map user-facing sensitivity (100 = most sensitive) to a pixel threshold."""
    level = max(1, min(100, int(sensitivity)))
    return max(2, round(43 - level * 0.42))


def drop_known_darts(mask: np.ndarray, tips: list, radius: float = 35.0) -> np.ndarray:
    """Blank out the changed regions that belong to darts already scored.

    A region belongs to a known dart when that dart's tip (image pixels) lies inside it or within `radius` pixels.
    """
    if not tips:
        return mask
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cleaned = mask.copy()
    for contour in contours:
        if any(cv2.pointPolygonTest(contour, (float(x), float(y)), True) >= -radius for x, y in tips):
            cv2.drawContours(cleaned, [contour], -1, 0, thickness=cv2.FILLED)
    return cleaned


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
        direction = np.array([vx, vy])
        origin = np.array([x0, y0])
        projection = (contour.reshape(-1, 2) - origin) @ direction
        ends = [origin + direction * value for value in (projection.min(), projection.max())]
        candidates.append({"area": float(area), "elongation": round(float(long_side / short_side), 2),
                           "axis": [round(float(vx), 5), round(float(vy), 5)],
                           "endpoints": [np.round(point, 2).tolist() for point in ends]})
    if not candidates:
        return None
    return max(candidates, key=lambda item: item["area"])


def choose_tip(candidate: dict[str, Any], width: int, height: int, centre=None) -> tuple[float, float]:
    """Choose the endpoint nearest the calibrated board centre (image centre fallback)."""
    centre = np.asarray(centre if centre is not None else [width / 2.0, height / 2.0])
    endpoints = [np.array(point, dtype=float) for point in candidate["endpoints"]]
    point = min(endpoints, key=lambda item: float(np.linalg.norm(item - centre)))
    return float(point[0]), float(point[1])


def debug_frame(
    frame: np.ndarray,
    mask: np.ndarray,
    candidate: dict[str, Any] | None,
    camera_id: int,
    reference_motion: float,
    live_motion: float,
    threshold: int,
) -> np.ndarray:
    """Render a cheap live diagnostic overlay for one camera."""
    output = frame.copy()
    changed = mask > 0
    if np.any(changed):
        red = np.zeros_like(output)
        red[:, :, 2] = 255
        output[changed] = cv2.addWeighted(output, 0.35, red, 0.65, 0)[changed]
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cv2.drawContours(output, contours, -1, (0, 210, 255), 2)
    state = "CANDIDATE" if candidate else ("CHANGE" if reference_motion > 0.001 else "IDLE")
    color = (50, 220, 80) if candidate else ((0, 190, 255) if reference_motion > 0.001 else (190, 190, 190))
    if candidate:
        endpoints = np.asarray(candidate["endpoints"], dtype=np.int32)
        cv2.line(output, tuple(endpoints[0]), tuple(endpoints[1]), (255, 180, 0), 3)
        tip = tuple(int(value) for value in candidate["tip"])
        cv2.drawMarker(output, tip, (0, 0, 255), cv2.MARKER_CROSS, 30, 3)
        for name, color in (("ai_tip", (255, 80, 255)), ("opencv_tip", (255, 220, 50))):
            if candidate.get(name):
                point = tuple(round(value) for value in candidate[name])
                cv2.drawMarker(output, point, color, cv2.MARKER_TILTED_CROSS, 22, 2)
    cv2.rectangle(output, (0, 0), (output.shape[1], 62), (8, 10, 14), -1)
    cv2.putText(output, f"Camera {camera_id}: {state}", (12, 25), cv2.FONT_HERSHEY_SIMPLEX, 0.65, color, 2)
    cv2.putText(output, f"reference {reference_motion * 100:.2f}%  live {live_motion * 100:.2f}%  threshold {threshold}  contours {len(contours)}", (12, 51), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (225, 225, 225), 1)
    return output


class DetectionManager:
    def __init__(self, cameras: CameraManager, config: ConfigStore):
        self.cameras = cameras
        self.config = config
        self.dataset_dir = Path(__import__("os").getenv("VISION_DATASET_DIR", "/data/datasets"))
        self._lock = threading.RLock()
        self.ai = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._running = False
        self._settings = dict(DEFAULT_SETTINGS)
        self._references: dict[int, np.ndarray] = {}
        self._camera_tokens = {}
        self._event_tokens = {}
        self._event_evidence = {}
        self._turn_id = uuid.uuid4().hex
        self._throw_number = 0
        self._test_darts: list[dict[str, Any]] = []
        # Clear-board snapshots per camera, kept while no test dart is on the board. A full test turn compares the
        # live view with them to notice that the darts were removed.
        self._clear_frames: dict[int, np.ndarray] = {}
        self._empty_since: float | None = None
        self._rearmed_at = 0.0
        # Video analysis state, used only by the detection thread except `_pending`, which reset() also clears.
        # `_tracks` keeps the last pictures per camera with their mask and OpenCV candidate. `_pending` maps a camera
        # to the time a change on it first went unexplained.
        self._tracks: dict[int, deque] = {}
        self._pending: dict[int, float] = {}
        self._last_recheck = 0.0
        # One worker per camera so the tip model runs for all cameras at once, and the thread that adds the
        # model's comparison tip to an already published throw.
        self._pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="vision-ai")
        self._compare_thread: threading.Thread | None = None
        # A pending "look at the board again" request and the outcome of the last one (shown in the status).
        self._recheck_request: dict | None = None
        self._recheck_state: dict = {}
        self._metrics = {"processing_fps": 0.0, "processing_cycles": 0.0, "latency_ms": 0.0}
        self._last_frames: dict[int, np.ndarray] = {}
        self._motion_started: float | None = None
        self._last_event: dict[str, Any] | None = None
        self._history: deque[dict[str, Any]] = deque(maxlen=20)
        # Per-camera observations from throws the user accepted or corrected.
        # They outlive the 20-throw history so a tuning session can span a whole evening.
        self._reviews: deque[dict[str, Any]] = deque(maxlen=REVIEW_SAMPLE_LIMIT)
        self._subscribers: set[Any] = set()
        self._frames_processed = 0
        self._last_motion = 0.0
        self._last_cycle = 0.0
        self._last_error = ""
        self._debug_jpegs: dict[int, bytes] = {}
        self._debug_sequences: dict[int, int] = {}
        self._debug_status: dict[int, dict[str, Any]] = {}
        self._debug_ready = threading.Condition(self._lock)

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
                if key == "debug" and value != self._settings[key]:
                    log("DEBUG" if value else "INFO", "detection", "Debug mode enabled" if value else "Debug mode disabled")
                self._settings[key] = value
            return dict(self._settings)

    def status(self) -> dict:
        with self._lock:
            last = self._last_event
            status = {"running": self._running, "settings": dict(self._settings), "latest": last, "history_count": len(self._history), "references": sorted(self._references), "frames_processed": self._frames_processed, "last_motion": round(self._last_motion, 5), "last_cycle": self._last_cycle, "last_error": self._last_error, "debug_cameras": list(self._debug_status.values()), "turn_id": self._turn_id, "rearmed_at": self._rearmed_at, "recheck": dict(self._recheck_state), **self._metrics}
            status["test_darts"] = []
            for dart in self._test_darts:
                result = dart.get("correction", dart)
                status["test_darts"].append({"id": dart["id"], "code": result["code"], "score": result["score"],
                                             "manual": dart.get("manual", False)})
        status["cameras"] = self.cameras.statuses()
        return status

    def start(self) -> dict:
        with self._lock:
            if self._running:
                return self.status()
            self.reset()
            self._debug_status.clear()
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
            self._last_frames.clear()
            self._pending.clear()
            self._debug_jpegs.clear()
            self._debug_status.clear()
            self._stop.set()
            thread = self._thread
        if thread and thread.is_alive():
            thread.join(timeout=2)
        return self.status()

    def reset(self) -> dict:
        with self._lock:
            self._turn_id = uuid.uuid4().hex
            self._throw_number = 0
            self._test_darts.clear()
            self._clear_frames.clear()
            self._empty_since = None
            self._references.clear()
            self._camera_tokens.clear()
            self._pending.clear()
            self._recheck_request = None
            self._recheck_state = {}
            self._last_event = None
            self._motion_started = None
            self._last_error = ""
            self._last_frames.clear()
            return self.status()

    def add_test_dart(self, turn_id: str, dart_ids: list[str], code: str = "Miss") -> dict:
        """Add a dart to the test turn by hand, for example one the cameras did not see.

        `dart_ids` must be the darts the caller currently sees, so a turn that changed in between is not edited blindly.
        """
        result = score_for_code(code)
        with self._lock:
            if not self._running or self._settings["mode"] != "preview":
                raise ValueError("Start live test detection before recording a dart")
            if turn_id != self._turn_id or dart_ids != [dart["id"] for dart in self._test_darts]:
                raise ValueError("The test turn changed. Review the dart slots before recording a dart")
            if len(self._test_darts) >= TEST_DART_LIMIT:
                raise ValueError("Reset the test turn before recording another dart")
            if self._motion_started is not None:
                raise ValueError("Wait for the cameras to settle before recording a dart")
            self._test_darts.append({"id": uuid.uuid4().hex, "code": result["code"], "score": result["score"], "manual": True})
            return self.status()

    def record_test_miss(self, turn_id: str, dart_ids: list[str]) -> dict:
        """Add a dart that missed the board to the test turn."""
        return self.add_test_dart(turn_id, dart_ids, "Miss")

    def edit_test_dart(self, turn_id: str, dart_id: str, action: str, code: str | None = None) -> dict:
        """Confirm, correct (to the field `code`) or remove one dart of the test turn, detected or added by hand.

        A detected dart goes through the normal review so the answer also teaches the accuracy statistics; a dart
        added by hand is simply changed or dropped.
        """
        if action not in {"accept", "correct", "remove"}:
            raise ValueError("Unknown dart action")
        result = score_for_code(code) if action == "correct" else None
        with self._lock:
            if turn_id != self._turn_id:
                raise ValueError("The test turn changed. Review the dart slots first")
            dart = next((item for item in self._test_darts if item["id"] == dart_id), None)
            if dart is None:
                raise ValueError("That dart is no longer part of the test turn")
            if dart.get("manual"):
                if action == "remove":
                    self._test_darts = [item for item in self._test_darts if item["id"] != dart_id]
                elif action == "correct":
                    dart.update({"code": result["code"], "score": result["score"]})
                return self.status()
            self.event_action(dart_id, {"accept": "accept", "correct": "correct", "remove": "reject"}[action],
                              {"code": code} if action == "correct" else None)
            return self.status()

    def request_recheck(self, turn_id: str) -> dict:
        """Ask the detector to look at the board again right now, for a dart that was not recognized.

        The next detection cycle compares the live pictures with the empty board of this turn (or the last reference
        when there is none), ignores the darts already scored, and proposes what is left. The outcome appears as
        `recheck` in the status.
        """
        with self._lock:
            if not self._running:
                raise ValueError("Start detection before checking the board again")
            if turn_id != self._turn_id:
                raise ValueError("The test turn changed. Review the dart slots first")
            self._recheck_request = {"turn_id": turn_id, "requested_at": time.time()}
            self._recheck_state = {"requested_at": self._recheck_request["requested_at"], "finished_at": None, "found": None}
            return self.status()

    def diagnostic_frames(self, camera_id):
        with self._lock:
            return self._references.get(camera_id), self._last_frames.get(camera_id)

    def debug_image(self, camera_id: int, after_sequence: int | None = None, wait_seconds: float = 2.0) -> tuple[int, bytes | None]:
        with self._debug_ready:
            if camera_id not in self._debug_jpegs or (after_sequence is not None and self._debug_sequences.get(camera_id, 0) <= after_sequence):
                self._debug_ready.wait_for(
                    lambda: camera_id in self._debug_jpegs and (after_sequence is None or self._debug_sequences.get(camera_id, 0) > after_sequence),
                    timeout=wait_seconds,
                )
            return self._debug_sequences.get(camera_id, 0), self._debug_jpegs.get(camera_id)

    def _publish_debug(self, camera_id: int, frame: np.ndarray, status: dict[str, Any]) -> None:
        ok, encoded = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 78])
        if not ok:
            return
        with self._debug_ready:
            self._debug_jpegs[camera_id] = encoded.tobytes()
            self._debug_sequences[camera_id] = self._debug_sequences.get(camera_id, 0) + 1
            self._debug_status[camera_id] = status
            self._debug_ready.notify_all()

    def subscribe(self, queue: Any) -> None:
        with self._lock:
            self._subscribers.add(queue)

    def unsubscribe(self, queue: Any) -> None:
        with self._lock:
            self._subscribers.discard(queue)

    def events(self) -> list[dict]:
        with self._lock:
            return list(self._history)

    def event_image(self, event_id, filename):
        with self._lock:
            return self._event_evidence.get(event_id, {}).get(filename)

    def save_event(self, event_id: str) -> dict:
        """Persist one frozen throw and its camera evidence for evaluation."""
        with self._lock:
            event = next((item for item in self._history if item["id"] == event_id), None)
            if event is None:
                raise KeyError(event_id)
            self._persist_dataset(event, force=True)
            return event

    def tune_proposals(self, reviews: list[dict]) -> dict:
        """Use recent frozen detections and explicitly checked camera references."""
        observations: dict[int, list[dict]] = {1: [], 2: [], 3: []}
        with self._lock:
            events = {item["id"]: item for item in self._history}
            for review in reviews:
                event = events.get(review["event_id"])
                if not event:
                    raise ValueError("A reviewed throw has expired. Start a new tuning session")
                good = set(review["correct_camera_ids"])
                wrong = set(review["adjust_camera_ids"])
                if not good or not wrong or good & wrong or not good | wrong <= {1, 2, 3}:
                    raise ValueError("Mark at least one correct and one incorrect camera for each throw")
                results = {item["camera_id"]: item for item in event["camera_results"] if "code" in item}
                if not good | wrong <= results.keys():
                    raise ValueError("A selected camera did not locate that dart. Review another throw")
                if any(self.cameras.verification.token(camera_id) != self._event_tokens[event["id"]].get(camera_id)
                       for camera_id in good | wrong):
                    raise ValueError("A camera changed since the throw. Reset tuning and collect fresh throws")
                targets = np.array([[results[camera_id]["board_x_mm"], results[camera_id]["board_y_mm"]] for camera_id in good])
                if np.linalg.norm(targets[:, None] - targets, axis=2).max() > 8:
                    raise ValueError("The checked cameras disagree on a throw. Select one reliable reference camera")
                target = np.median(targets, axis=0).tolist()
                for camera_id in wrong:
                    result = results[camera_id]
                    size = result.get("image_size")
                    if not size:
                        image = decode_jpeg(self._event_evidence[event["id"]].get(f"camera-{camera_id}-after.jpg"))
                        size = [image.shape[1], image.shape[0]] if image is not None else None
                    if not size:
                        raise ValueError("The saved throw image is unavailable. Collect a new throw")
                    observations[camera_id].append({"event_id": event["id"], "tip": result["tip"],
                                                    "image_size": size, "target": target})
        proposals, errors = [], []
        for camera_id, items in observations.items():
            if not items:
                continue
            try:
                proposals.append(propose_camera_tuning(camera_id, items, self.config.calibration(camera_id)))
            except ValueError as exc:
                errors.append({"camera_id": camera_id, "message": str(exc)})
        return {"cameras": proposals, "errors": errors}

    def event_action(self, event_id: str, action: str, correction: dict | None = None) -> dict:
        """Accept, correct or reject one detected throw.

        A correction names either the spot (`board_x_mm`, `board_y_mm`) or just the field (`code`, as typed on the
        keypad). A field-only correction still counts for how often each camera was right but gives no position, so it
        never feeds the alignment tuning. A reviewed throw may be corrected again if the user changes their mind.
        """
        with self._lock:
            event = next((item for item in self._history if item["id"] == event_id), None)
            if not event:
                raise KeyError(event_id)
            if event["decision"] != "pending":
                if event["decision"] == action and (action != "correct" or not correction):
                    return event
                if action not in {"correct", "reject"} or event["decision"] not in {"accept", "correct"}:
                    raise ValueError("This detection was already reviewed")
                self._reviews = deque((item for item in self._reviews if item["event_id"] != event_id), maxlen=REVIEW_SAMPLE_LIMIT)
            if action == "accept":
                for camera_id, token in self._event_tokens[event_id].items():
                    status, _, frame = self.cameras.workers[camera_id].corrected_image()
                    if self.cameras.verification.token(camera_id) != token or not self.cameras.verification.validate_frame(camera_id, status, frame):
                        raise ValueError("A contributing camera changed since detection. Correct the hit manually or reject it.")
            if action == "correct":
                if isinstance(correction, dict) and "code" in correction:
                    correction = {**score_for_code(correction["code"]), "source": "keypad"}
                else:
                    try:
                        x, y = (float(correction[key]) for key in ("board_x_mm", "board_y_mm"))
                        if not np.isfinite([x, y]).all() or max(abs(x), abs(y)) > 1000:
                            raise ValueError
                    except (KeyError, TypeError, ValueError) as exc:
                        raise ValueError("Enter finite board coordinates in millimeters") from exc
                    correction = score_board_point(x, y).as_dict()
            reviewed = {**event, "decision": action}
            if correction:
                reviewed["correction"] = correction
            self._persist_dataset(reviewed)
            event.update(reviewed)
            if action in {"accept", "correct"}:
                self._remember_review(event, action)
            if action == "reject":
                self._test_darts = [dart for dart in self._test_darts if dart["id"] != event_id]
            return reviewed

    def _remember_review(self, event: dict[str, Any], action: str) -> None:
        """Keep each camera's tip next to what the user confirmed. Caller holds the lock.

        A corrected throw gives every camera the true board position. An accepted
        throw only confirms the score. The fused position is one camera's own
        reading, so it would grade a camera against itself. A camera therefore
        gets a reference position from an accepted throw only when at least two
        other cameras agreed on the field and on the spot; otherwise the sample
        counts for right/wrong but has no measured position. A correction that
        names only the field has no position either.
        """
        correction = event.get("correction")
        corrected = action == "correct" and bool(correction)
        actual = correction["code"] if corrected else event.get("code")
        if corrected and "board_x_mm" not in correction:
            shown = [None, None]
        else:
            shown = ([correction["board_x_mm"], correction["board_y_mm"]] if corrected
                     else [event.get("board_x_mm"), event.get("board_y_mm")])
            if None in shown:
                return
        results = [item for item in event.get("camera_results", [])
                   if "code" in item and item.get("image_size") and item.get("tip")]
        tokens = self._event_tokens.get(event["id"], {})
        for result in results:
            if result["camera_id"] not in tokens:
                continue
            truth = shown if corrected and shown[0] is not None else None
            if not corrected and not event.get("uncertain"):
                others = [item for item in results if item["camera_id"] != result["camera_id"] and item["code"] == actual]
                if len(others) >= 2:
                    positions = np.array([[item["board_x_mm"], item["board_y_mm"]] for item in others])
                    if np.linalg.norm(positions[:, None] - positions, axis=2).max() <= 8:
                        truth = np.median(positions, axis=0).tolist()
            self._reviews.append({
                "event_id": event["id"], "camera_id": result["camera_id"], "tip": result["tip"],
                "image_size": result["image_size"], "truth": truth, "event_position": shown,
                "actual_code": actual, "camera_code": result["code"],
                "camera_position": [result["board_x_mm"], result["board_y_mm"]],
                "source": action, "token": tokens[result["camera_id"]],
            })

    def _current_reviews(self) -> list[dict[str, Any]]:
        """Reviews whose camera still has the identity and calibration it had at the throw."""
        return [item for item in self._reviews if self.cameras.verification.token(item["camera_id"]) == item["token"]]

    def review_summary(self) -> dict:
        """Describe how well each camera matched the throws the user reviewed.

        `samples` and `correct` count every reviewed throw. `measured` counts the
        throws that also had a reference position, and only those feed the error
        and `bias_mm` (camera position minus reference, in board millimetres; the
        browser turns it into words, so users never see raw coordinates).
        """
        with self._lock:
            current = self._current_reviews()
            stale = len(self._reviews) - len(current)
            cameras = []
            for camera_id in (1, 2, 3):
                items = [item for item in current if item["camera_id"] == camera_id]
                if not items:
                    continue
                measured = [item for item in items if item["truth"] is not None]
                entry = {"camera_id": camera_id, "samples": len(items), "measured": len(measured),
                         "correct": sum(item["camera_code"] == item["actual_code"] for item in items),
                         "mean_error_mm": None, "bias_mm": None}
                if measured:
                    offsets = np.array([[item["camera_position"][0] - item["truth"][0],
                                         item["camera_position"][1] - item["truth"][1]] for item in measured])
                    entry["mean_error_mm"] = round(float(np.linalg.norm(offsets, axis=1).mean()), 2)
                    entry["bias_mm"] = [round(float(value), 2) for value in offsets.mean(axis=0)]
                cameras.append(entry)
            throws = {}
            for item in current:
                if item["event_position"][0] is None:
                    continue
                entry = throws.setdefault(item["event_id"], {"x": item["event_position"][0], "y": item["event_position"][1],
                                                              "code": item["actual_code"], "source": item["source"], "ok": True})
                entry["ok"] = entry["ok"] and item["camera_code"] == item["actual_code"]
            return {"cameras": cameras, "throws": list(throws.values()), "stale_samples": stale,
                    "minimum_per_camera": MIN_REVIEWS_PER_CAMERA}

    def tune_from_reviews(self) -> dict:
        """Propose a bounded alignment correction per camera from throws with a reference position."""
        with self._lock:
            current = [item for item in self._current_reviews() if item["truth"] is not None]
        proposals, errors, accurate = [], [], []
        for camera_id in (1, 2, 3):
            items = [item for item in current if item["camera_id"] == camera_id]
            if not items:
                continue
            if len(items) < MIN_REVIEWS_PER_CAMERA:
                errors.append({"camera_id": camera_id, "message":
                               f"Only {len(items)} of {MIN_REVIEWS_PER_CAMERA} throws have a known position. "
                               "Choose Fix it and tap where the dart landed, or review throws that several cameras saw."})
                continue
            miss = [np.linalg.norm(np.subtract(item["camera_position"], item["truth"])) for item in items]
            if max(miss) <= ACCURATE_ERROR_MM:
                accurate.append(camera_id)
                continue
            observations = [{"event_id": item["event_id"], "tip": item["tip"], "image_size": item["image_size"],
                             "target": item["truth"]} for item in items]
            try:
                proposals.append(propose_camera_tuning(camera_id, observations, self.config.calibration(camera_id)))
            except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
                errors.append({"camera_id": camera_id, "message": str(exc)})
        return {"cameras": proposals, "errors": errors, "accurate": accurate}

    def clear_reviews(self) -> dict:
        with self._lock:
            self._reviews.clear()
        return self.review_summary()

    def _run(self) -> None:
        """Keep the detector alive and expose worker exceptions to the UI."""
        while not self._stop.is_set():
            try:
                self._run_loop()
            except Exception as exc:  # detector errors must not fail silently
                with self._lock:
                    self._last_error = f"{type(exc).__name__}: {exc}"
                log("ERROR", "detection", self._last_error)
                self._stop.wait(1.0)

    def _run_loop(self) -> None:
        previous_cycle = time.monotonic()
        while not self._stop.wait(float(self._settings["poll_seconds"])):
            cycle = time.monotonic()
            with self._lock:
                if not self._running:
                    continue
                settings = dict(self._settings)
                references = dict(self._references)
                turn_id = self._turn_id
                old_tokens = dict(self._camera_tokens)
                last_frames = dict(self._last_frames)
            ai_settings = self.ai.settings() if self.ai else None
            video = (ai_settings or {}).get("analysis", "video") == "video"
            if not video and self._tracks:
                self._tracks.clear()
            current: dict[int, np.ndarray] = {}
            masks: dict[int, np.ndarray] = {}
            candidates: dict[int, dict[str, Any]] = {}
            tokens = {}
            captures = {}
            live_motion = 0.0
            threshold = sensitivity_threshold(int(settings["sensitivity"]))
            for camera_id, worker in self.cameras.workers.items():
                token = self.cameras.verification.token(camera_id)
                if not token and not settings["debug"]:
                    continue
                capture, _, frame = worker.corrected_image()
                if frame is None:
                    continue
                current[camera_id] = frame
                tokens[camera_id] = token
                captures[camera_id] = capture
                previous = references.get(camera_id) if camera_id in old_tokens and token == old_tokens[camera_id] else None
                if previous is None:
                    references[camera_id] = frame
                    continue
                mask = difference_mask(previous, frame, threshold)
                masks[camera_id] = mask
                camera_reference_motion = float(np.count_nonzero(mask)) / mask.size
                last_frame = last_frames.get(camera_id)
                camera_live_motion = 0.0
                if last_frame is not None:
                    live_mask = difference_mask(last_frame, frame, threshold)
                    camera_live_motion = float(np.count_nonzero(live_mask)) / live_mask.size
                    if token:
                        live_motion = max(live_motion, camera_live_motion)
                candidate = detect_tip(mask, int(settings["min_area"]))
                if candidate:
                    centre = None
                    if token:
                        calibration = self.config.calibration(camera_id)
                        centre = BoardProjection.from_calibration(calibration, frame.shape[1], frame.shape[0]).board_to_image(0, 0)
                    candidate["tip"] = choose_tip(candidate, frame.shape[1], frame.shape[0], centre)
                    if token:
                        candidates[camera_id] = candidate
                if video and token:
                    self._tracks.setdefault(camera_id, deque(maxlen=VIDEO_WINDOW)).append(
                        {"time": cycle, "reference": previous, "frame": frame, "mask": mask, "candidate": candidate})
                if settings["debug"]:
                    status = {"camera_id": camera_id, "candidate": candidate is not None, "reference_motion": round(camera_reference_motion, 5), "live_motion": round(camera_live_motion, 5), "mask_pixels": int(np.count_nonzero(mask)), "threshold": threshold, "contours": len(cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0])}
                    self._publish_debug(camera_id, debug_frame(frame, mask, candidate, camera_id, camera_reference_motion, camera_live_motion, threshold), status)
            with self._lock:
                if turn_id != self._turn_id or not self._running:
                    continue
                self._last_frames = current
                self._camera_tokens = tokens
                self._references = {key: references[key] for key in current}
                self._frames_processed += len(current)
                self._last_motion = live_motion
                self._last_cycle = time.time()
                elapsed = max(.001, cycle - previous_cycle)
                self._metrics = {"processing_fps": round(len(current) / elapsed, 2), "processing_cycles": round(1 / elapsed, 2),
                                 "latency_ms": round((time.monotonic() - cycle) * 1000, 1)}
                previous_cycle = cycle
                now = time.monotonic()
                if live_motion > 0.003:
                    self._motion_started = now
                settled = bool(self._motion_started and now - self._motion_started >= float(settings["stabilization_seconds"]))
                # Video analysis keeps looking at a change nobody could explain instead of absorbing it at once.
                recheck = (video and not settled and self._motion_started is None and bool(self._pending)
                           and live_motion <= 0.003 and now - self._last_recheck >= RECHECK_INTERVAL)
                if recheck:
                    self._last_recheck = now
                pending = set(self._pending)
            self._update_clear_state(current, tokens, masks, settings, threshold, live_motion, turn_id)
            forced = None
            with self._lock:
                if self._recheck_request and self._recheck_request["turn_id"] == turn_id:
                    forced, self._recheck_request = self._recheck_request, None
            if forced and self._force_recheck(forced, current, tokens, captures, references, threshold, settings, ai_settings, turn_id, cycle):
                settled = recheck = False
            if settled or recheck:
                if video:
                    window = float(settings["stabilization_seconds"]) + 0.2
                    for camera_id in [key for key in current if tokens.get(key) and key in masks]:
                        entries = [item for item in self._tracks.get(camera_id, ())
                                   if item["reference"] is references.get(camera_id) and cycle - item["time"] <= window]
                        fused = fuse_candidates([item["candidate"] for item in entries], vote_tolerance(current[camera_id].shape[1]),
                                                votes_needed(len(entries))) if entries else candidates.get(camera_id)
                        if fused:
                            candidates[camera_id] = fused
                        else:
                            candidates.pop(camera_id, None)
                ai_decides = bool(ai_settings and ai_settings["enabled"] and ai_settings["mode"] != "opencv")
                compare_only = bool(ai_settings and ai_settings["enabled"] and ai_settings["mode"] == "opencv" and ai_settings["comparison"])
                if ai_decides:
                    jobs = {}
                    for camera_id, frame in current.items():
                        if not tokens.get(camera_id) or camera_id not in masks or (recheck and camera_id not in pending):
                            continue
                        # A camera that saw no change cannot confirm a new tip, and its mask would make
                        # motion_crop send the whole frame through the model. Skipping it saves a full inference.
                        if not has_motion(masks[camera_id]):
                            continue
                        pictures = self._ai_pictures(camera_id, references, cycle, window, frame, masks[camera_id]) if video else [(frame, masks[camera_id])]
                        jobs[camera_id] = {"pictures": pictures, "opencv": candidates.get(camera_id)}
                    for camera_id, combined in self._ai_decide(jobs, ai_settings).items():
                        if combined is _KEEP_OPENCV:
                            continue
                        if combined:
                            candidates[camera_id] = combined
                        else:
                            candidates.pop(camera_id, None)
                if recheck:
                    candidates = {key: item for key, item in candidates.items() if key in pending}
                emitted = False
                if candidates:
                    eligible = {key: item for key, item in candidates.items()
                                if self.cameras.verification.token(key) == tokens[key]
                                and self.cameras.verification.validate_frame(key, captures[key], current[key])}
                    event = self._score_candidates(eligible, current, masks)
                    if event["camera_ids"]:
                        event["latency_ms"] = round((time.monotonic() - cycle) * 1000, 1)
                        emitted = self._emit_event(event, current, references, masks, turn_id, tokens)
                        if emitted and compare_only:
                            self._compare_later(event, current, masks, dict(candidates), ai_settings)
                ignored = []
                with self._lock:
                    if turn_id == self._turn_id:
                        adopt = dict(current)
                        full_turn = settings["mode"] == "preview" and len(self._test_darts) >= TEST_DART_LIMIT
                        if video and not emitted and not full_turn:
                            now = time.monotonic()
                            for camera_id in list(adopt):
                                if not tokens.get(camera_id) or camera_id not in masks:
                                    continue
                                if cv2.countNonZero(masks[camera_id]) < int(settings["min_area"]):
                                    self._pending.pop(camera_id, None)
                                elif now - self._pending.setdefault(camera_id, now) < RECHECK_SECONDS:
                                    del adopt[camera_id]
                                else:
                                    self._pending.pop(camera_id)
                                    ignored.append(camera_id)
                        else:
                            self._pending.clear()
                        self._references.update(adopt)
                        self._motion_started = None
                if ignored:
                    log("INFO", "detection", "A change on the board could not be read as a dart and was accepted as background", cameras=ignored)

    def _force_recheck(self, request: dict, current: dict[int, np.ndarray], tokens: dict, captures: dict,
                       references: dict[int, np.ndarray], threshold: int, settings: dict, ai_settings: dict | None,
                       turn_id: str, cycle: float) -> bool:
        """Look at the board again on request and propose a dart nobody has scored yet. Returns True when one was published.

        Pictures are compared with the empty board of this turn when there is one (a dart that was swallowed into the
        running reference still shows up against it), otherwise with the reference. Regions that belong to darts already
        scored this turn are ignored, so only an unseen dart can come out. Fusion over several pictures is skipped: the
        user is looking at the board and asked, so a single clear picture is enough.
        """
        min_area = int(settings["min_area"])
        with self._lock:
            clear = dict(self._clear_frames) if settings["mode"] == "preview" else {}
            known: dict[int, list] = {}
            for event in self._history:
                if event.get("turn_id") == turn_id and event.get("decision") != "reject":
                    for result in event.get("camera_results", []):
                        if result.get("tip") and "camera_id" in result:
                            known.setdefault(result["camera_id"], []).append(result["tip"])
        masks: dict[int, np.ndarray] = {}
        candidates: dict[int, dict[str, Any]] = {}
        for camera_id, frame in current.items():
            if not tokens.get(camera_id):
                continue
            base = clear.get(camera_id)
            if base is None or base.shape != frame.shape:
                base = references.get(camera_id)
            if base is None or base.shape != frame.shape:
                continue
            mask = drop_known_darts(difference_mask(base, frame, threshold), known.get(camera_id, []))
            reference = references.get(camera_id)
            if (base is not reference and reference is not None and reference.shape == frame.shape
                    and cv2.countNonZero(mask) > RECHECK_MAX_CLEAR_DIFFERENCE * mask.size):
                # The light changed since the empty-board snapshot was taken, so it cannot be compared any more.
                mask = drop_known_darts(difference_mask(reference, frame, threshold), known.get(camera_id, []))
            masks[camera_id] = mask
            candidate = detect_tip(mask, min_area)
            if candidate:
                calibration = self.config.calibration(camera_id)
                centre = BoardProjection.from_calibration(calibration, frame.shape[1], frame.shape[0]).board_to_image(0, 0)
                candidate["tip"] = choose_tip(candidate, frame.shape[1], frame.shape[0], centre)
                candidates[camera_id] = candidate
        if ai_settings and ai_settings["enabled"] and ai_settings["mode"] != "opencv":
            jobs = {camera_id: {"pictures": [(current[camera_id], mask)], "opencv": candidates.get(camera_id)}
                    for camera_id, mask in masks.items() if has_motion(mask)}
            for camera_id, combined in self._ai_decide(jobs, ai_settings).items():
                if combined is _KEEP_OPENCV:
                    continue
                if combined:
                    candidates[camera_id] = combined
                else:
                    candidates.pop(camera_id, None)
        emitted = False
        event: dict[str, Any] = {}
        eligible = {key: item for key, item in candidates.items()
                    if self.cameras.verification.token(key) == tokens[key]
                    and self.cameras.verification.validate_frame(key, captures[key], current[key])}
        if eligible:
            event = self._score_candidates(eligible, current, masks)
            if event["camera_ids"]:
                event["latency_ms"] = round((time.monotonic() - cycle) * 1000, 1)
                event["rechecked"] = True
                emitted = self._emit_event(event, current, references, masks, turn_id, tokens)
        with self._lock:
            if turn_id == self._turn_id:
                self._recheck_state = {"requested_at": request["requested_at"], "finished_at": time.time(), "found": emitted,
                                       "code": event.get("code") if emitted else None}
                if emitted:
                    self._references.update(current)
                    self._pending.clear()
                    self._motion_started = None
        log("INFO", "detection", "Board checked again on request", found=emitted, code=event.get("code") if emitted else None)
        return emitted

    def _ai_decide(self, jobs: dict[int, dict], ai_settings: dict) -> dict[int, Any]:
        """Run the tip model for every camera in `jobs` at the same time and combine each result with OpenCV's.

        A job holds `pictures` (settled `(frame, mask)` pairs, newest last) and the camera's `opencv` candidate. The
        newest picture is judged first; a second picture is only judged when the model and OpenCV disagree (or one
        found a dart and the other did not), which halves the usual cost of video analysis. Returns, per camera, the
        combined candidate, None when neither engine found a dart, or `_KEEP_OPENCV` when inference failed.
        """
        mode = ai_settings["mode"]

        def judge(item):
            camera_id, job = item
            frame = job["pictures"][-1][0]
            ok, first = self._ai_tip(camera_id, *job["pictures"][-1])
            if not ok:
                return camera_id, _KEEP_OPENCV
            found = [first]
            if len(job["pictures"]) > 1 and ai_disagrees(first, job["opencv"]):
                ok, second = self._ai_tip(camera_id, *job["pictures"][0])
                if ok:
                    found.append(second)
            ai_candidate = fuse_ai_tips(found, vote_tolerance(frame.shape[1])) if len(found) > 1 else first
            combined = combine_tip(ai_candidate, job["opencv"], mode)
            if combined:
                combined["model"] = ai_settings["tip_model"]
            return camera_id, combined

        return dict(self._pool.map(judge, jobs.items()))

    def _compare_later(self, event: dict, frames: dict[int, np.ndarray], masks: dict[int, np.ndarray],
                       candidates: dict[int, dict], ai_settings: dict) -> None:
        """Run the tip model after the score was published and add its tip to the event for comparison.

        In "OpenCV only + compare" mode the model never changes the score, so the throw must not wait for it. The
        result fills `ai_tip`, `tip_difference_px` and friends of each camera result and the AI diagnostics picture
        a moment later.
        """
        if self._compare_thread and self._compare_thread.is_alive():
            return

        def work():
            def compare(result):
                camera_id = result.get("camera_id")
                if camera_id not in frames or camera_id not in masks or camera_id not in candidates or not has_motion(masks[camera_id]):
                    return
                ok, ai_candidate = self._ai_tip(camera_id, frames[camera_id], masks[camera_id])
                if not ok:
                    return
                combined = combine_tip(ai_candidate, candidates[camera_id], "comparison")
                if not combined:
                    return
                picture = None
                if combined.get("ai_tip"):
                    done, payload = cv2.imencode(".jpg", tip_overlay(frames[camera_id], combined["ai_tip"], "AI tip"), [cv2.IMWRITE_JPEG_QUALITY, 80])
                    picture = payload.tobytes() if done else None
                with self._lock:
                    result.update({key: combined[key] for key in ("ai_tip", "opencv_tip", "ai_confidence", "tip_difference_px",
                                                                 "ai_disagreement", "ai_missed") if key in combined})
                    result["model"] = ai_settings["tip_model"]
                    files = event.get("diagnostics", {}).get(str(camera_id))
                    if picture and files is not None and event["id"] in self._event_evidence:
                        name = f"camera-{camera_id}-ai.jpg"
                        files["ai"] = name
                        self._event_evidence[event["id"]][name] = picture

            for result in [item for item in event["camera_results"] if "code" in item]:
                compare(result)

        self._compare_thread = threading.Thread(target=work, name="vision-ai-compare", daemon=True)
        self._compare_thread.start()

    def _ai_tip(self, camera_id: int, frame: np.ndarray, mask: np.ndarray) -> tuple[bool, dict[str, Any] | None]:
        """Run the tip model on the changed region of one picture.

        Returns (True, candidate-or-None) when the model ran, and (False, None) when inference failed, in which case
        the caller keeps the OpenCV result.
        """
        try:
            crop, offset = motion_crop(frame, mask)
            predictions = restore_prediction_coordinates(self.ai.predict("tip", crop), offset)
            return True, new_dart_tip(predictions, mask)
        except ValueError as exc:
            log("WARNING", "ai", f"AI tip inference failed; using OpenCV: {exc}", camera_id)
            return False, None

    def _ai_pictures(self, camera_id: int, references: dict, cycle: float, window: float,
                     frame: np.ndarray, mask: np.ndarray) -> list[tuple[np.ndarray, np.ndarray]]:
        """Pick up to VIDEO_AI_PICTURES settled pictures (latest and a middle one) to run the model on.

        Only pictures taken against the current reference and showing a change qualify, because the model is
        cropped to the changed region. Falls back to the current picture.
        """
        usable = [(item["frame"], item["mask"]) for item in self._tracks.get(camera_id, ())
                  if item["reference"] is references.get(camera_id) and cycle - item["time"] <= window and has_motion(item["mask"])]
        if not usable:
            return [(frame, mask)]
        indexes = sorted({len(usable) - 1, (len(usable) - 1) // 2})[-VIDEO_AI_PICTURES:]
        return [usable[index] for index in indexes]

    def _update_clear_state(self, current: dict[int, np.ndarray], tokens: dict, masks: dict[int, np.ndarray],
                            settings: dict, threshold: int, live_motion: float, turn_id: str) -> None:
        """Remember what the empty board looks like, and start a new test turn once a full turn is cleared again.

        While no test dart is on the board and the live view still matches the last reference, the current frames
        become the clear-board snapshots. After the third test dart, the turn restarts when every verified camera
        shows the snapshot again (no change above `min_area`) and nothing moves for at least one second. The frames
        compared are the same ones scoring uses, so a camera that cannot score is never consulted.
        """
        min_area = int(settings["min_area"])
        with self._lock:
            if turn_id != self._turn_id or not self._running or settings["mode"] != "preview":
                return
            darts = len(self._test_darts)
            clear = dict(self._clear_frames)
        verified = [camera_id for camera_id, token in tokens.items() if token and camera_id in current]
        if not verified:
            return
        if darts == 0:
            if all(camera_id in masks and cv2.countNonZero(masks[camera_id]) < min_area for camera_id in verified):
                # Keep a snapshot that no longer matches the live view: a dart that went unnoticed would otherwise be
                # absorbed into the "empty board" and could not be found again by a recheck.
                snapshots = {}
                for camera_id in verified:
                    old = clear.get(camera_id)
                    unchanged = (old is not None and old.shape == current[camera_id].shape
                                 and cv2.countNonZero(difference_mask(old, current[camera_id], threshold)) < min_area)
                    snapshots[camera_id] = current[camera_id] if old is None or old.shape != current[camera_id].shape or unchanged else old
                with self._lock:
                    if turn_id == self._turn_id:
                        self._clear_frames = snapshots
                        self._empty_since = None
            return
        comparable = [camera_id for camera_id in verified
                      if camera_id in clear and clear[camera_id].shape == current[camera_id].shape]
        cleared = (darts >= TEST_DART_LIMIT and bool(comparable) and live_motion < CLEAR_MOTION_LIMIT and all(
            cv2.countNonZero(difference_mask(clear[camera_id], current[camera_id], threshold)) < min_area
            for camera_id in comparable))
        now = time.monotonic()
        with self._lock:
            if turn_id != self._turn_id or not self._running:
                return
            if not cleared:
                self._empty_since = None
                return
            if self._empty_since is None:
                self._empty_since = now
                return
            if now - self._empty_since < max(CLEAR_BOARD_SECONDS, float(settings["stabilization_seconds"])):
                return
            self._turn_id = uuid.uuid4().hex
            self._throw_number = 0
            self._test_darts.clear()
            self._motion_started = None
            self._empty_since = None
            self._references.update(current)
            self._rearmed_at = time.time()
        log("INFO", "detection", "Board cleared. Test turn restarted", cameras=sorted(comparable))

    def _score_candidates(self, candidates: dict[int, dict[str, Any]], frames: dict[int, np.ndarray], masks: dict[int, np.ndarray]) -> dict[str, Any]:
        # A true contact point projects to the same board position in each
        # view. The opposite shaft endpoint is physically in front of it.
        observations = {}
        for camera_id, candidate in candidates.items():
            frame = frames[camera_id]
            calibration = self.config.calibration(camera_id)
            try:
                projection = BoardProjection.from_calibration(calibration, frame.shape[1], frame.shape[0])
                observations[camera_id] = [(point, np.array(projection.image_to_board(*point))) for point in candidate["endpoints"]]
            except (ValueError, RuntimeError, cv2.error, np.linalg.LinAlgError):
                continue
        best = (1, 0.0)
        agreed_tips = {}
        for choices in observations.values():
            for _, board_position in choices:
                agreement, spread = {}, 0.0
                for camera_id, alternatives in observations.items():
                    point, distance = min(((image, float(np.linalg.norm(board - board_position)))
                                           for image, board in alternatives), key=lambda pair: pair[1])
                    if distance <= 8:
                        agreement[camera_id] = point
                        spread += distance
                merit = len(agreement), -spread
                if merit > best:
                    best, agreed_tips = merit, agreement
        results = []
        for camera_id, candidate in candidates.items():
            frame = frames[camera_id]
            calibration = self.config.calibration(camera_id)
            x, y = agreed_tips.get(camera_id, candidate["tip"])
            try:
                projection = BoardProjection.from_calibration(calibration, frame.shape[1], frame.shape[0])
                result = projection.score_image(x, y, calibration.get("tolerance_mm", 1.0))
                quality = (candidate.get("ai_confidence", 0.0) if candidate.get("method") in {"ai", "hybrid"}
                           else min(1.0, candidate["elongation"] / 8.0))
                item = {"camera_id": camera_id, "tip": [round(x, 2), round(y, 2)], "image_size": [frame.shape[1], frame.shape[0]], "axis": candidate["axis"], "endpoints": candidate["endpoints"], "quality": quality, "mask_pixels": int(np.count_nonzero(masks[camera_id])), **result.as_dict(),
                        **{key: candidate[key] for key in ("method", "model", "ai_tip", "opencv_tip", "ai_confidence", "tip_difference_px", "ai_disagreement", "ai_missed", "ai_keypoints", "votes", "frames", "ai_votes") if key in candidate}}
            except (ValueError, RuntimeError, cv2.error, np.linalg.LinAlgError) as exc:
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
        chosen = max(valid, key=lambda item: item["quality"]) if valid else {}
        agreeing = [item for item in valid if item["code"] == chosen["code"]]
        if len(agreeing) > 1:
            positions = np.array([[item["board_x_mm"], item["board_y_mm"]] for item in agreeing])
            if np.linalg.norm(positions[:, None] - positions, axis=2).max() > 8:
                confidence = "disputed"
            else:
                chosen = score_board_point(*np.median(positions, axis=0)).as_dict()
        return {"id": uuid.uuid4().hex, "timestamp": time.time(), **{key: chosen[key] for key in ("code", "score", "board_x_mm", "board_y_mm", "uncertain") if key in chosen}, "quality": round(quality, 3), "confidence": confidence, "camera_ids": [item["camera_id"] for item in valid], "camera_results": results, "decision": "pending", "mode": self._settings["mode"]}

    def _emit_event(self, event: dict, frames: dict[int, np.ndarray], references: dict[int, np.ndarray], masks: dict[int, np.ndarray], turn_id, tokens) -> bool:
        """Publish a scored throw. Returns True when it was recorded, False when it was dropped (stale turn, full test turn)."""
        with self._lock:
            preview = event.get("mode", self._settings["mode"]) == "preview"
            if event["id"] in self._event_tokens or turn_id != self._turn_id or not self._running or any(
                self.cameras.verification.token(key) != tokens[key] for key in event["camera_ids"]
            ) or (preview and len(self._test_darts) >= TEST_DART_LIMIT):
                return False
            event["turn_id"] = turn_id
        # Encoding several full camera frames can take seconds on a Pi. Keep
        # status, review, and test requests responsive while that work runs.
        evidence = self._encode_evidence(event, frames, references, masks)
        with self._lock:
            if turn_id != self._turn_id or not self._running or any(
                self.cameras.verification.token(key) != tokens[key] for key in event["camera_ids"]
            ) or (preview and len(self._test_darts) >= TEST_DART_LIMIT):
                return False
            self._throw_number += 1
            event["throw_number"] = self._throw_number
            self._event_tokens[event["id"]] = {key: tokens[key] for key in event["camera_ids"]}
            self._event_evidence[event["id"]] = evidence
            self._last_event = event
            self._history.append(event)
            if preview and "score" in event:
                self._test_darts.append(event)
            self._event_tokens = {item["id"]: self._event_tokens[item["id"]] for item in self._history}
            self._event_evidence = {item["id"]: self._event_evidence[item["id"]] for item in self._history}
            try:
                self._persist_dataset(event)
            except OSError as exc:
                log("ERROR", "dataset", str(exc))
            subscribers = list(self._subscribers)
        log("INFO", "detection", f"Proposed {event['code']}", confidence=event["confidence"], cameras=event["camera_ids"], quality=event["quality"])
        for loop, queue in subscribers:
            if not loop.is_closed():
                loop.call_soon_threadsafe(self._enqueue, queue, event)
        return True

    @staticmethod
    def _enqueue(queue, event):
        if queue.full():
            queue.get_nowait()
        queue.put_nowait(event)

    def _encode_evidence(self, event, frames, references, masks):
        encoded = {}
        event["diagnostics"] = {}
        results = {result["camera_id"]: result for result in event["camera_results"]}
        for camera_id, frame in frames.items():
            result = results.get(camera_id, {})
            candidate = result if "endpoints" in result else None
            mask = masks.get(camera_id)
            if mask is None:
                mask = np.zeros(frame.shape[:2], dtype=np.uint8)
            annotated = debug_frame(frame, mask, candidate, camera_id, 0, 0, 0)
            samples = {"before": references.get(camera_id, frame), "after": frame, "mask": mask, "annotated": annotated}
            if result.get("ai_tip"):
                samples["ai"] = tip_overlay(frame, result["ai_tip"], "AI tip")
            opencv_tip = result.get("opencv_tip") or (result.get("tip") if result.get("method", "opencv") == "opencv" else None)
            if opencv_tip:
                samples["opencv"] = tip_overlay(frame, opencv_tip, "OpenCV tip")
            if result.get("tip"):
                samples["final"] = tip_overlay(frame, result["tip"], f'Final {event.get("code", "?")}')
            files = {}
            for name, image in samples.items():
                if max(image.shape[:2]) > 1280:
                    factor = 1280 / max(image.shape[:2])
                    image = cv2.resize(image, None, fx=factor, fy=factor, interpolation=cv2.INTER_AREA)
                suffix = ".png" if name == "mask" else ".jpg"
                ok, payload = cv2.imencode(suffix, image, [cv2.IMWRITE_JPEG_QUALITY, 80] if suffix == ".jpg" else [])
                if ok:
                    filename = f"camera-{camera_id}-{name}{suffix}"
                    files[name] = filename
                    encoded[filename] = payload.tobytes()
            event["diagnostics"][str(camera_id)] = files
        return encoded

    def _persist_dataset(self, event: dict, *, force: bool = False) -> None:
        if not (force or self._settings["record_dataset"] or self._settings["debug"] or event.get("decision") != "pending"):
            return
        directory = self.dataset_dir / str(event["id"])
        directory.mkdir(parents=True, exist_ok=True)
        for filename, image in self._event_evidence.get(event["id"], {}).items():
            path = directory / filename
            if not path.exists():
                path.write_bytes(image)
        temporary = directory / "event.tmp"
        temporary.write_text(json.dumps(event, indent=2) + "\n", encoding="utf-8")
        temporary.replace(directory / "event.json")
