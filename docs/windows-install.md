# Install Dart Scorator on Windows

The Docker-free test installer runs the web app directly on Windows. Use the Docker Desktop setup in this guide for the USB keypad bridge, Vision, and bundled speech.

## Docker-free Windows test installation

Use the full source ZIP or the migration checkout on 64-bit Windows. The installer has been tested on Windows x64. From that folder, double-click `Install-DartScorator-Native.cmd` or run it in PowerShell. Setup downloads the pinned Windows Node.js ZIP from Node.js, checks its SHA-256 checksum, installs the locked app dependencies, and builds the app. It installs per user and starts the browser at `http://127.0.0.1:8089/`. Use `-Port 8090` during setup if port 8089 is occupied.

The test installation includes browser scoring, tournaments, recorded audio and SQLite backups. It listens on the PC only.

The runtime is in `%LOCALAPPDATA%\DartScorator Native\runtime`. SQLite, settings, uploaded WAVs, backups and server logs are in `%LOCALAPPDATA%\DartScorator Native\data`. Both are separate from the Docker Desktop installation. Run these commands from the source folder:

```powershell
.\Install-DartScorator-Native.cmd -Action Open
.\Install-DartScorator-Native.cmd -Action Stop
.\Install-DartScorator-Native.cmd -Action Remove
```

To update, finish active games, download an app backup in **Settings → Advanced**, and run the native installer from the updated source ZIP. To test data from a Docker SQLite installation, download its app backup and restore the ZIP in **Settings → Advanced** in the native instance. Check the restored data before using the native installation for live games.

**Remove** stops the native process and removes its runtime. The data folder stays available for reinstall. For permanent removal, save any backups you want to keep, run **Remove**, then delete the remaining `%LOCALAPPDATA%\DartScorator Native` folder separately.

## Docker Desktop installation

