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

"""Run the local DeepDarts webcam tester."""

from __future__ import annotations

import argparse
import http.client
import ipaddress
import json
import logging
import math
import mimetypes
import os
import threading
import time
import queue
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
if os.name == "nt":
    # The float32 checkpoint's first real frame can stall in Windows oneDNN.
    os.environ.setdefault("TF_ENABLE_ONEDNN_OPTS", "0")


ROOT = Path(__file__).resolve().parent
WEB_ROOT = ROOT / "web"
ASSETS = {"/camera-setup.js": "camera-setup.js", "/": "index.html", "/style.css": "style.css", "/app.js": "app.js",
          "/debug": "debug.html", "/training": "training.html", "/vision.js": "vision.js",
          "/round.js": "round.js", "/capture.js": "capture.js"}
DATA = Path(os.environ.get("VISION3_DATA_DIR", ROOT / ".webcam-run"))
MAX_FRAME_BYTES = 2 * 1024 * 1024


class Checkpoints:
    """Cache loaded detectors by model ID and serialize lazy initialization."""
    def __init__(self, models, default, detector_class, threshold):
        self.models = models
        self.default = default
        self.detector_class = detector_class
        self.threshold = threshold
        self.loaded = {}
        self.lock = threading.Lock()

    def options(self):
        return [
            {"id": key, "name": label, "checkpoint": weights.name, "inputSize": config.data.input_size}
            for key, (label, config, weights) in self.models.items()
        ]

    def get(self, key):
        with self.lock:
            if key not in self.loaded:
                _, config, weights = self.models[key]
                print(f"Loading {weights}…", flush=True)
                self.loaded[key] = self.detector_class(weights, config, self.threshold)
            return self.loaded[key]


