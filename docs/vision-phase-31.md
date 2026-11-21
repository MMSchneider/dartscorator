# DartScorator Vision – Complete Calibration, AI Recognition & Diagnostics Redesign

## Objective

Redesign DartScorator Vision into a professional, reliable and easy-to-use automatic dart scoring platform.

The current calibration wizard, manual calibration, AI/OpenCV detection and debugging interfaces are fragmented and recognition accuracy is insufficient.

Implement a unified system providing:

- Reliable camera identification and configuration.
- Automatic camera orientation and image optimization.
- High-quality calibration image capture.
- AI-assisted and OpenCV-based dartboard calibration.
- Precise manual calibration and validation.
- Improved AI/OpenCV dart-tip recognition.
- Multi-camera scoring.
- Comprehensive visual diagnostics.
- Session comparison and performance evaluation.
- A dedicated Live Scoring Test workspace.
- Professional UI/UX with integrated help and guidance.

**Important implementation instructions:**

1. Inspect the entire existing Vision implementation before modifying it.
2. Reuse functioning components and infrastructure.
3. Completely replace the fragmented calibration and debugging interfaces.
4. Remove obsolete implementations only after their replacements work and pass tests.
5. Preserve existing DartScorator scoring logic, game integration, manual input, Undo/Redo, camera management and database functionality.
6. Continue within the existing VS Code workspace and Git repository.
7. Support Raspberry Pi 5 (ARM64) and Linux Mint (x86-64).
8. Prefer local processing without external cloud dependencies.
9. Implement actual working functionality, not just UI mockups or a development plan.

---

# 1. Application Structure & User Experience

Create a modern, professional DartScorator Vision administration interface.

Use existing DartScorator visual styling while improving layout, typography, spacing, responsiveness and interaction consistency.

Organize the interface into five primary sections:

### 1.1 Overview

Provide an at-a-glance system dashboard showing:

- Camera connection and identity status.
- Camera calibration status.
- AI/OpenCV engine readiness.
- Model names and versions.
- Detection service status.
- Latest detection result.
- Recent warnings and recommended actions.

Provide prominent actions:

- Set Up Cameras
- Calibrate Dartboard
- Test Recognition
- Open Diagnostics

### 1.2 Camera Setup

Provide camera identification, orientation, resolution/FPS, image optimization and hardware settings.

### 1.3 Calibration

Provide the new unified calibration experience, including automatic and manual calibration.

### 1.4 Live Scoring Test

Provide a large interactive dartboard and real-time results from up to three cameras.

### 1.5 Diagnostics

Provide six-panel visualization, OpenCV/AI processing information, logs, session comparison and recommendations.

### UI/UX Principles

- Professional, clean, polished interface.
- Consistent navigation and visual hierarchy.
- Large camera previews and easy-to-read scoring results.
- Responsive desktop/tablet layouts.
- Avoid overcrowded screens.
- Use modals or side panels for advanced settings.
- Clearly distinguish primary and secondary actions.
- Use meaningful status icons and colors with text labels.
- Show loading, processing, success and failure states.
- Disable unavailable actions with a clear explanation.
- Preserve unsaved edits when navigating between sections where practical.
- Confirm destructive actions.
- Provide Undo/Reset functionality.
- Support keyboard navigation and accessible interactions.

### In-App Documentation and Help

**Every major feature must explain its purpose and how to use it.**

Implement contextual help directly in the application:

- Short introductory descriptions at the top of each section.
- Tooltips explaining controls and technical terms.
- Step-by-step instructions within calibration and camera optimization.
- Explanation of AI confidence, calibration quality and detection uncertainty.
- Helpful empty states.
- Actionable error messages explaining what went wrong and how to fix it.
- A Help/Information icon for advanced functionality.
- A collapsible "How it works" section for Calibration, Live Scoring Test and Diagnostics.

Use clear, nontechnical language for ordinary users, with expandable technical information for advanced users.

Avoid placeholder documentation. Explanations must match the functionality actually implemented.

---

# 2. Persistent Camera Identity

The three OV9732 cameras may report identical USB serial numbers.

Never identify physical cameras solely using `/dev/videoX`, VID/PID, serial numbers or USB ports.

### Existing Hardware Examples

