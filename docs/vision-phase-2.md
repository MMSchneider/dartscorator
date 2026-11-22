# DartScorator Vision – Phase 2: Automatic Dart Detection

Extend the existing DartScorator Vision implementation with automatic steel-tip dart detection, scoring and visual debugging.

**Important:** Inspect the existing Phase 1 implementation first. Reuse its camera streams, calibration, scoring geometry, configuration and UI. Do not rewrite working functionality. Continue using the existing VS Code workspace and repository.

## 1. Dart Detection (OpenCV)

Implement automatic detection of newly thrown darts using all three cameras.

- Maintain reference images of the current board state.
- Detect motion using frame differencing.
- Wait until images stabilize after impact.
- Compare before/after frames to isolate the newly added dart.
- Use OpenCV contours, morphology and line fitting to estimate dart-tip positions.
- Update reference images after each confirmed dart.
- Detect board clearing and reset references for the next turn.
- Handle lighting changes, temporary obstructions and camera movement without generating false throws.
- Ensure each physical dart generates only one detection event.

## 2. Multi-Camera Scoring

- Process all three cameras independently.
- Transform detected dart-tip coordinates using the existing Phase 1 calibration.
- Combine consistent detections and reject obvious outliers.
- Support two-camera scoring when one camera is obstructed.
- Treat single-camera results as uncertain suggestions.
- Calculate scores using the existing standard dartboard geometry.
- Flag detections close to scoring wires as uncertain.
- Return score, detection quality, coordinates and individual camera results.
- Account for shaft parallax: estimate the actual dart-tip contact point at the board surface.

## 3. Vision Dashboard

Extend the existing Vision interface with:

- Start/Stop automatic detection.
- Live detection status and camera health.
- Three camera views with detected dart tips highlighted.
- Latest proposed score (e.g. T20 = 60).
- Detection quality and per-camera results.
- Accept, Correct and Reject controls.
- Manual board-cleared/reset button.
- Adjustable detection sensitivity and stabilization settings.

## 4. Detection Debug Mode

Implement a dedicated, toggleable **Detection Debug Mode** within the Vision dashboard to diagnose detection problems.

Provide the following diagnostics for each of the three cameras:

**Image comparison**
- Display the reference image (before the throw).
- Display the image after the throw.
- Show both side-by-side for comparison.

**Difference mask**
- Display the OpenCV difference image and binary detection mask.
- Highlight changed regions, contours and candidate dart shapes.
- Show the detected motion area.

**Dart-tip estimation**
- Draw the detected dart shaft/axis where available.
- Mark the estimated dart-tip position with a crosshair.
- Display pixel coordinates and the transformed board coordinates.

**Multi-camera comparison**
- Display the individual score calculated by each camera.
- Show detection quality and any disagreement between cameras.
- Explain why a camera result was rejected or marked uncertain.
- Highlight the final estimated landing position on a dartboard diagram.

**Debug controls**
- Toggle debug mode without restarting detection.
- Freeze and inspect the latest detection event.
- Allow stepping through saved detection events.
- Capture and download diagnostic images.
- Provide configurable logging levels.
- Keep a limited history of recent detection events.

Ensure debug processing does not significantly affect normal camera capture performance. Expensive diagnostic processing should only run when debug mode is enabled.

## 5. Dataset Collection for Future AI Training

Prepare the system for future AI-based detection.

For every detected or corrected throw, optionally save:

- Before/after images from all three cameras.
- Difference masks and detected contours, where available.
- Estimated dart-tip coordinates per camera.
- Confirmed score and manually corrected tip coordinates, if provided.
- Calibration version and camera settings.
- Detection metadata and timestamps.

Provide an option to enable/disable dataset recording.

Store datasets locally outside Git. Do not treat score corrections alone as verified dart-tip coordinate labels.

## 6. API and DartScorator Integration

- Expose REST endpoints and WebSocket events for detections and diagnostics.
- Keep the Vision service independent of the game backend.
- Support Preview and Game Integration modes.
- Preview mode must not modify game scores.
- Game Integration mode must use the existing DartScorator scoring logic.
- Prevent duplicate scoring using unique throw IDs.
- Preserve manual scoring, Undo/Redo and existing game rules.

## 7. Testing and Deployment

- Support Raspberry Pi 5 (ARM64) and Linux Mint (x86-64).
- Avoid mandatory GPU or AI dependencies.
- Provide tests using saved images and prerecorded video.
- Cover consecutive throws, missed darts, false positives, overlapping darts, camera failure and board clearing.
- Update Docker configuration and documentation where required.
- Keep debug recordings and datasets out of Git.
- Ensure the implementation works without connected cameras using simulation or replay mode.

## Expected Deliverables

1. Automatic detection of newly thrown darts using OpenCV.
2. Multi-camera dart-tip estimation and score calculation.
3. Live detection dashboard with Accept/Correct/Reject.
4. Comprehensive visual Detection Debug Mode.
5. Optional dataset collection for future AI training.
6. REST/WebSocket integration with DartScorator.
7. Tests, documentation and deployment updates.

**Implementation guidelines:** Keep the implementation modular, efficient and maintainable. Prioritize reliable detection, accurate calibration reuse and useful diagnostics. Design the detection engine so that a pretrained or custom-trained AI model can be integrated in Phase 3 without rewriting the scoring system.

Implement the functionality, not just a development plan. Test everything possible without physical cameras and document hardware-dependent testing steps.