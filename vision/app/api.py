"""FastAPI REST and MJPEG interface for Dart Scorator Vision."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator

from .camera import CameraManager
from .config import ConfigStore, DEFAULT_CALIBRATION
from .geometry import geometry_payload, score_camera_point


class CameraSettings(BaseModel):
    device: str = "auto"
    width: Annotated[int, Field(ge=160, le=7680)] = 1280
    height: Annotated[int, Field(ge=120, le=4320)] = 720
    fps: Annotated[int, Field(ge=1, le=120)] = 30
    exposure: float | None = None


class CalibrationSettings(BaseModel):
    points: list[list[float]]
    opacity: Annotated[float, Field(ge=0.05, le=1.0)] = 0.72
    tolerance_mm: Annotated[float, Field(ge=0.0, le=10.0)] = 1.0

    @field_validator("points")
    @classmethod
    def validate_points(cls, points: list[list[float]]) -> list[list[float]]:
        if len(points) != 4 or any(len(point) != 2 for point in points):
            raise ValueError("Exactly four [x, y] perspective points are required")
        if any(not 0.0 <= float(value) <= 1.0 for point in points for value in point):
            raise ValueError("Calibration points must use normalized coordinates from 0 to 1")
        return [[float(value) for value in point] for point in points]


class ScoreRequest(BaseModel):
    x: float
    y: float
    width: Annotated[int, Field(gt=0, le=10000)]
    height: Annotated[int, Field(gt=0, le=10000)]
    points: list[list[float]] | None = None
    tolerance_mm: Annotated[float | None, Field(ge=0.0, le=10.0)] = None

    @field_validator("points")
    @classmethod
    def validate_optional_points(cls, points: list[list[float]] | None):
        if points is None:
            return None
        return CalibrationSettings.validate_points(points)


config = ConfigStore()
manager = CameraManager(config)


@asynccontextmanager
async def lifespan(_: FastAPI):
    manager.start()
    yield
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
    saved = config.update_calibration(camera_id, calibration.model_dump())
    return {"camera_id": camera_id, "calibration": saved}


@app.post("/api/cameras/{camera_id}/calibration/reset")
def reset_calibration(camera_id: int) -> dict:
    valid_camera(camera_id)
    saved = config.update_calibration(camera_id, DEFAULT_CALIBRATION)
    return {"camera_id": camera_id, "calibration": saved}


@app.post("/api/cameras/{camera_id}/score")
def test_score(camera_id: int, request: ScoreRequest) -> dict:
    valid_camera(camera_id)
    calibration = config.calibration(camera_id)
    points = request.points or calibration["points"]
    tolerance = request.tolerance_mm if request.tolerance_mm is not None else calibration.get("tolerance_mm", 1.0)
    try:
        result = score_camera_point(
            request.x,
            request.y,
            points,
            request.width,
            request.height,
            tolerance,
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
