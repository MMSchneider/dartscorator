# Install Dart Scorator on Windows

The Docker-free test installer runs the web app directly on Windows with optional USB Dartkeypad, Vision, and local speech. This guide also covers Docker Desktop setup.

## Docker-free Windows test installation

Use the full source ZIP or the migration checkout on 64-bit Windows. The installer has been tested on Windows x64. From that folder, double-click `Install-DartScorator-Native.cmd` or run it in PowerShell. Setup downloads the pinned Windows Node.js ZIP from Node.js, checks its SHA-256 checksum, installs the locked app dependencies, and builds the app. It installs per user and starts the browser at `http://127.0.0.1:8089/`. Use `-Port 8090` during setup if port 8089 is occupied.

The test installation includes browser scoring, tournaments, recorded audio and SQLite backups. It listens on the PC by default, with optional access for devices on the same local network.

Open **DartScorator Native** from the desktop or Start menu to start the app and open the browser. In **Settings → General → Desktop startup**, choose separately whether to start at sign-in and whether to open fullscreen. Fullscreen uses Edge, Chrome or Firefox.

The runtime is in `%LOCALAPPDATA%\DartScorator Native\runtime`. SQLite, settings, uploaded WAVs, backups and server logs are in `%LOCALAPPDATA%\DartScorator Native\data`. Both are separate from the Docker Desktop installation. Run these commands from the source folder:

```powershell
.\Install-DartScorator-Native.cmd -Action Open
.\Install-DartScorator-Native.cmd -Action Stop
.\Install-DartScorator-Native.cmd -Action Remove
```

To update, use **Settings → General → Software update** in the app (it installs the newest GitHub commit of any branch, even before a release exists), or finish active games, download an app backup in **Settings → Advanced**, and run the native installer from the updated source ZIP. Setup saves a SQLite snapshot in `data\upgrade-backups` first. To test data from a Docker SQLite installation, download its app backup and restore the ZIP in **Settings → Advanced** in the native instance. Check the restored data before using the native installation for live games.

**Remove** stops the native app and its optional services and removes their runtime. The data folder stays available for reinstall. For permanent removal, save any backups you want to keep, run **Remove**, then delete the remaining `%LOCALAPPDATA%\DartScorator Native` folder separately.

## Docker Desktop installation

