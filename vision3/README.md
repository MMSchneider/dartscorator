# Vision 3 webcam tester

See the [implementation summary and pending activities](doc/handoff.md) before resuming development.

[Pair a remote trainer](#pair-a-remote-trainer) · [Install the private detector training pack](#install-the-private-detector-training-pack) · [Review or reset X01 captures](doc/gameplay-learning.md#reset-x01-learning)

For automatic X01 learning, open **Settings → Vision → Vision 3 → Local learning**. Follow the three steps to save an empty board, enable automatic learning and play X01. The guide skips completed steps. Leave **Detector training** alone when learning from keypad scores. See [gameplay learning](doc/gameplay-learning.md) for capture and validation details.

Vision 3 runs separately from Vision 1 and Vision 2. Enable **Settings → Vision → Vision 3**. Switch between **Camera setup**, **Live throw**, **Local learning**, **Captured images**, **Camera debug** and **Detector training** directly below the module selector. The standalone URLs remain available. A fresh managed installation starts disabled. Once selected, Vision 3 stays selected across restarts until you switch it off or choose another module. Switching on another version disables it. In the scorer, Live throw, Camera debug and Local learning use a single host camera. Start it once in **Camera setup**, or enable **Start camera for X01 games** to save visit images automatically and wait in standby between games. Switching or stopping the device affects all views. The host requests 1920 × 1080 MJPEG by default and displays the actual frame size. Set `DEEPDARTS_CAMERA_RESOLUTION=1280x720` before starting the worker to request a smaller image on slower hardware. Higher resolutions increase preview bandwidth and archive storage.

In **Camera setup**, select a device and choose **Start camera**. Choose a resolution and adjust the sliders or enter values in the camera driver’s units. Sliders provide suggested ranges because OpenCV cannot report every driver’s limits. The gray numbers are driver readings. Some drivers report zero for unavailable controls. **Apply settings** saves requests per host camera index or path and restarts the shared stream when they change. Check the actual resolution and any unsupported or adjusted controls. **Clear overrides** followed by **Apply settings** restores the startup resolution request and leaves other values to the driver, which may retain previous values. Change settings between games and capture a fresh empty board afterward.

After saving your framing, remove all darts and use **Capture empty board** in Camera setup. Wait for confirmation before throwing. The worker stores this reference and uses it across views and restarts while the camera geometry matches. Remove the darts to reset the test round. Use **Camera debug** to inspect the reference and change mask. Test throws do not change match scores or supply manual X01 labels. **Detector training** manages optional detector retraining. **Vision settings → Local learning** manages score-combination learning from actual games. It works with detector collection off. **Captured images** lets you review, approve, exclude or delete saved X01 examples. Only allow trusted devices to access the scorer because the gallery includes full camera photos.

**Camera debug** shows the saved detector crop, including centered zoom when manual crop is off. White pixels in the mask and amber pixels on the feed mark the same changes inside the board. Compare with **Empty board** to see all darts still present, or **Live comparison** to see what has changed since the last accepted throw. The threshold, noise filter, comparison choice and highlight switch are saved on the scorer per camera. Manual changes only affect the preview.

**Auto-adjust on empty board** measures the last eight stable frames. Remove all darts, leave the view unobstructed and wait for the button. The measured threshold and opening also suppress small, isolated changes in Live throw. If calibration refuses a large change, check lighting and framing and recapture the empty board. Recalibrate after changing perspective or the reference. **Reset filters** removes the live calibration and restores the default preview (threshold 18, kernel 3 × 3). Amber AI predictions are rejected. Only accepted darts appear in Live throw.

Live throw and Camera setup request the newest full-size JPEG up to 20 times per second. Detector overlays may lag during motion. The worker keeps one detection in flight and skips intervening camera frames for analysis. Learning and reference captures use the original analysis frames.

The native Linux installer with Vision enabled also stages this worker on Raspberry Pi OS and Linux. It uses a private loopback port and stores the database and saved captures under the installation’s `data/vision3`. Reinstall with Vision enabled to add the worker to an older runtime. A disabled checkbox indicates that the worker is unavailable.

See [Local gameplay learning](doc/gameplay-learning.md) for automatic X01 webcam capture, privacy controls, model validation and backups.

### Manual integration on Windows, macOS, Linux or Raspberry Pi OS

Use Python 3.11 or newer. From the repository root, create a virtual environment and install `vision3/requirements-live-opencv.txt`. Start two processes in separate terminals. The following example uses a POSIX shell and a built DartScorator checkout.

```sh
python3 -m venv vision3/.venv-live
vision3/.venv-live/bin/python -m pip install -r vision3/requirements-live-opencv.txt
VISION3_PORT=18088 vision3/.venv-live/bin/python vision3/webcam.py
```

```sh
DARTSCORATOR_PUBLIC_WEB=1 DARTS_VISION3_ENDPOINT=127.0.0.1:18088 npm start
```

On Windows use PowerShell in the first terminal.

```powershell
py -3.12 -m venv vision3/.venv-live
vision3/.venv-live/Scripts/python.exe -m pip install -r vision3/requirements-live-opencv.txt
$env:VISION3_PORT = "18088"
vision3/.venv-live/Scripts/python.exe vision3/webcam.py
```

In the second PowerShell terminal run the following commands.

```powershell
$env:DARTSCORATOR_PUBLIC_WEB = "1"
$env:DARTS_VISION3_ENDPOINT = "127.0.0.1:18088"
npm start
```

Keep any existing Vision 1 and 2 endpoint settings. The public route is `/vision3/`. Keep the worker bound to loopback and use a trusted network. The optional `--camera 0` configures a host device at startup. The managed worker honours `VISION3_DATA_DIR` and `VISION3_STOP_REQUEST`. Without a data directory override, state lives in `vision3/.webcam-run/`.

### Model and limitations

The bundled OpenCV model is the supplied `deepdarts_d2_dartdetection2_20261213_101950/candidate.onnx`, stored as `models/deepdarts_d2.onnx`. Its original evaluation reported 120 correct scores on 150 D2 images and false detections in all six empty-board holdout frames. Check against your own board before relying on its scores. Vision 2 uses a different output format. Training datasets, photos, checkpoints and reports are intentionally excluded. Training tools require their own dependencies and local data.

## Live webcam tester on Linux Mint

Use Python 3.11 or newer. For standalone use, run these commands inside `vision3/`:

```bash
sudo apt install python3-venv
python3 -m venv .venv-live
source .venv-live/bin/activate
python -m pip install -r requirements-live-opencv.txt
python webcam.py
```

For standalone browser capture without a configured server camera, use localhost or HTTPS. Open [the local webcam tester](http://localhost:8000), click **Start camera**, and allow camera access. The camera names become available after you grant permission. Pick the webcam from the **Camera** menu. Keep the entire outer double ring in view for automatic calibration. The app searches again if the camera moves, and uses the latest calibration to score dart tips on a perspective-corrected board. The preview stays at the camera's original angle.

The tester initially requests 1920 × 1080. **Camera setup** changes the resolution and browser-supported hardware controls for the current camera session. **Digital zoom** magnifies the live preview and sends the centered zoomed area to the detector. For an off-center board, turn on **Manual crop** and drag the square into place, or focus it and use the arrow keys. Use **Crop zoom** to resize it. Leave a little space around the whole double ring. **Reset crop** centers it again.

In standalone browser mode, press **Empty board** with the darts removed to clear the scores and save the current empty view. Use **New darts** to reset the three throw slots at any time. Both buttons ignore detections in areas that look unchanged from the moment you pressed the button. The reference is held for the camera session and is discarded if a substantial board movement is detected.

Use **Capture photo** to freeze the current framing for labeling. Click a visible dart tip, choose Single, Double, or Triple, then choose its segment on the keypad. The keypad also has 25, 50, and Miss. Mark only darts visible in the photo. Check the four **Board points**, or place them manually if the model could not find them, and confirm them before saving. For a photo with no darts, select **This photo shows an empty board**. Each save creates an `image.jpg` and `labels.json` pair under `.webcam-run/captures/` by default. The `xy` field has the four normalized calibration points followed by the normalized dart tips.

The three throw boxes fill in as the darts are confirmed. If multiple darts are already visible when detection starts, they fill in from left to right. When the app confirms a calibrated board has been clear for a short time, it saves the last round total and resets the throw boxes. **Sound on** toggles the two cues. Frames go only to the local inference server.

The tester defaults to the included D2 OpenCV model. For other trained models, pass `--cfg` and a matching `--weights` file. Use `--backend tensorflow` with `requirements-live.txt` for Keras checkpoints. The model menu offers D1 when its checkpoint is available.

On Linux, `bash start-webcam.sh` sets up the local virtual environment and starts the tester on port 8000 in the background. `bash stop-webcam.sh` stops it. The startup and inference log is saved in `.webcam-run/server.log`.

The start script uses OpenCV for inference with the bundled D2 model. This lets the tester run on older CPUs without AVX. Set `DEEPDARTS_BACKEND=tensorflow` when starting to use the original Keras checkpoints on an AVX-capable machine.

## Important Note About GPU Training on Windows

Official **TensorFlow >= 2.11** (including the latest TensorFlow 2.22 / Keras 3) dropped native Windows GPU support—native Windows `pip install tensorflow` runs on **CPU only**.

Since this machine has an **NVIDIA GeForce RTX 3070**, you have two options:

1. **Recommended (Latest TensorFlow + RTX 3070 GPU via WSL2):**
   - Install WSL2 Ubuntu from an elevated PowerShell prompt:
     ```powershell
     wsl --install -d Ubuntu-24.04
     ```
   - After rebooting and creating your Ubuntu user, open Ubuntu and run:
     ```bash
     cd /mnt/c/dartscorator/vision3
     bash setup_wsl.sh
     source .venv_wsl/bin/activate
     ```
2. **Native Windows (CPU-only):**
   - Run `.\setup_windows_cpu.ps1` in PowerShell (very slow for full 15,000-image training, useful for quick tests).

## Project Structure

- `configs/deepdarts_d1.yaml` — Dataset 1 (15,000 face-on images, official D1 test folders)
- `configs/deepdarts_d2.yaml` — Dataset 2 (1,050 angled images, official D2 test folders)
- `configs/deepdarts_all.yaml` — Combined D1 + D2 training config
- `src/config.py` — YAML config loader and anchor scaling
- `src/board.py` — Regulation dartboard geometry, calibration homography, and PCS scoring
- `src/dataloader.py` — `labels.pkl` loader, session-level split, 36-deg rotation & perspective augmentations, and `tf.data` target encoder
- `src/model.py` — Pure Keras 3 `YOLOv4Tiny` (`CSPDarknet53Tiny` + `PANetTiny`), NMS decoder, and `yolov4-tiny.h5` backbone weight loader
- `src/loss.py` — YOLOv4 CIoU box regression + focal objectness + BCE class loss
- `train.py` — Training script with warmup cosine LR, mixed precision, TensorBoard, and PCS validation
- `predict.py` — Split evaluation (`PCS`, calibration rate, localization error) and single-image inference

## Usage

### 1. Train on Dataset 1 (D1)
```bash0
python train.py --cfg configs/deepdarts_d1.yaml --mixed-precision
```
TF_GPU_ALLOCATOR=cuda_malloc_async python3 train.py \
  --cfg configs/deepdarts_d1.yaml \
  --epochs 30


### 2. Fine-tune on Dataset 2 (D2) from D1 Checkpoint
```bash
python train.py --cfg configs/deepdarts_d2.yaml --resume-weights runs/deepdarts_d1/best.weights.h5 --mixed-precision
```

### 3. Quick Smoke Test (CPU or GPU)
```bash
python train.py --cfg configs/deepdarts_d1.yaml --max-samples 64 --epochs 2 --batch-size 8
```

### 4. Evaluate Test Split (PCS & Calibration Rate)
```bash
python predict.py --cfg configs/deepdarts_d1.yaml --weights runs/deepdarts_d1/best.weights.h5 --split test --save-vis
```

### 5. Single-Image Inference
```bash
python predict.py --cfg configs/deepdarts_d1.yaml --weights runs/deepdarts_d1/best.weights.h5 --image cropped_images/cropped_images/800/d1_03_03_2020/IMG_9644.JPG --save-vis
```

## Pair a remote trainer

**Experimental, for the bundled OpenCV D2 detector.** Docker runs only on the training computer. The scorer can keep using the OpenCV worker on a CPU without AVX. Existing local training settings do not authorize photo uploads.

### Guided setup without a terminal on Mac or Windows

1. Open **Settings → Vision 3 → Detector training → Add computer**. Download the trainer setup on a trusted computer on the same network. Use an AVX-capable Intel or AMD machine or Apple silicon. Install and start [Docker Desktop](https://www.docker.com/products/docker-desktop/) or use Docker Engine with Compose on Linux.
2. Extract the downloaded ZIP. Copy the original, unopened private `DartScorator-Vision3-Training.zip` beside the **Start Trainer** launchers. Keep this folder in place. The download excludes private training data. On Linux the launcher grants UID 10001 read access to your pack when ACL tools are available.
3. Double-click **Start Trainer - Mac.command** or **Start Trainer - Windows.cmd**. On Linux run `sh "Start Trainer - Linux.sh"` in the extracted folder. Allow several GB of space and time for downloads and the first model test. Leave Docker running.
4. Copy **Connect Vision 3.txt** privately to the scoring computer within ten minutes. Open Settings there via **localhost** on the usual app port. Under **Add computer**, enter a friendly name, choose the file and press **Connect**. Delete both copies after use. Rerun the launcher to replace an expired file. Clear the address for automatic discovery or type the trainer’s IP if discovery fails.
5. Check **Run training on**, then turn on **Enable remote training**. Enable **Save examples for the dart detector** for new examples. The trainer waits for enough eligible samples and an idle board. Local X01 learning works independently. Model activation remains separate.

Repeat for each computer. Only the selected trainer receives new uploads. There is no automatic failover. Switching pauses transfers until you opt in again. Turning remote training off retains the pairing. Submitted jobs may finish. Use **Manage** on localhost to rename or forget the selected computer. Forgetting it leaves previously transferred files on the trainer. Use only a trusted LAN and keep port 18443 off the public internet.

### Manual setup on the training computer

1. Use a trusted LAN and a machine with Docker Compose and a compatible CPU. Use an AVX-capable processor on x86-64. The image selects the native TensorFlow package on Linux ARM64. No GPU is required.
2. Place the unopened private `DartScorator-Vision3-Training.zip` beside `install.sh`. The build context excludes the private pack. Compose mounts the file read-only at runtime. On Linux, ensure container UID 10001 can read the ZIP. With standard Docker UID mapping and ACL support, `setfacl -m u:10001:r DartScorator-Vision3-Training.zip` grants access to that account without making the file public.
3. From the repository root, start the service and check the log.

```sh
docker compose -f vision3/compose.yaml up -d --build
docker compose -f vision3/compose.yaml logs -f trainer
```

Wait for **Vision 3 trainer ready**. Startup verifies and unpacks the private archive on first use, then runs a training step and reloads a Keras export. Allow TCP 18443 from the scorer and optionally UDP 18443 for discovery. Do not expose the service to the internet. Generate a single-use code in a second terminal.

```sh
docker compose -f vision3/compose.yaml exec trainer python -m training.trainer pair
```

### On the scoring computer

Install the matching Vision 3 update first. Within ten minutes, run the following as the scorer account on a native Linux installation. Paste the code into the hidden prompt. Pairing is deliberately a local administrative action so a browser cannot choose where to send photos.

```sh
cd ~/.local/share/dartscorator-native/runtime/vision3
python3 -m src.remote ../../data/vision3
```

On other installations, run from the Vision 3 source directory and substitute the private folder containing `vision.sqlite3`. If UDP discovery cannot cross the Docker network, append `--host 192.168.1.25` using the real trainer address or hostname. TLS checks the certificate fingerprint in the code before sending credentials. A new pairing replaces the previous scorer.

Restart Vision 3 between games. In **Settings → Vision → Vision 3 → Detector training**, check **Paired training computer**. Enable **Save examples for the dart detector** to collect detector evidence. Enable **Retrain the detector automatically** to authorize transfers. The default trigger is 20 new eligible examples and 60 seconds with no active game and an idle camera. A new run uses the eligible training set, up to 4,096 examples and 16 MiB per photo.

### What gets transferred

The trainer receives original JPEGs, crop parameters, board anchors and confirmed tip coordinates or empty-board labels. Full photos may include the room. Held-out detector images and player identifiers stay on the scorer. X01 photos are excluded by default. **Include eligible X01 first-dart photos** permits eligible full first-dart JPEGs and coordinates for the selected trainer. Switching destinations clears this permission. See [tip review](doc/gameplay-learning.md#individual-throw-capture).

The scorer reconnects and resumes missing JPEGs by hash. The trainer restarts interrupted runs from the frozen inputs. It removes uploaded photos after a run and expires abandoned transfers after seven days. The private pack, model files, evaluation reports and logs persist in the Docker volume. Keep the volume and the scorer’s private data folder secure.

Check **Current training run** for progress and the last result. The trainer exports the two updated detection heads into the bundled ONNX graph and compares the raw OpenCV and Keras outputs. **Model comparison** shows performance on separate D2 validation sessions, including correct totals, misses, extra tips and mean matched-tip error. Each prediction can match only one labelled tip within 2% of the square input width. Empty-board replay and independently scored real throws are separate gates.

For [independent real-throw validation](doc/vision-api.md#independent-real-throw-validation-recordings), put the recording directory in the trainer volume at `/state/real-validation` before submitting a new job. Without those recordings the candidate remains inactive. Rejected candidates stay on the trainer. For approved results, the scorer verifies SHA-256 checksums, runs an OpenCV inference and checks for corrected labels before staging the ONNX model and its trainable weights. **Activate at a reported game boundary** is off by default. Keep the previous detector available for manual rollback. Remote training currently starts from the bundled D2 version only. Activating a different version pauses new remote jobs.

Turn automatic training off to pause further transfers. Submitted jobs can finish. Revoke the scorer with `docker compose -f vision3/compose.yaml exec trainer python -m training.trainer revoke`. To return to local training, choose **This computer** in **Run training on**. For trainer errors check the container log and the matching `/state/job-*/worker.log` inside the container.

## Install the private detector training pack

**For normal X01 learning, skip this installation.** The private pack is for users who want to retrain the detector that locates dart tips.

1. On the Linux scoring computer, extract the updated DartScorator installer. Ask your installation administrator for `DartScorator-Vision3-Training.zip` (about 409 MiB). This separate ZIP includes camera photos and labels. Keep it private.
2. Place the unopened ZIP **beside** `install.sh`. Keep the exact filename. Allow several GB of free space and internet access for the training packages. Finish any current game.
3. Open a terminal in that folder as the normal DartScorator user and run the following command.

   ```bash
   bash install.sh --native --vision
   ```

4. In **Settings → Vision → Vision 3 → Detector training**, check the status. **Ready** means the trainable D2 checkpoint and training environment are available. Enable example collection and automatic detector retraining there if desired. Detector activation separately requires [independently scored validation recordings](doc/vision-api.md#independent-real-throw-validation-recordings).
5. If the panel reports **Unsupported CPU**, the processor lacks AVX on x86-64. Reinstalling the pack cannot add it. Use a compatible computer for TensorFlow training. **Setup incomplete** means you should check the terminal output for package or smoke-test failures. OpenCV and local X01 learning stay available with either fallback.

The Linux native installer verifies the ZIP before extraction and caches it in the private data directory for upgrades. A checksum error means the ZIP must be replaced with the matching original. Versions of the installer released before this feature do not recognize it. Compatible hosts with the pack use the trainable D2 weights instead of the bundled ONNX detector. Previous X01 images retain their detector version. The private ZIP is excluded from the public installer.

The expected ZIP SHA-256 is `e4030ff614ca26441a9adf070552b68fab4fcdcb071076f2842e656fd03d9079`.
