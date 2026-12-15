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

"""Settings assistant: tune a camera's image controls so the detection models see the board as well as possible.

The assistant works inside the normal reversible camera-settings preview. It hill-climbs over the controls the camera
offers (exposure, brightness, contrast, gamma, gain, saturation, hue, sharpness, white balance, backlight), one control at
a time. Each trial sets the control, waits for fresh frames and scores the live image. The score is the local calibration
model's confidence in the board landmarks it finds (ring points, bull and the 20 and 3), blended with an OpenCV image-quality
measure. Without a usable model, only the OpenCV measure is used. When the search ends, the best settings stay in the
preview until the user keeps or reverts them, exactly like the manual hardware controls.
"""
from __future__ import annotations

import base64
import threading
import time
from typing import Callable

import cv2
import numpy as np

from .camera_optimize import analyze_image
from .diagnostics import log

# Controls worth tuning for detection, most influential first. Focus, zoom, pan and tilt are deliberately left alone.
TUNABLE_CONTROLS = ("exposure_time_absolute", "exposure_absolute", "brightness", "contrast", "gamma", "gain", "saturation",
                    "hue", "sharpness", "white_balance_temperature", "backlight_compensation")
# Landmark classes of the calibration model, and roughly how many it finds on a clean board.
LANDMARK_CLASSES = frozenset({"cal", "cal1", "cal2", "cal3", "bull", "20", "3"})
EXPECTED_LANDMARKS = 80
# The first search step is this fraction of a control's range, and a change must beat the best score by this margin.
STEP_FRACTION = 0.2
MIN_GAIN = 0.01
MAX_STEPS_PER_DIRECTION = 3
# Frames to let pass after a control change, so exposure and white balance have settled.
SETTLE_FRAMES = 5
# Weight of the model confidence against the OpenCV quality measure when both are available.
MODEL_WEIGHT = 0.8

Evaluate = Callable[[], float]


def tunable_controls(controls: dict) -> list[str]:
    """Names of the adjustable numeric controls worth tuning, in tuning order."""
    names = []
    for name in TUNABLE_CONTROLS:
        control = controls.get(name)
        if (control and control.get("type") == "int" and not control.get("inactive")
                and control.get("max", 0) > control.get("min", 0)):
            names.append(name)
    return names


def snap(control: dict, value: float) -> int:
    """Clamp a value into the control's range and onto its step grid."""
    minimum, maximum = int(control["min"]), int(control["max"])
    step = max(1, int(control.get("step", 1)))
    value = min(maximum, max(minimum, value))
    return min(maximum, minimum + round((value - minimum) / step) * step)


def climb(controls: dict, names: list[str], evaluate: Evaluate, apply: Callable[[dict], None],
          should_stop: Callable[[], bool], report: Callable[[str, int, float], None]) -> dict:
    """Hill-climb the named controls and leave the camera at the best settings found.

    `evaluate` scores the live image, `apply` sets controls and waits for fresh frames, `should_stop` aborts the search and
    `report(name, value, score)` is called after every trial. A change is accepted only when it beats the best score by
    `MIN_GAIN`; a control is searched in one direction, continuing while it keeps improving. The result holds the
    `baseline` and `best` scores and the `changes` mapping from control name to its final value.
    """
    baseline = best = evaluate()
    values = {name: int(controls[name]["value"]) for name in names}
    for name in names:
        if should_stop():
            break
        control = controls[name]
        delta = snap(control, control["min"] + max(1, (control["max"] - control["min"]) * STEP_FRACTION)) - int(control["min"])
        delta = max(delta, int(control.get("step", 1)))
        for direction in (1, -1):
            improved = False
            for _ in range(MAX_STEPS_PER_DIRECTION):
                if should_stop():
                    break
                candidate = snap(control, values[name] + direction * delta)
                if candidate == values[name]:
                    break
                apply({name: candidate})
                score = evaluate()
                report(name, candidate, score)
                if score > best + MIN_GAIN:
                    best, values[name], improved = score, candidate, True
                else:
                    break
            if improved:
                break
        # The last trial may have been worse than the value we keep, so put the kept value back.
        apply({name: values[name]})
    return {"baseline": baseline, "best": best,
            "changes": {name: value for name, value in values.items() if value != int(controls[name]["value"])}}


