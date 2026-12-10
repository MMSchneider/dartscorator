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

"""HTTP API and web page of the Vision 2 service.

* ``GET /``                      the camera / detection page
* ``GET|PUT /api/vision``        read / change the on-off switch (off: no camera, the other ``/api`` routes answer 503)
* ``GET /api/throws``            throws of the current round plus events after ``?after=<seq>``
* ``GET /api/events``            server-sent events: ``throw``, ``round_cleared`` and ``state``
* ``POST /api/round/reset``      start a new round manually
* ``GET /api/preview.mjpg``      live camera preview (multipart JPEG stream)
* camera, crop and model configuration under ``/api/camera``, ``/api/roi``, ``/api/model``, ``/api/rate``

Event payloads are documented in ``vision2/README.md``.
"""

from __future__ import annotations

import asyncio
import json
import threading
from contextlib import asynccontextmanager
from typing import Optional

import cv2
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .camera import RESOLUTIONS, discover_cameras
from .config import ROOT, Roi
from .engine import Engine

WEB_DIR = ROOT / "web"
PREVIEW_MAX_WIDTH = 960
PREVIEW_FPS = 15

engine = Engine()


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Start recognition with the application and release the camera on shutdown."""
    engine.start()
    try:
        yield
    finally:
        engine.shutdown()


app = FastAPI(title="Dart Scorator Vision 2", lifespan=lifespan)
# Reading throws from another origin (a future module, a dev page) is harmless; changes stay same-origin.
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"], allow_headers=["*"])
app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


@app.middleware("http")
async def require_vision2_enabled(request, call_next):
    """While Vision 2 is switched off only the health check and the switch itself are served."""
    path = request.url.path
    if path.startswith("/api/") and path not in {"/api/health", "/api/vision"} and not engine.settings.enabled:
        return JSONResponse({"detail": "Vision 2 is off. Turn it on in Settings > Vision."}, status_code=503)
    return await call_next(request)


class VisionSwitch(BaseModel):
    """The on-off switch of Vision 2."""

    enabled: bool


class CameraRequest(BaseModel):
    """Camera selection: an id from ``GET /api/cameras`` and the requested capture size."""

    id: str
    width: int = Field(1280, ge=160, le=4096)
    height: int = Field(720, ge=120, le=4096)


class RoiRequest(BaseModel):
    """Board crop: centre as fractions of the frame, ``size`` as a fraction of its shorter side."""

    cx: float = Field(0.5, ge=0, le=1)
    cy: float = Field(0.5, ge=0, le=1)
    size: float = Field(1.0, ge=0.1, le=1)


class ModelRequest(BaseModel):
    """Model selection by name (see ``model.available`` in ``GET /api/status``)."""

    name: str


class RateRequest(BaseModel):
    """Maximum number of camera frames analysed per second."""

    max_fps: float = Field(5.0, ge=0.5, le=30)


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    """The Vision 2 page."""
    return FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/api/health")
def health() -> dict:
    """Liveness probe, also used to recognise the service."""
    return {"ok": True, "service": "dartscorator-vision2"}


@app.get("/api/vision")
def vision_status() -> dict:
    """Whether Vision 2 is switched on (the app of the scorer asks this to know if a camera is in use)."""
    return {"enabled": engine.settings.enabled, "experimental": True}


@app.put("/api/vision")
def update_vision(body: VisionSwitch) -> dict:
    """Switch Vision 2 on (the saved camera starts again) or off (the camera is released)."""
    engine.set_enabled(body.enabled)
    return {"enabled": engine.settings.enabled, "experimental": True}


@app.get("/api/cameras")
def cameras() -> dict:
    """Cameras that can be selected and the capture sizes offered in the UI."""
    return {"cameras": discover_cameras(), "resolutions": [{"width": w, "height": h} for w, h in RESOLUTIONS]}


@app.get("/api/status")
def status() -> dict:
    """Camera/model/performance information and the current settings."""
    return engine.status()


@app.post("/api/camera")
def select_camera(body: CameraRequest) -> dict:
    """Start capturing from a camera; only ids reported by ``GET /api/cameras`` are accepted."""
    if body.id not in {camera["id"] for camera in discover_cameras()}:
        raise HTTPException(404, "Unknown camera")
    engine.set_camera(body.id, body.width, body.height)
    return engine.status()


@app.delete("/api/camera")
def stop_camera() -> dict:
    """Stop capturing and release the camera."""
    engine.stop_camera()
    return engine.status()


@app.put("/api/roi")
def set_roi(body: RoiRequest) -> dict:
    """Set the square crop around the board that is fed to the model."""
    engine.set_roi(Roi(body.cx, body.cy, body.size))
    return engine.status()


@app.put("/api/model")
def set_model(body: ModelRequest) -> dict:
    """Choose the DeepDarts model."""
    try:
        engine.set_model(body.name)
    except KeyError:
        raise HTTPException(404, "Unknown model") from None
    return engine.status()


@app.put("/api/rate")
def set_rate(body: RateRequest) -> dict:
    """Limit the analysis rate (lower values save CPU on small devices)."""
    engine.set_max_fps(body.max_fps)
    return engine.status()


@app.get("/api/state")
def state() -> dict:
    """Latest detection overlay: crop, calibration points, board rings and visible darts."""
    return engine.state()


@app.get("/api/throws")
def throws(after: int = Query(0, ge=0)) -> dict:
    """Recognised throws.

    ``throws`` are the darts of the round in progress (at most three, in throw order).  ``events``
    holds every retained event with ``seq`` greater than ``after`` so a client can poll with the
    ``last_seq`` it got last time and never miss or double-count a throw.
    """
    return {"round": engine.tracker.round, "throws": engine.tracker.current_throws(),
            "events": engine.tracker.events_after(after), "last_seq": engine.tracker.last_seq}


@app.post("/api/round/reset")
def reset_round() -> dict:
    """Clear the darts counted in this round (e.g. after a manual correction)."""
    engine.reset_round()
    return {"round": engine.tracker.round, "last_seq": engine.tracker.last_seq}


def _sse(event: str, data: dict, event_id: Optional[int] = None) -> str:
    """Format one server-sent event."""
    prefix = f"id: {event_id}\n" if event_id is not None else ""
    return f"{prefix}event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


@app.get("/api/events")
async def events(request: Request, after: Optional[int] = Query(None, ge=0)) -> StreamingResponse:
    """Server-sent events with ``throw`` / ``round_cleared`` (id = ``seq``) and ``state`` messages.

    Without ``after`` (or a ``Last-Event-ID`` header) only new events are sent; pass the last
    ``seq`` seen to replay what happened in between after a reconnect.
    """
    header = request.headers.get("last-event-id", "")
    cursor = after if after is not None else int(header) if header.isdigit() else engine.tracker.last_seq

    async def stream():
        nonlocal cursor
        version, idle = -1, 0.0
        while not await request.is_disconnected():
            sent = False
            for event in engine.tracker.events_after(cursor):
                cursor = event["seq"]
                yield _sse(event["type"], event, event["seq"])
                sent = True
            if engine.state_version != version:
                version = engine.state_version
                yield _sse("state", engine.state())
                sent = True
            idle = 0.0 if sent else idle + 0.1
            if idle >= 15:  # keep proxies and browsers from closing a quiet connection
                yield ": keepalive\n\n"
                idle = 0.0
            await asyncio.sleep(0.1)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


class _JpegCache:
    """Encode each camera frame at most once, however many preview clients are connected."""

    def __init__(self):
        self._lock = threading.Lock()
        self._frame_id = 0
        self._jpeg = b""

    def get(self, frame) -> bytes:
        """JPEG bytes of ``frame`` scaled to ``PREVIEW_MAX_WIDTH``."""
        with self._lock:
            if frame.id != self._frame_id:
                image = frame.image
                if image.shape[1] > PREVIEW_MAX_WIDTH:
                    scale = PREVIEW_MAX_WIDTH / image.shape[1]
                    image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
                ok, buffer = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 72])
                self._jpeg = buffer.tobytes() if ok else b""
                self._frame_id = frame.id
            return self._jpeg


_preview = _JpegCache()


@app.get("/api/preview.mjpg")
async def preview(request: Request) -> StreamingResponse:
    """Live camera image as ``multipart/x-mixed-replace`` (usable directly as an ``<img>`` source)."""

    async def stream():
        last = 0
        while not await request.is_disconnected():
            frame = engine.camera.latest()
            if frame is None or frame.id == last:
                await asyncio.sleep(0.03)
                continue
            last = frame.id
            jpeg = await asyncio.to_thread(_preview.get, frame)
            if jpeg:
                yield b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n" % len(jpeg) + jpeg + b"\r\n"
            await asyncio.sleep(1 / PREVIEW_FPS)

    return StreamingResponse(stream(), media_type="multipart/x-mixed-replace; boundary=frame",
                             headers={"Cache-Control": "no-store"})


@app.get("/api/snapshot.jpg")
def snapshot(crop: bool = False) -> Response:
    """The newest camera frame as JPEG; ``crop=true`` returns the square the model analyses."""
    frame = engine.camera.latest()
    if frame is None:
        raise HTTPException(409, "No camera image available")
    image = frame.image
    if crop:
        x0, y0, side = engine.settings.roi.pixels(image.shape[1], image.shape[0])
        image = image[y0:y0 + side, x0:x0 + side]
    ok, buffer = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 90])
    if not ok:
        raise HTTPException(500, "Could not encode the image")
    return Response(buffer.tobytes(), media_type="image/jpeg", headers={"Cache-Control": "no-store"})