| Camera | USB ID | Serial |
|---|---|---|
| Generic USB Camera | 0bda:5844 | 200901010001 |
| Autodarts DIY Cam | 0bda:5844 | 200901010001 |
| Logitech C920 | 046d:082d | A021527F |

The Realtek cameras have different product strings but identical serial numbers.

Implement persistent logical Camera 1/2/3 profiles.

- Use unique internal UUIDs.
- Collect USB and V4L2 metadata.
- Detect duplicated identifiers.
- Use stable hardware identifiers where genuinely unique.
- Use USB topology as supporting evidence.
- Use saved camera reference images for visual matching where necessary.
- Match camera profiles jointly to avoid conflicting assignments.
- Require user confirmation when identification is ambiguous.
- Provide live camera previews for manual identification.
- Preserve saved calibration during reconnects.
- Validate calibration independently of camera identity.

### Camera Verification States

Implement:

**Verified**
- Camera identity confirmed.
- Calibration validated.
- Automatic scoring permitted.

**Identification Required**
- Camera connected but physical assignment uncertain.
- Show live preview and saved reference.
- Require manual confirmation.
- Automatic scoring disabled for that camera.

**Recalibration Required**
- Camera identified, but saved calibration no longer matches.
- Explain the failure.
- Offer recalibration.
- Preserve previous calibration until replacement is saved.

Display these states consistently throughout the application.

---

# 3. Camera Setup and Orientation

Create a dedicated Camera Setup interface with large previews and a settings modal or side panel.

### Camera Configuration

Discover supported V4L2 capabilities dynamically.

Provide:

- Camera selection and logical assignment.
- Resolution dropdown.
- FPS dropdown based on supported resolution and pixel format.
- Pixel format selection.
- Actual measured FPS.
- Rotation: 0°, 90°, 180°, 270°.
- Horizontal/vertical flip.
- Software zoom and pan.
- Snapshot capture.
- Reconnect/restart camera.

### Automatic Orientation Detection

Camera modules may be installed upside down or sideways.

- Analyze board landmarks, sector numbering and AI predictions where available.
- Evaluate possible rotation and flip combinations.
- Propose the most likely orientation.
- Show before/after previews.
- Allow manual correction.
- Require confirmation if orientation cannot be established confidently.

Do not assume circular ring geometry alone can determine orientation.

Keep image orientation and physical board sector orientation separate.

Ensure orientation transformations are applied exactly once throughout capture, calibration, visualization and scoring.

### Camera Hardware Controls

Expose supported controls including:

- Brightness.
- Contrast.
- Saturation.
- Hue.
- Gamma.
- Sharpness.
- Backlight compensation.
- Exposure mode and exposure time.
- Gain, where available.
- White balance.
- Color temperature.
- Power-line frequency.
- Dynamic frame rate.
- Focus or hardware zoom, if available.

Read actual V4L2 capabilities and valid ranges.

Hide or disable unsupported controls.

Provide live preview, Apply, Cancel and Restore Defaults.

Cancel must restore previous settings where possible.

Distinguish presentation-only zoom from processing crops.

---

# 4. Automatic Camera Image Optimization

Implement an **Auto Optimize Camera** feature.

Use captured images and OpenCV analysis to recommend camera settings optimized for dartboard recognition.

Evaluate:

- Brightness distribution.
- Overexposed and underexposed regions.
- Local scoring-wire contrast.
- Edge clarity.
- Sharpness and blur.
- Image noise.
- Color balance.
- Frame stability.
- Compression or corruption artifacts where detectable.

### Optimization Workflow

1. Capture baseline images.
2. Analyze image quality.
3. Read available V4L2 controls.
4. Test safe candidate settings.
5. Allow camera settings to stabilize.
6. Capture new images.
7. Compare objective measurements.
8. Recommend improved settings.
9. Display before/after previews.
10. Allow Apply or Revert.

Use existing camera-setting recommendations as inputs where useful, but remove duplicate recommendation implementations.

Optimize for stable, sharp images and visible scoring wires, not merely visual attractiveness.

Prefer stable exposure and white balance where appropriate for frame differencing.

Account for 50 Hz lighting environments.

Do not permanently modify camera settings without user confirmation.

---

# 5. High-Quality Calibration Image Capture

**Do not calibrate using arbitrary frames extracted from the browser's MJPEG preview.**

Implement a dedicated calibration snapshot mechanism in the Python camera service.

