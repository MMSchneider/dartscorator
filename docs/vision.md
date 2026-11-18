# DartScorator Vision – Phase 1 and Phase 2 Implementation

## Phase 2 automatic detection

The Vision service now includes a lightweight OpenCV detector. It can be used
without a game backend in Preview mode and exposes the following endpoints:

- `GET /api/detection` – status, settings and latest event.
- `PUT /api/detection/settings` – sensitivity, stabilization, debug and dataset recording.
- `POST /api/detection/start`, `/stop` and `/reset` – control reference capture.
- `GET /api/detection/events` – recent detection history.
- `POST /api/detection/events/{id}` – accept, correct or reject a proposal.
- `WS /api/detection/ws` – live status and detection events.

Detection keeps a per-camera reference frame, uses a cleaned frame-difference
mask, estimates elongated dart axes/endpoints, transforms each endpoint through
the existing calibration, and scores it with the existing standard geometry.
Two consistent cameras produce a confirmed proposal; one camera is marked
uncertain and disagreements are marked disputed. The dashboard provides Start,
Stop, board reset, sensitivity/stabilization controls, debug mode and optional
dataset recording.

Debug images and recorded datasets are written below `/data/datasets` by
default and are intentionally outside the repository. Set
`VISION_DATASET_DIR` to move them. Dataset recording is disabled by default.

For hardware testing, calibrate all connected cameras first, open Settings →
Vision, enable Preview mode, press Start, and throw one dart after the status
shows Running. Verify the per-camera proposals before accepting them. Remove
or cover one camera to verify the two-camera uncertain/confirmed behavior, and
use Clear board / reset after removing all darts. Use Debug mode and dataset
recording only while diagnosing a setup because they write additional image
files.

Extend the existing DartScorator application with a basic three-camera vision system as the foundation for future automatic dart scoring.

**Important:** First inspect the existing repository, frontend, backend, Docker setup and coding conventions. Integrate with the existing architecture without breaking current functionality. Use the same VS Code workspace and Git repository.

## 1. Vision Backend

- Create an independent Python service in `/vision`.
- Use FastAPI, OpenCV and V4L2.
- Support Raspberry Pi 5 (ARM64) and Linux Mint (x86-64).
- Support up to three USB cameras, primarily OV9732.
- Automatically discover available cameras and assign them to Camera 1, 2 and 3.
- Support configurable resolution, FPS and exposure where available.
- Show camera connection status and measured FPS.
- Handle camera disconnections and reconnections gracefully.
- Persist settings in a configuration file.
- Use MJPEG over HTTP for live streams.

## 2. Web Interface

Integrate a **Vision** section into the existing DartScorator administration interface.

- Display all three camera streams simultaneously.
- Allow selecting and configuring cameras individually.
- Display resolution, FPS and connection status.
- Provide image capture and snapshot functionality.
- Include a dedicated calibration view for each camera.
- Follow the existing DartScorator UI styling.

## 3. Interactive Dartboard Calibration

Implement an accurate SVG dartboard wireframe overlay directly on each live camera image.

The overlay must include:
- All 20 numbered sectors in correct order.
- Double and triple rings.
- Inner and outer bull.
- Accurate standard steel-tip dartboard proportions.

**Calibration interaction:**
- Drag the entire grid to reposition it.
- Rotate and scale the grid.
- Provide four draggable perspective control points.
- Use OpenCV homography/perspective transformations to project the grid onto the camera image.
- Allow zooming and adjusting overlay transparency for precision.
- Provide Reset, Save and Load buttons.
- Save calibration independently for each camera.
- Ensure coordinates remain accurate regardless of browser window size or camera resolution.
- Display the transformed grid correctly over the camera image, including perspective distortion.

The calibration should be intuitive and require no manual coordinate entry.

**Scoring Geometry Accuracy**

Use official standard steel-tip dartboard dimensions (measured from the board center):

- Inner bull radius: 6.35 mm
- Outer bull radius: 15.9 mm
- Triple ring: 99–107 mm radius
- Double ring: 162–170 mm radius
- 20 sectors of exactly 18° each, in official dartboard order.

Use these dimensions as the single source of truth for both SVG overlay rendering and score calculations.

Model the dartboard in real-world millimeter coordinates and transform it into camera pixel coordinates using the calibration homography.

Do not approximate scoring boundaries based on decorative graphics. Ensure that rendering, calibration and click-to-test scoring all use the same geometric model.

Account for boundary ambiguity near wires and allow a configurable tolerance for uncertain hits.

## 4. Calibration Test Mode

Implement a test mode to verify calibration accuracy before integrating AI detection.

- Allow clicking anywhere on the camera image.
- Convert the clicked pixel coordinates into dartboard coordinates using the saved calibration.
- Calculate the corresponding sector and multiplier.
- Display the result, for example `S20`, `T20`, `D16`, `Bull`, or `Miss`.
- Highlight the corresponding segment on the overlay.
- Show the clicked location and calculated score.
- Support testing all three cameras independently.

Keep the scoring geometry reusable for the future AI detection engine.

## 5. Architecture and Integration

- Keep camera capture, configuration, calibration and scoring geometry in separate modules.
- Expose REST endpoints for camera management, calibration and testing.
- Prepare a clean interface for future AI models such as DeepDarts or YOLO.
- Keep automatic dart detection, model training and actual game-score submission out of scope for Phase 1.
- Do not introduce unnecessary database changes.
- Ensure the Vision service works independently of the DartScorator backend.

## 6. Deployment and Development

- Provide `requirements.txt`, Dockerfile and Docker Compose integration.
- Support AMD64 and ARM64.
- Use persistent volumes for camera settings, calibration and snapshots.
- Add VS Code launch/debug configurations for Python Vision and the existing backend.
- Include installation and startup instructions for Linux Mint and Raspberry Pi 5.
- Add a `.gitignore` for virtual environments, captured images and generated files.
- Provide a basic camera-independent test or simulation mode for development without connected webcams.

## 7. Expected Deliverables

A working DartScorator Vision Phase 1 implementation with:

1. Three-camera live view and camera configuration.
2. Interactive perspective-adjustable dartboard calibration overlays.
3. Persistent calibration for each camera.
4. Click-to-test dartboard scoring.
5. Integration into the existing administration interface.
6. Docker support and VS Code development configuration.
7. Brief documentation and basic tests.

**Implementation guidelines:** Prefer lightweight, maintainable solutions. Use SVG and JavaScript for interactive calibration, OpenCV for geometry and FastAPI for the vision service. Reuse existing UI components where practical. Avoid unnecessary frameworks and dependencies.

Implement the functionality rather than only creating a design or development plan. Test everything possible without physical cameras and document hardware-dependent testing steps.
