# Vision calibration and camera administration

Open **Settings → Vision**. **Calibration** shows the three-camera setup and status. **Tune with darts** compares real throws across all cameras. **Camera Settings** handles USB setup, and **Diagnostics** shows OpenCV stages and logs. The landmark controls and Live Hit Map remain under **Advanced calibration editor**.

## Set up all cameras

1. Remove every dart and choose **Start camera setup** → **Capture and auto fit all cameras**. Each camera receives its own sharp frozen image and automatic outline.
2. For each connected camera, choose any numbered field you can see clearly, then click inside that field in its camera image. Check that the blue highlight matches the printed number. Choose **Check alignment**.
3. Confirm the field and save each passing camera. If a camera has an ambiguous USB identity, use **Camera identity** on its card. If the wire fit still fails, choose **Guided points** for that camera. The other camera results remain independent.

## Tune with real darts

All cameras need a verified starting calibration. Begin a Tune session with an empty board. Throw in different parts of the board. Select each throw and compare the three frozen camera images and colored board markers with the actual dart entry. Mark **Correct** only when both the marker position and score agree with the real dart. Mark useful mistakes **Wrong**, then choose **Use these camera checks**. Skip a camera if its tip is hidden or it did not detect the throw.

After at least four reviewed throws spread left/right and top/bottom, choose **Find camera corrections**. A correct camera supplies the board position for each throw. The service fits a bounded correction only for cameras marked wrong and re-scores the exact saved tip positions. Inspect the before/after scores and distance errors. Remove all darts, confirm the numbering and choose **Check clear board and save**. The regular wire alignment and viewpoint checks still control whether the calibration can be saved. If no camera has a reliable guess for a throw, skip it and use camera setup instead.

## Calibrate with the wizard

Select a camera and open **Calibration wizard**. Clear the board, then choose **Capture and calibrate**. Pick any visible number and click inside its wedge. If the automatic fit passes, check the numbering on the rectified board and save.

If the wizard still finds misaligned wires, choose **Mark reference points**. It shows the bull and four known double-ring intersections one at a time on the same frozen image. Use the zoom or arrow keys to place each crosshair directly on the named feature. The wizard fits all five marks together once you finish. If needed, add the four guided triple-ring marks or retake a clearer image. Saving requires the board alignment checks and camera identification to pass.

## Assign the cameras

1. Connect the USB cameras. In **Camera Settings**, open a slot’s **Settings** and choose its capture device, pixel format, resolution and frame rate. Choose **Unassigned** to free a slot before moving its camera to another slot.
2. Open **Camera identity** for that slot. Check that the live view belongs to the intended physical camera. Use the saved reference, USB details and viewpoint comparison when available. Click **Confirm assignment**.
3. Calibrate the slot. A Verified camera can participate in detection. Test clicks and camera previews remain available during setup.

| Status | Meaning and next action |
| --- | --- |
| ✓ Verified | The assignment and board alignment passed. The camera is eligible for automatic detection. |
| ? Identification Required | Connect a camera or verify the physical slot using **Camera identity**. Identical USB descriptors require confirmation for each connection. |
| ! Recalibration Required | The physical slot is known. Follow the reason shown to fix alignment, capture settings, lighting or obstructions. Load the saved points to start a new draft. |

Slots have persistent UUIDs. The service considers the complete USB descriptor combination and reserves each physical device for one slot. Port paths assist preview assignment. After a USB move or restart, distinguishable cameras can return to Verified if the current image matches the saved viewpoint and scoring wires. Known descriptor duplicates require confirmation even when only one member is present.

The **USB and camera identification** panel shows USB descriptors, topology, video endpoints, interfaces and advertised UVC extension units. Realtek modules sharing a serial can be distinguished when their product strings differ. The application reads descriptors from Linux sysfs and writes standard V4L2 camera controls.

### Realtek firmware identification

