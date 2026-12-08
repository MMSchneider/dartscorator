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

"""FastAPI REST and MJPEG interface for Dart Scorator Vision."""
from __future__ import annotations

import asyncio
import base64
import io
import json
import math
import os
import re
import threading
import time
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field, FiniteFloat, field_validator

import cv2
import numpy as np

from .calibration import (AlignmentError, alignment_comparison, alignment_quality, auto_calibration, complete_auto_proposal,
                          landmark_template, rectified_frame, refine_alignment, refine_proposal)
from .calibration_capture import CalibrationCaptures, sharp_image
from .placement import assess_placement
from .layout import clock_position, estimate_camera_position, judge_layout
from .orientation import propose_orientation
from .camera_optimize import analyze_image, candidate_control, quality_stage
from .camera_assistant import SettingsAssistant
from .ai import AIManager
from .ai_calibration import propose_ai_calibration
from .camera import CameraManager, CameraWorker
from .config import ConfigStore, DEFAULT_CALIBRATION
from .geometry import BOARD_CORNERS_MM, BoardProjection, SECTOR_ORDER, DOUBLE_OUTER_RADIUS_MM, OUTER_BULL_RADIUS_MM, geometry_payload, score_board_point
from .detection import DetectionManager, difference_mask, sensitivity_threshold
from .tuning import propose_camera_tuning
from .diagnostics import close as close_diagnostics
from .diagnostics import configure, cpu_info, log, logs, processing_stage


class CameraSettings(BaseModel):
    device: str = "auto"
    width: Annotated[int, Field(ge=160, le=7680)] = 1280
    height: Annotated[int, Field(ge=120, le=4320)] = 720
    fps: Annotated[float, Field(ge=1, le=240)] = 30
    pixel_format: str = Field("MJPG", pattern=r"^[A-Za-z0-9 ]{4}$")
    exposure: float | None = None
    rotation: int = Field(0, description="Clockwise image rotation in degrees")
    flip_horizontal: bool = False
    flip_vertical: bool = False
    display_zoom: Annotated[float, Field(ge=1, le=10)] = 1
    display_pan: tuple[Annotated[float, Field(ge=0, le=1)], Annotated[float, Field(ge=0, le=1)]] = (0.5, 0.5)
    lens: LensSettings | None = None
    preview_token: str | None = None

    @field_validator("rotation")
    @classmethod
    def validate_rotation(cls, value: int) -> int:
        if value not in {0, 90, 180, 270}:
            raise ValueError("Rotation must be 0, 90, 180 or 270 degrees")
        return value


class LensSettings(BaseModel):
    distortion_k1: Annotated[float, Field(ge=-1.0, le=1.0)] = 0.0
    distortion_k2: Annotated[float, Field(ge=-1.0, le=1.0)] = 0.0
    lens_matrix: list[list[float]] | None = None
    lens_coefficients: list[float] | None = None

    @field_validator("lens_matrix")
    @classmethod
    def validate_intrinsics(cls, value):
        if value is not None and (len(value) != 3 or any(len(row) != 3 or not all(map(math.isfinite, row)) for row in value)
                                  or value[0][0] <= 0 or value[1][1] <= 0 or value[2] != [0, 0, 1]):
            raise ValueError("Enter a valid 3×3 camera intrinsics matrix")
        return value

    @field_validator("lens_coefficients")
    @classmethod
    def validate_coefficients(cls, value):
        if value is not None and (len(value) not in (4, 5, 8, 12, 14) or not all(map(math.isfinite, value))):
            raise ValueError("Enter 4, 5, 8, 12 or 14 finite OpenCV lens coefficients")
        return value


class CalibrationSettings(LensSettings):
    points: list[list[float]]
    source_points_mm: list[list[float]] | None = None
    point_labels: list[str] | None = None
    opacity: Annotated[float, Field(ge=0.05, le=1.0)] = 0.72
    tolerance_mm: Annotated[float, Field(ge=0.0, le=10.0)] = 1.0
    connection: str | None = None
    frame_id: str | None = None
    orientation_confirmed: bool = False

    @field_validator("points")
    @classmethod
    def validate_points(cls, points: list[list[float]]) -> list[list[float]]:
        if not 4 <= len(points) <= 20 or any(len(point) != 2 or not all(map(math.isfinite, point)) for point in points):
            raise ValueError("Between four and twenty [x, y] perspective points are required")
        if any(not 0.0 <= float(value) <= 1.0 for point in points for value in point):
            raise ValueError("Calibration points must use normalized coordinates from 0 to 1")
        return [[float(value) for value in point] for point in points]

    @field_validator("source_points_mm")
    @classmethod
    def validate_source_points(cls, points: list[list[float]] | None):
        if points is None:
            return None
        if not 4 <= len(points) <= 20 or any(len(point) != 2 for point in points):
            raise ValueError("Source points must contain four to twenty [x, y] board coordinates")
        return [[float(value) for value in point] for point in points]


class ScoreRequest(BaseModel):
    x: FiniteFloat
    y: FiniteFloat
    space: Literal["camera", "rectified"] = "camera"
    width: Annotated[int, Field(gt=0, le=10000)]
    height: Annotated[int, Field(gt=0, le=10000)]
    points: list[list[float]] | None = None
    source_points_mm: list[list[float]] | None = None
    tolerance_mm: Annotated[float | None, Field(ge=0.0, le=10.0)] = None

    @field_validator("points")
    @classmethod
    def validate_optional_points(cls, points: list[list[float]] | None):
        if points is None:
            return None
        return CalibrationSettings.validate_points(points)

    @field_validator("source_points_mm")
    @classmethod
    def validate_optional_source_points(cls, points: list[list[float]] | None):
        return CalibrationSettings.validate_source_points(points)


config = ConfigStore()
manager = CameraManager(config)
detection = DetectionManager(manager, config)
calibration_captures = CalibrationCaptures(config.path.parent / "calibration-sessions")
ai = AIManager(os.getenv("VISION_MODEL_DIR", config.path.parent / "models"))
detection.ai = ai
assistant = SettingsAssistant(manager, ai, lambda: detection.status()["running"])
vision_lock = threading.RLock()


def set_vision_enabled(enabled: bool) -> bool:
    with vision_lock:
        if enabled == config.enabled():
            return enabled
        if enabled:
            manager.start()
            try:
                config.set_enabled(True)
            except Exception:
                manager.stop()
                raise
        else:
            config.set_enabled(False)
            detection.stop()
            manager.stop()
            ai.unload()
        return config.enabled()


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Frame differencing and undistortion are parallel in OpenCV. Two threads left most of a 4-core machine idle.
    cv2.setNumThreads(int(os.getenv("VISION_OPENCV_THREADS") or min(4, os.cpu_count() or 2)))
    config.ensure_persisted()
    configure(config.path.parent / "logs")
    try:
        if config.enabled():
            manager.start()
        yield
    finally:
        detection.stop()
        manager.stop()
        close_diagnostics()