1. Install and start Docker Desktop for Windows. Complete its first-run setup and use Linux containers, typically through WSL 2. [Docker Desktop installation guide](https://docs.docker.com/desktop/setup/install/windows-install/)
2. Download the Dart Scorator source ZIP or use your existing checkout. Extract the whole ZIP before running setup.
3. Double-click **Install-DartScorator.cmd** in the top-level folder. The first run needs internet access to download the base images and build Dart Scorator.
4. When setup finishes, it opens Dart Scorator at `http://127.0.0.1:8088/`. Use **Dart Scorator** in the Start menu to open it again. Docker Desktop runs the app in the background.

The wizard lets you choose the web port, network access, whether to open the browser, and how much output to show. Run `.\Install-DartScorator.cmd -Yes` in PowerShell to use saved settings or defaults without prompts. Add `-Verbose` to stream Docker output. The full log is saved in `%LOCALAPPDATA%\DartScorator\install.log`.

The Windows package includes tournaments, browser audio, local Piper and Kokoro voices, email configuration and automatic backups. For sound on the PC, select **Browser only** under **Settings → Sounds**. The Linux installer supports kiosk controls. [Dynamic Commentary setup](playing.md#dynamic-commentary) · [Linux installer](linux-install.md)

## Set up a USB Dartkeypad

Connect the Dartkeypad and confirm that it appears under **Ports (COM & LPT)** in Windows Device Manager. Keypads with a Silicon Labs CP2102 USB-to-UART adapter require the **CP210x Universal Windows Driver**. If Device Manager shows **Code 28** for the CP2102, extract the driver ZIP, right-click the device and choose **Update driver → Browse my computer for drivers**. Select the extracted folder with **Include subfolders** checked. Once Windows assigns a COM port, continue with setup. [Silicon Labs driver downloads](https://www.silabs.com/software-and-tools/usb-to-uart-bridge-vcp-drivers?tab=downloads)

Choose **Install USB Dartkeypad bridge** in the wizard. If a working Node.js 22 or later with npm is unavailable, the wizard offers to download Node.js 22 LTS with npm into Dart Scorator's installation folder. On a first install, declining continues setup without the USB bridge.

For unattended setup with permission to install Node.js and npm when needed, run:

```powershell
.\Install-DartScorator.cmd -Yes -UsbKeypad -InstallNode
```

In Dart Scorator, open **Settings → Keypad**, choose the matching COM port, and select **Use this port**. Press a key and check that it appears in the key test. The Start menu shortcut starts the bridge alongside the app, and Windows setup remembers the option on updates. [Node.js downloads](https://nodejs.org/en/download)

## Set up Vision with real cameras

Install 64-bit Python 3.12 with the Windows Python launcher, connect your cameras, and allow desktop apps to access the camera in Windows settings. Choose **Install Vision for Windows cameras** in the wizard or run:

```powershell
.\Install-DartScorator.cmd -Yes -VisionCameras
```

Vision uses the Windows DirectShow driver for each camera. Open **Settings → Vision**, enable Vision, then use **Camera setup** to check the previews before calibrating. Camera modes and advanced hardware controls are driver-dependent. This installer uses the camera driver's available capture mode and installs the OpenCV runtime for scoring. [Calibration and scoring test](vision-calibration.md)

The Start menu shortcut also starts the Windows Vision process. Setup keeps native camera profiles in `%LOCALAPPDATA%\DartScorator\vision-data`. Switch modes by rerunning the installer with the other Vision option. Each mode keeps its own profiles.

## Test Vision with simulated cameras

Choose **Install Vision with simulated cameras** in the setup wizard, or rerun the installer from a source package that includes this option:

```powershell
.\Install-DartScorator.cmd -Yes -VisionSimulation
```

In the app, open **Settings → Vision**, enable Vision, then open **Camera setup** to see three simulated cameras. Windows setup remembers the option when you reopen or update the app. Simulation generates test images and requires no camera.

## Connect a phone or second display

The default installation listens only on the PC. To allow other devices on a trusted local network, open PowerShell in the extracted source folder and run:

```powershell
.\Install-DartScorator.cmd -Lan
```

Open **Phone Keypad** on the home page or **Connect Phone** during a game. The QR code uses a detected Windows IPv4 address and the installed port, including when you reached the app from the Start menu shortcut. If the PC changes networks, reopen the Start menu shortcut to refresh the published addresses. Other displays can open the same host and port, for example `http://192.168.1.50:8088/`. If access is blocked, check that both devices are on the same network and that Windows Firewall allows Docker Desktop on private networks.

If port 8088 is already in use, run `.\Install-DartScorator.cmd -Port 8089` and use port 8089 in the address. To switch back to PC-only access, run `.\Install-DartScorator.cmd -LocalOnly`. Setup remembers the chosen port and network mode on subsequent runs.

## Update, stop or remove

- **Update:** Finish any active games and download an app backup from **Settings → Advanced**. In **Settings → General → Software update**, select **Check for updates** and download the installer ZIP when a newer version is offered. On the Windows PC running DartScorator, extract the ZIP and run **Install-DartScorator.cmd**. On older installs, get the installer ZIP from the [latest GitHub release](https://github.com/MMSchneider/dartscorator/releases/latest). New installs use Node.js and SQLite. Updates preserve the installed database selection and Docker volumes. [SQLite upgrade instructions](migration/sqlite-storage.md#serve-sqlite-through-node)
- **Stop:** Closing the browser leaves the app running. Use the command below with `Stop` to stop the containers, then reopen from the Start menu when ready.
- **Remove:** Double-click **Uninstall-DartScorator.cmd** in the extracted source folder, or use the command below with `Remove`. The uninstaller removes the app containers and Start menu shortcut and keeps the Docker volumes and `%LOCALAPPDATA%\DartScorator\.env` for reinstallation.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DartScorator\dartscorator.ps1" -Action Stop
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DartScorator\dartscorator.ps1" -Action Remove
```
