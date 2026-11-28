# Install Dart Scorator on Windows

1. Install and start Docker Desktop for Windows. Complete its first-run setup and use Linux containers, typically through WSL 2. [Docker Desktop installation guide](https://docs.docker.com/desktop/setup/install/windows-install/)
2. Download the Dart Scorator source ZIP or use your existing checkout. Extract the whole ZIP before running setup.
3. Double-click **Install-DartScorator.cmd** in the top-level folder. The first run needs internet access to download the base images and build Dart Scorator.
4. When setup finishes, it opens Dart Scorator at `http://127.0.0.1:8088/`. Use **Dart Scorator** in the Start menu to open it again. Docker Desktop runs the app in the background.

The wizard lets you choose the web port, network access, whether to open the browser, and how much output to show. Run `.\Install-DartScorator.cmd -Yes` in PowerShell to use saved settings or defaults without prompts. Add `-Verbose` to stream Docker output. The full log is saved in `%LOCALAPPDATA%\DartScorator\install.log`.

The Windows package includes tournaments, browser audio, local Piper and Kokoro voices, email configuration and automatic backups. For sound on the PC, select **Browser only** under **Settings → Sounds**. For USB Dartkeypads, Vision cameras or kiosk controls, use the [Linux installer](linux-install.md). [Dynamic Commentary setup](playing.md#dynamic-commentary)

## Connect a phone or second display

The default installation listens only on the PC. To allow other devices on a trusted local network, open PowerShell in the extracted source folder and run:

```powershell
.\Install-DartScorator.cmd -Lan
```

Use `ipconfig` to find the PC's IPv4 address on that network. Open the address with port 8088 on the PC and the other devices, for example `http://192.168.1.50:8088/`. Generate the phone keypad QR code from the PC page opened with that network address. If access is blocked, check that the devices are on the same network and that Windows Firewall allows Docker Desktop on private networks.

If port 8088 is already in use, run `.\Install-DartScorator.cmd -Port 8089` and use port 8089 in the address. To switch back to PC-only access, run `.\Install-DartScorator.cmd -LocalOnly`. Setup remembers the chosen port and network mode on subsequent runs.

## Update, stop or remove

- **Update** by finishing any active games, downloading an app backup from **Settings → Advanced**, and running the installer from the newly extracted source package. The database, uploaded sounds and app data stay in Docker volumes.
- **Stop:** Closing the browser leaves the app running. Use the command below with `Stop` to stop the containers, then reopen from the Start menu when ready.
- **Remove:** Double-click **Uninstall-DartScorator.cmd** in the extracted source folder, or use the command below with `Remove`. The uninstaller removes the app containers and Start menu shortcut and keeps the Docker volumes and `%LOCALAPPDATA%\DartScorator\.env` for reinstallation.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DartScorator\dartscorator.ps1" -Action Stop
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DartScorator\dartscorator.ps1" -Action Remove
```
