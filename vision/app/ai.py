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

"""Optional, local-only AI model management and YOLO OpenVINO inference."""
from __future__ import annotations

import json
import importlib.util
import os
import queue
import threading
import time
from pathlib import Path

import cv2
import numpy as np


DEFAULT_AI = {
    "enabled": False, "mode": "opencv", "comparison": False, "calibration_model": "", "tip_model": "",
    # 0 means automatic: use every CPU core, which is what the inference needs to finish quickly.
    "confidence": 0.45, "input_width": 0, "cpu_threads": 0,
    # "video" judges a landed dart from several consecutive pictures and keeps watching a change that was not
    # explained; "single" uses one picture per throw (the behavior before video analysis existed).
    "analysis": "video",
}
ANALYSIS_MODES = ("video", "single")
MAX_CPU_THREADS = 8
# Cameras that can run the tip model at the same time. Measured on a 4-core Core i5 760 (the dartmac): two streams run a
# round of three cameras about 12% faster than one, three or four streams give no more but slow every single call.
INFERENCE_STREAMS = 2


def effective_threads(setting: int) -> int:
    """Return the inference thread count for a saved setting, where 0 selects all CPU cores (at most 8)."""
    return max(1, min(MAX_CPU_THREADS, os.cpu_count() or 2)) if int(setting) == 0 else int(setting)

CATALOG = (
    {"id": "throwvision-calibration", "task": "calibration", "format": "openvino_yolo", "version": "pinned source",
     "classes": ["20", "3", "bull", "cal", "cal1", "cal2", "cal3"], "keypoints": [],
     "license": "AGPL-3.0 model metadata", "status": "available for local install", "installed": False},
    {"id": "throwvision-tip", "task": "tip", "format": "openvino_yolo", "version": "pinned source",
     "classes": ["tip"], "keypoints": ["0"],
     "license": "AGPL-3.0 model metadata", "status": "available for local install", "installed": False},
    {"id": "deepdarts-tflite", "task": "calibration", "format": "tflite", "version": "unverified",
     "classes": [], "keypoints": [], "license": "unspecified", "status": "unsupported schema", "installed": False},
)