### Capture Requirements

- Capture from original camera frames before browser compression, overlays or resizing.
- Use the highest practical supported resolution.
- Detect a genuine still-image mode if available.
- Otherwise use full-resolution V4L2 frames.
- Do not open the camera in competing capture sessions.
- Capture approximately 5–10 consecutive candidate frames after settings stabilize.
- Reject corrupted, blurred, unstable or badly exposed frames where detectable.
- Select the best frame using quality measurements.
- Preserve a lossless PNG snapshot.
- Store original frame, camera identity, settings, timestamp, resolution and pixel format.
- Keep raw and transformed images separate.

### Calibration Session

The selected photograph becomes the frozen source image for:

- AI calibration.
- OpenCV calibration.
- Manual point editing.
- Rectified preview.
- Diagnostics.

Provide a **Retake Calibration Photo** action.

Retaking must not destroy an existing valid calibration.

### Capture Reliability

- Copy camera buffers safely.
- Avoid race conditions between live streaming and snapshot capture.
- Validate decoded frame dimensions and pixel format.
- Detect USB errors, dropped frames and suspicious artifacts where possible.
- Avoid unnecessary simultaneous high-bandwidth modes.
- Restore streaming configuration after temporary capture changes.

Display capture quality measurements and rejected-frame reasons.

---

# 6. Completely Replace Existing Calibration

The existing wizard, manual calibration and automatic calibration are fragmented.

Replace them with **one unified calibration engine and one consistent workflow**.

Remove obsolete calibration implementations after the new system is verified.

### Unified Calibration Architecture

All calibration methods must share:

- One board geometry model.
- One calibration profile structure.
- One coordinate transformation pipeline.
- One validation engine.
- One persistence mechanism.

Support:

- AI + OpenCV calibration.
- OpenCV-only calibration.
- Manual assisted calibration.

Every method must produce a compatible result.

Do not maintain separate geometry calculations for each method.

### Guided Calibration Workflow

1. Identify camera.
2. Check orientation.
3. Optimize image settings.
4. Capture high-quality empty-board image.
5. Run automatic AI/OpenCV calibration.
6. Review original and rectified images.
7. Correct reference points if necessary.
8. Validate scoring-wire alignment.
9. Save and activate calibration.

Allow users to move backward without losing valid corrections.

Keep calibration as a draft until it is validated.

Activate only a complete verified calibration.

---

# 7. AI-Assisted Board Calibration

Evaluate the following reference projects:

**DeepDarts**
https://github.com/wmcnally/deep-darts

**Dart-Vision**
https://github.com/iambhabha/Dart-Vision

**DartsMaschine**
https://universe.roboflow.com/mytestworkspace/dartsmaschine

**ThrowVision**
https://github.com/kashiwagiren/ThrowVision

Use locally available compatible models.

Verify model weights, license, keypoint definitions and inference compatibility.

AI should detect suitable landmarks such as:

- Bullseye center.
- Known calibration reference points.
- Board orientation.
- Double/triple ring reference points where supported.

Use AI predictions to initialize calibration, not as unquestioned ground truth.

Reject inconsistent or uncertain predictions.

If compatible model weights are unavailable, retain fully working OpenCV/manual calibration.

---

# 8. OpenCV Calibration and Geometric Refinement

Implement an independent OpenCV board detection and refinement pipeline.

Use appropriate techniques:

- Grayscale/preprocessing.
- Canny edge detection.
- Contour analysis.
- Circle/ellipse fitting.
- Ring detection.
- Sector-wire detection.
- Robust homography estimation.
- Geometric constraints and outlier rejection.

Use AI-predicted points as initial estimates when available.

Prioritize accurate alignment of double/triple ring boundaries across the entire board.

Do not consider calibration successful merely because the outer ring looks circular.

Use official steel-tip dimensions:

- Inner bull radius: 6.35 mm.
- Outer bull radius: approximately 15.9 mm.
- Triple ring: 99–107 mm.
- Double ring: 162–170 mm.
- 20 sectors of 18° each, in official order.

The same geometry must be used for all calibration, scoring and visualization.

---

# 9. Precision Manual Calibration

Provide side-by-side synchronized views.

### Original Camera Image

- Frozen calibration photograph.
- Detected reference points.
- AI and OpenCV landmarks.
- Editable point positions.
- Zoom and pan.

