# Install Dart Scorator on Windows

1. Install and start Docker Desktop for Windows. Complete its first-run setup and use Linux containers, typically through WSL 2. [Docker Desktop installation guide](https://docs.docker.com/desktop/setup/install/windows-install/)
2. Download the Dart Scorator source ZIP or use your existing checkout. Extract the whole ZIP before running setup.
3. Double-click **Install-DartScorator.cmd** in the top-level folder. The first run needs internet access to download the base images and build Dart Scorator.
4. When setup finishes, it opens Dart Scorator at `http://127.0.0.1:8088/`. Use **Dart Scorator** in the Start menu to open it again. Docker Desktop runs the app in the background.

The wizard lets you choose the web port, network access, whether to open the browser, and how much output to show. Run `.\Install-DartScorator.cmd -Yes` in PowerShell to use saved settings or defaults without prompts. Add `-Verbose` to stream Docker output. The full log is saved in `%LOCALAPPDATA%\DartScorator\install.log`.

The Windows package includes tournaments, browser audio, local Piper and Kokoro voices, email configuration and automatic backups. For sound on the PC, select **Browser only** under **Settings → Sounds**. The Linux installer supports kiosk controls. [Dynamic Commentary setup](playing.md#dynamic-commentary) · [Linux installer](linux-install.md)

## Set up a USB Dartkeypad

Connect the Dartkeypad and confirm that it appears under **Ports (COM & LPT)** in Windows Device Manager. Choose **Install USB Dartkeypad bridge** in the wizard. If a working Node.js 22 or later with npm is unavailable, the wizard offers to download Node.js 22 LTS with npm into Dart Scorator's installation folder. On a first install, declining continues setup without the USB bridge.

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

Use `ipconfig` to find the PC's IPv4 address on that network. Open the address with port 8088 on the PC and the other devices, for example `http://192.168.1.50:8088/`. Generate the phone keypad QR code from the PC page opened with that network address. If access is blocked, check that the devices are on the same network and that Windows Firewall allows Docker Desktop on private networks.

If port 8088 is already in use, run `.\Install-DartScorator.cmd -Port 8089` and use port 8089 in the address. To switch back to PC-only access, run `.\Install-DartScorator.cmd -LocalOnly`. Setup remembers the chosen port and network mode on subsequent runs.

## Update, stop or remove

- **Update:** Finish any active games and download an app backup from **Settings → Advanced**. In **Settings → General → Software update**, select **Check for updates** and download the installer ZIP when a newer version is offered. On the Windows PC running DartScorator, extract the ZIP and run **Install-DartScorator.cmd**. On older installs, get the installer ZIP from the [latest GitHub release](https://github.com/MMSchneider/dartscorator/releases/latest). New installs use Node.js and SQLite. Updates preserve the installed database selection and Docker volumes. [SQLite upgrade instructions](migration/sqlite-storage.md#serve-sqlite-through-node)
- **Stop:** Closing the browser leaves the app running. Use the command below with `Stop` to stop the containers, then reopen from the Start menu when ready.
- **Remove:** Double-click **Uninstall-DartScorator.cmd** in the extracted source folder, or use the command below with `Remove`. The uninstaller removes the app containers and Start menu shortcut and keeps the Docker volumes and `%LOCALAPPDATA%\DartScorator\.env` for reinstallation.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DartScorator\dartscorator.ps1" -Action Stop
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DartScorator\dartscorator.ps1" -Action Remove
```