app = FastAPI(title="Dart Scorator Vision", version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def require_vision_enabled(request, call_next):
    if (request.url.path.startswith("/api/") and request.url.path not in
            {"/api/health", "/api/system", "/api/vision"} and not config.enabled()):
        return JSONResponse({"detail": "Vision is off. Turn on experimental Vision in Settings."}, status_code=503)
    return await call_next(request)


class VisionSwitch(BaseModel):
    enabled: bool


@app.get("/api/vision")
def vision_status() -> dict:
    return {"enabled": config.enabled(), "experimental": True}


@app.put("/api/vision")
def update_vision(request: VisionSwitch) -> dict:
    try:
        return {"enabled": set_vision_enabled(request.enabled), "experimental": True}
    except OSError as exc:
        raise HTTPException(500, f"Could not save Vision setting: {exc}") from exc

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "PUT", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


def valid_camera(camera_id: int) -> int:
    if camera_id not in (1, 2, 3):
        raise HTTPException(404, "Camera must be 1, 2 or 3")
    return camera_id


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "simulation": manager.simulation, "service": "dartscorator-vision"}


@app.get("/api/system")
def system_status() -> dict:
    """Small, read-only host resource snapshot for the settings footer."""
    return cpu_info()


@app.get("/api/geometry")
def geometry() -> dict:
    return geometry_payload()


class BoardScoreRequest(BaseModel):
    x_mm: FiniteFloat
    y_mm: FiniteFloat
    tolerance_mm: Annotated[float, Field(ge=0, le=10)] = 1.0


@app.post("/api/board/score")
def board_score(request: BoardScoreRequest) -> dict:
    """Score a manual test click with the same geometry as camera predictions."""
    return score_board_point(request.x_mm, request.y_mm, request.tolerance_mm).as_dict()


@app.get("/api/devices")
def devices() -> dict:
    return {"devices": manager.devices()}


@app.get("/api/cameras")
def cameras() -> dict:
    status_by_id = {item["id"]: item for item in manager.statuses()}
    result = []
    for camera_id in range(1, 4):
        item = config.camera(camera_id)
        item.pop("calibration", None)
        item.update(status_by_id[camera_id])
        result.append(item)
    return {"cameras": result, "simulation": manager.simulation}


@app.get("/api/layout")
def camera_layout() -> dict:
    """Where each calibrated camera stands around the board, and whether the cameras are spread evenly."""
    positions = []
    for camera_id in range(1, 4):
        camera = config.camera(camera_id)
        calibration = camera["calibration"]
        if not calibration.get("reference") or not calibration.get("points"):
            continue
        width, height = int(camera["width"]), int(camera["height"])
        try:
            projection = BoardProjection.from_calibration(calibration, width, height)
            found = estimate_camera_position(projection.board_to_image_matrix, width, height)
        except (ValueError, RuntimeError, cv2.error, np.linalg.LinAlgError):
            found = None
        if found:
            positions.append({"camera_id": camera_id, **found, "clock": clock_position(found["azimuth_deg"])})
    return {"cameras": positions, "estimated": True, **judge_layout(positions)}


@app.put("/api/cameras/{camera_id}")
def update_camera(camera_id: int, settings: CameraSettings) -> dict:
    valid_camera(camera_id)
    try:
        changes = settings.model_dump(exclude_unset=True, exclude={"preview_token"}, mode="json")
        lens = changes.get("lens")
        if lens and bool(lens["lens_matrix"]) != bool(lens["lens_coefficients"]):
            raise ValueError("Supply both camera intrinsics and distortion coefficients")
        updated = manager.settings.apply(camera_id, changes, settings.preview_token)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    updated.pop("calibration", None)
    return {"camera": updated}


class PreviewControls(BaseModel):
    token: str
    values: dict[str, int] = Field(default_factory=dict, max_length=64)


@app.get("/api/cameras/{camera_id}/capabilities")
def capabilities(camera_id: int, device: str | None = None):
    valid_camera(camera_id)
    try:
        return manager.settings.capabilities(camera_id, device)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/settings/preview")
def begin_settings_preview(camera_id: int):
    valid_camera(camera_id)
    try:
        return manager.settings.begin(camera_id)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.put("/api/cameras/{camera_id}/settings/preview")
def preview_controls(camera_id: int, changes: PreviewControls):
    valid_camera(camera_id)
    try:
        return {"controls": manager.settings.preview(camera_id, changes.token, changes.values)}
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/settings/cancel")
def cancel_settings_preview(camera_id: int, changes: PreviewControls):
    valid_camera(camera_id)
    try:
        manager.settings.cancel(camera_id, changes.token)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"ok": True}


@app.post("/api/cameras/{camera_id}/reconnect")
def reconnect(camera_id: int):
    valid_camera(camera_id)
    manager.reconfigure(camera_id)
    return {"ok": True}


class IdentityConfirmation(BaseModel):
    device_path: str


@app.post("/api/cameras/{camera_id}/identity/confirm")
def confirm_camera_identity(camera_id: int, request: IdentityConfirmation):
    valid_camera(camera_id)
    try:
        return manager.confirm_identity(camera_id, request.device_path)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/orientation/proposal")
def camera_orientation_proposal(camera_id: int):
    valid_camera(camera_id)
    try:
        _, frame = sharp_image(manager.workers[camera_id])
        settings = config.camera(camera_id)
        detections = ai.predict("calibration", frame)
        proposal = propose_orientation(detections, frame.shape[1], frame.shape[0], settings)
        if proposal["status"] == "proposal":
            transformed = CameraWorker._orient(frame, {"rotation": proposal["relative_rotation"]})
            ok, encoded = cv2.imencode(".jpg", transformed, [cv2.IMWRITE_JPEG_QUALITY, 85])
            if ok:
                proposal["preview"] = base64.b64encode(encoded).decode()
        return proposal
    except (ValueError, cv2.error) as exc:
        return {"status": "manual", "reason": "Automatic orientation is unavailable: " + str(exc) +
                ". Set rotation and flips by eye, then confirm a numbered field during calibration."}


@app.post("/api/cameras/{camera_id}/assistant")
def start_settings_assistant(camera_id: int) -> dict:
    """Start tuning the camera's image controls for the best detection. Poll the GET route for progress."""
    valid_camera(camera_id)
    try:
        return assistant.start(camera_id)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/cameras/{camera_id}/assistant")
def settings_assistant_status(camera_id: int) -> dict:
    valid_camera(camera_id)
    return assistant.status(camera_id)


@app.post("/api/cameras/{camera_id}/assistant/cancel")
def cancel_settings_assistant(camera_id: int) -> dict:
    """Stop a running search or revert a result that has not been kept."""
    valid_camera(camera_id)
    try:
        return assistant.cancel(camera_id)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/assistant/keep")
