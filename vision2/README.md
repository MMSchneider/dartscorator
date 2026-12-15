# Vision 2 (DeepDarts, single camera)

Experimental successor of the current Vision implementation (`vision/`, which is untouched). One camera looks at
the board; a YOLOv4-tiny network from [DeepDarts](https://github.com/wmcnally/deep-darts) (Mc Nally et al., CVSports
2021) finds the dart tips and four calibration points on the double ring; the dart positions are projected onto the
board and scored. The service has a web page (camera, crop, live overlay, throws) and an API that delivers the
recognised throws. It is a standalone Python service for now and is meant to become a module of Dart Scorator.

## Setup (Linux)

```bash
cd vision2
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python main.py          # http://<host>:8002/
```

The user running it needs access to the camera (`video` group). Settings are stored in `data/settings.json`.

### Models

`models/deepdarts_d1` and `models/deepdarts_d2` are the TensorFlow checkpoints of the DeepDarts authors. They are kept
out of git (too large for the update archive); the converted `models/deepdarts_d1.onnx` / `_d2.onnx` are committed and
are all the service needs. To convert again (needs the checkpoint folders and TensorFlow, Python 3.12 or older):

```bash
python3 -m venv .venv-convert && .venv-convert/bin/pip install -r requirements-convert.txt
.venv-convert/bin/python tools/convert_model.py       # writes models/deepdarts_d1.onnx and _d2.onnx
```

`d1` was trained on one fixed setup, `d2` on varied boards, lighting and angles; start with `d2` (default) and
compare. Switch in the page under *Detection*.

## Using the page

1. Pick the camera and a resolution, press *Start*.
2. Make sure the blue square (*Board crop*) contains the whole board including the number ring. Use *Adjust crop*
   to drag the square or its corner handle, or the size slider. The network sees only this square.
3. The board rings are drawn from the four detected calibration points (green). Amber means one point was
   estimated. Darts are shown with their score label; a dart becomes a throw after it was seen in three consecutive
   analysed frames. Camera and board must not move after calibration.

The settings page of Dart Scorator has a *Vision 2* checkbox in the *Vision* tab; while it is ticked, an *Open Vision 2* button
leads to this page. On a native Linux install the
Vision option also installs and starts Vision 2 on the Vision Python environment, and the app serves it under
`/vision2/` on its normal port, so it works from every device.

### On / off and Vision 1

Vision 2 has an on-off switch (`GET|PUT /api/vision`, `{"enabled": true|false}`, stored as `enabled` in `settings.json`). While it is
off, no camera is opened and every other `/api` route answers 503 (except `/api/health`). A settings file from before the switch
that has a camera selected counts as on. Vision 1 (the old multi-camera service) has the same switch, and the two never run
together: the *Vision* tab (`js/visionMode.js`) switches the other one off first when one is ticked, and the scoring page reads both
switches to know whether a camera is in use (Dart Royale only asks for the darts to be taken out of the board then). A camera can
be used by only one program.

## API

All paths are relative to the service (`http://<host>:8002`).

| Endpoint | Purpose |
| --- | --- |
| `GET /api/throws?after=<seq>` | `{round, throws, events, last_seq}`: the darts of the round in progress (max. 3, in throw order) and all retained events after `seq`. Poll with the returned `last_seq`. |
| `GET /api/events` | Server-sent events: `throw`, `round_cleared` (SSE `id` = `seq`; reconnect with `Last-Event-ID` or `?after=`) and `state` (overlay data for UI). |
| `POST /api/round/reset` | Start a new round manually. |
| `GET /api/status`, `GET /api/state` | Camera/model/performance and the latest overlay. |
| `GET /api/cameras`, `POST /api/camera {id,width,height}`, `DELETE /api/camera` | Camera selection (only ids from the list are accepted). |
| `PUT /api/roi {cx,cy,size}`, `PUT /api/model {name}`, `PUT /api/rate {max_fps}` | Crop, model, analysis rate. |
| `GET /api/preview.mjpg`, `GET /api/snapshot.jpg[?crop=true]` | Live preview, single image (optionally the cropped model input). |
| `GET /api/health` | Liveness (`service: dartscorator-vision2`). |

Event payloads:

```json
{"seq": 7, "type": "throw", "time": 1796838026.6, "round": 3, "dart": 2,
 "label": "T17", "ring": "treble", "number": 17, "multiplier": 3, "score": 51,
 "x_mm": -8.2, "y_mm": -96.0, "radius_mm": 96.4, "confidence": 0.87, "image": {"x": 0.54, "y": 0.72}}
{"seq": 9, "type": "round_cleared", "time": 1796838040.1, "round": 3, "reason": "board_empty", "throws": 3}
```

`label` is `S20`, `D20`, `T20`, `SB` (25), `DB` (50) or `MISS`; `x_mm`/`y_mm` are the tip relative to the bull on the
board plane (x right, y up). `reason` is `board_empty` (darts pulled for 2 s), `next_throw` (a fourth dart appeared),
`manual` or `settings_changed`. `image` is the tip position as a fraction of the camera frame.

## How it works

- `app/model.py` runs the ONNX network on the 800x800 crop and decodes boxes (anchors, DIoU-NMS) like the reference.
  Class 0 is a dart tip, classes 1-4 are the calibration points (top 20|5, bottom 3|17, left 11|14, right 13|6).
- `app/scoring.py` maps the four points to a frontal board (perspective transform) and scores a dart by radius and
  angle, like `get_dart_scores` of the reference. Calibration points are smoothed over five frames.
- `app/tracker.py` turns "darts on the board in this frame" into ordered throws (DeepDarts itself has no order).
- `app/engine.py` runs capture, inference and tracking; `app/api.py` is the HTTP layer; `web/` is the page.

## Environment variables

`VISION2_HOST` / `VISION2_PORT` (0.0.0.0 / 8002), `VISION2_DATA_DIR` (`data/`), `VISION2_MODEL_DIR` (`models/`),
`VISION2_STOP_REQUEST` (file the native launcher writes the process id to for a graceful stop),
`VISION2_TEST_SOURCES` (image or video files, separated by `os.pathsep`, listed as extra "cameras" for development).
The app server finds the service through `DARTS_VISION2_ENDPOINT` (host:port).

## Tests

```bash
.venv/bin/python -m unittest discover -s tests
```

## Limits

Accuracy depends on the model and the camera view (the shipped results files report 94.7 % correct scores for `d1`
and 84.0 % for `d2` on their own test sets); at most three darts are tracked; recognition runs at roughly 5 frames/s
on a desktop CPU and slower on small boards (lower the analysis rate). Credits: DeepDarts (model, method), `yolov4` by
Hyeonki Hong (MIT, architecture).