### Rectified Image

- Front-facing perspective-corrected board.
- Accurate scoring-grid overlay.
- Double/triple ring alignment.
- Optional alignment-error visualization.
- Overlay visibility controls.

### Precision Editor

Selecting a reference point opens a magnified crop.

Support:

- 2×–10× zoom.
- Crosshair dragging.
- Keyboard arrow-key corrections.
- Precise coordinates.
- Immediate recalculation.
- Undo, Reset, Save and Load.

Preserve accurate image coordinates regardless of browser scaling.

---

# 10. Calibration Validation and Transformations

Maintain one documented coordinate pipeline:

Raw sensor coordinates → lens undistortion → camera rotation/flip → board-plane transformation → board millimeters.

Display zoom/pan must not alter calibration coordinates.

Store forward and inverse transformations.

Distinguish lens distortion correction from perspective rectification.

Validate:

- Landmark reprojection error.
- Homography stability.
- Double/triple ring alignment.
- Sector-wire alignment.
- Local error around the board.
- Camera orientation.
- Calibration version and identity.

Flag uncertain regions near wires.

Allow click-to-test scoring in both original and rectified images.

A correct-looking circle is not sufficient proof of scoring accuracy.

---

# 11. Improved AI/OpenCV Dart Detection

Preserve the existing detection engine while improving reliability.

Use a staged pipeline:

1. Capture before frames.
2. Detect motion using OpenCV.
3. Wait for stabilization.
4. Capture after frames.
5. Generate difference masks.
6. Identify the newly arrived dart region.
7. Run AI on a suitable high-resolution image crop.
8. Refine the dart-tip location using OpenCV where reliable.
9. Transform the tip into board coordinates.
10. Combine predictions across calibrated cameras.
11. Calculate proposed score.
12. Present Accept/Correct/Reject.

Distinguish newly arrived darts from existing darts.

Track accepted board state.

Prevent duplicate detections.

Use the actual dart-tip contact point, not shaft or flight center.

### AI Model References

Universal Dart Tip Detection V3:
https://universe.roboflow.com/nicholas-tonderys/universal-dart-tip-detection-v3

Autodarts Dataset:
https://universe.roboflow.com/autodarts/autodarts

DeepDarts:
https://github.com/wmcnally/deep-darts

Evaluate downloadable model weights, licensing, keypoint schemas and local inference support.

Do not assume cloud-hosted models can be exported.

Support OpenCV Only, AI Only and Hybrid modes.

Keep processing local and CPU-compatible.

---

# 12. Multi-Camera Fusion

Support up to three calibrated scoring cameras.

- Process predictions independently.
- Compare board-coordinate positions.
- Reject outliers.
- Account for visibility and occlusion.
- Show camera disagreement.
- Flag uncertain near-wire results.
- Allow diagnostic testing with one or two cameras.
- Do not automatically accept uncertain results.

Only verified cameras with valid calibrations may contribute to accepted automatic scoring.

Store individual camera predictions for diagnostics.

---

# 13. Completely Replace Debug with Diagnostics & Optimization Center

Remove the fragmented Debug interface and create a professional Diagnostics Center.

Provide four primary tabs:

1. Calibration Diagnostics.
2. Detection Diagnostics.
3. Live Scoring Test.
4. Session Comparison.

Provide Camera Quality Diagnostics as an additional view or subtab.

Keep an accessible but collapsible log panel.

### Six Synchronized Diagnostic Images

Display six images in a responsive 3×2 layout.

All images must originate from the same frozen frame or recorded event.

### Calibration Diagnostics

1. Original camera image.
2. Preprocessed image.
3. OpenCV edges/contours.
4. AI landmarks and confidence.
5. OpenCV fitted geometry.
6. Final rectified board with scoring overlay.

### Dart Detection Diagnostics

1. Before-throw frame.
2. After-throw frame.
3. Difference/motion mask.
4. AI dart-tip prediction.
5. OpenCV dart-tip estimate.
6. Final multi-camera result.

### Camera Quality Diagnostics

Show:

1. Original frame.
2. Exposure analysis.
3. Contrast and wire visibility.
4. Sharpness/blur analysis.
5. Noise/artifact analysis.
6. Proposed optimized image.

### Diagnostic Interaction

Provide:

- Capture Diagnostic Session.
- Select saved session.
- Freeze frame.
- Zoom/pan.
- Fullscreen inspection.
- Toggle overlays.
- Show coordinates and confidence.
- Download individual images.
- Export complete diagnostic bundle.

Never fabricate intermediate images or processing outputs.

Clearly indicate unavailable processing stages.

---

# 14. Automated Diagnostic Recommendations

Create a rule-based Diagnostic Analysis Engine.

Evaluate measured data including:

- Exposure/clipping.
- Brightness distribution.
- Wire contrast.
- Sharpness.
- Noise.
- Frame corruption indicators.
- AI confidence and landmark consistency.
- OpenCV contour/ring quality.
- Calibration errors.
- AI/OpenCV disagreement.
- Camera fusion disagreement.
- Processing latency.
- Dropped frames.

Generate prioritized recommendations explaining:

- Observed problem.
- Supporting measurement.
- Possible cause.
- Suggested improvement.
- Expected tradeoff.
- How to test the change.

Examples:

- Reduce exposure to improve clipped wire visibility.
- Test contrast adjustment to improve edge detection.
- Review camera rotation if landmarks are inconsistent.
- Correct triple-ring reference points.
- Verify lens distortion parameters.
- Inspect AI model compatibility.
- Reduce processing load if frames are dropped.

Clearly distinguish measurements from hypotheses.

Allow users to temporarily apply camera setting recommendations, rerun diagnostics and Keep/Revert changes.

---

# 15. Live Scoring Test Workspace

Create a dedicated **Live Scoring Test** tab independent of active DartScorator games.

### Main Display

Show a large, accurate, interactive top-down SVG dartboard.

- Official sector numbering and scoring geometry.
- Numbered detected dart markers.
- Highlight latest hit.
- Display up to three darts per turn by default.
- Zoom into wires.
- Show uncertainty around detections where available.
- Distinguish proposed, accepted, rejected and manually corrected hits.

### Three-Camera Results

Alongside the dartboard, display three camera result cards containing:

- Live or frozen image.
- Camera identity and calibration status.
- Detected tip marker.
- AI result.
- OpenCV result.
- Calculated score.
- Board coordinates.
- Detection confidence/quality.
- Processing latency.
- Rejection reason where applicable.

Show the final fused score separately.

### Controls

- Start/Stop Detection.
- New Test Turn.
- Reset Board.
- Accept Detection.
- Correct Score.
- Reject Detection.
- Manually Mark Tip.
- Save to Evaluation Dataset.
- Capture Diagnostic Session.
- Replay Previous Session.

Allow clicking the SVG board to manually test scoring.

Allow clicking original or rectified camera images and displaying the corresponding position on the main dartboard.

Manual test clicks must never affect a real game.

### Test Statistics

Display:

- Total detected throws.
- Accepted/corrected/rejected detections.
- Manually recorded misses.
- Correct score percentage using verified ground truth.
- Average recognition latency.
- Per-camera accuracy.
- AI/OpenCV agreement.
- Multi-camera agreement.

Never label unverified predictions as correct.

Support live mode with one, two or three connected cameras and offline replay.

---

# 16. Session Comparison

Implement **Compare Sessions** to measure improvements.

Support three comparison modes.

### Algorithm Comparison

Process the same saved images using different:

- AI models.
- OpenCV parameters.
- Detection engines.
- Calibration algorithms.

Compare detection positions, proposed scores and processing times.

### Camera Settings Comparison

Compare before/after captures taken with different exposure, contrast, brightness or other settings.

Show image quality differences and relevant metrics.

Indicate when scenes or capture conditions differ.

### Calibration Comparison

Compare two calibration versions using the same frozen camera image.

- Overlay both scoring grids.
- Show positional differences.
- Compare ring alignment.
- Compare landmark errors.
- Display how the same test points score under both versions.

### Interface

Provide:

- Session A/B selectors.
- Linked zoom and pan.
- Side-by-side images.
- Opacity overlay.
- Image difference display.
- Parameter change summary.
- Numeric comparison metrics.
- Exportable reports.

Only claim accuracy improvements when verified ground truth supports them.

Higher model confidence alone does not prove improvement.

---

# 17. Recognition Evaluation and Training Data

Provide an Evaluation workspace integrated into diagnostics.

Record:

- Before/after frames.
- Full-resolution camera images.
- Detected tip coordinates.
- AI/OpenCV predictions.
- Calibration version.
- Camera settings and identity.
- Actual confirmed score.
- Manually corrected tip coordinates.
- Model and algorithm versions.
- Processing metadata.

Support:

- Zoom-assisted annotation.
- Correct/reject workflow.
- Labelled dataset export.
- YOLO pose/keypoint annotation format.
- Separate calibration and dart detection datasets.
- Train/validation/test splitting by recording session.
- Replay of recorded detections.

Keep training dependencies separate from normal runtime.

Never treat score correction alone as verified pixel-coordinate ground truth.

---

# 18. Logging and Performance

Implement structured logging.

Include:

- Timestamp.
- Camera ID.
- Session ID.
- Processing stage.
- Severity.
- Model/version.
- Message.
- Relevant numeric details.

Provide search and filters by camera, stage, severity and session.

Support pause, clear display and download.

Maintain bounded memory and rotating log files.

Show:

- Capture FPS.
- Processing FPS.
- Frame drops.
- Model inference latency.
- End-to-end detection latency.
- CPU/memory usage where available.

Avoid excessive per-frame logging.

Ensure diagnostics do not block normal camera capture or scoring.

---

# 19. Architecture and Data Safety

- Reuse FastAPI, Python, OpenCV and existing frontend architecture.
- Maintain modular camera capture, identity, orientation, optimization, calibration, AI detection, fusion and diagnostics components.
- Use one shared scoring geometry implementation.
- Cache transformations and undistortion maps.
- Keep original captured frames available.
- Store settings, calibration, recordings and models locally.
- Keep generated files outside Git.
- Preserve Docker compatibility on ARM64 and x86-64.
- Keep the application usable when AI models are missing or fail.
- Never silently apply unverified calibration.
- Never modify active game scores from diagnostic/test modes.
- Preserve existing manual scoring and Undo/Redo.
- Do not introduce unnecessary database changes.

---

# 20. Tests and Acceptance Criteria

Implement automated tests covering:

- Duplicate camera USB serial numbers.
- Camera port changes and reconnects.
- Identity ambiguity.
- Camera orientation and flip mapping.
- Resolution/FPS capability discovery.
- Camera settings rollback.
- High-quality snapshot selection.
- Corrupted/incomplete frame rejection.
- AI/OpenCV calibration compatibility.
- Manual landmark refinement.
- Forward/inverse coordinate transforms.
- Accurate double/triple ring scoring.
- Camera identity/calibration validation.
- AI detection and fallback.
- Multiple and overlapping darts.
- Multi-camera disagreement.
- Duplicate detection suppression.
- Six-panel diagnostic consistency.
- Session replay.
- Session comparison.
- Manual hit-map scoring.
- Test mode isolation from actual games.
- Recognition statistics using verified ground truth.

### Acceptance Criteria

The implementation is complete when:

1. A user can set up and identify cameras without technical knowledge.
2. Camera orientation and settings can be configured and optimized.
3. Calibration uses a high-quality frozen image.
4. AI/OpenCV/manual calibration share one underlying calibration model.
5. Original and rectified images show accurate wire alignment.
6. Live Scoring Test displays detected hits on a large dartboard.
7. Individual camera predictions and fused results are visible.
8. Diagnostics provide six genuine processing-stage images.
9. Diagnostic recommendations explain measurable problems and propose corrective actions.
10. Session Comparison can measure algorithm, camera-setting and calibration changes.
11. All functions include clear in-app instructions and contextual help.
12. Existing DartScorator scoring and game functionality remain operational.

## Final Implementation Instructions

Implement incrementally within the existing DartScorator repository.

Prioritize in this order:

1. Unified camera capture and setup.
2. Unified calibration replacement.
3. High-quality snapshot and AI/OpenCV calibration.
4. Calibration validation and manual refinement.
5. Improved dart recognition and multi-camera scoring.
6. Live Scoring Test.
7. Diagnostics Center and six-panel visualization.
8. Session Comparison and automated recommendations.
9. Evaluation, testing and documentation.

Remove obsolete calibration and debugging interfaces after successful migration.

**Prioritize reliability, precision, ease of use, excellent visual design and maintainability.**

All major features must be self-explanatory within the application.

The final result should feel like a polished, production-quality DartScorator Vision application rather than a collection of experimental tools.