# Install Dart Scorator on Linux

The production installer supports 64-bit Ubuntu, Linux Mint and Debian on `x86_64` or `aarch64`, in addition to Raspberry Pi OS. It detects the distribution and hardware before changing the system.

## Fresh installation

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

On a desktop installation, open **DartScorator** from the desktop or applications menu. The launcher uses your default browser and starts fullscreen with Firefox and Chromium-based browsers. It uses a separate browser profile for the app. Close the window with **Alt+F4** to return to the desktop. For other default browsers, use their fullscreen shortcut after opening the launcher.

Enable **Settings → General → Desktop startup** to open the app automatically when the installation account next signs in. This also works on Raspberry Pi OS Desktop installed with `--no-kiosk`. If the machine already signs in to the desktop automatically, the app opens after boot.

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

## Existing checkout

From an already cloned repository, run:

```sh
bash install.sh
```

Useful options are `--hostname NAME`, `--keep-hostname`, `--kiosk`, `--no-kiosk`, `--web-port N`, `--keyserver-port N`, `--vision-port N`, `--db-port N|off`, `--smtp-port N`, `--replace-host-services`, `--keep-host-services`, `--swap MB`, and `--no-build`.

Use `--with-ai-models` to include the optional Vision AI models on a fresh setup. On an existing deployment, run `bash scripts/pi/install-vision-ai.sh` from the app checkout to update only Vision. See the [local AI guide](vision-phase-3-usage.md#install-the-optional-runtime-and-model-data).

See [Vision installation](vision-install.md) for camera discovery, simulation and hardware checks, and the [playing guide](playing.md#vision-camera-setup-and-scoring-tests) for calibration and the scoring test.

## Updates and backups

The Linux and Pi installers use the same **Settings → General → Software update** workflow. Use **Install version …** for tagged releases and **Other versions and preview changes** to select an older release or follow the preview branch. The command `dartscorator-update` updates the checked-out branch. Download a backup before updating from **Settings → Advanced**. [Update and backup walkthrough](install.md#updates-and-backups)

## Uninstall

From the checkout used for installation, run this as the user who installed Dart Scorator:

```sh
bash uninstall.sh
```

This removes the Compose containers and network, the Dart Scorator systemd services and the desktop or kiosk launcher. It keeps Docker, named volumes, credentials, the checkout and backups for reinstallation. Broader host changes such as the hostname, swap and previously disabled services can be managed separately on the host.

## Supported systems

The setup accepts:

- Ubuntu and Ubuntu-based Linux Mint
- Debian
- Raspberry Pi OS
- 64-bit `x86_64`/`amd64` and `aarch64`/`arm64` processors

Other distributions and 32-bit installations stop before packages or services are changed.