1. Install and start Docker Desktop for Windows. Complete its first-run setup and use Linux containers, typically through WSL 2. [Docker Desktop installation guide](https://docs.docker.com/desktop/setup/install/windows-install/)
2. Download the Dart Scorator source ZIP or use your existing checkout. Extract the whole ZIP before running setup.
3. Double-click **Install-DartScorator.cmd** in the top-level folder. The first run needs internet access to download the base images and build Dart Scorator.
4. When setup finishes, it opens Dart Scorator at `http://127.0.0.1:8088/`. Use **Dart Scorator** on the desktop or in the Start menu to start it again. The same two startup switches are under **Settings → General → Desktop startup**.

The wizard lets you choose the web port, network access, whether to open the browser, and how much output to show. Run `.\Install-DartScorator.cmd -Yes` in PowerShell to use saved settings or defaults without prompts. Add `-Verbose` to stream Docker output. The full log is saved in `%LOCALAPPDATA%\DartScorator\install.log`.

The Windows package includes tournaments, browser audio, local Piper and Kokoro voices, email configuration and automatic backups. For sound on the PC, select **Browser only** under **Settings → Sounds**. The Linux installer supports kiosk controls. [Dynamic Commentary setup](playing.md#dynamic-commentary) · [Linux installer](linux-install.md)

## Set up local speech and commentary without Docker

Install x64 Python 3.12 and the `py` launcher if needed. The prerequisite check runs before setup replaces an existing runtime. The first install downloads Piper, Kokoro, and their voice models into the app's private runtime. [Python for Windows](https://www.python.org/downloads/windows/)

```powershell
.\Install-DartScorator-Native.cmd -Speech
```

In **Settings → Sounds**, select **Browser only** for playback and **AI voice** for score announcements. Choose Piper or Kokoro, then use **Benchmark AI voice** to try a score announcement. To hear match remarks, enable them separately in **Settings → Dynamic Commentary**. The player editor can preview a generated name and save the recording. [Dynamic Commentary controls](playing.md#dynamic-commentary)

The launcher starts and stops the commentary worker with the app and remembers the option on upgrades. It uses loopback port 18085 by default. Choose a free port with `-SpeechPort 18086` if needed. Logs are in `data\commentary.log` and `data\commentary-error.log`. **Remove** deletes the private environment and voice models. SQLite, saved name recordings, commentary settings and cached WAVs stay in `data`. Include `-Speech` when reinstalling to reconnect to that data.

## Set up a USB Dartkeypad

Connect the Dartkeypad and confirm that it appears under **Ports (COM & LPT)** in Windows Device Manager. Keypads with a Silicon Labs CP2102 USB-to-UART adapter require the **CP210x Universal Windows Driver**. If Device Manager shows **Code 28** for the CP2102, extract the driver ZIP, right-click the device and choose **Update driver → Browse my computer for drivers**. Select the extracted folder with **Include subfolders** checked. Once Windows assigns a COM port, continue with setup. [Silicon Labs driver downloads](https://www.silabs.com/software-and-tools/usb-to-uart-bridge-vcp-drivers?tab=downloads)

### Docker-free installation

Run the native installer with the USB option. This also adds the bridge to an existing native installation.

```powershell
.\Install-DartScorator-Native.cmd -UsbKeypad
```

Open **Settings → Keypad**, choose the matching COM port, and select **Add USB keypad**. Press a key and check that it appears in the key test. The native launcher starts and stops the bridge with the app, and saves the COM selection in `data\keypad.json`. Subsequent updates keep the bridge enabled. Use `-UsbKeypad` again after an uninstall to restore it with the saved COM selection.

The bridge uses the native app's bundled Node.js and listens locally on TCP port 18081 by default. Choose a free TCP port with `-KeypadPort 18082` during setup if needed. If the COM port is busy, stop the other application or DartScorator bridge that is using the keypad. Bridge logs are in `%LOCALAPPDATA%\DartScorator Native\data\keyserver.log` and `keyserver-error.log`.

### Docker Desktop installation

Choose **Install USB Dartkeypad bridge** in the wizard. If a working Node.js 22 or later with npm is unavailable, the wizard offers to download Node.js 22 LTS with npm into Dart Scorator's installation folder. On a first install, declining continues setup without the USB bridge.

For unattended setup with permission to install Node.js and npm when needed, run:

```powershell
.\Install-DartScorator.cmd -Yes -UsbKeypad -InstallNode
```

In Dart Scorator, open **Settings → Keypad**, choose the matching COM port, and select **Add USB keypad**. Press a key and check that it appears in the key test. The Start menu shortcut starts the bridge alongside the app, and Windows setup remembers the option on updates. [Node.js downloads](https://nodejs.org/en/download)

## Set up Vision with real cameras

Connect your cameras and allow desktop apps to access the camera in Windows settings. Vision requires 64-bit Python 3.12 and the `py` launcher. If needed, install the Python install manager, open a new PowerShell, and run `pymanager install 3.12`. You can check the version with `py -3.12 --version`. [Python for Windows](https://www.python.org/downloads/windows/) · [Python install manager instructions](https://docs.python.org/3.14/using/windows.html#installing-runtimes)

### Docker-free Vision

From the source folder, run this command to add Vision to a new or existing native installation.

```powershell
.\Install-DartScorator-Native.cmd -VisionCameras
```

Setup uses the installed Python interpreter and installs the Vision dependencies in a private virtual environment. If Python 3.12 or the launcher is missing, setup prints the prerequisite instructions before replacing an existing runtime. The native launcher starts and stops Vision with the app. It keeps Vision enabled in subsequent installer updates and uses loopback port 18083 by default. Choose a free service port with `-VisionPort 18084` if needed.

Add `-VisionAi` to also install the optional OpenVINO runtime and the pinned calibration and dart-tip models (it includes `-VisionCameras`). The models are downloaded with integrity checks into `data\vision\models`, and the option is remembered on upgrades. The runtime needs 64-bit Intel/AMD Windows. Then select the models and enable Hybrid mode in **Settings → Vision → AI Settings**.

```powershell
.\Install-DartScorator-Native.cmd -VisionAi
```

Use `-All` to install every module (Vision with AI models, the USB Dartkeypad bridge and speech) and allow LAN access in one step. Combine it with `-LocalOnly` to keep PC-only access:

```powershell
.\Install-DartScorator-Native.cmd -All
```

In **Settings → Vision**, turn on **Vision enabled** and open **Camera setup** to check the previews. Vision stores profiles, test captures and diagnostics in `%LOCALAPPDATA%\DartScorator Native\data\vision`. Service logs are `vision.log` and `vision-error.log` in the `data` folder. **Remove** deletes the private environment and preserves the camera data. Include `-VisionCameras` when reinstalling to reuse those profiles. [Calibration and scoring test](vision-calibration.md)

### Vision with Docker Desktop

Choose **Install Vision for Windows cameras** in the wizard or run:

```powershell
.\Install-DartScorator.cmd -Yes -VisionCameras
```

Vision uses the Windows DirectShow driver for each camera. Open **Settings → Vision**, enable Vision, then use **Camera setup** to check the previews before calibrating. Camera modes and advanced hardware controls are driver-dependent. This installer uses the camera driver's available capture mode and installs the OpenCV runtime for scoring. [Calibration and scoring test](vision-calibration.md)

The Start menu shortcut also starts the Windows Vision process. Setup keeps native camera profiles in `%LOCALAPPDATA%\DartScorator\vision-data`. Switch modes by rerunning the installer with the other Vision option. Each mode keeps its own profiles.

Add `-VisionAi` (or answer yes to the AI question in the wizard) to install the optional OpenVINO runtime and models into the Windows Vision environment, and `-All` to enable every module (Windows cameras with AI, USB Dartkeypad with `-InstallNode`, and LAN access). Commentary is already part of the Docker image.

## Test Vision with simulated cameras

Choose **Install Vision with simulated cameras** in the setup wizard, or rerun the installer from a source package that includes this option:

```powershell
.\Install-DartScorator.cmd -Yes -VisionSimulation
```

In the app, open **Settings → Vision**, enable Vision, then open **Camera setup** to see three simulated cameras. Windows setup remembers the option when you reopen or update the app. Simulation generates test images and requires no camera.

## Connect a phone or second display

Use a trusted local network. Open **Phone Keypad** on the home page or **Connect Phone** during a game. The QR code uses a detected Windows IPv4 address and the app's port. On the second device, open the same address for the display, for example `http://192.168.1.50:8089/display.html` with the native default port.

### Docker-free LAN access

Finish active games before changing network mode. In PowerShell, run either command from the source folder for your installed version.

```powershell
.\Install-DartScorator-Native.cmd -Action Open -Lan
.\Install-DartScorator-Native.cmd -Action Open -LocalOnly
```

`-Lan` allows network devices to reach the app, and `-LocalOnly` returns it to PC-only access. The launcher remembers the choice and also accepts either option during installation. If the PC changes networks, use **Stop** and **Open** to refresh the QR addresses. If a separate device cannot connect, check that it is on the same network and that Windows Firewall permits DartScorator's bundled `runtime\node\node.exe` on private networks.

### Docker Desktop LAN access

To allow other devices on the network, open PowerShell in the extracted source folder and run:

```powershell
.\Install-DartScorator.cmd -Lan
```

If the PC changes networks, reopen the Start menu shortcut to refresh the published addresses. The default Docker Desktop port is 8088. If access is blocked, check that both devices are on the same network and that Windows Firewall allows Docker Desktop on private networks.

If port 8088 is already in use, run `.\Install-DartScorator.cmd -Port 8089` and use port 8089 in the address. To switch back to PC-only access, run `.\Install-DartScorator.cmd -LocalOnly`. Setup remembers the chosen port and network mode on subsequent runs.

## Update, stop or remove

- **Update:** Native installations can update themselves: in **Settings → General → Software update**, select **Check for updates** and **Install latest changes**. This fetches commits from GitHub even when no release exists, and **Other branches** installs any branch ([details](releases.md#updates-without-a-git-checkout)). Docker Desktop installations update with `.\Install-DartScorator.cmd -Action Update [-Branch NAME]`. Otherwise finish any active games and download an app backup from **Settings → Advanced**. In **Settings → General → Software update**, select **Check for updates** and download the installer ZIP when a newer version is offered. On the Windows PC running DartScorator, extract the ZIP and run **Install-DartScorator.cmd**. On older installs, get the installer ZIP from the [latest GitHub release](https://github.com/MMSchneider/dartscorator/releases/latest). New installs use Node.js and SQLite. Updates preserve the installed database selection and Docker volumes. [SQLite upgrade instructions](migration/sqlite-storage.md#serve-sqlite-through-node)
- **Stop:** Closing the browser leaves the app running. Use the command below with `Stop` to stop the containers, then reopen from the Start menu when ready.
- **Remove:** Double-click **Uninstall-DartScorator.cmd** in the extracted source folder, or use the command below with `Remove`. The uninstaller removes the app containers and Start menu shortcut and keeps the Docker volumes and `%LOCALAPPDATA%\DartScorator\.env` for reinstallation.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DartScorator\dartscorator.ps1" -Action Stop
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DartScorator\dartscorator.ps1" -Action Remove
```