def keep_settings_assistant(camera_id: int) -> dict:
    """Save the previewed settings as the camera's hardware controls."""
    valid_camera(camera_id)
    try:
        return assistant.keep(camera_id)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/optimize")
def optimize_camera(camera_id: int):
    """Try one safe V4L2 control and leave it in a reversible preview."""
    valid_camera(camera_id)
    token = None
    try:
        worker = manager.workers[camera_id]
        _, before = sharp_image(worker)
        baseline = analyze_image(before)
        controls = manager.settings.capabilities(camera_id)["controls"]
        candidate = candidate_control(baseline, controls)
        before_jpeg = cv2.imencode(".jpg", before, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()
        if not candidate:
            return {"status": "no_safe_change", "before": baseline,
                    "before_image": base64.b64encode(before_jpeg).decode(),
                    "message": "No supported camera control is likely to improve this image. Review the measured advice and adjust lighting or focus by hand."}
        token = manager.settings.begin(camera_id)["token"]
        manager.settings.preview(camera_id, token, {candidate["name"]: candidate["after"]})
        time.sleep(.35)
        _, after = sharp_image(worker)
        trial = analyze_image(after)
        after_jpeg = cv2.imencode(".jpg", after, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()
        return {"status": "preview", "token": token, "control": candidate,
                "before": baseline, "after": trial,
                "improved": trial["measurements"]["score"] > baseline["measurements"]["score"],
                "before_image": base64.b64encode(before_jpeg).decode(),
                "after_image": base64.b64encode(after_jpeg).decode(),
                "message": "This is a temporary camera preview. Compare the wire detail, then Keep or Revert."}
    except (ValueError, cv2.error) as exc:
        if token:
            try:
                manager.settings.cancel(camera_id, token)
            except ValueError:
                pass
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/cameras/{camera_id}/reference")
def reference_image(camera_id: int):
    valid_camera(camera_id)
    path = manager.verification.reference_path(camera_id)
    if not path or not path.is_file():
        raise HTTPException(404, "No saved reference")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/cameras/{camera_id}/calibration")
def get_calibration(camera_id: int) -> dict:
    valid_camera(camera_id)
    settings = config.camera(camera_id)
    return {"camera_id": camera_id, "calibration": settings["calibration"], "lens": settings["lens"] or {
        key: settings["calibration"][key] for key in LensSettings.model_fields
    }, "quality": manager.verification.status(camera_id)}


def calibration_payload(calibration):
    payload = calibration.model_dump(exclude={"connection", "frame_id", "orientation_confirmed"})
    payload["source_points_mm"] = payload["source_points_mm"] or [list(point) for point in BOARD_CORNERS_MM]
    if len(payload["source_points_mm"]) != len(payload["points"]):
        raise HTTPException(422, "Image points and board source points must have the same length")
    if payload["point_labels"] is not None and len(payload["point_labels"]) != len(payload["points"]):
        raise HTTPException(422, "Point labels and image points must have the same length")
    return payload


@app.put("/api/cameras/{camera_id}/calibration")
def save_calibration(camera_id: int, calibration: CalibrationSettings) -> dict:
    valid_camera(camera_id)
    if not calibration.orientation_confirmed or not calibration.connection:
        raise HTTPException(422, "Confirm the sector orientation and the current view before saving")
    try:
        worker = manager.workers[camera_id]
        capture = calibration_captures.get(worker, calibration.frame_id) if calibration.frame_id else None
        live = sharp_image(worker) if capture else None
        saved, quality = manager.verification.save(
            camera_id, calibration_payload(calibration), calibration.connection, capture=capture, live=live
        )
    except AlignmentError as exc:
        raise HTTPException(422, {"message": str(exc), "quality": exc.quality}) from exc
    except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(422, str(exc)) from exc
    if capture and detection.settings()["record_dataset"]:
        try:
            ai.save_calibration_record(calibration.frame_id, camera_id, capture, saved, config.camera(camera_id))
        except OSError as exc:
            log("WARNING", "dataset", str(exc), camera_id)
    return {"camera_id": camera_id, "calibration": saved, "quality": quality}


@app.post("/api/cameras/{camera_id}/calibration/reset")
def reset_calibration(camera_id: int) -> dict:
    valid_camera(camera_id)
    return {"camera_id": camera_id, "calibration": DEFAULT_CALIBRATION}


@app.post("/api/cameras/{camera_id}/calibration/auto")
def propose_auto_calibration(camera_id: int, frame_id: str | None = None) -> dict:
    valid_camera(camera_id)
    try:
        worker = manager.workers[camera_id]
        if frame_id:
            frame = calibration_captures.get(worker, frame_id).image
        else:
            _, frame = sharp_image(worker)
        proposal = complete_auto_proposal(frame, refine_proposal(frame, auto_calibration(frame), config.calibration(camera_id)))
    except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
        log("WARNING", "calibration", str(exc), camera_id)
        raise HTTPException(422, str(exc)) from exc
    log("INFO", "calibration", "Generated calibration proposal", camera_id, quality=proposal["quality"])
    return {"camera_id": camera_id, "proposal": proposal}


@app.post("/api/cameras/{camera_id}/calibration/ai")
def propose_ai_auto_calibration(camera_id: int, frame_id: str | None = None) -> dict:
    valid_camera(camera_id)
    try:
        worker = manager.workers[camera_id]
        frame = calibration_captures.get(worker, frame_id).image if frame_id else sharp_image(worker)[1]
        settings = ai.settings()
        detections = []
        try:
            detections = ai.predict("calibration", frame)
            proposal = propose_ai_calibration(frame, detections, config.calibration(camera_id),
                                              comparison=settings["comparison"])
        except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
            if settings["mode"] != "hybrid":
                raise
            proposal = complete_auto_proposal(frame, refine_proposal(frame, auto_calibration(frame), config.calibration(camera_id)))
            proposal.update({"ai_used": False, "ai_predictions": detections, "opencv_points": proposal["points"],
                             "fallback_reason": str(exc), "requires_review": True})
        if frame_id:
            ai.remember_calibration(frame_id, camera_id, settings["calibration_model"], proposal)
        return {"camera_id": camera_id, "proposal": proposal, "model": settings["calibration_model"]}
    except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(422, str(exc)) from exc


class AISettings(BaseModel):
    enabled: bool | None = None
    comparison: bool | None = None
    mode: Literal["opencv", "ai", "hybrid"] | None = None
    calibration_model: str | None = None
    tip_model: str | None = None
    confidence: Annotated[float | None, Field(ge=.05, le=.95)] = None
    input_width: Literal[0, 320, 640, 960, 1280] | None = None
    cpu_threads: Annotated[int | None, Field(ge=0, le=8)] = None
    analysis: Literal["video", "single"] | None = None


@app.get("/api/ai")
def ai_status():
    return ai.status()


@app.put("/api/ai")
def update_ai_settings(settings: AISettings):
    try:
        return {"settings": ai.update(settings.model_dump(exclude_none=True))}
    except (ValueError, OSError) as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/calibration/capture")
def capture_calibration_image(camera_id: int):
    valid_camera(camera_id)
    try:
        capture = calibration_captures.capture(manager.workers[camera_id], config.camera(camera_id))
    except (ValueError, cv2.error) as exc:
        raise HTTPException(409, str(exc)) from exc
    return {
        "frame_id": capture.id, "original": base64.b64encode(capture.jpeg).decode(),
        "quality": capture.quality, "timestamp": capture.timestamp,
        **{key: capture.status[key] for key in ("connection", "width", "height")},
    }


@app.get("/api/cameras/{camera_id}/calibration/sessions/{frame_id}/stage/{stage}")
def frozen_calibration_stage(camera_id: int, frame_id: str, stage: str):
    """Render a real processing stage from one immutable calibration photograph."""
    valid_camera(camera_id)
    if not re.fullmatch(r"[0-9a-f]{32}", frame_id) or stage not in {
        "original", "grayscale", "canny", "landmarks", "ellipses", "rectified"
    }:
        raise HTTPException(404, "Diagnostic stage not found")
    try:
        frame = calibration_captures.get(manager.workers[camera_id], frame_id).image
        image = frame if stage == "original" else processing_stage(
            frame, stage, config.calibration(camera_id))
        ok, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 90])
        if not ok:
            raise ValueError("Could not encode the frozen diagnostic image")
        return Response(data.tobytes(), media_type="image/jpeg", headers={"Cache-Control": "no-store"})
    except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/cameras/{camera_id}/calibration/sessions/{frame_id}/quality/{stage}")
