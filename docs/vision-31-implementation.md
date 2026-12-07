# Vision 3.1 implementation

## Coordinate contract

The scoring coordinate path is:

`raw sensor pixels → lens correction → configured rotation and flips → corrected image pixels → board millimeters → score`.

`CameraWorker` applies lens correction and orientation once. Calibration points are normalized **corrected image** coordinates. `BoardProjection` in `vision/app/geometry.py` builds the board-to-image and image-to-board matrices. Calibration validation, rectified rendering, original-photo overlays, test clicks, dart-tip scoring, and multi-camera fusion all use these matrices. The API returns the same matrices to the browser; the browser does not fit another homography. Display zoom and pan are presentation settings only.

The board origin is the bull center. Positive X points right; positive Y points down. Sector 20 is centered upward. The server's `score_board_point` defines all ring radii and sector boundaries for manual tests and automatic detections.

## Workflow and storage

The Vision page has Overview, Camera setup, Calibration, Live scoring test, and Diagnostics. The three camera calibration drafts live in the browser until each is checked and saved. Auto OpenCV, AI-assisted, and manually placed points all produce the same calibration profile. A printed reference-field click rotates the draft through `BoardProjection`; it never changes camera rotation. Saving checks the frozen photo, current live view, camera identity, and wire alignment before replacing a calibration. A failed save leaves the previous profile active.

Calibration capture samples eight full-resolution frames from the running camera worker. Accepted raw and lens-corrected/oriented frames are saved as PNG files under `/data/calibration-sessions/<id>/`, with timestamp, identity, capture settings, and quality measurements. The frozen corrected frame feeds all calibration proposals and diagnostics. Offline comparison reads these persisted sessions without reopening a camera. Reviewed or explicitly saved throw evidence is under `/data/datasets/`.

Reviewed test throws improve camera alignment without retraining any model. `DetectionManager` keeps a bounded list of per-camera samples from throws the user accepted or corrected, tagged with the camera's verification token so a recalibrated or replaced camera's old answers are ignored. A corrected throw gives every camera the user's board position. An accepted throw gives a camera a reference position only when at least two other cameras agreed on the field and the spot, because the fused position is otherwise one camera's own reading. `GET /api/detection/reviews` summarizes right/wrong counts and measured offsets, `POST /api/detection/reviews/tune` reuses `propose_camera_tuning` for a bounded similarity correction, and `DELETE /api/detection/reviews` clears the list. The browser words offsets as directions, not coordinates, and opens a proposal as an unsaved draft in the calibration wizard.

The Pi deployment used an isolated Git worktree to build both images before switching the running containers. Existing `/data` volumes were preserved.

## Model choices

The installed ThrowVision OpenVINO models remain the local calibration and tip models. Their manifest declares the classes and keypoint schema accepted by `AIManager`; OpenCV is available without model weights. A model prediction initializes calibration or tip selection and is always checked against image evidence and geometry.

Other references were evaluated for direct integration:

| Source | Finding | Decision |
| --- | --- | --- |
| [DeepDarts](https://github.com/wmcnally/deep-darts) | Single-image TensorFlow scoring pipeline with different calibration and model outputs. | Keep as a research reference; no unverified conversion into the OpenVINO YOLO decoder. |
| [Dart-Vision](https://github.com/iambhabha/Dart-Vision) | Provides TFLite exports with two tensors and a documented 800 × 800 input, unlike the current OpenVINO YOLO manifest. | Do not load its weights through the current decoder. |
| [ThrowVision](https://github.com/kashiwagiren/ThrowVision) | Includes OpenVINO inference and model assets under an MIT-licensed project. | Use the already installed compatible local models and declare their schemas. |
| [Universal Dart Tip Detection V3](https://universe.roboflow.com/nicholas-tonderys/universal-dart-tip-detection-v3) | Public page describes a keypoint model and hosted inference API. | Do not add a cloud dependency or claim local weights are installed. |
| [Autodarts dataset](https://universe.roboflow.com/autodarts/autodarts) | Keypoint dataset; its public page lists no model. | Evaluation/training reference only. |

Model availability is shown in Overview and AI settings. The diagnostics panel marks any stage without a real local output as unavailable.

## Verification

`python -m unittest discover -s vision/tests` covers coordinate round trips, reference-field scoring, camera identity, captured image selection, automatic fit protection, AI/OpenCV combination, frozen-session comparison, and detection evidence. JavaScript syntax is checked with Node. The Pi build runs the same Python tests inside the ARM64 Vision image. Live throw accuracy remains dependent on user-reviewed ground truth from the physical board; the test workspace never labels unreviewed predictions as correct.
