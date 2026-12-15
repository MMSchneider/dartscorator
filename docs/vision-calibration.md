# Vision calibration and camera administration

Open **Settings → Vision** and turn on **Vision enabled**. The workspace has six sections: **Overview**, **Cameras**, **Calibrate**, **Test throws**, **Improve accuracy** and **Diagnostics**. The test keeps its own results, separate from matches. **Overview** shows a three-step guide (connect, calibrate, test) and highlights the next step.

## OpenCV and AI: what does what

Vision recognises the board and the darts with two engines. A coloured label always shows which one produced a result.

| Label | Meaning |
| --- | --- |
| **OpenCV** | Classic image processing. It is built in, needs no download and always works. It finds the board rings in a photo and finds a new dart by comparing the empty board with the settled picture. |
| **AI model** | An optional trained model. It can propose the board points while you calibrate and it can find the dart tip. |
| **OpenCV + AI** | Both found the same dart tip, so the result is more reliable. |
| **By hand** | You placed the points yourself. |

Choose how they work together under **Overview → Engine settings**. **OpenCV only** is the default. **OpenCV + AI check** lets OpenCV find the dart and the model double-check it; if they disagree OpenCV wins and you get a warning. **AI first** lets the model find the dart and OpenCV only cross-check it. If the model sees nothing, no dart is reported. An extra option runs the model quietly next to OpenCV to compare the two without ever changing a score. Without installed models these options are switched off. [Install the local AI models](vision-phase-3-usage.md#install-the-optional-runtime-and-model-data)

**Pictures per throw** (also under **Engine settings**) chooses how much video Vision looks at. **Video** (the default) uses the pictures of the whole second in which a dart settles, so one blurred or hidden frame cannot lose it: the tip must show up in about half of them, and the AI model checks two of them. A change that could not be read as a dart, for example a shadow or a hand that has just left, is looked at again for four seconds before Vision accepts it as the new empty board, so a dart that was hidden at first is still found. **One picture** takes a single picture once the board is still (the behaviour of earlier versions); it is a little faster and uses less CPU.

## Camera setup

1. Connect up to three supported USB cameras. Empty the board, light it evenly and check on **Cameras** that each preview includes the entire double ring with the 20 at the top.
2. Open a camera's **Settings** to adjust its capture mode, resolution, frame rate, rotation or flips. **More** holds **Auto orientation**, **Auto optimize**, **Snapshot** and **Reconnect**. Apply orientation and lens changes before calibrating.
3. If a camera shows **Identification required**, open **Cameras** (or the camera's **Settings**) and read the notice. Compare the live image with the saved view, then choose **Yes, this is camera N**. Cameras of the same model often report the same USB ID, so after a reboot or a move to another USB port Vision cannot tell them apart on its own. It also keeps trying to match the saved view while the board is clear. Plugging each camera into the same port every time avoids the question.

4. **Where the cameras stand.** The slot number (1, 2 or 3) does not change scoring, but the physical position does: every dart should be seen from clearly different directions. With three cameras, place them about 120° apart around the board, all aiming at the bull; with two, place them opposite each other. **Cameras** shows a diagram with each camera's estimated direction and says if two cameras stand too close together. The positions are estimates from the saved calibrations, so calibrate all cameras first.
5. **Settings assistant.** In a camera's **Settings** (or **More**), **Settings assistant** tries contrast, brightness, hue, saturation, gamma, gain, exposure, sharpness and white balance, as far as the camera offers them, and keeps what helps detection most. Each picture is scored by the AI calibration model (how well it finds the bull, rings and numbers) together with an OpenCV image check; without an installed model only the OpenCV check is used. Clear the board, stop detection and keep the lights as they are during play. It takes a few minutes. The result is a preview with before and after pictures; nothing is saved until you choose **Keep these settings**, and closing the dialog reverts it.

Vision remembers each camera's hardware details, USB position and board view. A **Verified** camera is eligible for recognition. If a camera needs identification or recalibration, check its framing and focus, confirm the assignment if prompted, and calibrate again.

## Calibrate the dartboard

The calibration wizard opens full screen and guides each camera through four steps. The current step is highlighted at the top, finished steps are ticked and you can go back to a finished step. A banner over the photo tells you what to do next.

1. **Photo.** Empty the board and select **Take photo**. The live picture is shown while you frame the board. Photo checks warn about blur, poor light or a board that is too close to the edge. When the board is cut off or close to an image side, the photo shows the detected outer ring with the affected part in red and the edge zone in orange, and the message names the side (for example "at the left of the image"); **More tools → Check photo quality** shows the same marks.
2. **Fit.** Choose how to find the board: **Automatic** (OpenCV, recommended), **AI assisted** (needs an installed model) or **By hand**. By hand asks for four points on the outer edge of the double ring: top, right, bottom and left of the photo.
3. **Numbers.** Compare the numbers drawn on the grid with the printed numbers on the board. Select **Yes, they match**, or **No, turn the grid**, pick a printed number you can read and click inside its wedge. **Fine-tune the grid** lets you adjust single points.
4. **Save.** The alignment is checked automatically. Every wire shows a tick or says how far it is off. Select **Save calibration**. **Preview flat board** shows the board as seen from the front.

When one camera is saved, the wizard offers the next one. **More tools** can load a saved calibration, check the photo quality, show the AI's predictions or process all cameras at once.

### Zoom for precision

Use the mouse wheel, a two-finger pinch or the **+** and **−** buttons to zoom up to 14 times. Drag the photo to move it. **Fit** shows the whole photo again. The side panel button hides the panel so the photo uses the whole screen, and **Full screen** hides the browser chrome where the device allows it. Markers and lines keep their size on screen while you zoom, so they stay easy to place. To move a point, drag it, select it in **Fine-tune the grid** to zoom to it, or press the arrow keys (hold Shift for bigger steps).

## Test throws

In **Test throws** choose **Start detection** with a clear board. Throw one dart and let it settle. The result is shown by name, for example **Triple 20**, with how much the cameras agree and which engine found it. Check the physical board, especially near a wire or when cameras disagree.

- Choose **That's right** to confirm the result. Choose **Fix it** and tap where the dart really landed on the board (zoom in for close calls) to correct it. Choose **No dart there** if nothing was thrown.
- **Record a miss** adds a dart that missed the board. After three darts, remove them: once every camera has seen an empty board for about a second, Vision starts a new turn by itself and allows three new darts. **New turn** does the same by hand.
- **Check the board again** looks at the board right now for a dart that was not recognized. It compares the live pictures with the empty board of this turn and ignores the darts already scored, so a dart that was missed at first can still be found. If nothing is found, use **Add a dart** and tap the field it hit, or **Record a miss**.
- **What each camera saw** shows a thumbnail per camera with its result and engine label. Select one to enlarge it. **Session summary** lists how often each camera was right.
- **Replay a saved throw** (under **More**) revisits a past test. Tapping the board by itself shows what a spot scores without adding a throw.
- **Announce throws aloud** switches the spoken scores of the test tab on and off. The announcements are played by the browser after the score is known; they never delay recognition, but switching them off saves a little CPU on a small computer.

### Keypad

With a Dartkeypad connected, the test tab drives it while it is open (switch: **Use the keypad for test throws**). Darts that still need a look flash their key, green when the cameras agree and red when you should check, and the keypad display lists the three darts.

1. Press the flashing key of a wrong dart to choose it. The display says `FIX DART 2`.
2. Type the right dart as in a game: Double or Triple (optional), then the number, Bull (K) or Miss (M). It replaces the chosen dart.
3. A key without a dart adds one. Pressing Double or Triple first always adds a dart, so a second dart on the same number, or a Double next to a Single, works. **P (Next)** walks through the darts and then an empty slot (`ADD DART`), which is the way to select the second of two darts on the same number.
4. **Q (Undo)** removes the chosen dart, or the last one. **L** checks the board again. **R (OK)** confirms every dart as right.

Confirming and correcting darts is also what teaches the accuracy statistics: a correction on the keypad names only the field, so it counts for how often each camera was right but does not move any alignment. The phone keypad is not used for this.

## Improve accuracy

Every throw you confirm or fix teaches Vision how far each camera is off. Open **Improve accuracy** to see the reviewed throws on a board (green when every camera was right, orange when one was wrong), how often each camera was right and in words how it tends to miss, for example "usually reads about 7 mm to the upper left of the real hit". It also tells you which sides of the board still need throws.

Select **Create a better alignment** after at least five reviewed throws spread over the board. Vision proposes a small, safe correction for each camera that needs one and shows the average miss before and after. A camera that is already accurate is left alone. **Check it in the wizard** opens the draft: take a fresh empty-board photo, check the numbers and save. Nothing is saved without that check. The correction moves the camera's board alignment; it does not retrain the AI models. Answers from before a camera was recalibrated are ignored.

**Guided test with placed darts** is an alternative that needs no live throws. Stick one dart at a time at the top, right, bottom, left and centre, tap where it is stuck, take photos with all cameras and click the tip in each photo (zoom in for precision). After five placements, select **Analyze my placements**.

## Detection speed

The AI tip model uses all CPU cores by default (**CPU threads** 0 = automatic, up to 8; set a number in the AI settings to limit it). Cameras that show no motion are skipped instead of being sent to the model, and two cameras can run the model at the same time. `VISION_OPENCV_THREADS` sets the OpenCV thread count (default: up to 4). An installation that saved an explicit CPU thread count keeps it until you set it to 0.

Where the time goes: after a dart lands Vision waits until the board has been still for 0.65 seconds, and the tip model needs about 0.6 to 0.7 seconds per picture on a 2010 desktop CPU with four cores (more threads barely help, the model is limited by memory speed). In **OpenCV only** mode with **Also run the AI quietly to compare**, the score is published without waiting for the model; its tip is added to the throw a few seconds later. In **Video** mode the model judges one picture per camera and only a second one when it disagrees with OpenCV. A graphics card does not help: the model runs through OpenVINO on the CPU, and OpenVINO's GPU support is for Intel graphics only, not for older AMD or NVIDIA cards.

## Diagnose a camera or throw

Use **Diagnostics** to inspect a frozen capture, compare fitting methods on the same photo or review recent logs. **Throw diagnostics** in **Test throws** shows the evidence for a detected dart, including the AI and the OpenCV tip estimate side by side. Check for unstable exposure, poor framing, camera movement or a view blocked by another dart.

[Camera requirements, data locations and simulation](vision-install.md) · [Vision 3.1 implementation](vision-31-implementation.md)