The public documentation reviewed for Realtek 0bda:5844 provided no supported per-unit identifier or descriptor-writing procedure. A UVC extension-unit GUID identifies a control interface. A vendor personalization procedure would need to be documented for the exact module and firmware revision, since incompatible firmware can interrupt USB enumeration or permanently disable capture. [OV9732 module datasheet](https://www.supertekmodule.com/wp-content/uploads/2018/11/ST-OV9732-Datasheet-V2.1.pdf) · [Linux UVC extension-unit descriptor parser](https://code.googlesource.com/linux/torvalds/linux/%2B/66f73fb3facd42d0a7c899d7f4c712332b28499a/drivers/media/usb/uvc/uvc_driver.c)

## Align the board

1. Empty the dartboard and light it evenly. Make sure the entire double ring is visible and the camera is focused. Apply any rotation, flip or lens correction in **Camera Settings** before aligning points.
2. Choose **Auto Calibrate** for an editable proposal. It picks a sharp frame from a short camera burst and freezes the image used for the proposal. Use **Capture image** to refresh the frozen view while keeping the landmarks. Choose any clearly visible **Reference field**, click **Place reference field**, then click inside that numbered wedge in the original image. For example, choose **15** and click inside the wedge between **10** and **2**. The selected field is highlighted in blue in both views.
3. Use **Place landmarks** for a six-point manual draft. The numbered circles match the **Landmark** list. Select the bull, four labeled outer-double intersections and the chosen sector’s outer double centre in turn. Click or drag each marker into position. Add optional triple-ring points for additional constraints. **Magnify** gives a 2×–10× crop. Drag the crosshair or use the arrow keys to move by one original image pixel. **Undo**, **Reset draft** and **Load saved** work on the draft.
4. Use **Check alignment** to identify any wires or landmarks that need adjustment. Amber outlines show the affected wires in both views. Try **Refine all wires** first if several rings are off. It fits the board together from the current sector orientation and keeps improvements that preserve passing checks. For a manual correction, choose **Adjust** beside a failed check and move the blue crosshair to the named intersection. **Apply & recheck** compares the old and proposed fits on the same image. The draft changes only if the fit improves and every previously passing check still passes. Clear **Show rectified view** for more room to move the original image’s handles, then show it again to check wire alignment and sector numbering.
5. Enable **Click-to-test** and click in either view. The corresponding position appears in the other view and in the Live Hit Map. The result includes board millimeters, score and distance to the nearest wire. Try the bull, T20, D20 and several sectors on the opposite side.
6. Check that the chosen sector and its neighbours match the physical numbers, tick **I checked the sector numbering**, and select **Save calibration**. A successful save replaces the reference and point set together. If the alignment check fails, the draft stays open and the affected wires appear in the results below Save.

The original view uses the capture aspect ratio. Display zoom and pan help inspect it and are independent of scoring geometry. Standard camera control changes preview live. **Apply** saves the values, **Cancel** restores supported values on the same physical connection, and **Restore defaults** previews the defaults reported by the camera. Dependent controls become available when the corresponding automatic mode is disabled. Capture mode and orientation changes apply when the camera restarts.

### Coordinates and verification

The service retains the original captured image. Lens undistortion runs first when configured, followed by rotation and flips. Image-side landmarks use normalized coordinates in that corrected view. OpenCV fits and caches the board-plane homography and its inverse. Rectification, overlays, score tests and detection use the board dimensions from the geometry API. Full lens intrinsics use an OpenCV 3 × 3 camera matrix and a distortion vector calibrated at the current capture resolution. K1/K2 provide approximate correction when full intrinsics are unavailable.

Current verification thresholds include up to 3 mm of median wire deviation per ring quadrant and up to 2.5 mm of viewpoint drift across sampled board positions. Verification requires matching feature coverage across the board and checks point reprojection in camera pixels. Measurements near wires deserve inspection. Changed capture size, pixel format, orientation, optics or lens configuration triggers validation. Legacy point sets remain available for editing and require a new reference and orientation confirmation before automatic scoring.

## Detect and inspect hits

Start detection with an empty board and at least one Verified camera. Use **Reset turn** after clearing the board. **Clear hits** clears the browser display. The Live Hit Map displays up to three proposed or reviewed entries in throw order. Select a hit to see its estimated entry point, contributing cameras, agreement, quality and before/after images. Accept, correct the coordinates in board millimeters, or reject the proposal. Review is recorded in Vision’s existing preview workflow. Test clicks and review actions leave active game scores untouched.

Detection estimates the board-facing shaft endpoint from the changed contour. Agreement improves confidence when cameras see the dart from different angles. Thin tips, occlusion and similar-looking endpoints can require manual correction. A board-plane homography cannot recover depth along the part of the dart projecting away from the board.

Enable **Debug Mode** in **Diagnostics** to inspect the raw and corrected image, grayscale, Canny edges, threshold, contours, ellipses, landmarks and the rectified image. Start detection for before/after, motion, mask and shaft/tip stages. Freeze the display to inspect or download that frame. The log offers search and severity, camera and component filters. **Clear display** advances the local display cutoff. Downloads contain the bounded in-memory history, and the server rotates its JSON Lines files.

## Validate on Raspberry Pi 5 and Linux Mint

See [Vision installation](vision-install.md) for Compose commands and data locations.

1. Connect all cameras and compare **Diagnostics → USB and camera identification** with the host’s V4L2 device list. Expect one logical assignment per physical module and capture endpoints only. Additional devices may remain unassigned.
2. On the OV9732 modules, check available MJPEG and uncompressed modes. Change resolution and verify that the FPS list updates. Compare negotiated resolution and measured FPS with the requested mode. Test brightness, power-line frequency, manual exposure and white balance where reported. Check **Cancel** restores previous values, then **Apply** and restart to verify persistence.
3. Align a clear board and save a calibration. Move the USB cable to another port with the camera and board fixed. A unique descriptor profile should return to Verified. Swap the ports of two indistinguishable units. Expect Identification Required with the old calibration still available.
4. Move a Verified camera. Expect Recalibration Required and exclusion from automatic proposals. Restore the original view and confirm the assignment when asked. Check that the original calibration becomes usable.
5. Click both sides of the triple and double wires in each view. Throw three darts with the board reset, review the proposals and compare the estimated entry points with the actual holes. Repeat a review request and verify that it keeps the original decision.
6. Turn Debug Mode on and off. Download a frozen frame, filter logs and check capture FPS, processing latency and read failures. Repeat on both target architectures to measure bandwidth and CPU load for your camera modes.

