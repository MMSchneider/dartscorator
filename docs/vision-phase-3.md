# DartScorator Vision – Phase 3: AI Calibration & Dart Detection

## Objective

Extend the existing DartScorator Vision system with AI-assisted dartboard calibration and automatic dart-tip detection.

Use a hybrid approach combining pretrained AI models, OpenCV and the existing scoring geometry.

**Important:**
- Inspect the existing DartScorator repository and Vision implementation before making changes.
- Reuse existing camera management, identity verification, calibration, scoring, diagnostics and UI components.
- Preserve existing OpenCV-only functionality as a fallback.
- Support Raspberry Pi 5 (ARM64) and Linux Mint (x86-64).
- Prefer fully local AI inference. Camera images must not be uploaded to cloud services without explicit user authorization.
- Implement working functionality rather than only providing a plan.

## 1. AI Models and Reference Projects

Investigate and evaluate these existing models and datasets before choosing the implementation.

### Dartboard Calibration

**DeepDarts — pretrained calibration and dart detection**

https://github.com/wmcnally/deep-darts

https://github.com/iambhabha/Dart-Vision

- Detects four board calibration landmarks and dart positions.
- Includes pretrained model resources and inference code.
- Evaluate compatibility with steep camera angles and OV9732 images.
- Adapt or wrap the model without unnecessarily replacing the existing application.

**DartsMaschine — calibration landmarks and dart tips**

https://universe.roboflow.com/mytestworkspace/dartsmaschine

- Provides calibration landmark classes `cal1`–`cal4`, `center` and `tip`.
- Investigate whether model weights can be downloaded and executed locally.
- Verify the meaning and physical location of each calibration point.

**ThrowVision — reference implementation**

https://github.com/kashiwagiren/ThrowVision

- Study its multi-camera architecture, calibration and optional OpenVINO inference.
- Reuse suitable concepts rather than copying the complete application.

### Dart-Tip Detection

**Universal Dart Tip Detection V3**

https://universe.roboflow.com/nicholas-tonderys/universal-dart-tip-detection-v3

- Evaluate its pretrained keypoint model.
- Determine whether local model export is supported.
- Test accuracy on OV9732 camera images.

**Autodarts Roboflow Dataset**

https://universe.roboflow.com/autodarts/autodarts

- Evaluate this keypoint dataset for training or fine-tuning.
- Inspect annotation definitions, dataset quality and licensing.
- Do not assume a pretrained model is included.

### Model Evaluation

For every candidate, document:
- Actual model availability and download method.
- Model architecture and inference format.
- Supported keypoints/classes and their precise definitions.
- License and redistribution restrictions.
- CPU inference compatibility on ARM64 and x86-64.
- Measured accuracy and inference latency.

Do not assume that a Roboflow-hosted model can automatically be exported or downloaded.

Prefer ONNX Runtime for local deployment where compatible. Consider OpenVINO on supported Intel hardware.

Never download unknown executable files or run unverified installation scripts automatically.

## 2. Modular AI Architecture

Implement independent AI providers for:

- Board calibration/keypoint detection.
- Dart-tip detection.

Provide a shared model-management layer supporting:

- Model registration.
- Model selection.
- Local model loading.
- Model version and metadata.
- Inference settings.
- Error handling and fallback.
- CPU performance monitoring.

Support the following processing modes:

1. OpenCV Only.
2. AI Only.
3. Hybrid AI + OpenCV (recommended default once validated).

Allow independent selection of calibration and dart-tip models.

Do not duplicate the existing scoring geometry or game logic.

## 3. AI-Assisted Empty Board Calibration

Add an **AI Auto Calibrate** function to the existing Vision calibration workspace.

Workflow:

1. Capture a sharp image of an empty dartboard.
2. Apply available camera lens-undistortion parameters.
3. Detect the bullseye, known calibration landmarks, ring boundaries and board orientation using AI.
4. Map detected landmarks to their correct real-world board coordinates.
5. Use OpenCV to refine the detected points against visible scoring wires.
6. Fit a robust perspective transformation.
7. Generate the corrected front-facing dartboard image.
8. Evaluate alignment across the complete scoring area.
9. Present the proposed calibration for review.
10. Save only after successful validation or explicit user confirmation.