class AIManager:
    def __init__(self, directory: str | Path | None = None):
        self.directory = Path(directory or os.getenv("VISION_MODEL_DIR", "/data/models"))
        self.settings_path = self.directory.parent / "ai-settings.json"
        self._lock = threading.RLock()
        self._loaded = {}
        self._metrics = {}
        self._calibration_runs = {}
        self._settings = dict(DEFAULT_AI)
        try:
            saved = json.loads(self.settings_path.read_text(encoding="utf-8"))
            self._settings.update({key: value for key, value in saved.items() if key in DEFAULT_AI})
        except (OSError, ValueError, TypeError):
            pass

    def models(self):
        results = []
        if not self.directory.is_dir():
            return results
        for path in sorted(self.directory.glob("*/manifest.json")):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                name = path.parent.name
                if (not name.replace("-", "").replace("_", "").isalnum() or
                        data.get("task") not in {"calibration", "tip"} or data.get("format") != "openvino_yolo"):
                    continue
                file = data.get("file", "model.xml")
                if Path(file).name != file or not file.endswith(".xml"):
                    continue
                installed = (path.parent / file).is_file() and (path.parent / file.replace(".xml", ".bin")).is_file()
                ready = installed and importlib.util.find_spec("openvino") is not None
                results.append({"id": name, "task": data["task"], "format": data["format"],
                                "version": str(data.get("version", "unknown")), "classes": data.get("classes", []),
                                "keypoints": data.get("keypoints", []), "license": data.get("license", "unspecified"),
                                "installed": installed, "status": "ready" if ready else "runtime missing" if installed else "weights missing",
                                "input_size": data.get("input_size", [736, 1280])})
            except (OSError, ValueError, TypeError):
                continue
        return results

    def settings(self):
        with self._lock:
            return dict(self._settings)

    def update(self, changes):
        with self._lock:
            updated = {**self._settings, **changes}
            if updated["mode"] not in {"opencv", "ai", "hybrid"}:
                raise ValueError("Choose OpenCV, AI or Hybrid mode")
            if not 0.05 <= float(updated["confidence"]) <= 0.95:
                raise ValueError("Confidence must be between 0.05 and 0.95")
            if updated["analysis"] not in ANALYSIS_MODES:
                raise ValueError("Choose video or single-picture analysis")
            if int(updated["input_width"]) not in {0, 320, 640, 960, 1280}:
                raise ValueError("Choose a supported inference width")
            if not 0 <= int(updated["cpu_threads"]) <= MAX_CPU_THREADS:
                raise ValueError(f"CPU threads must be automatic (0) or between 1 and {MAX_CPU_THREADS}")
            models = {item["id"]: item for item in self.models()}
            for field, task in (("calibration_model", "calibration"), ("tip_model", "tip")):
                selected = updated[field]
                if selected and (selected not in models or models[selected]["task"] != task):
                    raise ValueError(f"{field.replace('_', ' ').capitalize()} is unavailable")
            updated["enabled"] = bool(updated["enabled"])
            updated["comparison"] = bool(updated["comparison"])
            updated["confidence"] = float(updated["confidence"])
            updated["input_width"] = int(updated["input_width"])
            updated["cpu_threads"] = int(updated["cpu_threads"])
            self.directory.mkdir(parents=True, exist_ok=True)
            temporary = self.settings_path.with_suffix(".tmp")
            temporary.write_text(json.dumps(updated, indent=2) + "\n", encoding="utf-8")
            temporary.replace(self.settings_path)
            if any(updated[key] != self._settings[key] for key in ("cpu_threads", "input_width")):
                self._loaded.clear()
            self._settings = updated
            return dict(updated)

    def status(self):
        with self._lock:
            installed = self.models()
            names = {item["id"] for item in installed}
            return {"settings": dict(self._settings),
                    "models": installed + [dict(item) for item in CATALOG if item["id"] not in names],
                    "metrics": dict(self._metrics)}

    def unload(self):
        with self._lock:
            self._loaded.clear()
            self._calibration_runs.clear()

    def remember_calibration(self, frame_id, camera_id, model, proposal):
        with self._lock:
            self._calibration_runs[(frame_id, camera_id)] = {"model": model, "proposal": proposal}
            if len(self._calibration_runs) > 12:
                self._calibration_runs.pop(next(iter(self._calibration_runs)))

    def save_calibration_record(self, frame_id, camera_id, capture, calibration, camera):
        with self._lock:
            run = self._calibration_runs.pop((frame_id, camera_id), None)
        if not run:
            return
        directory = self.directory.parent / "datasets" / "calibration" / frame_id
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "camera.jpg").write_bytes(capture.jpeg)
        record = {"camera_id": camera_id, "model": run["model"], "ai_predictions": run["proposal"].get("ai_predictions", []),
                  "ai_seed_points": run["proposal"].get("ai_seed_points", []),
                  "opencv_points": run["proposal"].get("opencv_points", []),
                  "final_calibration": calibration, "identity": camera["identity"],
                  "lens": camera.get("lens"), "capture": {"width": capture.status["width"], "height": capture.status["height"]}}
        (directory / "annotation.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")

    def predict(self, task: str, frame: np.ndarray):
        """Run one local model. The manager lock is held only to read settings and publish metrics, so status
        requests and other callers are never blocked behind an inference that takes hundreds of milliseconds."""
        with self._lock:
            settings = dict(self._settings)
            selected = settings["calibration_model" if task == "calibration" else "tip_model"]
            if not settings["enabled"] or (settings["mode"] == "opencv" and not settings["comparison"]) or not selected:
                raise ValueError(f"No active local {task} model")
            model = next((item for item in self.models() if item["id"] == selected and item["task"] == task), None)
            if not model or not model["installed"]:
                raise ValueError(f"Local {task} model files are missing")
            runner = self._loaded.get(selected)
        started = time.perf_counter()
        try:
            loaded_ms = None
            if runner is None:
                created = OpenVINOYOLO(self.directory / selected, effective_threads(settings["cpu_threads"]),
                                       settings["input_width"])
                loaded_ms = (time.perf_counter() - started) * 1000
                with self._lock:
                    # A concurrent caller may have loaded the same model first. Keep a single copy.
                    runner = self._loaded.setdefault(selected, created)
            inference_start = time.perf_counter()
            detections = runner.predict(frame, settings["confidence"])
            with self._lock:
                self._metrics[selected] = {
                    "load_ms": round(loaded_ms if loaded_ms is not None else self._metrics.get(selected, {}).get("load_ms", 0.0), 1),
                    "inference_ms": round((time.perf_counter() - inference_start) * 1000, 1),
                    "detections": len(detections), "error": ""}
            return detections
        except (ImportError, OSError, RuntimeError, ValueError) as exc:
            with self._lock:
                self._loaded.pop(selected, None)
                self._metrics[selected] = {"error": str(exc)}
            raise ValueError(f"{selected}: {exc}") from exc