def frozen_camera_quality(camera_id: int, frame_id: str, stage: str):
    valid_camera(camera_id)
    if not re.fullmatch(r"[0-9a-f]{32}", frame_id) or stage not in {"exposure", "edges", "sharpness", "noise"}:
        raise HTTPException(404, "Quality stage not found")
    try:
        frame = calibration_captures.get(manager.workers[camera_id], frame_id).image
        image = quality_stage(frame, stage)
        ok, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if not ok:
            raise ValueError("Could not encode the camera quality image")
        return Response(data.tobytes(), media_type="image/jpeg", headers={"Cache-Control": "no-store"})
    except (ValueError, cv2.error) as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/cameras/{camera_id}/calibration/sessions/{frame_id}/quality-report")
def frozen_camera_quality_report(camera_id: int, frame_id: str):
    valid_camera(camera_id)
    try:
        frame = calibration_captures.get(manager.workers[camera_id], frame_id).image
        return analyze_image(frame)
    except (ValueError, cv2.error) as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/cameras/{camera_id}/calibration/sessions/{frame_id}/ai-landmarks")
def frozen_ai_landmarks(camera_id: int, frame_id: str):
    """Draw actual local model predictions on the same frozen photograph."""
    valid_camera(camera_id)
    try:
        capture = calibration_captures.get(manager.workers[camera_id], frame_id)
        settings = ai.settings()
        if not settings["enabled"] or not settings["calibration_model"]:
            raise ValueError("No local calibration AI model is enabled")
        image = capture.image.copy()
        predictions = ai.predict("calibration", capture.image)
        if not predictions:
            raise ValueError("The local AI model found no board landmarks in this photo")
        height, width = image.shape[:2]
        orange = (63, 154, 255)
        for item in predictions:
            center = (round(item["x"]), round(item["y"]))
            cv2.circle(image, center, 7, (25, 25, 25), 4, cv2.LINE_AA)
            cv2.circle(image, center, 7, orange, 2, cv2.LINE_AA)
            for point in item.get("keypoints", []):
                x, y = round(point["x"]), round(point["y"])
                if 0 <= x < width and 0 <= y < height:
                    color = (255, 200, 90) if point["confidence"] >= .35 else (150, 105, 50)
                    cv2.circle(image, (x, y), 3, color, -1, cv2.LINE_AA)
        caption = f"AI detections: {len(predictions)}"
        cv2.putText(image, caption, (12, 28), cv2.FONT_HERSHEY_SIMPLEX, .7, (25, 25, 25), 4, cv2.LINE_AA)
        cv2.putText(image, caption, (12, 28), cv2.FONT_HERSHEY_SIMPLEX, .7, orange, 2, cv2.LINE_AA)
        ok, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 88])
        if not ok:
            raise ValueError("Could not encode AI landmark overlay")
        return Response(data.tobytes(), media_type="image/jpeg", headers={"Cache-Control": "no-store"})
    except (ValueError, RuntimeError, cv2.error) as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/calibration/sessions")
def saved_calibration_sessions(camera_id: int | None = None):
    if camera_id is not None:
        valid_camera(camera_id)
    return {"sessions": calibration_captures.sessions(camera_id)}


