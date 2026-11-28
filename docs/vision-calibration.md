# Vision calibration and camera administration

Open **Settings → Vision** and turn on **Vision enabled**. The workspace has five sections: **Overview**, **Camera setup**, **Calibration**, **Live scoring test** and **Diagnostics**. The live scoring test keeps its own results, separate from matches.

## Camera setup

1. Connect up to three supported USB cameras. Empty the board, light it evenly and check that each preview includes the entire double ring.
2. Open a camera's **Settings** to adjust its capture mode, resolution, frame rate, rotation or flips. Apply orientation and lens changes before calibrating. **Auto orientation** and **Auto optimize** can help with setup. Check the preview before continuing.
3. If asked to **Confirm this camera**, compare its live image with the saved reference. Identical cameras can be difficult to distinguish after a USB port change.

![Vision Camera setup showing three simulated camera previews](images/vision-cameras.png)

Vision remembers each logical camera's hardware details, USB position and board view. A **Verified** camera is eligible for recognition. If a camera needs identification or recalibration, check its framing and focus, confirm the assignment if prompted, and verify the alignment again.

## Calibrate the dartboard

1. Open **Calibration** and select a camera. With the board empty, choose **Capture photo**, then **Auto fit**. If the result is poor, retake the photo or open **Fit and edit points** to check placement, select a fit method or place points manually.
2. Set **Printed reference number** to a number you can see in the photo. Select **Mark field in photo** and click inside that number's wedge.
3. Open **Rectified view** and check that the projected wires and numbering match the physical board. Check the bull and both the double and triple rings. Use **Refine wires** or adjust the numbered points if needed.
4. Confirm **I checked a printed sector number against the grid**, select **Check alignment**, and save once the checks pass. **All cameras** can capture and fit the connected views together. Check and save each camera's alignment.
5. Return to **Overview** to confirm which cameras are **Verified**. Changing camera position, capture mode, lens correction or orientation can require a new calibration.

OpenCV is available with the standard service. If you install the optional local models, use **Overview → Configure AI** to choose how they assist calibration or tip recognition. [Install the local AI models](vision-phase-3-usage.md#install-the-optional-runtime-and-model-data)

## Test and review throws

In **Live scoring test**, clear the board and choose **Start detection**. Throw one dart and let it settle. The combined board shows the estimated position and score alongside each verified camera's guess. Check the physical board, especially near a wire or when cameras disagree.

- Choose **Score is right** to accept the estimate, **Choose actual hit** to correct it or **No new dart** to reject the proposal.
- Choose **Record miss (0)** for a dart outside the board. After the visit, remove the darts and select **Reset test turn**.
- Use **Replay saved throw** to revisit a past test. Clicking the board by itself checks a position without adding a throw.
- If a camera consistently misplaces the tip, first check alignment. **Improve calibration with placed darts** guides you through marking the physical entry point in frozen camera views. Choose points spread across the board before evaluating a correction.

![Vision Live scoring test in simulation with the test visit, board and review panels](images/vision.png)

## Diagnose a camera or throw

Use **Diagnostics** to inspect a frozen capture, compare fitting methods on the same photo or review recent logs. **Open throw diagnostics** in the live test shows the evidence for a detected dart. Check for unstable exposure, poor framing, camera movement or a view blocked by another dart.

[Camera requirements, data locations and simulation](vision-install.md) · [Vision 3.1 implementation](vision-31-implementation.md)
