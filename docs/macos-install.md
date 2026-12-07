# Install Dart Scorator on macOS

1. Install the Docker Desktop build for your Mac and open it. Complete its first-run prompts. [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/)
2. Download and extract the Dart Scorator source ZIP, or use a checkout. Open Terminal in that folder.
3. Run `bash install.sh`. The first build needs internet access. When the app is ready, setup opens it at `http://127.0.0.1:8088/`.

Open **DartScorator** from the desktop to start the app and open the browser, or run `bash install.sh --open`. **Settings → General → Desktop startup** lets you choose independently whether the app opens at sign-in and whether the launcher opens fullscreen. Fullscreen requires Chrome, Edge, Brave or Firefox. Regular windows open in your default browser. Run `bash install.sh --stop` to stop the containers. Closing the browser leaves the app running.

The wizard lets you choose the web port, network access, whether to open the browser, and how much output to show. Use `bash install.sh --yes` to accept saved settings or defaults without prompts. Add `--verbose` to stream command output. The full log is saved as `install.log` in the installation folder.

The Mac installation includes tournaments, browser audio, local Piper and Kokoro voices, mail settings and automatic backups. Select **Browser only** in **Settings → Sounds** to play sounds on the Mac. USB Dartkeypads, Vision cameras and kiosk controls use the [Linux installer](linux-install.md). [Dynamic Commentary setup](playing.md#dynamic-commentary)

## Data and updates

New installs use Node.js and SQLite. Keep `~/Library/Application Support/Dart Scorator/.env` with your Docker volumes. Finish active games and download an app backup from **Settings → Advanced** before running `bash install.sh` from a newer source package or checkout. Setup retains the existing database selection, sounds and app data.

If port 8088 is in use, add `WEB_PORT=8089` to the installation's `.env` and run `bash install.sh --open`. For a phone keypad or second display on a trusted LAN, add `WEB_BIND=0.0.0.0` and rerun the same command. Open the app using the Mac's LAN IP address on both devices before generating the keypad QR code.

## Uninstall

With Docker Desktop running, open Terminal in the extracted source folder or checkout and run `bash uninstall.sh`. The uninstaller removes the app containers and network and keeps the Docker volumes and saved credentials for reinstallation.
