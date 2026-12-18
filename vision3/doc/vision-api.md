# Standalone camera and training API

The webcam server listens on loopback. The scoring page, debug page at
`/debug`, and model page at `/training` share one physical camera in
server camera mode. Camera access and collection continue with the pages
closed. Keep the camera in its playing position and use Camera setup at
`/?setup` to capture the empty reference.

## Linux Mint setup

For integrated installations, use the [private training pack guide](../README.md#install-the-private-detector-training-pack). The commands below are for a standalone source installation with the private D2 files already extracted under `vision3`. Run them from that directory.

Use Python 3.12. OpenCV
uses the host's Linux video device. Prefer a stable
`/dev/v4l/by-id/…-video-index0` path and ensure the service user can read
the device. The training dependencies are
installed separately from the scoring server startup.

```bash
python3.12 -m venv .venv-training
.venv-training/bin/python -m pip install -r requirements-training-cpu.txt
.venv-training/bin/python training/smoke_training.py
.venv-training/bin/python webcam.py   --camera /dev/video0   --weights runs/deepdarts_d2/best.weights.h5   --training-python .venv-training/bin/python
```

Open `http://localhost:8000/?setup`. Use `--camera-region X Y SCALE` if
the full image prevents calibration. X and Y are the crop center divided
by frame width and height. SCALE is the crop side divided by the shorter
frame dimension. Capture a fresh reference after changing the setup.

The D2 model uses the repository's TensorFlow/Keras YOLOv4-Tiny
architecture, `configs/deepdarts_d2.yaml`, and
`runs/deepdarts_d2/best.weights.h5`. The worker writes a Keras artifact.
OpenCV DNN can serve existing ONNX artifacts with `--backend opencv
--weights path/to/model.onnx`. Background training currently accepts the
explicit D2 Keras checkpoint. The CPU smoke command reports discovered
GPUs, checkpoint, example counts, export location, and runtime inference.
It writes a temporary artifact. Run it on the target host before
enabling the background worker.

The SQLite database defaults to `.webcam-run/vision.sqlite3`. Use
`--vision-db` to change it. Worker snapshots, logs, progress, and
candidate files live under `vision-jobs` next to that database. The
automatic trigger defaults to 20 new eligible training examples. The server
waits for at least one minute of idle camera state and checks game
context before starting a job. Session groups are assigned to training
or hold-out together. The worker mixes collected negatives and eligible confirmed positives
with the original D2 training folders and the older calibrated negatives.
Candidates pending real-throw validation remain inactive. Approved
candidates can be activated from the training page, which also offers
rollback. Automatic activation is off by default and requires an
explicit client game-end event.

## Guided X01 setup

Read `learningReference` from `GET /api/v1/status`. A saved revision can remain available in standby. Live frames must still match its geometry. A null value means setup cannot proceed yet.

Send `POST /api/v1/learning-setup` with `{"reference": <revision>}` using that value. A stale calibration or incompatible detector returns 409. Success returns `{"saved":true}`, enables automatic camera mode for numbered devices, enables X01 collection and training, and disables review for future captures. Existing review decisions, advanced thresholds and detector training settings remain unchanged.

`GET /api/learning` includes `readiness` counts for the current detector. The wizard compares new training revisions with the configured minimum and shows visits and empty boards in the trainer’s bounded validation set separately.

## Per-camera perspective correction

The worker retains original empty-board images by camera ID. Old single-reference databases remain readable. The status fields `perspective`, `perspectiveAvailable` and `correctedSize` describe the saved preference, usable calibration and square output side in pixels. Check `cameraReady` before requesting images. Changing the switch clears transient tracking. Both Camera setup and Live throw use `previewReference` to keep the current transform visible while capture is pending. `learningReference` is unavailable during recapture.

For `POST /api/v1/reference`, the optional `corrected` field identifies the displayed revision, or null for an uncorrected preview. A mismatch returns 409. Corrected capture retains the original calibration and stores a lossless corrected image in `corrected_reference` alongside the camera-space JPEG. Original captures replace both and clear the corrected copy. Turn correction off before supplying new camera-space landmarks.

- `GET /api/v1/perspective?reference=<learningReference>` returns base64 JPEGs named `original` and `corrected` for one camera instant, or 409 for stale calibration.
- `POST /api/v1/perspective` takes the current string `cameraId`, `reference` revision and boolean `enabled`. Only a matching live calibration allows enabling. Stale or invalid settings return 400.
- `GET /api/v1/preview.jpg?corrected=<learningReference>` opts into corrected video. The preview JSON includes the 3×3 `projection` mapping normalized source coordinates to normalized corrected coordinates when enabled. The ordinary JPEG, observations and reported tips retain source coordinates.
- `GET /api/v1/camera-accuracy` groups eligible manual visits by camera and correction mode for the current detector. `fields` and `entered` count matching and entered fields. `matches` and `total` count exact and eligible visits.

## Reset the local X01 archive

`GET /api/v1/captures` returns `archive.count` and `archive.revision` for all visits, regardless of filter. After explicit confirmation, send `POST /api/v1/captures` with `{"action":"reset","confirm":"DELETE","revision":"<archive.revision>"}`. The worker pauses its writers, verifies the archive revision inside a write transaction and clears X01 training state. A stale revision yields HTTP 409. Success returns the number of deleted visits in `deleted`. Camera references and the separate detector database are unchanged.

## HTTP resources

API calls use JSON except for the binary preview and log output. For
writes, use `Content-Type: application/json`. Same-origin browser
requests and loopback clients share the server's existing local access.

| Method and path | Request | Success |
| --- | --- | --- |
| GET `/api/v1/captures` | Optional zero-based `page` and `group` (all, review, train, validation, tips) | 200 with up to 12 X01 sample records, total and review setting |
| GET `/api/v1/captures/image` | `id` from the gallery and optional `size=thumb` and `view=framed` for the saved detector view | 200 with an uncached JPEG or 404 |
| POST `/api/v1/captures` | `id`, `revision` and `action` (approve, exclude, delete) | 200 on success or 409 for stale revisions |
| POST `/api/v1/captures` | `action=tip`, `id`, `revision`, `tipRevision`, `step` (1–3), `decision` (confirm or reject). An optional normalized `point` needs a boolean `framed`. First-dart confirmation requires `singleDart=true`. | 200 with updated tip details, 409 for stale revisions |
| POST `/api/v1/x01-tips` | `computer` from training status and boolean `enabled` | 200. Training status reports `includeTips` and `tipCount`. |
| GET `/api/v1/status` | None | 200 with camera readiness, reference readiness, board state, collection, and model version |
| POST `/api/v1/camera-setup` | `{"cameraId":"0","size":"1280x720","controls":{"brightness":64,"contrast":32}}` | 200 after saving the active device's overrides. A changed request restarts capture and invalidates the reference. |
| GET `/api/v1/observations?after=0` | Optional integer cursor | 200 with up to 200 events and the next cursor |
| POST `/api/v1/reference` | `{}` | 202 with pending capture state |
| GET `/api/v1/preview.jpg` | Optional `after` sequence | 200 JPEG with `X-Frame-Sequence`, or 204 when idle or unchanged |
| GET `/api/v1/preview?images=0` | None | 200 with detection metadata and framing, omitting JPEG payloads |
| GET `/api/v1/debug?view=framed` | Use `saved=1` for persisted settings or pass optional `baseline=empty` (default active), `threshold` 1–100, `kernel` 1, 3, 5 or 7 | 200 with framed images, binary mask and visible board change percentage when calibrated. Query parameters affect this response only. Includes saved controls, filterCamera, filterContext and stableFrames. |
| POST `/api/v1/debug-filters` | `cameraId` from filterCamera plus threshold, kernel, baseline and boolean highlight. Alternatively use `reset=true` or `auto=true` with `context` from filterContext. | 200 with saved controls. Auto requires eight stable frames, a matching calibration and a clear board. |
| GET `/api/v1/debug` | None | 200 with frame ID, matching JPEGs as Base64, comparison reference, and candidates |
| POST `/api/v1/collection` | `{"enabled":true}` | 200 with updated collection status |
| POST `/api/v1/retraining` | `{"enabled":true}` | 200. Poll the training resource for worker status |
| GET `/api/v1/training` | None | 200 with readiness, trigger, and run history |
| POST `/api/v1/activate-model` | `{}` or `{"run":1}` | 200 with active and previous model versions |
| POST `/api/v1/rollback-model` | `{}` | 200 with active and previous model versions |
| POST `/api/v1/boundary-activation` | `{"enabled":true}` | 200. Poll the training resource for the updated setting |
| GET `/api/v1/training-log?run=1` | Numeric job ID | 200 with the last 32 KiB of the worker log |
| POST `/api/v1/game-events` | Lifecycle or individual score event | 201 on first submission and 200 on an exact retry |

Gallery access requires an enabled worker. PUT `/api/learning` with `{"review":true}` holds future retained images for approval. The camera UI sends `saveVisits:true` with an explicit switch to automatic mode on POST `/api/v1/cameras`. This enables local X01 image collection only. An index change by itself preserves collection preferences.

Status and preview return the requested `cameraSetup.size` and `cameraSetup.controls`.
Choose a size from `cameraSetup.sizes` or send an empty string for the startup default.
Use only listed `cameraSetup.names` with finite driver values between −65535 and 65535.
Each POST replaces all overrides. Send an empty controls object to stop applying them.
Invalid requests return 400 and a changed or inactive camera returns 409.
After frames resume, check `resolution`, driver readings in `cameraSetup.values`,
and refused or adjusted controls in `cameraSetup.rejected`.

A representative event feed response is:

```json
{
  "cursor": 42,
  "events": [{
    "id": 42,
    "type": "dart",
    "captureTimestamp": 1797163200.25,
    "cameraId": "0",
    "modelVersion": "best.weights.h5@12f0e2bcb6d1",
    "gameId": "game-7",
    "turnId": "visit-4",
    "throwOrder": 1,
    "coordinateSystem": "normalized camera frame",
    "tip": {"x": 0.46, "y": 0.31, "confidence": 0.92, "label": "T20", "score": 60}
  }]
}
```

Store the cursor after processing the returned events. Timestamps are
Unix seconds. Board events use `"type":"board"` with a `state` field.
Game and turn IDs can be null. The feed reports observations only.

Send lifecycle types `game_started`, `turn_started`, `turn_ended`,
and `game_ended` with `eventId` and `gameId`. Turn events also
require `turnId`. Scores take `throwOrder` in 1 through 3 and a
`segment` such as `S20`, `D16`, `T5`, `B`, `DB`, `0`,
`miss`, or `bounce-out`.

```json
{"eventId":"score-1","type":"score","gameId":"game-7","turnId":"visit-4","throwOrder":1,"segment":"T20"}
```

A successful first request returns
`{"eventId":"score-1","duplicate":false}`. To submit a correction,
send a new score event ID targeting the same game, turn, and throw.
An `undo` targets the same fields and omits `segment`. These inputs
are persisted in submission order, including late entries. A completed turn can supply a first-dart label when the ordered camera
changes and confirmed segments agree. Missing or inconsistent matches
are skipped. Corrections can invalidate evidence used by a worker run.

Invalid payloads receive HTTP 400 with a message, for example
`{"error":"throwOrder must be 1, 2, or 3."}`. Conflicting reuse of an
event ID receives HTTP 409 with
`{"error":"Event ID was already used with a different payload."}`.
Cross-origin changes receive HTTP 403. An unavailable job log receives
HTTP 404.

## Independent real-throw validation recordings

Supply a separate held-out recording directory with
`--real-throw-validation /path/to/recordings`. Keep entire visits out of
training. Use independently confirmed individual scores and keep the
settle frames in capture order, including for misses and bounce-outs.
Derive the reference's normalized anchors and ring from a valid
calibration. Copy the reference and frames into the recording directory.

The directory contains `visits.json` with this structure. The anchor
coordinates below illustrate the existing landmark order. Use the actual
calibration and ring for each recording.

```json
{
  "visits": [{
    "reference": "visit-1/empty.jpg",
    "board": {
      "anchors": [[0.45,0.2],[0.55,0.8],[0.2,0.55],[0.8,0.45]],
      "ring": [[0.5,0.19],[0.81,0.5],[0.5,0.81],[0.19,0.5]]
    },
    "throws": [{
      "segment": "T20",
      "frames": ["visit-1/01.jpg", "visit-1/02.jpg", "visit-1/03.jpg"]
    }]
  }]
}
```

Include the optional `crop` array with the normalized camera region if
the recording used a fixed inference crop. Each visit contains one to
three ordered throws. Give each throw at least three frames and include
enough steady frames for the pipeline to settle. The worker snapshots
the directory and replays the same frames, expected outcomes, and
inference settings for both models.

## Verification coverage

The Windows development host used TensorFlow 2.22 CPU and Python 3.12
to load D2 weights, fine-tune one head step, export Keras, and run the
export through the live detector. Synthetic fixtures exercised empty
phantom rejection, deduplication, two ordered throws, an unchanged
occupied board, removal, persistence, geometry mismatch, event cursor
resumption, and score retries. A recorded empty-board photo replay through the existing ONNX model
produced three raw tips, zero accepted hits, and one byte-exact stored
negative after duplicate suppression. A full Windows CPU worker run trained on 828
images for four epochs and evaluated the exported Keras candidate
against six held-out empty photos. The candidate was rejected because both models
produced raw phantoms on all six photos. Both pipelines accepted zero
phantoms on five empty-photo replays, with the sixth photo supplying the
reference. The HTTP server started with the existing
ONNX artifact and served the pages and API endpoints.

The OpenCV server returned 31 status responses within one second each
during a concurrent Windows CPU training smoke test.

The deployment host still needs physical camera checks and capture-rate
measurement during training. Real-throw approval and deployment have to
be verified with independently scored recordings. Activation and rollback
were exercised with synthetic approval state. The worker exports Keras.