Use the existing standard steel-tip dartboard geometry as the single source of truth.

**Accuracy is critical:**
- Prioritize double and triple ring boundaries.
- Evaluate alignment around all 20 sectors.
- Reject geometrically inconsistent AI predictions.
- Do not assume four approximate landmarks guarantee accurate calibration.
- Measure reprojection error and local wire-alignment residuals.
- Flag low-confidence or ambiguous calibration results.
- Do not overwrite a previously valid calibration automatically.

Ensure model landmarks correspond to known physical points. Do not assume different model datasets use identical keypoint ordering.

## 4. OpenCV Geometric Refinement

Use AI predictions as initial estimates, then refine them with OpenCV.

Implement where appropriate:

- Edge detection.
- Contour analysis.
- Ring and ellipse fitting.
- Line/intersection detection.
- Robust homography estimation.
- Outlier rejection.
- Local image refinement around predicted landmarks.

Use the existing magnified manual point editor to correct AI results.

Allow users to view:

- Original AI-predicted points.
- OpenCV-refined points.
- Manually corrected points.
- Final projected scoring grid.

Maintain all coordinate transforms and their inverses.

Clearly distinguish lens distortion correction from perspective rectification.

If lens parameters are unavailable, indicate that the output is perspective-rectified but not fully lens-undistorted.

## 5. AI Dart-Tip Detection

Extend the existing automatic dart detection pipeline.

Use OpenCV to detect motion and determine when a newly thrown dart has stabilized.

Then:

1. Capture synchronized before/after frames from all available cameras.
2. Run the selected AI dart-tip detector.
3. Identify candidate dart-tip positions.
4. Distinguish newly arrived darts from existing darts.
5. Apply optional OpenCV geometric refinement.
6. Transform detected tip coordinates into board coordinates.
7. Combine results from multiple calibrated cameras.
8. Reject inconsistent detections.
9. Calculate the proposed score using existing scoring geometry.
10. Present the result through the existing Accept/Correct/Reject workflow.

Use the actual dart-tip contact point at the board plane, not the visible shaft center.

Do not assume that all cameras can see every dart.

Prevent duplicate throw events.

## 6. Multi-Camera AI Fusion

Reuse existing camera calibration and identity verification.

- Process each camera independently.
- Combine compatible board-coordinate predictions.
- Reject geometric outliers.
- Prefer consistent multi-camera evidence.
- Allow two-camera detection when one camera is obstructed.
- Treat single-camera results as uncertain.
- Flag disagreement near scoring wires.
- Preserve per-camera detection metadata.

Only cameras with verified identities and valid calibrations may contribute to accepted automatic scores.

Keep camera identity verification separate from calibration validation.

## 7. AI Configuration UI

Extend the Vision administration interface with a dedicated **AI Settings** panel or modal.

Provide:

- Enable/disable AI.
- Calibration model dropdown.
- Dart-tip model dropdown.
- OpenCV / AI / Hybrid mode selection.
- Detection confidence threshold.
- Inference input resolution.
- CPU inference settings.
- Model status and version.
- Model loading errors.
- Measured inference latency.

Show supported model capabilities and clearly distinguish installed, available and unsupported models.

Avoid overcrowding the main calibration workspace.

Preserve the existing professional DartScorator UI styling.

## 8. AI Calibration Visualization

Enhance the existing side-by-side camera views.

**Left: Original Camera Image**
- AI-detected landmarks.
- OpenCV-refined landmarks.
- Confidence indicators.
- Selected manual calibration points.
- Zoom-assisted precision editing.

**Right: Rectified Camera Image**
- Perspective-corrected dartboard.
- Accurate scoring-grid overlay.
- Double/triple ring alignment visualization.
- Residual alignment errors.
- Calibration quality indicators.

Allow toggling AI predictions, OpenCV refinements and the final scoring grid individually.

Changes must update the corrected image immediately.

## 9. AI Detection Diagnostics

Extend the existing Diagnostics interface.

Display:

