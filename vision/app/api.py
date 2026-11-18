"""FastAPI REST and MJPEG interface for Dart Scorator Vision."""
from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator

from .calibration import auto_calibration, rectified_frame
from .camera import CameraManager
from .config import ConfigStore, DEFAULT_CALIBRATION
from .geometry import geometry_payload, score_camera_point
from .detection import DetectionManager, decode_jpeg


class CameraSettings(BaseModel):
    device: str = "auto"
    width: Annotated[int, Field(ge=160, le=7680)] = 1280
    height: Annotated[int, Field(ge=120, le=4320)] = 720
    fps: Annotated[int, Field(ge=1, le=120)] = 30
    exposure: float | None = None
    rotation: int = Field(0, description="Clockwise image rotation in degrees")
    flip_horizontal: bool = False
    flip_vertical: bool = False

    @field_validator("rotation")
    @classmethod
    def validate_rotation(cls, value: int) -> int:
        if value not in {0, 90, 180, 270}:
            raise ValueError("Rotation must be 0, 90, 180 or 270 degrees")
        return value


class CalibrationSettings(BaseModel):
    points: list[list[float]]
    source_points_mm: list[list[float]] | None = None
    point_labels: list[str] | None = None
    opacity: Annotated[float, Field(ge=0.05, le=1.0)] = 0.72
    tolerance_mm: Annotated[float, Field(ge=0.0, le=10.0)] = 1.0
    distortion_k1: Annotated[float, Field(ge=-1.0, le=1.0)] = 0.0
    distortion_k2: Annotated[float, Field(ge=-1.0, le=1.0)] = 0.0

    @field_validator("points")
    @classmethod
    def validate_points(cls, points: list[list[float]]) -> list[list[float]]:
        if not 4 <= len(points) <= 20 or any(len(point) != 2 for point in points):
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
    x: float
    y: float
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


@asynccontextmanager
async def lifespan(_: FastAPI):
    manager.start()
    yield
    detection.stop()
    manager.stop()


app = FastAPI(title="Dart Scorator Vision", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "PUT", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def valid_camera(camera_id: int) -> int:
    if camera_id not in (1, 2, 3):
        raise HTTPException(404, "Camera must be 1, 2 or 3")
    return camera_id


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "simulation": manager.simulation, "service": "dartscorator-vision"}


@app.get("/api/geometry")
def geometry() -> dict:
    return geometry_payload()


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


@app.put("/api/cameras/{camera_id}")
def update_camera(camera_id: int, settings: CameraSettings) -> dict:
    valid_camera(camera_id)
    updated = config.update_camera(camera_id, settings.model_dump())
    manager.reconfigure(camera_id)
    updated.pop("calibration", None)
    return {"camera": updated}


@app.get("/api/cameras/{camera_id}/calibration")
def get_calibration(camera_id: int) -> dict:
    valid_camera(camera_id)
    return {"camera_id": camera_id, "calibration": config.calibration(camera_id)}


@app.put("/api/cameras/{camera_id}/calibration")
def save_calibration(camera_id: int, calibration: CalibrationSettings) -> dict:
    valid_camera(camera_id)
    payload = calibration.model_dump(exclude_none=True)
    if payload.get("source_points_mm") is not None and len(payload["source_points_mm"]) != len(payload["points"]):
        raise HTTPException(422, "Image points and board source points must have the same length")
    if payload.get("point_labels") is not None and len(payload["point_labels"]) != len(payload["points"]):
        raise HTTPException(422, "Point labels and image points must have the same length")
    saved = config.update_calibration(camera_id, payload)
    manager.reconfigure(camera_id)
    return {"camera_id": camera_id, "calibration": saved}


@app.post("/api/cameras/{camera_id}/calibration/reset")
def reset_calibration(camera_id: int) -> dict:
    valid_camera(camera_id)
    saved = config.update_calibration(camera_id, DEFAULT_CALIBRATION)
    manager.reconfigure(camera_id)
    return {"camera_id": camera_id, "calibration": saved}