@app.get("/api/calibration/sessions/{frame_id}/photo")
def saved_calibration_photo(frame_id: str):
    try:
        _, path = calibration_captures.persisted(frame_id)
        return FileResponse(path, media_type="image/png")
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.get("/api/calibration/sessions/{frame_id}/bundle")
def calibration_session_bundle(frame_id: str):
    try:
        _, path = calibration_captures.persisted(frame_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    content = io.BytesIO()
    with zipfile.ZipFile(content, "w", zipfile.ZIP_DEFLATED) as bundle:
        for name in ("metadata.json", "raw.png", "corrected.png"):
            file = path.parent / name
            if file.is_file():
                bundle.write(file, name)
    return Response(content.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="vision-calibration-{frame_id}.zip"'})


@app.post("/api/calibration/sessions/{frame_id}/compare-algorithms")
def compare_calibration_algorithms(frame_id: str):
    """Run OpenCV and configured local AI against exactly one saved photograph."""
    try:
        metadata, path = calibration_captures.persisted(frame_id)
        frame = cv2.imread(str(path), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError("Saved image cannot be decoded")
        camera_id = valid_camera(metadata["camera_id"])
        previous = config.calibration(camera_id)
        results = {}
        for method in ("opencv", "ai"):
            started = time.monotonic()
            try:
                if method == "opencv":
                    proposal = complete_auto_proposal(frame, refine_proposal(frame, auto_calibration(frame), previous))
                    model = None
                else:
                    settings = ai.settings()
                    if not settings["enabled"] or not settings["calibration_model"]:
                        raise ValueError("No local calibration model is enabled")
                    model = settings["calibration_model"]
                    proposal = complete_auto_proposal(frame, propose_ai_calibration(frame, ai.predict("calibration", frame), previous))
                results[method] = {"status": "complete", "model": model,
                                   "quality": proposal["quality"], "confidence": proposal.get("confidence"),
                                   "points": proposal["points"],
                                   "elapsed_ms": round((time.monotonic() - started) * 1000, 1)}
            except (ValueError, RuntimeError, cv2.error, np.linalg.LinAlgError) as exc:
                results[method] = {"status": "unavailable", "reason": str(exc),
                                   "elapsed_ms": round((time.monotonic() - started) * 1000, 1)}
        return {"session_id": frame_id, "camera_id": camera_id, "algorithms": results,
                "note": "Both methods used the same saved photo. Neither proposal was activated."}
    except (ValueError, cv2.error) as exc:
        raise HTTPException(422, str(exc)) from exc


class SessionComparison(BaseModel):
    before_id: str
    after_id: str


@app.post("/api/calibration/sessions/compare")
def compare_calibration_sessions(request: SessionComparison):
    """Compare measured quality of two persisted camera captures."""
    try:
        before, _ = calibration_captures.persisted(request.before_id)
        after, _ = calibration_captures.persisted(request.after_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    if before["camera_id"] != after["camera_id"]:
        raise HTTPException(422, "Choose two photographs from the same logical camera")
    a = before["quality"]["selected"]
    b = after["quality"]["selected"]
    measurements = {name: {"before": a.get(name), "after": b.get(name),
                           "change": round(b[name] - a[name], 2) if isinstance(a.get(name), (int, float))
                           and isinstance(b.get(name), (int, float)) else None}
                    for name in ("sharpness", "median_brightness", "dark_fraction", "bright_fraction", "noise", "frame_change")}
    keys = ("width", "height", "fps", "pixel_format", "rotation", "flip_horizontal", "flip_vertical", "controls")
    before_settings = before.get("settings") or {}
    after_settings = after.get("settings") or {}
    changed_settings = {key: {"before": before_settings.get(key), "after": after_settings.get(key)}
                        for key in keys if before_settings.get(key) != after_settings.get(key)}
    return {"camera_id": before["camera_id"], "before_id": request.before_id, "after_id": request.after_id,
            "measurements": measurements, "changed_settings": changed_settings,
            "interpretation": "Compare sharpness, clipped pixels and board detail in both original images. The score accuracy is unknown until verified throws are reviewed."}


@app.post("/api/calibration/sessions/compare-calibrations")
def compare_saved_calibrations(request: SessionComparison):
    """Evaluate two recorded calibration profiles against one identical image."""
    try:
        before, _ = calibration_captures.persisted(request.before_id)
        after, path = calibration_captures.persisted(request.after_id)
        if before["camera_id"] != after["camera_id"]:
            raise ValueError("Choose two photographs from the same logical camera")
        frame = cv2.imread(str(path), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError("The comparison image cannot be decoded")
        results = {}
        for label, metadata in (("before", before), ("after", after)):
            profile = (metadata.get("settings") or {}).get("calibration") or {}
            if len(profile.get("points", [])) < 4:
                results[label] = {"status": "unavailable", "reason": "No calibration was recorded with this photo"}
                continue
            try:
                results[label] = {"status": "complete", "quality": alignment_quality(frame, profile)}
            except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
                results[label] = {"status": "unavailable", "reason": str(exc)}
        return {"camera_id": before["camera_id"], "image_id": request.after_id,
                "profiles": results, "note": "Both recorded profiles were measured on the same after photo; neither calibration was changed."}
    except (ValueError, cv2.error) as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get("/api/cameras/{camera_id}/calibration/placement")
def calibration_placement(camera_id: int, frame_id: str):
    valid_camera(camera_id)
    try:
        frame = calibration_captures.get(manager.workers[camera_id], frame_id).image
        result = assess_placement(frame)
        settings = ai.settings()
        if settings["enabled"] and settings["mode"] != "opencv" and settings["calibration_model"]:
            from .ai_calibration import ai_seed
            try:
                detections = ai.predict("calibration", frame)
                ai_seed(frame, detections)
                result["ai"] = {"status": "ready", "message": "AI found the bull and outer scoring ring in this view."}
            except (ValueError, RuntimeError, cv2.error) as exc:
                result["ai"] = {"status": "warning", "message": "AI could not locate enough board landmarks: " + str(exc)}
        else:
            result["ai"] = {"status": "off", "message": "AI placement was not checked. Select and enable a calibration model in AI Settings to include it."}
        return result
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/calibration/landmarks")
def landmarks():
    labels, points = landmark_template()
    return {"labels": labels, "points": points}


class ReferenceFieldRequest(BaseModel):
    calibration: CalibrationSettings
    x: Annotated[float, Field(ge=0, le=1)]
    y: Annotated[float, Field(ge=0, le=1)]
    sector: int


@app.post("/api/cameras/{camera_id}/calibration/reference-field")
def orient_reference_field(camera_id: int, request: ReferenceFieldRequest):
    """Rotate a draft's sector grid from a clicked, printed scoring field."""
    valid_camera(camera_id)
    if request.sector not in SECTOR_ORDER:
        raise HTTPException(422, "Select a number printed on the dartboard")
    try:
        frame = alignment_frame(camera_id, request.calibration.frame_id)
        height, width = frame.shape[:2]
        payload = calibration_payload(request.calibration)
        projection = BoardProjection.from_calibration(payload, width, height)
        x_mm, y_mm = projection.image_to_board(request.x * width, request.y * height)
        radius = math.hypot(x_mm, y_mm)
        if not OUTER_BULL_RADIUS_MM + 4 < radius < DOUBLE_OUTER_RADIUS_MM - 4:
            raise ValueError("Click inside the numbered field, between the bull and double ring")
        measured = round(math.degrees(math.atan2(x_mm, -y_mm)) / 18) % 20
        desired = SECTOR_ORDER.index(request.sector)
        angle = math.radians((measured - desired) * 18)
        cosine, sine = math.cos(angle), math.sin(angle)
        points = []
        for bx, by in payload["source_points_mm"]:
            px, py = projection.board_to_image(cosine * bx - sine * by, sine * bx + cosine * by)
            nx, ny = px / width, py / height
            if not 0 <= nx <= 1 or not 0 <= ny <= 1:
                raise ValueError("This field would move a landmark out of view. Check the current fit")
            points.append([nx, ny])
        proposal = {**payload, "points": points}
        return {"proposal": proposal, "quality": alignment_quality(frame, proposal),
                "orientation_confirmed": True, "field": request.sector}
    except (ValueError, RuntimeError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/calibration/quality")
def calibration_quality(camera_id: int, calibration: CalibrationSettings):
    valid_camera(camera_id)
    try:
        return alignment_quality(alignment_frame(camera_id, calibration.frame_id), calibration_payload(calibration))
    except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(422, str(exc)) from exc


def alignment_frame(camera_id: int, frame_id: str | None):
    worker = manager.workers[camera_id]
    frame = calibration_captures.get(worker, frame_id).image if frame_id else worker.corrected_image()[2]
    if frame is None:
        raise HTTPException(409, "No current frame to check")
    return frame


class AlignmentAdjustment(BaseModel):
    before: CalibrationSettings
    candidate: CalibrationSettings


@app.post("/api/cameras/{camera_id}/calibration/compare")
def compare_alignment(camera_id: int, adjustment: AlignmentAdjustment):
    valid_camera(camera_id)
    try:
        frame = alignment_frame(camera_id, adjustment.before.frame_id)
        before = alignment_quality(frame, calibration_payload(adjustment.before))
        after = alignment_quality(frame, calibration_payload(adjustment.candidate))
        return {**alignment_comparison(before, after), "quality": after}
    except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/calibration/refine")
def refine_current_alignment(camera_id: int, calibration: CalibrationSettings):
    valid_camera(camera_id)
    try:
        return refine_alignment(alignment_frame(camera_id, calibration.frame_id), calibration_payload(calibration))
    except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/api/cameras/{camera_id}/calibration/views")
def calibration_views(camera_id: int, calibration: CalibrationSettings, include_rectified: bool = True):
    valid_camera(camera_id)
    worker = manager.workers[camera_id]
    if calibration.frame_id:
        try:
            capture = calibration_captures.get(worker, calibration.frame_id)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        status, frame = capture.status, capture.image
        original = None  # The browser already has the frozen original.
    else:
        status, _, frame = worker.corrected_image()
        original = None
    if frame is None or not status["connected"]:
        raise HTTPException(409, "Waiting for a live camera frame")
    if not calibration.frame_id:
        ok, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if not ok:
            raise HTTPException(500, "Could not encode the camera preview")
        original = base64.b64encode(encoded).decode()
    rectified = None
    rectified_error = None
    if include_rectified:
        try:
            image = rectified_frame(frame, calibration_payload(calibration), size=480, draw_grid=False)
            ok, encoded = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 80])
            if ok:
                rectified = base64.b64encode(encoded).decode()
            else:
                rectified_error = "Could not encode the rectified preview"
        except HTTPException as exc:
            rectified_error = exc.detail
        except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
            rectified_error = str(exc)
    transforms = None
    try:
        transforms = BoardProjection.from_calibration(
            calibration_payload(calibration), status["width"], status["height"]).payload(480)
    except (ValueError, RuntimeError, np.linalg.LinAlgError):
        pass
    return {
        "original": original, "rectified": rectified,
        "rectified_error": rectified_error, "transforms": transforms,
        **{key: status[key] for key in ("connection", "width", "height")},
    }


@app.post("/api/cameras/{camera_id}/score")
def test_score(camera_id: int, request: ScoreRequest) -> dict:
    valid_camera(camera_id)
    calibration = config.calibration(camera_id)
    points = request.points or calibration["points"]
    source_points = request.source_points_mm or calibration.get("source_points_mm")
    if source_points is not None and len(source_points) != len(points):
        raise HTTPException(422, "Image points and board source points must have the same length")
    tolerance = request.tolerance_mm if request.tolerance_mm is not None else calibration.get("tolerance_mm", 1.0)
    camera_x, camera_y = request.x, request.y
    try:
        projection = BoardProjection.from_calibration(
            {"points": points, "source_points_mm": source_points}, request.width, request.height)
        if request.space == "rectified":
            size = 480
            board_x, board_y = projection.rectified_to_board(request.x * size, request.y * size, size)
            camera_x, camera_y = projection.board_to_image(board_x, board_y)
            result = projection.score_rectified(request.x * size, request.y * size, size, tolerance)
        else:
            result = projection.score_image(camera_x, camera_y, tolerance)
    except (ValueError, RuntimeError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(422, str(exc)) from exc
    payload = result.as_dict()
    payload.update({"camera_x": round(camera_x, 2), "camera_y": round(camera_y, 2)})
    return payload


@app.post("/api/cameras/{camera_id}/snapshot")
def snapshot(camera_id: int) -> dict:
    valid_camera(camera_id)
    try:
        path = manager.snapshot(camera_id)
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"filename": path.name, "url": f"/api/snapshots/{path.name}"}


class DetectionSettings(BaseModel):
    sensitivity: Annotated[int, Field(ge=1, le=255)] | None = None
    stabilization_seconds: Annotated[float, Field(ge=0.1, le=5.0)] | None = None
    poll_seconds: Annotated[float, Field(ge=0.05, le=1.0)] | None = None
    min_area: Annotated[int, Field(ge=10, le=100000)] | None = None
    debug: bool | None = None
    record_dataset: bool | None = None
    mode: str | None = None


@app.get("/api/detection")
def detection_status() -> dict:
    return detection.status()


@app.put("/api/detection/settings")
def detection_settings(settings: DetectionSettings) -> dict:
    return {"settings": detection.update_settings(settings.model_dump(exclude_none=True))}


@app.post("/api/detection/start")
def detection_start() -> dict:
    with vision_lock:
        if not config.enabled():
            raise HTTPException(503, "Vision is off")
        return detection.start()


@app.post("/api/detection/stop")
def detection_stop() -> dict:
    return detection.stop()


@app.post("/api/detection/reset")
def detection_reset() -> dict:
    return detection.reset()


class TestMissRequest(BaseModel):
    turn_id: str
    dart_ids: list[str] = Field(max_length=3)


@app.post("/api/detection/test/miss")
def detection_test_miss(request: TestMissRequest) -> dict:
    try:
        return detection.record_test_miss(request.turn_id, request.dart_ids)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


class TestDartRequest(BaseModel):
    turn_id: str
    dart_ids: list[str] = Field(max_length=3)
    code: str = Field(max_length=12)


@app.post("/api/detection/test/dart")
def detection_test_dart(request: TestDartRequest) -> dict:
    """Add a dart the cameras did not see to the test turn, by field name (for example T20 or Bull)."""
    try:
        return detection.add_test_dart(request.turn_id, request.dart_ids, request.code)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


class TestDartEdit(BaseModel):
    turn_id: str
    action: Literal["accept", "correct", "remove"]
    code: str | None = Field(default=None, max_length=12)


@app.post("/api/detection/test/dart/{dart_id}")
def detection_test_dart_edit(dart_id: str, request: TestDartEdit) -> dict:
    """Confirm, correct (to `code`) or remove one dart of the test turn."""
    try:
        return detection.edit_test_dart(request.turn_id, dart_id, request.action, request.code)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


class RecheckRequest(BaseModel):
    turn_id: str


@app.post("/api/detection/recheck")
def detection_recheck(request: RecheckRequest) -> dict:
    """Look at the board again right now. The result appears as `recheck` in GET /api/detection."""
    try:
        return detection.request_recheck(request.turn_id)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/detection/events")
def detection_events() -> dict:
    return {"events": detection.events()}


@app.get("/api/detection/sessions")
def saved_detection_sessions():
    """Reviewed or explicitly recorded throw sessions for offline replay."""
    directory = detection.dataset_dir
    if not directory.is_dir():
        return {"sessions": []}
    sessions = []
    for path in sorted(directory.glob("*/event.json"), key=lambda item: item.stat().st_mtime, reverse=True):
        if len(sessions) >= 60:
            break
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if data.get("id") == path.parent.name:
                sessions.append(data)
        except (OSError, ValueError, TypeError):
            continue
    return {"sessions": sessions}


class TuneReview(BaseModel):
    event_id: str
    correct_camera_ids: list[Annotated[int, Field(ge=1, le=3)]]
    adjust_camera_ids: list[Annotated[int, Field(ge=1, le=3)]]


class TuneRequest(BaseModel):
    reviews: list[TuneReview]


@app.post("/api/detection/tune")
def detection_tune(request: TuneRequest) -> dict:
    try:
        return detection.tune_proposals([review.model_dump() for review in request.reviews])
    except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get("/api/detection/reviews")
def detection_reviews() -> dict:
    """How each camera compares with the throws the user accepted or corrected."""
    return detection.review_summary()


@app.post("/api/detection/reviews/tune")
def detection_reviews_tune() -> dict:
    """Draft camera alignments from reviewed throws. Nothing is saved until the user calibrates."""
    return {**detection.tune_from_reviews(),
            "note": "Drafts only. Capture an empty-board photo, check the wires and numbers, then save each camera."}


@app.delete("/api/detection/reviews")
def detection_reviews_clear() -> dict:
    return detection.clear_reviews()


class PlacedDartSample(BaseModel):
    camera_id: Annotated[int, Field(ge=1, le=3)]
    frame_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    tip_x_px: FiniteFloat
    tip_y_px: FiniteFloat
    board_x_mm: FiniteFloat
    board_y_mm: FiniteFloat


class PlacedDartRefinement(BaseModel):
    samples: list[PlacedDartSample] = Field(min_length=5, max_length=60)


@app.post("/api/calibration/placed-darts/refine")
def refine_from_placed_darts(request: PlacedDartRefinement) -> dict:
    """Fit bounded drafts from user-marked tip pixels and actual board points."""
    observations = {camera_id: [] for camera_id in range(1, 4)}
    seen = set()
    for sample in request.samples:
        camera_id = sample.camera_id
        if (camera_id, sample.frame_id) in seen:
            raise HTTPException(422, "Use a different captured dart position for each observation")
        seen.add((camera_id, sample.frame_id))
        board_point = (sample.board_x_mm, sample.board_y_mm)
        if score_board_point(*board_point, tolerance_mm=3).uncertain or math.hypot(*board_point) > DOUBLE_OUTER_RADIUS_MM:
            raise HTTPException(422, "Mark a point inside a scoring field, away from the wires")
        try:
            metadata, _ = calibration_captures.persisted(sample.frame_id)
        except ValueError as exc:
            raise HTTPException(422, "A frozen camera photo is unavailable. Capture this dart again.") from exc
        status = manager.workers[camera_id].status()
        if metadata.get("camera_id") != camera_id or metadata.get("connection") != status["connection"] or not status["connected"]:
            raise HTTPException(422, "A camera changed since capture. Start a new placement test.")
        width, height = metadata["corrected_size"]
        if not (0 <= sample.tip_x_px < width and 0 <= sample.tip_y_px < height):
            raise HTTPException(422, "Mark the dart tip inside its frozen camera photo")
        observations[camera_id].append({"event_id": sample.frame_id, "tip": [sample.tip_x_px, sample.tip_y_px],
                                        "image_size": [width, height], "target": list(board_point)})
    proposals, errors = [], []
    for camera_id, items in observations.items():
        if not items:
            continue
        if len(items) < 5:
            errors.append({"camera_id": camera_id, "message": "Mark this camera's dart tip in at least five different board positions"})
            continue
        try:
            proposals.append(propose_camera_tuning(camera_id, items, config.calibration(camera_id)))
        except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
            errors.append({"camera_id": camera_id, "message": str(exc)})
    return {"cameras": proposals, "errors": errors,
            "note": "Proposals are drafts. Capture a new empty-board photo, verify wires and numbering, then save each camera separately."}


class DetectionAction(BaseModel):
    action: str
    correction: dict | None = None


@app.post("/api/detection/events/{event_id}")
def detection_event_action(event_id: str, action: DetectionAction) -> dict:
    if action.action not in {"accept", "correct", "reject"}:
        raise HTTPException(422, "Action must be accept, correct or reject")
    try:
        return {"event": detection.event_action(event_id, action.action, action.correction)}
    except KeyError as exc:
        raise HTTPException(404, "Detection event not found") from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/detection/events/{event_id}/save")
def save_detection_evidence(event_id: str):
    try:
        return {"event": detection.save_event(event_id)}
    except KeyError as exc:
        raise HTTPException(404, "Detection event not found") from exc
    except OSError as exc:
        raise HTTPException(500, str(exc)) from exc


@app.get("/api/detection/events/{event_id}/diagnostics/{filename}")
def detection_diagnostic(event_id: str, filename: str):
    safe_name = Path(filename).name
    if not re.fullmatch(r"[0-9a-f]{32}", event_id) or not re.fullmatch(r"camera-[123]-(before|after|mask|annotated|ai|opencv|final)\.(jpg|png)", filename):
        raise HTTPException(404, "Diagnostic image not found")
    path = detection.dataset_dir / event_id / safe_name
    media_type = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
    if path.is_file():
        return FileResponse(path, media_type=media_type)
    image = detection.event_image(event_id, filename)
    if image is None:
        raise HTTPException(404, "Diagnostic image not found")
    return Response(image, media_type=media_type)


@app.websocket("/api/detection/ws")
async def detection_websocket(websocket: WebSocket):
    if not config.enabled():
        await websocket.close(code=1008, reason="Vision is off")
        return
    await websocket.accept()
    queue: asyncio.Queue = asyncio.Queue(maxsize=8)
    subscription = asyncio.get_running_loop(), queue
    detection.subscribe(subscription)
    try:
        await websocket.send_json({"type": "status", "data": detection.status()})
        receive = asyncio.create_task(websocket.receive())
        pending_event = asyncio.create_task(queue.get())
        while True:
            done, _ = await asyncio.wait((receive, pending_event), timeout=1, return_when=asyncio.FIRST_COMPLETED)
            if not config.enabled():
                await websocket.close(code=1001, reason="Vision switched off")
                break
            if receive in done:
                if receive.result()["type"] == "websocket.disconnect":
                    break
                receive = asyncio.create_task(websocket.receive())
            if pending_event in done:
                await websocket.send_json({"type": "detection", "data": pending_event.result()})
                pending_event = asyncio.create_task(queue.get())
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        detection.unsubscribe(subscription)
        if "receive" in locals():
            receive.cancel()
            pending_event.cancel()


@app.get("/api/diagnostics")
def diagnostic_status() -> dict:
    return {"cpu": cpu_info(), "detection": detection.status(), "devices": manager.devices()}


@app.get("/api/diagnostics/logs")
def diagnostic_logs(download: bool = False):
    entries = logs()
    if download:
        return Response("\n".join(json.dumps(entry, ensure_ascii=False) for entry in entries), media_type="application/x-ndjson",
                        headers={"Content-Disposition": 'attachment; filename="vision.jsonl"'})
    return {"entries": entries}


@app.get("/api/cameras/{camera_id}/diagnostics/{stage}")
def camera_diagnostic_image(camera_id: int, stage: str, download: bool = False):
    valid_camera(camera_id)
    if not detection.settings()["debug"]:
        raise HTTPException(409, "Enable Debug Mode to view OpenCV stages")
    worker = manager.workers[camera_id]
    if stage == "tip":
        _, encoded = detection.debug_image(camera_id, wait_seconds=0)
    else:
        try:
            if stage in {"before", "after", "motion", "mask"}:
                before, after = detection.diagnostic_frames(camera_id)
                if stage in {"motion", "mask"}:
                    if before is None or after is None:
                        raise ValueError("Start detection and wait for a reference frame")
                    if stage == "motion":
                        image = cv2.absdiff(cv2.cvtColor(before, cv2.COLOR_BGR2GRAY), cv2.cvtColor(after, cv2.COLOR_BGR2GRAY))
                    else:
                        image = difference_mask(before, after, sensitivity_threshold(detection.settings()["sensitivity"]))
                else:
                    image = before if stage == "before" else after
            else:
                frame = worker.raw_frame() if stage == "raw" else worker.corrected_image()[2]
                image = processing_stage(frame, stage, config.calibration(camera_id))
            if image is None:
                raise ValueError("Wait for a current frame")
            ok, jpeg = cv2.imencode(".jpg", image)
            encoded = jpeg.tobytes() if ok else None
        except (ValueError, cv2.error, np.linalg.LinAlgError) as exc:
            raise HTTPException(409, str(exc)) from exc
    if not encoded:
        raise HTTPException(409, "Start detection and wait for a diagnostic frame")
    headers = {"Cache-Control": "no-store"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="camera-{camera_id}-{stage}.jpg"'
    return Response(encoded, media_type="image/jpeg", headers=headers)


def detection_debug_frames(camera_id: int):
    sequence = -1
    while True:
        next_sequence, jpeg = detection.debug_image(camera_id, after_sequence=sequence, wait_seconds=2.0)
        if jpeg and next_sequence > sequence:
            sequence = next_sequence
            yield b"--frame\r\nContent-Type: image/jpeg\r\nCache-Control: no-store\r\n\r\n" + jpeg + b"\r\n"
        else:
            import time
            time.sleep(0.25)


@app.get("/api/detection/debug/{camera_id}/stream")
def detection_debug_stream(camera_id: int):
    valid_camera(camera_id)
    return StreamingResponse(detection_debug_frames(camera_id), media_type="multipart/x-mixed-replace; boundary=frame")


@app.get("/api/snapshots/{filename}")
def snapshot_file(filename: str):
    safe_name = Path(filename).name
    path = manager.snapshot_dir / safe_name
    if not path.is_file() or safe_name != filename:
        raise HTTPException(404, "Snapshot not found")
    return FileResponse(path, media_type="image/jpeg", filename=safe_name)


async def mjpeg_frames(camera_id: int):
    """Poll without holding an API worker thread for the lifetime of a viewer."""
    worker = manager.workers[camera_id]
    sequence = -1
    next_frame_at = 0.0
    while True:
        await asyncio.sleep(max(0.0, next_frame_at - time.monotonic()))
        next_sequence, jpeg = await asyncio.to_thread(worker.frame, sequence, 0.0)
        if jpeg and next_sequence > sequence:
            sequence = next_sequence
            next_frame_at = time.monotonic() + 1 / 8
            yield b"--frame\r\nContent-Type: image/jpeg\r\nCache-Control: no-store\r\n\r\n" + jpeg + b"\r\n"
        else:
            await asyncio.sleep(0.12)


@app.get("/api/cameras/{camera_id}/stream")
def stream(camera_id: int):
    valid_camera(camera_id)
    return StreamingResponse(mjpeg_frames(camera_id), media_type="multipart/x-mixed-replace; boundary=frame")


@app.get("/api/cameras/{camera_id}/frame")
def camera_preview_frame(camera_id: int):
    """Return one bounded preview response so browsers cannot exhaust connections."""
    valid_camera(camera_id)
    jpeg = manager.workers[camera_id].jpeg(wait_seconds=0)
    if not jpeg:
        raise HTTPException(503, "Camera is reconnecting")
    return Response(jpeg, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


def rectified_mjpeg_frames(camera_id: int, calibration: dict):
    import cv2
    import time

    worker = manager.workers[camera_id]
    sequence = -1
    next_frame_at = 0.0
    while True:
        time.sleep(max(0.0, next_frame_at - time.monotonic()))
        _, next_sequence, frame = worker.corrected_image(after_sequence=sequence, wait_seconds=2.0)
        if frame is not None and next_sequence > sequence:
            sequence = next_sequence
            try:
                corrected = rectified_frame(frame, calibration, draw_grid=False)
            except (ValueError, RuntimeError):
                continue
            ok, encoded = cv2.imencode(".jpg", corrected, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
            if ok:
                next_frame_at = time.monotonic() + 1 / 8
                yield b"--frame\r\nContent-Type: image/jpeg\r\nCache-Control: no-store\r\n\r\n" + encoded.tobytes() + b"\r\n"
        else:
            time.sleep(0.25)


@app.get("/api/cameras/{camera_id}/rectified-stream")
def rectified_stream(camera_id: int, image_points: str | None = None, board_points: str | None = None):
    valid_camera(camera_id)
    calibration = config.calibration(camera_id)
    try:
        if image_points is not None:
            calibration["points"] = CalibrationSettings.validate_points(json.loads(image_points))
        if board_points is not None:
            calibration["source_points_mm"] = CalibrationSettings.validate_source_points(json.loads(board_points))
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        raise HTTPException(422, f"Invalid temporary calibration: {exc}") from exc
    if len(calibration["points"]) != len(calibration.get("source_points_mm", [])):
        raise HTTPException(422, "Image points and board source points must have the same length")
    return StreamingResponse(rectified_mjpeg_frames(camera_id, calibration), media_type="multipart/x-mixed-replace; boundary=frame")
