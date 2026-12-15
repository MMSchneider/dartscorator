# Install Dart Scorator on Linux

The Docker-free test installer runs the Node.js and SQLite app directly on 64-bit Linux. The Docker installer supports Ubuntu, Linux Mint, Debian and Raspberry Pi OS and includes the host hardware integrations.

## Docker-free Linux test installation

Use the full source package on 64-bit Linux with glibc on `x86_64` or `aarch64`. Run setup as your normal user. It needs Bash, `curl`, CA certificates, and the standard `coreutils`, `tar`, `gzip` and `util-linux` tools. It downloads the pinned Node.js runtime, verifies its SHA-256 checksum, installs the locked app dependencies, and builds the app.

```bash
bash install.sh --native
```

The core app includes browser scoring, tournaments, recorded audio and SQLite backups. Open `http://localhost:8089/` on the Linux machine. For another device on a trusted LAN, install with `--lan` and use the Linux machine's network address in the browser. Add `--port 8090` to choose another port. Setup remembers the network mode and port on upgrades. Use `--local-only` during setup to return to PC-only access.

Open **DartScorator Native** from the desktop or applications menu to start the app and open the browser. **Settings → General → Desktop startup** has separate switches for opening the app at sign-in and opening it in fullscreen. Fullscreen uses an installed Chromium-based browser or Firefox. GNOME may ask you to allow launching the desktop shortcut.

The installer stores its replaceable app and Node.js files in `${XDG_DATA_HOME:-$HOME/.local/share}/dartscorator-native/runtime`. The sibling `data` directory holds SQLite, settings, uploaded sounds, backups and `server.log`. Use `--directory PATH` for a separate installation and include the same option on its lifecycle commands.

```bash
bash install.sh --native status
bash install.sh --native stop
bash install.sh --native open
bash install.sh --native remove
```