@app.post("/api/cameras/{camera_id}/calibration/auto")
def propose_auto_calibration(camera_id: int) -> dict:
    valid_camera(camera_id)
    frame = decode_jpeg(manager.workers[camera_id].jpeg(1.0))
    try:
        proposal = auto_calibration(frame)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"camera_id": camera_id, "proposal": proposal}


@app.post("/api/cameras/{camera_id}/score")
def test_score(camera_id: int, request: ScoreRequest) -> dict:
    valid_camera(camera_id)
    calibration = config.calibration(camera_id)
    points = request.points or calibration["points"]
    source_points = request.source_points_mm or calibration.get("source_points_mm")
    if source_points is not None and len(source_points) != len(points):
        raise HTTPException(422, "Image points and board source points must have the same length")
    tolerance = request.tolerance_mm if request.tolerance_mm is not None else calibration.get("tolerance_mm", 1.0)
    try:
        result = score_camera_point(
            request.x,
            request.y,
            points,
            request.width,
            request.height,
            tolerance,
            source_points,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(422, str(exc)) from exc
    payload = result.as_dict()
    payload.update({"camera_x": round(request.x, 2), "camera_y": round(request.y, 2)})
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
    return detection.start()


@app.post("/api/detection/stop")
def detection_stop() -> dict:
    return detection.stop()


@app.post("/api/detection/reset")
def detection_reset() -> dict:
    return detection.reset()


@app.get("/api/detection/events")
def detection_events() -> dict:
    return {"events": detection.events()}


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


@app.get("/api/detection/events/{event_id}/diagnostics/{filename}")
def detection_diagnostic(event_id: str, filename: str):
    safe_name = Path(filename).name
    path = detection.dataset_dir / event_id / safe_name
    if safe_name != filename or not path.is_file():
        raise HTTPException(404, "Diagnostic image not found")
    media_type = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
    return FileResponse(path, media_type=media_type, filename=safe_name)


@app.websocket("/api/detection/ws")
async def detection_websocket(websocket: WebSocket):
    await websocket.accept()
    queue: asyncio.Queue = asyncio.Queue(maxsize=8)
    detection.subscribe(queue)
    try:
        await websocket.send_json({"type": "status", "data": detection.status()})
        while True:
            event = await queue.get()
            await websocket.send_json({"type": "detection", "data": event})
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        detection.unsubscribe(queue)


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


def mjpeg_frames(camera_id: int):
    worker = manager.workers[camera_id]
    sequence = -1
    while True:
        next_sequence, jpeg = worker.frame(after_sequence=sequence, wait_seconds=2.0)
        if jpeg and next_sequence > sequence:
            sequence = next_sequence
            yield b"--frame\r\nContent-Type: image/jpeg\r\nCache-Control: no-store\r\n\r\n" + jpeg + b"\r\n"
        else:
            time_wait = 0.25
            import time
            time.sleep(time_wait)


@app.get("/api/cameras/{camera_id}/stream")
def stream(camera_id: int):
    valid_camera(camera_id)
    return StreamingResponse(mjpeg_frames(camera_id), media_type="multipart/x-mixed-replace; boundary=frame")


def rectified_mjpeg_frames(camera_id: int, calibration: dict):
    import cv2

    worker = manager.workers[camera_id]
    sequence = -1
    while True:
        next_sequence, jpeg = worker.frame(after_sequence=sequence, wait_seconds=2.0)
        if jpeg and next_sequence > sequence:
            sequence = next_sequence
            frame = decode_jpeg(jpeg)
            try:
                corrected = rectified_frame(frame, calibration, draw_grid=False)
            except (ValueError, RuntimeError):
                continue
            ok, encoded = cv2.imencode(".jpg", corrected, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
            if ok:
                yield b"--frame\r\nContent-Type: image/jpeg\r\nCache-Control: no-store\r\n\r\n" + encoded.tobytes() + b"\r\n"
        else:
            import time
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
