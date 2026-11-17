# Vision Phase 1

Dart Scorator Vision is an independent FastAPI/OpenCV service for configuring and calibrating up to three V4L2 USB cameras. It provides MJPEG streams, snapshots, persistent perspective calibration and click-to-test scoring. Automatic dart detection and game score submission are intentionally not part of Phase 1.

## Docker installation

The normal Linux installation includes the `vision` service. Its browser-facing port defaults to `8001`:

```dotenv
VISION_PORT=8001
VISION_SIMULATION=false
```

Apply the configuration from the repository directory:

```bash
docker compose up -d --build vision web
docker compose logs -f vision
```

Open **Settings → Vision**. All three streams should appear. Camera settings, calibration and snapshots are stored below `/var/lib/dartscorator/vision` on production installations.

The production Compose definition passes Linux video devices using the Video4Linux major device number (`81`). This supports unplugging and reconnecting cameras without changing the Compose file.

The container installs NumPy and OpenCV from Debian's architecture-specific packages and installs the FastAPI layer with pip. This keeps the same Dockerfile reliable on Raspberry Pi ARM64 and Linux Mint AMD64 systems.

## Raspberry Pi 5 and Linux Mint

Use a 64-bit OS and connect cameras before starting the service. OV9732 cameras usually expose `/dev/video*` nodes automatically through the `uvcvideo` driver.

Check the host before troubleshooting Docker:

```bash
ls -l /dev/video* /dev/v4l/by-id/ 2>/dev/null
v4l2-ctl --list-devices
v4l2-ctl --device /dev/video0 --list-formats-ext
```

On Linux Mint, add the installation user to the `video` group for native development:

```bash
sudo usermod -aG video "$USER"
```

Sign out and back in after changing group membership. Docker production capture uses its device cgroup rule and does not depend on that user membership.

Three 1280×720 MJPEG streams can consume considerable USB bandwidth. If frames drop, place cameras on separate USB controllers where possible, reduce FPS, or start with 640×480 during calibration.

## Simulation and native development

The development Compose stack enables three simulated cameras by default:

```bash
docker compose up -d --build vision web
```

To run the service directly:

```bash
cd vision
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
VISION_SIMULATION=true VISION_CONFIG=./data/config.json VISION_SNAPSHOT_DIR=./data/snapshots python main.py
```

On Windows PowerShell, set the equivalent environment variables with `$env:VISION_SIMULATION = "true"` before running `python main.py`.

## Calibration workflow

1. Open **Settings → Vision** and verify camera connection/FPS.
2. Choose **Calibrate** for one camera.
3. Drag the four blue handles to the four corners of the dartboard plane.
4. Drag inside the grid to reposition it; use Scale and Rotate for coarse alignment.
5. Use Zoom and Opacity for precise wire alignment.
6. Enable **Click-to-test**, click known segments and verify the reported score.
7. Increase wire tolerance if near-wire hits should be marked uncertain.
8. Save. Repeat independently for Cameras 2 and 3.

Calibration points are normalized to image dimensions, so responsive browser resizing does not change the geometry. The backend converts them to camera pixels and applies an OpenCV homography against the official millimetre board model.

## Tests

The geometry tests need only Python's standard library:

```bash
python -m unittest discover -s vision/tests -v
```

Hardware validation remains manual: verify discovery, requested camera controls, measured FPS, disconnect/reconnect, snapshots and calibration on both a Raspberry Pi 5 ARM64 system and a Linux Mint x86-64 system.
