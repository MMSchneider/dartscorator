# Vision Phase 2: setup and operation

For current setup and operation, see [Vision calibration and camera administration](vision-calibration.md). This page describes the Phase 2 interface.

## Before starting detection

1. Connect the cameras and wait until all required camera cards show
   **connected**.
2. Keep the dartboard empty and still. Remove darts, hands and obstructions
   from every view.
3. Calibrate each camera separately. Open **Calibrate**, move the four corner
   handles so the rectangle follows the physical board plane, then click
   **Save calibration**. The indicator must read **Saved**.
4. Use **Click-to-test** and click known locations such as the centre of T20,
   D20 and Bull. Correct the calibration until the displayed scores are right.
5. Close calibration and click **Clear board / reset**. This captures the
   current empty-board reference images.

If a camera is mounted upside down or mirrored, use its Camera card controls:
set Rotation to `180°` for an upside-down camera, or use the horizontal/
vertical flip options for a mirrored mount. Click Save, then calibrate that
camera again; orientation is applied before streaming, calibration and
detection.

The calibration overlay is independent for each camera. Saving Camera 1 does
not save Camera 2 or Camera 3. A camera that is connected but badly calibrated
can still produce a connected status while producing incorrect scores.

### Straight-on calibration workflow

For each camera, open **Calibrate**, obtain a rough overlay, then click **Use 4
wire points**. Drag `20/1`, `6/10`, `3/19` and `11/14` onto the corresponding
outer-double radial-wire intersections. Click **Show straight-on view**. This
does not save anything. The service applies the current camera homography to produce a square,
front-facing video with a fixed geometrically exact wire grid.

If the fixed grid and video wires do not coincide, return to the camera view,
either refine the points in the original view or align the grid directly in the
straight-on preview. The rectified video remains fixed: drag a corner for
perspective adjustment, or drag inside the grid to move the whole grid. Every
grid adjustment is transformed back into original camera coordinates and the
original angled overlay updates immediately. Once the four-point result is close,
switch to **Use 10 wire points** for a least-squares fit across the board. Save
only after both views align. This manual/rectified workflow is authoritative;
automatic ellipse detection is not required.

### Lens distortion and multi-point calibration

If straight board wires appear bowed, adjust **Lens K1** first and **Lens K2**
only for remaining edge curvature. Save the lens setting so the corrected
camera stream restarts, then reopen calibration and align the overlay. Lens
correction is applied before snapshots, calibration and detection, so changing
it invalidates the previous point alignment.

For higher precision, first obtain a reasonable four-wire-point alignment and then
click **Use 10 wire points**. The overlay replaces the virtual corner handles
with ten labelled outer-double wire intersections such as `20/1`, `18/4` and
`3/19`. Drag each label to the exact intersection of the radial wire and outer
double wire. The service fits one least-squares homography through all ten
points, reducing the effect of a slightly inaccurate individual click. Verify
several doubles, triples and bulls with Click-to-test before saving.

## Starting detection

Open Settings → Vision and enable **Debug mode** while setting up. Click
**Start**, then expand **Detection service log**. A healthy detector shows a
growing frame count, a recent `last cycle`, and references for the cameras that
were available when Start was pressed:

```text
running; cameras C1:connected C2:connected C3:connected;
refs 1,2,3; frames 120; motion 0.0; last cycle 16:35:45
```

With an empty, stable board, motion should normally remain close to zero. A
large continuous value usually means camera exposure/auto-focus is changing,
the camera is shaking, the view is obstructed, or the reference was captured
while something was moving. Stop detection, restore a stable empty board, and
press **Clear board / reset**.

After a dart impact, the detector waits for the image to stabilize and then
shows a proposal. The dashboard displays the proposed score, per-camera
results and confidence. The board diagram marks each camera's transformed
board coordinate with a different colour. Debug mode additionally shows
three live annotated camera streams. Red pixels differ from the reference,
yellow outlines are changed contours, and a blue shaft/red cross marks an
accepted dart candidate. Each stream reports reference motion, frame-to-frame
motion and contour count. Completed events also retain before/after images,
the difference mask and an annotated shaft/tip image.

Sensitivity is user-facing: `100` is most sensitive and uses the lowest pixel
difference threshold. If the live stream shows red noise over most of the
image, lower sensitivity. If a visible dart produces no red mask, increase it.

Detection only recognizes a dart added after Start or Clear board / reset. A
dart already present when the reference is captured becomes part of the
reference and is intentionally not reported. To test, remove every dart,
press Clear board / reset, wait for a stable IDLE view, then throw one dart.

## Interpreting proposals

- **Confirmed**: at least two cameras agree.
- **Uncertain**: only one camera produced a usable result.
- **Disputed**: cameras disagree; inspect the debug images and calibration.
- **Near a wire**: the geometry marks the score uncertain even when cameras
  agree.

Preview mode does not submit scores to a game. Accept/Reject/Correct currently
records the review decision. Manual coordinate correction and game-backend
submission are not yet implemented.

## Debug files

When Debug mode or Record dataset is enabled, events are stored outside Git:

```text
/data/datasets/<event-id>/
```

The Raspberry Pi deployment maps this to
`/var/lib/dartscorator/vision/datasets/`. Files include `event.json`, before
and after images, a difference mask, and an annotated image for each camera
that supplied a frame.

## Current Phase 2 limits

The current implementation is a model-free prototype. It does not yet include
robust lighting/camera-motion rejection, shaft-parallax correction, replay
mode, editable coordinate corrections, or automatic game-score submission.
Use the dashboard proposal and debug evidence for validation before accepting
throws.