class OpenVINOYOLO:
    def __init__(self, directory: Path, threads: int, width: int):
        import openvino as ov  # Optional dependency; OpenCV works without it.

        manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
        self.classes = list(manifest["classes"])
        self.keypoints = list(manifest.get("keypoints", []))
        self.task = manifest["task"]
        size = manifest.get("input_size", [736, 1280])
        self.height, self.width = map(int, size)
        if width:
            self.width = width
            self.height = max(32, round(size[0] * width / size[1] / 32) * 32)
        core = ov.Core()
        model = core.read_model(str(directory / manifest.get("file", "model.xml")))
        if width:
            model.reshape({model.input(0): [1, 3, self.height, self.width]})
        # Several streams let different cameras run the model at the same time instead of queueing behind one request.
        # The thread budget is shared between the streams, so the total CPU use stays what the user configured.
        self.streams = max(1, min(INFERENCE_STREAMS, threads))
        self.compiled = core.compile_model(model, "CPU", {"INFERENCE_NUM_THREADS": str(threads),
                                                           "NUM_STREAMS": str(self.streams),
                                                           "PERFORMANCE_HINT": "LATENCY"})
        # Each caller borrows one inference request; with more callers than requests they wait for a free one.
        self._requests: queue.Queue = queue.Queue()
        for _ in range(self.streams):
            self._requests.put(self.compiled.create_infer_request())

    def predict(self, frame, confidence):
        height, width = frame.shape[:2]
        scale = min(self.width / width, self.height / height)
        scaled = cv2.resize(frame, (round(width * scale), round(height * scale)))
        left, top = (self.width - scaled.shape[1]) // 2, (self.height - scaled.shape[0]) // 2
        image = np.full((self.height, self.width, 3), 114, np.uint8)
        image[top:top + scaled.shape[0], left:left + scaled.shape[1]] = scaled
        blob = np.ascontiguousarray(image[:, :, ::-1].transpose(2, 0, 1)[None], dtype=np.float32) / 255.0
        request = self._requests.get()
        try:
            request.infer([blob])
            # The output buffer belongs to the request and is overwritten by its next inference, so copy it out.
            result = np.array(request.get_output_tensor(0).data).squeeze()
        finally:
            self._requests.put(request)
        return decode_yolo(result, self.classes, self.keypoints, confidence, scale, left, top, width, height)


def decode_yolo(output, classes, keypoints, confidence, scale, left, top, width, height):
    """Decode class scores, boxes and optional pose keypoints into source pixels."""
    columns = 4 + len(classes) + 3 * len(keypoints)
    if output.ndim != 2:
        raise ValueError("Unexpected YOLO output shape")
    rows = output.T if output.shape[0] == columns else output
    if rows.shape[1] != columns:
        raise ValueError("Model output does not match the declared classes and keypoints")
    boxes, scores, names, points = [], [], [], []
    for row in rows:
        cls = int(np.argmax(row[4:4 + len(classes)]))
        score = float(row[4 + cls])
        if score < confidence:
            continue
        cx, cy, bw, bh = map(float, row[:4])
        x1, y1 = (cx - bw / 2 - left) / scale, (cy - bh / 2 - top) / scale
        x2, y2 = (cx + bw / 2 - left) / scale, (cy + bh / 2 - top) / scale
        boxes.append([x1, y1, x2 - x1, y2 - y1])
        scores.append(score)
        names.append(classes[cls])
        points.append([{"name": name, "x": round((float(row[4 + len(classes) + i * 3]) - left) / scale, 2),
                        "y": round((float(row[5 + len(classes) + i * 3]) - top) / scale, 2),
                        "confidence": round(float(row[6 + len(classes) + i * 3]), 3)}
                       for i, name in enumerate(keypoints)])
    if not boxes:
        return []
    kept = cv2.dnn.NMSBoxes(boxes, scores, confidence, 0.45)
    return [{"class": names[i], "confidence": round(scores[i], 3),
             "x": round(float(np.clip(boxes[i][0] + boxes[i][2] / 2, 0, width)), 2),
             "y": round(float(np.clip(boxes[i][1] + boxes[i][3] / 2, 0, height)), 2),
             "box": [round(float(value), 2) for value in boxes[i]], "keypoints": points[i]}
            for i in np.asarray(kept).reshape(-1)]