- Original camera frames.
- Before/after image difference.
- AI model input.
- AI output image with keypoints.
- Keypoint confidence values.
- OpenCV-refined dart-tip positions.
- Per-camera scoring predictions.
- Multi-camera agreement.
- Final accepted or rejected result.

Provide an **OpenCV vs AI Comparison** mode.

Run both detection methods on the same captured frames and compare:

- Tip-coordinate differences.
- Predicted scores.
- Detection quality.
- Processing latency.
- Camera agreement.

Display the results on the existing Live Hit Map.

AI debug views must not interfere with normal camera capture performance.

## 10. Training Dataset Collection

Extend the existing dataset collector for future model improvement.

For each confirmed or corrected throw, optionally save:

- Original images from all cameras.
- Before/after frames.
- AI-detected tip positions.
- OpenCV-detected tip positions.
- Manually verified tip coordinates.
- Confirmed score.
- Calibration version.
- Camera identity and settings.
- Model version and confidence metadata.

For calibration datasets, save:

- Empty-board images.
- AI-predicted landmarks.
- Corrected landmark positions.
- Final validated calibration.
- Camera and lens configuration.

Store dataset images locally outside Git.

Provide image export and annotation formats suitable for future YOLO/keypoint training.

Do not treat confirmed scores alone as verified pixel-coordinate labels.

## 11. Model Training and Fine-Tuning Preparation

Prepare an optional training workflow for future custom DartScorator models.

- Support importing compatible external datasets.
- Validate keypoint schemas and coordinate definitions.
- Provide dataset splitting and basic annotation validation.
- Support exporting training data.
- Document fine-tuning procedures.
- Keep training dependencies separate from production inference dependencies.
- Do not require model training on the Raspberry Pi.

Use real OV9732 images to improve performance at steep viewing angles, with different lighting, dart types and overlapping darts.

Training must remain optional for normal application use.

## 12. Performance and Deployment

Support:

- Raspberry Pi 5 ARM64.
- Linux Mint x86-64.
- CPU-only inference.
- Docker deployment.
- Local model storage and persistent configuration.

Avoid running AI inference on every camera frame when unnecessary.

Use motion detection and stabilized-frame analysis to reduce processing load.

Cache loaded models and relevant image transformations.

Provide performance metrics for:
- Model load time.
- Inference latency.
- Capture FPS.
- Processing FPS.
- CPU and memory usage.
- Dropped or skipped frames.

AI model failures must not disable the existing OpenCV detection engine or manual scoring.

## 13. Testing and Validation

Include tests for:

- Model loading and unavailable-model fallback.
- Keypoint coordinate mapping.
- Different keypoint annotation schemas.
- AI calibration with synthetic perspective distortion.
- Incorrect model landmarks.
- Low-confidence calibration.
- Calibration precision near double/triple wires.
- AI tip detection from prerecorded images.
- Multiple darts and overlapping darts.
- Multi-camera disagreement.
- False positives and missed throws.
- Duplicate-event prevention.
- CPU-only inference.
- Offline operation.

Provide a reproducible evaluation workflow using labelled test images.

Do not claim production-level scoring accuracy without measurements.

## Expected Deliverables

1. AI model management supporting local inference.
2. AI-assisted automatic calibration of empty dartboards.
3. OpenCV refinement of AI calibration points.
4. Existing zoom-assisted manual calibration as a fallback.
5. AI-assisted dart-tip detection.
6. Hybrid OpenCV/AI scoring.
7. Multi-camera prediction fusion.
8. AI configuration and diagnostics.
9. OpenCV-versus-AI comparison mode.
10. Training-data collection and export.
11. Tests, documentation and updated deployment support.

## Final Implementation Instructions

Implement these features incrementally in the existing DartScorator Vision application.

First evaluate and validate the referenced models, their keypoint definitions, download availability and licensing.

Prioritize **accurate empty-board calibration first**, followed by AI dart-tip detection.

Do not replace functioning OpenCV code unnecessarily.

If pretrained weights are unavailable or incompatible, implement the model adapter and clearly report the limitation rather than claiming the model is operational.

Keep AI processing local, modular and optional.

The final result should improve calibration accuracy and dart detection reliability while preserving the current user experience and existing DartScorator scoring architecture.