class WebcamHandler(BaseHTTPRequestHandler):
    """Serve allowlisted assets and bounded inference requests on the loopback worker."""
    def __init__(self, *args, checkpoints, capture_dir, vision, jobs, **kwargs):
        self.checkpoints = checkpoints
        self.capture_dir = capture_dir
        self.vision = vision
        self.jobs = jobs
        super().__init__(*args, **kwargs)

    def send_content(self, status, content, media_type, sequence=None):
        """Send uncached bytes and optionally identify the frame for incremental preview requests."""
        self.send_response(status)
        if sequence is not None:
            self.send_header("X-Frame-Sequence", str(sequence))
        self.send_header("Content-Type", media_type)
        if media_type == "image/jpeg":
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(content)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def send_json(self, status, data):
        self.send_content(status, json.dumps(data).encode(), "application/json")

    def same_origin(self):
        """Compare browser writes with the public host forwarded by DartScorator."""
        origin = self.headers.get("Origin")
        host = self.headers.get("X-Forwarded-Host", self.headers.get("Host"))
        return not origin or urlsplit(origin).netloc == host

    def local_trainer_admin(self):
        """Trust only the scoring host for new upload destinations and credential removal.

        The core proxy replaces incoming forwarded headers with the actual client address.
        Restrict the host too so an unrelated web origin cannot pair via DNS rebinding.
        """
        try:
            address = ipaddress.ip_address(self.headers.get("X-Forwarded-For", self.client_address[0]))
            address = getattr(address, "ipv4_mapped", None) or address
            host = self.headers.get("X-Forwarded-Host", self.headers.get("Host", ""))
            return address.is_loopback and urlsplit("//" + host).hostname in ("localhost", "127.0.0.1", "::1")
        except ValueError:
            return False

    def learning_request(self, visit=False):
        """Accept small same-origin JSON messages separately from camera frame uploads."""
        if not self.same_origin():
            return self.send_error(403)
        if not self.vision.learning:
            return self.send_error(503)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 4096 or self.headers.get_content_type() != "application/json":
                raise ValueError("Expected bounded JSON")
            body = json.loads(self.rfile.read(size))
            if visit:
                return self.send_json(202, {"queued": self.vision.learning.submit(body)})
            if body == {"rollback": "previous"}:
                if not self.vision.learning.active[0]:
                    return self.send_json(409, {"detail": "No active head"})
                self.vision.learning.rollback_request.set()
                return self.send_json(202, {"queued": True})
            self.vision.learning.configure(body)
            return self.send_json(200, self.vision.learning.status())
        except ValueError as error:
            return self.send_json(400, {"detail": str(error)})
        except queue.Full:
            return self.send_error(503)

    def do_PUT(self):
        """Implement the shared Vision settings switch with a bounded JSON body."""
        if urlsplit(self.path).path == "/api/learning":
            return self.learning_request()
        if urlsplit(self.path).path != "/api/vision":
            return self.send_error(404)
        if not self.same_origin():
            return self.send_json(403, {"detail": "Cross-origin changes are forbidden."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 1024 or self.headers.get_content_type() != "application/json":
                raise ValueError
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict) or type(body.get("enabled")) is not bool:
                raise ValueError
            enabled = self.vision.set_enabled(body["enabled"])
            if not enabled and self.vision.learning:
                self.vision.learning.disconnect()
                self.vision.learning.last_game = 0
        except ValueError:
            return self.send_json(400, {"detail": "Expected a boolean enabled field."})
        except RuntimeError as error:
            return self.send_json(409, {"detail": str(error)})
        self.send_json(200, {"enabled": enabled})

    def do_GET(self):
        """Expose power status even when disabled and serve the workspace only while enabled."""
        path = urlsplit(self.path).path
        if path == "/api/learning/feedback":
            game = parse_qs(urlsplit(self.path).query).get("game", [""])[0]
            if not 0 < len(game) <= 128:
                return self.send_error(400)
            if not self.vision.learning or not self.vision.enabled:
                return self.send_error(503)
            return self.send_json(200, self.vision.learning.feedback(game))
        if path == "/api/learning/estimate":
            return self.send_json(200, self.vision.learning.current_estimate() if self.vision.learning else None)
        if path == "/api/learning":
            if not self.vision.learning:
                return self.send_error(503)
            return self.send_json(200, self.vision.learning.status())
        if path == "/api/vision":
            return self.send_json(200, {"enabled": self.vision.enabled})
        if not self.vision.enabled:
            return self.send_json(409, {"detail": "Enable Vision 3 in Vision settings first."})
        if path in ("/api/v1/captures", "/api/v1/captures/image"):
            if not self.vision.learning:
                return self.send_json(503, {"error": "Local learning is unavailable."})
            if not self.same_origin() or self.headers.get("Sec-Fetch-Site") == "cross-site":
                return self.send_error(403)
            query = parse_qs(urlsplit(self.path).query)
            try:
                if path.endswith("/image"):
                    image = self.vision.learning.photo(
                        query.get("id", [""])[0], query.get("size") == ["thumb"],
                        framed=query.get("view") == ["framed"], step=int(query.get("step", ["3"])[0]))
                    return self.send_content(200, image, "image/jpeg")
                page = int(query.get("page", ["0"])[0])
                return self.send_json(200, self.vision.learning.gallery(page, query.get("group", ["all"])[0]))
            except LookupError as error:
                return self.send_json(404, {"error": str(error)})
            except ValueError as error:
                return self.send_json(400, {"error": str(error)})
        if path == "/api/v1/preview.jpg":
            query = parse_qs(urlsplit(self.path).query)
            current = self.vision.preview_jpeg(query.get("after", [None])[0], query.get("corrected", [None])[0])
            if current is None:
                return self.send_content(204, b"", "image/jpeg")
            return self.send_content(200, current[1], "image/jpeg", current[0])
        if path == "/api/v1/perspective":
            from base64 import b64encode

            query = parse_qs(urlsplit(self.path).query)
            views = self.vision.comparison_views(query.get("reference", [None])[0])
            if not views:
                return self.send_json(409, {"error": "Capture a matching empty board before comparing views."})
            return self.send_json(200, {key: b64encode(value).decode() for key, value in views.items()})
        if path == "/api/v1/Vision3-Trainer.zip":
            from src.trainer_kit import trainer_kit
            try:
                content = trainer_kit(ROOT)
            except (OSError, ValueError):
                return self.send_json(503, {"error": "Update the scoring installation to include the trainer kit."})
            return self.send_content(200, content, "application/zip")
        if path == "/api/v1/camera-accuracy":
            if not self.vision.learning:
                return self.send_json(503, {"error": "Learning history is unavailable."})
            return self.send_json(200, self.vision.learning.camera_accuracy())
        if path == "/api/v1/cameras":
            return self.send_json(200, self.vision.devices())
        if path == "/api/model":
            self.send_json(200, {"default": self.checkpoints.default, "models": self.checkpoints.options()})
            return
        if path.startswith("/api/v1/"):
            self.vision_get(path)
            return
        filename = ASSETS.get(path)
        if filename is None:
            self.send_error(404)
            return
        asset = WEB_ROOT / filename
        self.send_content(200, asset.read_bytes(), mimetypes.guess_type(filename)[0])

    def do_POST(self):
        """Reject inactive and cross-origin writes before accepting camera data."""
        import cv2
        import numpy as np

        if not self.same_origin():
            return self.send_json(403, {"error": "Cross-origin changes are forbidden."})
        if urlsplit(self.path).path == "/api/learning/visit":
            return self.learning_request(True)
        if not self.vision.enabled:
            return self.send_json(409, {"error": "Vision 3 is off."})
        url = urlsplit(self.path)
        if url.path.startswith("/api/v1/"):
            self.vision_post(url.path)
            return
        if url.path == "/api/captures":
            self.save_labeled_capture()
            return
        if url.path != "/api/detect":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            params = parse_qs(url.query)
            model = params.get("model", [self.checkpoints.default])[0]
            if model not in self.checkpoints.models:
                raise ValueError("Unknown model checkpoint.")
            scan = max(0, int(params.get("scan", ["0"])[0]))
            hint = None
            if "region" in params:
                hint = tuple(float(part) for part in params["region"][0].split(","))
                if len(hint) != 3 or not all(math.isfinite(x) and 0 <= x <= 1 for x in hint):
                    raise ValueError("Invalid board region.")
            if not 0 < length <= MAX_FRAME_BYTES or self.headers.get_content_type() != "image/jpeg":
                raise ValueError("Expected a JPEG frame under 2 MB.")
            raw = self.rfile.read(length)
            frame = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            if frame is None or min(frame.shape[:2]) < 32 or max(frame.shape[:2]) > 1600:
                raise ValueError("Invalid frame. Use a JPEG between 32 and 1600 pixels per side.")
        except (ValueError, cv2.error) as error:
            self.send_json(400, {"error": str(error)})
            return
        try:
            manual = params.get("crop") == ["1"]
            at = time.time()
            detector = self.checkpoints.get(model)
            result = detector.detect(frame, hint, scan, manual=manual)
            if self.vision.learning and detector is self.vision.detector and self.vision.camera is None:
                self.vision.learning.observe(raw, dict(result), at, time.time()-at, browser=True)
            result.pop("_maps", None)
            self.send_json(200, result)
        except Exception:
            logging.exception("Inference failed")
            self.send_json(500, {"error": "Model inference failed. Check the terminal for details."})

    def framed_debug(self, query):
        """Return aligned diagnostics and the saved controls for the selected camera."""
        from base64 import b64encode
        try:
            threshold = int(query.get("threshold", ["18"])[0])
            kernel = int(query.get("kernel", ["3"])[0])
            if not 1 <= threshold <= 100 or kernel not in (1, 3, 5, 7):
                raise ValueError()
        except ValueError:
            return self.send_json(400, {"error": "Invalid mask controls."})
        use_empty = query.get("baseline") == ["empty"]
        with self.vision.lock:
            data = {**self.vision.status(), **self.vision.latest, "images": {}, "changePercent": None}
            data.update(filters=self.vision.filters, filterCamera=self.vision.debug_device(),
                        filterContext=self.vision.filter_context(), stableFrames=len(self.vision.noise_frames))
            if query.get("saved") == ["1"]:
                threshold, kernel = data["filters"]["threshold"], data["filters"]["kernel"]
                use_empty = data["filters"]["baseline"] == "empty"
            snapshot, context = self.vision.debug_frame, self.vision.debug_context
        if data["cameraReady"] and snapshot:
            images, percent = self.vision.framed_debug(snapshot, context, threshold, kernel, use_empty)
            data["images"] = {key: b64encode(value).decode() for key, value in images.items()}
            data["changePercent"] = percent
        self.send_json(200, data)

    def vision_get(self, path):
        """Serve the existing status resources and opt-in framed debug view."""
        if path == "/api/v1/debug":
            query = parse_qs(urlsplit(self.path).query)
            if query.get("view") == ["framed"]:
                return self.framed_debug(query)
        if path == "/api/v1/training-log":
            try:
                run = int(parse_qs(urlsplit(self.path).query).get("run", ["0"])[0])
                with (self.jobs.output / str(run) / "worker.log").open("rb") as log:
                    log.seek(max(0, os.fstat(log.fileno()).st_size - 32768))
                    self.send_json(200, {"log": log.read().decode(errors="replace")})
            except (ValueError, OSError):
                self.send_json(404, {"error": "Job log unavailable."})
            return
        with self.vision.lock:
            if path == "/api/v1/training":
                data = self.jobs.status()
                data["computerAdmin"] = self.local_trainer_admin()
            elif path == "/api/v1/status":
                data = self.vision.status()
            elif path == "/api/v1/observations":
                try:
                    cursor = int(parse_qs(urlsplit(self.path).query).get("after", ["0"])[0])
                    if not 0 <= cursor < 2**63:
                        raise ValueError
                except ValueError:
                    self.send_json(400, {"error": "Invalid observation cursor."})
                    return
                data = self.vision.events(cursor)
            elif path in ("/api/v1/debug", "/api/v1/preview"):
                from base64 import b64encode

                frames = self.vision.debug_images() if path == "/api/v1/debug" else {}
                if path == "/api/v1/preview":
                    query = parse_qs(urlsplit(self.path).query)
                    after = query.get("after", [None])[0]
                    frames = ({"frame": self.vision.preview} if self.vision.preview and query.get("images") != ["0"]
                              and after != self.vision.latest.get("frameId") else {})
                elif self.vision.reference:
                    frames["reference"] = self.vision.reference[1]
                data = {**self.vision.status(), **self.vision.latest,
                        "images": {key: b64encode(value).decode() for key, value in frames.items()}}
            else:
                self.send_json(404, {"error": "Unknown endpoint."})
                return
            if path == "/api/v1/preview":
                if data["perspective"] and data["perspectiveAvailable"]:
                    data["projection"] = self.vision.rectification["matrix"]
                data["region"] = self.vision.manual_region
                data["zoom"] = self.vision.zoom
                data["saveVisits"] = bool(self.vision.learning and self.vision.learning.options["collection"])
        self.send_json(200, data)

    def vision_post(self, path):
        """Dispatch bounded JSON updates after the origin and power checks."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 16384 or self.headers.get_content_type() != "application/json":
                raise ValueError("Expected a JSON request under 16 KB.")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("Expected a JSON object.")
            if path == "/api/v1/training-computer":
                if payload.get("action") != "select" and not self.local_trainer_admin():
                    return self.send_json(403, {"error": "Manage pairings on the scoring computer via localhost."})
                if not isinstance(payload.get("id", ""), str):
                    raise ValueError("Invalid training computer.")
                try:
                    self.jobs.configure_computer(payload)
                except PermissionError:
                    return self.send_json(403, {"error": "Connection file expired or already used. Run the launcher again."})
                except (OSError, http.client.HTTPException):
                    return self.send_json(503, {"error": "Could not connect. Check Docker and enter the trainer IP address."})
                return self.send_json(200, {"saved": True})
            if path == "/api/v1/learning-setup":
                try:
                    self.vision.enable_learning(payload.get("reference"))
                except RuntimeError as error:
                    return self.send_json(409, {"error": str(error)})
                return self.send_json(200, {"saved": True})
            if path == "/api/v1/captures":
                if not self.vision.learning:
                    return self.send_json(503, {"error": "Local learning is unavailable."})
                try:
                    if payload.get("action") == "tip":
                        return self.send_json(200, self.vision.learning.review_tip(payload))
                    if payload.get("action") == "reset":
                        if payload.get("confirm") != "DELETE":
                            raise ValueError("Confirm deletion of all X01 captures.")
                        deleted = self.vision.learning.reset_archive(payload.get("revision"))
                        return self.send_json(200, {"deleted": deleted})
                    self.vision.learning.review_image(payload.get("id"), payload.get("revision"), payload.get("action"))
                except LookupError as error:
                    return self.send_json(409, {"error": str(error)})
                return self.send_json(200, {"saved": True})
            if path == "/api/v1/camera-setup":
                try:
                    self.vision.configure(payload.get("cameraId"), payload.get("size"), payload.get("controls"))
                except RuntimeError as error:
                    return self.send_json(409, {"error": str(error)})
                return self.send_json(200, {"saved": True})
            if path == "/api/v1/cameras":
                try:
                    # Only the explicit combined camera/collection switch opts into saving photos.
                    # Changing a device index alone must preserve a separate collection opt-out.
                    enable_visits = payload.get("mode") == "auto" and payload.get("saveVisits") is True
                    if enable_visits and not self.vision.learning:
                        return self.send_json(503, {"error": "Local learning is unavailable."})
                    self.vision.change_camera(payload.get("mode"), payload.get("index"))
                    if enable_visits and not self.vision.learning.options["collection"]:
                        self.vision.learning.configure({"collection": True})
                except RuntimeError as error:
                    return self.send_json(409, {"error": str(error)})
                return self.send_json(200, {"mode": self.vision.mode})
            if path == "/api/v1/game-events":
                with self.vision.lock:
                    result = self.vision.submit_context(payload)
                if not result["duplicate"] and payload.get("type") == "game_ended":
                    threading.Thread(target=self.jobs.auto_activate, daemon=True).start()
                self.send_json(200 if result["duplicate"] else 201, result)
                return
            if path in ("/api/v1/activate-model", "/api/v1/rollback-model"):
                run = payload.get("run")
                if run is not None and (type(run) is not int or run < 1 or run >= 2**63):
                    raise ValueError("Invalid run ID.")
                try:
                    model = self.jobs.switch("activate" if path.endswith("/activate-model") else "rollback", run)
                except (OSError, RuntimeError) as error:
                    self.send_json(409, {"error": str(error)})
                    return
                self.send_json(200, model)
                return
            if path == "/api/v1/perspective":
                with self.vision.frame_lock, self.vision.lock:
                    self.vision.set_perspective(payload.get("cameraId"), payload.get("reference"),
                                                payload.get("enabled"))
                    data = self.vision.status()
                return self.send_json(200, data)
            if path == "/api/v1/framing":
                region = payload.get("region")
                if region is not None and (not isinstance(region, list) or len(region) != 3
                        or any(type(value) not in (int, float) or not 0 <= value <= 1 for value in region)
                        or region[2] <= 0):
                    raise ValueError("Invalid camera crop.")
                with self.vision.frame_lock, self.vision.lock:
                    zoom = payload.get("zoom", 1)
                    if type(zoom) not in (int, float) or not 1 <= zoom <= 4:
                        raise ValueError("Invalid digital zoom.")
                    if payload.get("cameraId", str(self.vision.camera)) != str(self.vision.camera):
                        return self.send_json(409, {"error": "Camera changed. Reload the preview."})
                    self.vision.set_region(region, zoom)
                    data = self.vision.status()
                self.send_json(200, data)
                return
            with self.vision.lock:
                if path == "/api/v1/debug-filters":
                    return self.send_json(200, self.vision.save_filters(payload))
                if path == "/api/v1/reference":
                    if payload.get("cameraId", str(self.vision.camera)) != str(self.vision.camera):
                        return self.send_json(409, {"error": "Camera changed. Check the preview and retry."})
                    if "corrected" in payload:
                        active = self.vision.perspective and self.vision.rectification is not None
                        expected = self.vision.learning_reference() if active else None
                        if payload["corrected"] != expected:
                            return self.send_json(409, {"error": "Preview changed. Check the board and retry."})
                    self.vision.capture(payload.get("anchors"))
                elif path in ("/api/v1/retraining", "/api/v1/boundary-activation"):
                    if type(payload.get("enabled")) is not bool:
                        raise ValueError("Required boolean: enabled.")
                    setting = "retraining" if path.endswith("/retraining") else "boundary_activation"
                    if setting == "retraining" and payload.get("computer", self.jobs.registry["selected"]) != self.jobs.registry["selected"]:
                        return self.send_json(409, {"error": "Training computer changed. Check the selection and retry."})
                    self.jobs.enable(payload["enabled"], setting)
                elif path == "/api/v1/x01-tips":
                    if type(payload.get("enabled")) is not bool:
                        raise ValueError("Choose whether to include first-dart photos.")
                    if payload.get("computer") != self.jobs.registry["selected"]:
                        return self.send_json(409, {"error": "Training computer changed. Check the selection."})
                    target = self.jobs.remote.setting if self.jobs.remote else "retraining"
                    self.jobs.enable(payload["enabled"], "x01:" + target)
                elif path == "/api/v1/collection":
                    if type(payload.get("enabled")) is not bool:
                        raise ValueError("Required boolean: enabled.")
                    self.vision.set_collection(payload["enabled"])
                else:
                    self.send_json(404, {"error": "Unknown endpoint."})
                    return
                data = self.vision.status()
            self.send_json(202 if path.endswith("/reference") else 200, data)
        except FileExistsError as error:
            self.send_json(409, {"error": str(error)})
        except ValueError as error:
            self.send_json(400, {"error": str(error)})

    def save_labeled_capture(self):
        import cv2

        from src.capture import MAX_CAPTURE_REQUEST, save_capture

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_CAPTURE_REQUEST or self.headers.get_content_type() != "application/json":
                raise ValueError("Expected capture data under 8 MB.")
            payload = json.loads(self.rfile.read(length))
            self.send_json(201, save_capture(self.capture_dir, payload))
        except (ValueError, OverflowError, cv2.error) as error:
            self.send_json(400, {"error": str(error)})
        except OSError:
            logging.exception("Could not save capture")
            self.send_json(500, {"error": "Could not save the capture. Check the server log."})

    def log_request(self, code="-", size="-"):
        """Keep frequent successful frame and no-change responses out of the worker log."""
        if not self.path.startswith(("/api/detect?", "/api/v1/")) or str(code) not in ("200", "204"):
            super().log_request(code, size)


def main():
    """Resolve model paths, start the worker and release resources on a stop request."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cfg", type=Path, default=ROOT / "configs/deepdarts_d2.yaml")
    parser.add_argument("--weights", type=Path, default=os.environ.get("DEEPDARTS_WEIGHTS"), help="Override the config's best_model.keras checkpoint")
    parser.add_argument("--backend", choices=("tensorflow", "opencv"),
                        default=os.environ.get("DEEPDARTS_BACKEND", "opencv"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("VISION3_PORT", "8000")))
    parser.add_argument("--score-thresh", type=float, help="Override the config's detection confidence")
    parser.add_argument("--capture-dir", type=Path, default=DATA / "captures",
                        help="Directory for labeled webcam snapshots")
    parser.add_argument("--camera", default=os.environ.get("DEEPDARTS_CAMERA"),
                        help="Server camera index or device path")
    parser.add_argument("--camera-region", nargs=3, type=float, metavar=("X", "Y", "SCALE"),
                        help="Fixed inference crop center and side, in normalized coordinates")
    parser.add_argument("--vision-db", type=Path, default=DATA / "vision.sqlite3")
    parser.add_argument("--training-python", default=os.environ.get("DEEPDARTS_TRAINING_PYTHON"))
    parser.add_argument("--training-trigger", type=int, default=20)
    parser.add_argument("--real-throw-validation", type=Path)
    parser.add_argument("--training-min-reduction", type=float, default=0.1,
                        help="Required absolute reduction in raw phantom frame rate")
    args = parser.parse_args()
    resolution = os.environ.get("DEEPDARTS_CAMERA_RESOLUTION")
    if resolution:
        try:
            resolution = tuple(int(value) for value in resolution.lower().split("x"))
            if len(resolution) != 2 or not all(32 <= value <= 3840 for value in resolution):
                raise ValueError
        except ValueError:
            parser.error("DEEPDARTS_CAMERA_RESOLUTION requires WIDTHxHEIGHT.")
    if args.camera_region is None:
        region = os.environ.get("DEEPDARTS_CAMERA_REGION")
        if region:
            try:
                args.camera_region = [float(value) for value in region.split()]
            except ValueError:
                parser.error("DEEPDARTS_CAMERA_REGION requires numeric X Y SCALE.")
            if len(args.camera_region) != 3:
                parser.error("DEEPDARTS_CAMERA_REGION requires X Y SCALE.")
    if not 0 < args.training_min_reduction <= 1:
        parser.error("--training-min-reduction must be between 0 and 1.")
    if args.training_trigger < 1:
        parser.error("--training-trigger must be positive.")
    if args.camera_region and (not all(0 <= value <= 1 for value in args.camera_region)
                               or args.camera_region[2] <= 0):
        parser.error("--camera-region requires normalized coordinates and a positive scale.")
    if args.score_thresh is not None and not 0 < args.score_thresh <= 1:
        parser.error("--score-thresh must be between 0 and 1.")

    from src.config import load_config
    from src.live import LiveDetector

    # Leave CPU time for scoring and the desktop on small hosts during continuous inference.
    import cv2
    cv2.setNumThreads(max(1, min(2, (os.cpu_count() or 2) - 1)))
    if args.backend == "tensorflow":
        import tensorflow as tf

        for gpu in tf.config.list_physical_devices("GPU"):
            tf.config.experimental.set_memory_growth(gpu, True)

    filename = "best_model.onnx" if args.backend == "opencv" else "best_model.keras"
    if args.backend == "opencv" and args.weights and args.weights.suffix != ".onnx":
        parser.error("The OpenCV backend requires an .onnx checkpoint.")
    models = {}
    default = "custom"
    for key, label in (("d1", "D1 · Face-on"), ("d2", "D2 · Angled")):
        path = ROOT / f"configs/deepdarts_{key}.yaml"
        if not path.is_file():
            continue
        config = load_config(path)
        weights = Path(config.train.output_dir) / filename
        if args.backend == "opencv" and not weights.is_file():
            weights = ROOT / "models" / f"deepdarts_{key}.onnx"
        if weights.is_file():
            models[key] = label, config, weights
            if args.weights is None and args.cfg.resolve() == path.resolve():
                default = key
    if default == "custom":
        config = load_config(args.cfg)
        weights = args.weights or Path(config.train.output_dir) / filename
        models[default] = config.experiment_name, config, weights
    checkpoints = Checkpoints(models, default, LiveDetector, args.score_thresh)
    from src.vision import Vision
    from src.training_jobs import TrainingJobs

    detector = checkpoints.get(default)
    camera = int(args.camera) if args.camera and args.camera.isdecimal() else args.camera
    weights = models[default][2]
    import hashlib

    with weights.open("rb") as model_file:
        version = f"{weights.name}@{hashlib.file_digest(model_file, 'sha256').hexdigest()[:12]}"
    vision = Vision(args.vision_db, camera, detector, version, args.camera_region, resolution)
    config = models[default][1]
    threshold = args.score_thresh if args.score_thresh is not None else config.eval.score_threshold
    jobs = TrainingJobs(args.vision_db, vision, ROOT, args.training_python, weights, args.cfg,
                        threshold, args.training_trigger, args.training_min_reduction,
                        args.real_throw_validation)
    jobs.restore()
    try:
        from src.learning import Learning
        journal = logging.getLogger("vision3.learning")
        journal.setLevel(logging.INFO)
        if not journal.handlers:
            journal.addHandler(logging.StreamHandler())
            journal.propagate = False
        vision.learning = Learning(args.vision_db.with_name("gameplay.sqlite3"), vision)
        vision.learning.start()
    except Exception:
        logging.exception("Learning unavailable. Continuing with the original detector.")
        vision.learning = None
    handler = partial(WebcamHandler, checkpoints=checkpoints, capture_dir=args.capture_dir,
                      vision=vision, jobs=jobs)
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        vision.start(managed="VISION3_PORT" in os.environ)
        jobs.start()
        print(f"DeepDarts is ready at http://localhost:{server.server_port}", flush=True)
        try:
            stop_file = os.environ.get("VISION3_STOP_REQUEST")
            server.timeout = 0.5
            while not stop_file or not Path(stop_file).exists():
                server.handle_request()
        except KeyboardInterrupt:
            pass
        finally:
            vision.stop.set()
            if vision.learning:
                vision.learning.close()
            vision.set_enabled(False, persist=False)
            jobs.thread.join()


if __name__ == "__main__":
    main()
