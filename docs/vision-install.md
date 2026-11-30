# Vision installation

Dart Scorator Vision 3.1 is an experimental camera recognition workspace for up to three cameras. The Linux and Raspberry Pi installers include Vision for V4L2 devices. The Windows installer offers a native DirectShow mode and a Docker simulation mode. Enable Vision in **Settings → Vision** and use **Camera setup** to check the previews. [Windows camera setup](windows-install.md#set-up-vision-with-real-cameras) · [Calibration and scoring test](vision-calibration.md)

Optional local model inference and its installation steps are described in [Phase 3 AI usage](vision-phase-3-usage.md).

## Docker installation

The normal Linux installation includes the `vision` service. Its browser-facing port defaults to `8001`:

```dotenv
VISION_PORT=8001
VISION_SIMULATION=false
```

Apply the configuration from the repository directory:

```bash
docker compose -f docker-compose.pi.yml up -d --build vision web
docker compose -f docker-compose.pi.yml logs -f vision
```

Open **Settings → Vision → Camera setup** to see the streams. Production stores profiles, calibration, references, snapshots, datasets and rotating logs below `/var/lib/dartscorator/vision`.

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

Linux development installations using the default Compose file can enable USB cameras with the hardware override. The Vision service stores its data in the Compose `visiondata` volume.

```bash
docker compose -f docker-compose.yml -f docker-compose.vision-hardware.yml up -d --build vision web
```

## Simulation and native development

On Windows, the installer can add three simulated cameras for testing the Vision screens. [Windows simulation setup](windows-install.md#test-vision-with-simulated-cameras)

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

Follow [Vision calibration](vision-calibration.md) to confirm the camera assignment, align a draft and validate it against the scoring wires.

## Tests

Install the Vision Python dependencies before running the tests.

```bash
python -m unittest discover -s vision/tests -v
```

Hardware validation remains manual: verify discovery, requested camera controls, measured FPS, disconnect/reconnect, snapshots and calibration on both a Raspberry Pi 5 ARM64 system and a Linux Mint x86-64 system.