def model_score(detections: list[dict]) -> float:
    """Confidence of the calibration model in the board landmarks it found, from 0 to 1.

    It rewards both how many landmarks are found and how sure the model is, so a washed-out or too-dark picture that
    loses landmarks scores lower than a clear one."""
    total = sum(float(item.get("confidence", 0)) for item in detections if item.get("class") in LANDMARK_CLASSES)
    return min(1.0, total / EXPECTED_LANDMARKS)


def image_score(image: np.ndarray) -> float:
    """OpenCV quality of the board picture (sharpness, edge contrast, clipping) scaled to 0..1."""
    return min(1.0, max(0.0, analyze_image(image)["measurements"]["score"] / 75.0))


def _jpeg(image: np.ndarray) -> str:
    height, width = image.shape[:2]
    if width > 640:
        image = cv2.resize(image, (640, round(height * 640 / width)), interpolation=cv2.INTER_AREA)
    return base64.b64encode(cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 82])[1].tobytes()).decode()


class SettingsAssistant:
    """Runs and tracks one tuning job per camera. See the module description for the method."""

    def __init__(self, cameras, ai, detection_running: Callable[[], bool], *, settle_frames: int = SETTLE_FRAMES):
        self.cameras = cameras
        self.ai = ai
        self.detection_running = detection_running
        self.settle_frames = settle_frames
        self._lock = threading.RLock()
        self._jobs: dict[int, dict] = {}
        self._threads: dict[int, threading.Thread] = {}

    def _fresh(self, worker, connection: str):
        """Return a live frame captured after `settle_frames` newer frames, so a control change has taken effect."""
        status, sequence, _ = worker.corrected_image()
        image = None
        for _ in range(self.settle_frames):
            status, sequence, image = worker.corrected_image(sequence, wait_seconds=1.5)
            if image is None:
                raise ValueError("No fresh camera frames arrived. Check that the camera is streaming.")
            if status["connection"] != connection:
                raise ValueError("The camera reconnected during the assistant. Start it again.")
        return image.copy()

    def _score(self, job: dict, image: np.ndarray) -> float:
        quality = image_score(image)
        if job["engine"] != "ai":
            return quality
        try:
            return MODEL_WEIGHT * model_score(self.ai.predict("calibration", image)) + (1 - MODEL_WEIGHT) * quality
        except ValueError:
            # The model stopped working mid-run. Fall back so that the scores stay comparable from here on.
            job["engine"], job["note"] = "opencv", "The AI model became unavailable, so the rest was scored with OpenCV."
            return quality

    def start(self, camera_id: int) -> dict:
        """Begin tuning one camera in the background. Raises ValueError when it cannot start."""
        with self._lock:
            current = self._jobs.get(camera_id)
            if current and current["state"] in {"running", "ready"}:
                raise ValueError("The settings assistant is already open for this camera")
            if self.detection_running():
                raise ValueError("Stop detection on the Test tab first. The assistant changes the live picture.")
            job = {"state": "running", "camera_id": camera_id, "message": "Preparing the camera...", "engine": "opencv",
                   "note": "", "progress": {"done": 0, "total": 0, "current": ""}, "token": None, "baseline": None,
                   "best": None, "changes": [], "trials": [], "before_image": None, "after_image": None,
                   "cancel": threading.Event()}
            self._jobs[camera_id] = job
            thread = threading.Thread(target=self._run, args=(camera_id, job), name=f"vision-assistant-{camera_id}", daemon=True)
            self._threads[camera_id] = thread
            thread.start()
            return self._public(job)

    def _run(self, camera_id: int, job: dict) -> None:
        settings = self.cameras.settings
        token = None
        try:
            worker = self.cameras.workers[camera_id]
            opened = settings.begin(camera_id)
            token, controls = opened["token"], opened["controls"]
            job["token"] = token
            names = tunable_controls(controls)
            if not names:
                raise ValueError("This camera has no adjustable image controls the assistant can use.")
            connection = worker.status()["connection"]
            before = self._fresh(worker, connection)
            job["before_image"] = _jpeg(before)
            try:
                self.ai.predict("calibration", before)
                job["engine"] = "ai"
                job["message"] = "Scoring with the AI calibration model."
            except ValueError as reason:
                job["note"] = f"No AI model is active ({reason}). Scoring with OpenCV image quality only."
                job["message"] = "Scoring with OpenCV image quality."
            job["progress"]["total"] = len(names) * 3 + 1

            def apply(values: dict) -> None:
                settings.preview(camera_id, token, values)

            def evaluate() -> float:
                image = self._fresh(worker, connection)
                score = self._score(job, image)
                job["progress"]["done"] += 1
                return score

            def report(name: str, value: int, score: float) -> None:
                job["progress"]["current"] = name.replace("_", " ")
                job["trials"].append({"control": name, "value": value, "score": round(score, 3)})
                job["message"] = f"Tried {name.replace('_', ' ')} = {value}"

            result = climb(controls, names, evaluate, apply, job["cancel"].is_set, report)
            if job["cancel"].is_set():
                settings.cancel(camera_id, token)
                job.update(state="cancelled", message="Stopped. Your camera settings are unchanged.", token=None)
                return
            after = self._fresh(worker, connection)
            job["after_image"] = _jpeg(after)
            job["baseline"], job["best"] = round(result["baseline"], 3), round(result["best"], 3)
            job["changes"] = [{"name": name, "before": int(controls[name]["value"]), "after": value}
                              for name, value in result["changes"].items()]
            if job["changes"]:
                job.update(state="ready", message="Found better settings. They are a preview until you keep them.")
            else:
                settings.cancel(camera_id, token)
                job.update(state="done", token=None, message="The current settings are already the best the assistant found.")
            log("INFO", "assistant", job["message"], camera_id, baseline=job["baseline"], best=job["best"],
                changes=len(job["changes"]), engine=job["engine"])
        except (ValueError, OSError, RuntimeError, cv2.error) as exc:
            if token:
                try:
                    settings.cancel(camera_id, token)
                except ValueError:
                    pass
            job.update(state="error", message=str(exc), token=None)
            log("WARNING", "assistant", str(exc), camera_id)

    @staticmethod
    def _public(job: dict) -> dict:
        """A snapshot safe to serialize while the search thread keeps appending trials."""
        public = {key: value for key, value in job.items() if key != "cancel"}
        public["progress"] = dict(job["progress"])
        public["trials"] = list(job["trials"])[-30:]
        public["changes"] = list(job["changes"])
        return public

    def status(self, camera_id: int) -> dict:
        """The job's state. While a result waits for a decision, the preview is kept alive so it does not expire."""
        with self._lock:
            job = self._jobs.get(camera_id)
            if not job:
                return {"state": "idle", "camera_id": camera_id}
            if job["state"] == "ready" and job["token"]:
                try:
                    self.cameras.settings.preview(camera_id, job["token"], {})
                except ValueError as exc:
                    job.update(state="error", token=None, message=str(exc))
            return self._public(job)

    def cancel(self, camera_id: int) -> dict:
        """Stop a running search, or revert a result that has not been kept."""
        with self._lock:
            job = self._jobs.get(camera_id)
            if not job or job["state"] not in {"running", "ready"}:
                return self.status(camera_id)
            job["cancel"].set()
            if job["state"] == "ready":
                try:
                    self.cameras.settings.cancel(camera_id, job["token"])
                finally:
                    job.update(state="cancelled", token=None, message="Reverted. Your camera settings are unchanged.")
        thread = self._threads.get(camera_id)
        if thread and thread.is_alive():
            thread.join(timeout=15)
        return self.status(camera_id)

    def keep(self, camera_id: int) -> dict:
        """Save the previewed settings as the camera's hardware controls."""
        with self._lock:
            job = self._jobs.get(camera_id)
            if not job or job["state"] != "ready" or not job["token"]:
                raise ValueError("There are no assistant settings to keep")
            self.cameras.settings.apply(camera_id, {}, job["token"])
            job.update(state="kept", token=None, message="Settings saved. Check the calibration again.")
            return self._public(job)