Run the same `install` command from an updated source package to upgrade, or use **Settings → General → Software update** to install the newest commit of any GitHub branch, even before a release exists ([how it works](releases.md#updates-without-a-git-checkout)). Finish active games and download an app ZIP from **Settings → Advanced** first. Setup builds the replacement before stopping the app and saves a verified SQLite snapshot in `data/upgrade-backups` before starting the new version. To move from a Docker SQLite installation, export an app ZIP from it and restore the ZIP in **Settings → Advanced** on the native app.

`remove` stops the app and its optional services, then deletes their runtime. The data folder remains available for reinstall. For permanent removal, save any backups you want to keep, then delete the remaining installation directory separately. The Docker installer below also supports kiosk integration and automatic startup on Linux.

### Sound and shutdown

The app plays sounds in the browser and, depending on **Settings → Sounds → Output**, also on the computer's speaker. The speaker playback uses SoX (`play`) when it is installed and otherwise `pw-play`, `paplay` or `aplay`, so a desktop with PipeWire or PulseAudio needs no extra package. The browser may stay silent until you click once on the page. **Power → Shut down system** in the footer of the app, used in the browser on this computer, runs `systemctl poweroff`; it is not offered to other devices and needs a normal desktop login session.

### Optional USB Dartkeypad

Run setup as your normal user to add the USB bridge to a new or existing native installation:

```bash
bash install.sh --native --usb-keypad
```

Serial port discovery requires `udevadm`. On Debian-based systems, setup uses `sudo` to install the `udev` package if it is missing. On systems with a `dialout` group, setup uses `sudo` to add your account if needed. When setup reports a group change, sign out and back in, then run `bash install.sh --native stop` followed by `bash install.sh --native open`. If setup cannot use `sudo`, ask a system administrator to add your account to `dialout`.

In **Settings → Keypad**, choose the keypad's serial port, select **Use this port**, then press a key to check the connection.

The bridge starts and stops with the app, listens on loopback, and serves the browser through the app's normal address. Use `--keypad-port PORT` during setup to change its private port from 18081. Upgrades remember the port and keep the saved serial device in `data/keypad.json`. Check `data/keyserver.log` for bridge errors.

### Optional Vision and commentary

Vision uses `v4l2-ctl` to discover USB cameras and read their supported settings. On Debian-based systems, setup uses `sudo` to install the `v4l-utils` package if the tool is missing.

When you select Vision or commentary, setup downloads and verifies a pinned Python 3.13 runtime for your CPU architecture. It installs Python and the service dependencies in the app's per-user runtime. Commentary also downloads the Piper and Kokoro voice models. A compatible runtime is reused on upgrades and removed with `bash install.sh --native remove`. Run setup from the new extracted package as the same Linux user to add either service to an existing native installation.

```bash
bash install.sh --native --vision --commentary
```

In the app, open **Settings → Vision → Camera setup** to configure your camera, and **Settings → Commentary** to choose a voice and enable commentary. Vision and commentary listen on loopback, and browsers reach both through the normal app address. The private ports default to 18083 and 18085. Use `--vision-port` and `--commentary-port` if those ports are in use. Setup remembers the selected services and their ports on upgrades.

If Camera setup has no preview, run `v4l2-ctl --list-devices` and `v4l2-ctl --device /dev/video0 --info` as the Linux user running Dart Scorator, substituting your camera's capture node. If access is denied and the node belongs to the `video` group, run `sudo usermod -aG video "$USER"`, sign out and back in, then restart Dart Scorator with `bash install.sh --native stop` and `bash install.sh --native open`. If the device is accessible but Vision still has no frames, check `data/vision.log` in the installation directory for capture errors.

The data folder also holds Vision calibration, commentary settings and output, and `vision.log` and `commentary.log`. The start, stop and remove commands manage both services with the app. On start, the app reapplies the saved speaker volume to the sound card (`amixer`, when installed), because the card returns to the system default after a reboot.

Selecting Vision also installs the experimental single-camera **Vision 2** (DeepDarts) next to it. It reuses the Vision Python environment, listens on loopback (private port 18087, or the next free one up to 18092) and is available through the app at `/vision2/`, with a **Vision 2** button in **Settings → Vision**. It writes `vision2.log` and keeps its settings in `data/vision2`. A camera can only be opened by one program, so switch Vision off in **Settings → Vision** before starting a camera in Vision 2. See [vision2/README.md](../vision2/README.md).

### Optional Vision AI models

Add `--vision-ai` to install the optional OpenVINO runtime and the pinned calibration and dart-tip models. It includes `--vision`, so you do not need to pass both:

```bash
bash install.sh --native --vision-ai
```

Setup installs the runtime into the Vision environment, downloads the models with SHA-1 and size verification into `data/vision/models`, and fails without replacing the running app if either step cannot finish. The runtime needs x86-64 Linux or ARM64 Linux with glibc 2.35 or newer (for example Ubuntu 22.04 or Debian 12). Setup remembers the option on upgrades, and the models stay in `data` when you remove the app. In **Settings → Vision → AI Settings**, select the models and enable Hybrid mode.

### Install every module at once

`--all` installs Vision with AI models, the USB Dartkeypad bridge and commentary, and allows trusted LAN devices:

```bash
bash install.sh --native --all
```

Combine it with `--local-only` to keep access to this computer, or with `--port`, `--vision-port`, `--keypad-port` and `--commentary-port` to choose ports.

### Restore an older backup

In **Settings → Advanced → Database backup**, choose a Dart Scorator backup ZIP or SQL file. The app detects supported legacy MariaDB/MySQL backups, converts them to SQLite and creates a safety backup before replacing current data. A ZIP also restores the included settings and sound files. Under **Time zones for older SQL backups**, enter the original time zones if the old installation used different ones. See the [database migration guide](migration/database-migration-guide.md) for supported dumps and recovery options.

After restoring a ZIP from Docker, select the local serial device in **Settings → Keypad**. The backup may contain a device path from inside the old container.

## Docker installation

### Fresh installation

Copy the bootstrap script to the Linux computer and run it as your normal user (not with `sudo`):

```sh
scp bootstrap.sh user@computer:
ssh user@computer
bash bootstrap.sh
```

The script installs its prerequisites and checks the GitHub repository before requesting credentials:

- For a **public repository**, it clones over HTTPS immediately. No deploy key or token is created.
- For a **private repository**, it creates a read-only deploy key and explains where to add the public key. Pass `--https` to use a fine-grained read-only token instead.

On Ubuntu, Mint and Debian computers, setup keeps the current hostname and does not replace the desktop with a kiosk. The application runs in Docker and the final message prints its browser address.

Setup creates unique database passwords in a user-only `.env` on first install and keeps that file on reinstall. Configure mail after installation in **Settings → Mail**.

Once the source is ready, the wizard asks for the hostname, kiosk, existing host services, image build, optional Vision AI models, swap, ports, and output detail. It shows the full plan before changing the system. Press Enter at the hostname prompt to keep the current name, including `dartscorator`.

The default view shows seven numbered stages. Choose verbose output in the wizard or pass `--verbose` to see command output. The full log is saved as `~/dartscorator-install.log` in either mode. Use `NO_COLOR=1` to suppress color.

Installations and updates build one Docker image at a time and retry temporary DNS failures. This reduces peak resource and network usage. An uncached build can take longer because images build in sequence.

On a desktop installation, open **DartScorator** from the desktop or applications menu. **Settings → General → Desktop startup** separately controls launching at sign-in and opening fullscreen. Firefox and Chromium-based browsers use a separate profile in fullscreen. Close the window with **Alt+F4** to return to the desktop. These preferences also work on Raspberry Pi OS Desktop installed with `--no-kiosk`.

Setup also leaves existing Apache, MySQL and MariaDB host services alone on these computers. During a new interactive installation it asks for the web, hardware-keypad and Vision camera-service ports, checks whether each host port is already occupied, and suggests the next free port when necessary.

MariaDB remains private to the Docker network by default, so an existing database on the Linux host does not conflict with it. Setup can optionally publish the bundled database on a configurable `127.0.0.1` port for local administration tools; it is never exposed to the LAN by this option. The SMTP port is the destination on the mail server rather than a listening host port, so it is configurable but does not participate in the local conflict check.

For an unattended installation, pass `--yes` and any overrides. Use `--dry-run` from a checkout to preview the settings:

```sh
bash bootstrap.sh --yes -- --web-port 8088 --keyserver-port 8181 --vision-port 8001 --db-port 3307 --smtp-port 587
bash install.sh --yes --dry-run --with-ai-models --keep-hostname
```

Use `--db-port off` to keep the database private. The selected values are stored in `.env` as `WEB_PORT`, `KEYSERVER_PORT`, `VISION_PORT`, `DB_HOST_PORT`, and `SMTP_PORT`.

On a headless host without `/dev/snd`, setup automatically omits host audio passthrough; browser audio and the rest of the application remain available.

To turn a dedicated Linux computer into the same full-screen Chromium appliance as a Pi, explicitly enable kiosk mode:

```sh
bash bootstrap.sh -- --kiosk
```

This installs a minimal X/Openbox session and disables an enabled display manager because the kiosk owns the local screen. Do not use `--kiosk` on a computer whose normal desktop you want to retain.

### Existing checkout

From an already cloned repository, run:

```sh
bash install.sh
```

Useful options are `--hostname NAME`, `--keep-hostname`, `--kiosk`, `--no-kiosk`, `--web-port N`, `--keyserver-port N`, `--vision-port N`, `--db-port N|off`, `--smtp-port N`, `--replace-host-services`, `--keep-host-services`, `--swap MB`, and `--no-build`.

Use `--with-ai-models` to include the optional Vision AI models on a fresh setup. `--all` is the same switch: the Docker stack already includes Vision, the keypad bridge, commentary and LAN access, so it only adds the AI runtime and models. On an existing deployment, run `bash scripts/pi/install-vision-ai.sh` from the app checkout to update only Vision. See the [local AI guide](vision-phase-3-usage.md#install-the-optional-runtime-and-model-data).

See [Vision installation](vision-install.md) for camera discovery, simulation and hardware checks, and the [playing guide](playing.md#vision-camera-setup-and-scoring-tests) for calibration and the scoring test.

### Updates and backups

The Linux and Pi installers use the same **Settings → General → Software update** workflow. Use **Install version …** for tagged releases and **Other versions and preview changes** to select an older release or follow the preview branch. The command `dartscorator-update` updates the checked-out branch. Download a backup before updating from **Settings → Advanced**. [Update and backup walkthrough](install.md#updates-and-backups)

### Uninstall

From the checkout used for installation, run this as the user who installed Dart Scorator:

```sh
bash uninstall.sh
```

This removes the Compose containers and network, the Dart Scorator systemd services and the desktop or kiosk launcher. It keeps Docker, named volumes, credentials, the checkout and backups for reinstallation. Broader host changes such as the hostname, swap and previously disabled services can be managed separately on the host.

### Supported systems

The setup accepts:

- Ubuntu and Ubuntu-based Linux Mint
- Debian
- Raspberry Pi OS
- 64-bit `x86_64`/`amd64` and `aarch64`/`arm64` processors

Other distributions and 32-bit installations stop before packages or services are changed.
