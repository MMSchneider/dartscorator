# Install Dart Scorator from scratch

This guide takes a **blank Raspberry Pi** to a working darts scorer. Once it is installed, everyday play happens in the browser. You only need the command window for the initial setup and occasional maintenance.

Already installed? Go to [Updates and backups](#updates-and-backups). Just want to play? Read the [playing guide](playing.md).

## What you need

- A Raspberry Pi 3, 4 or 5 with a power supply suitable for that model.
- A microSD card of at least 16 GB and a card reader. Writing the operating system will erase that card.
- A Windows, Mac or Linux computer to prepare the card.
- Internet access during installation and updates, plus a home or venue network for the devices to share.
- A screen and an input device for scoring, such as a touchscreen, mouse or phone keypad. An HDMI screen on the Pi is optional if you use another device's browser.
- Access to the Dart Scorator GitHub repository. A public repository needs no account or key. If it is private, ask the owner to help approve the Pi's read-only key.

A physical Dartkeypad, TV, projector and speakers are optional. Start with a phone keypad if you do not have the hardware controller.

The installer supports a **64-bit operating system**. A Pi 3 can take considerably longer to install than a newer Pi; allow at least 20–30 minutes and more if downloads are slow. The supplied script adjusts memory support for smaller Pis.

## 1. Prepare the card on your computer

1. Download and open [Raspberry Pi Imager](https://www.raspberrypi.com/software/).
2. Select your Pi model, **Raspberry Pi OS Lite (64-bit)** and the intended card. The Lite edition is sufficient: Dart Scorator can install its own full-screen browser.
3. In the customisation options, choose a device name, username and password. This guide uses **dartscorator** and **pi** as examples; use your own choices in the commands below. Do not give two Pis on the same network the same name.
4. Enter the Wi-Fi details if you will not use a network cable. Set the time zone and keyboard layout.
5. Enable **SSH**. This lets your computer send setup commands to the Pi. Password authentication is sufficient for following this guide.
6. Write the card. Check the selected drive carefully because it will be erased.
7. Put the card in the Pi, connect the screen if you are using one, connect the network and power it on. Allow a few minutes for first startup.

## 2. Get the installer onto the Pi

On your computer, sign in to GitHub and open the [Dart Scorator repository](https://github.com/MMSchneider/dartscorator). Choose **Code → Download ZIP**, then extract the ZIP. If you cannot see the repository, ask its owner for access.

Open a command window in the extracted project folder. On Windows, use PowerShell; on Mac or Linux, use Terminal. You should see the `scripts` folder there.

Copy the installer and connect to the Pi:

```sh
scp bootstrap.sh pi@dartscorator.local:
ssh pi@dartscorator.local
```

Replace `pi` and `dartscorator` if you chose different names. If asked about the Pi's identity on the first connection, check that you are connecting to the intended Pi and accept it. Enter the password you set in Imager. The password may not show as you type; that is normal.

If the name is not found, use the Pi's IP address from your router's device list instead, for example `pi@192.168.1.50`. That address is an example, not a fixed address for Dart Scorator.

**From this point, commands run on the Pi**, inside the connection you just opened.

## 3. Run the installer

```sh
bash bootstrap.sh
```

Run this as your normal Pi user. Do not put `sudo` before it; the script asks for elevated access where needed.

The default bootstrap command checks out `main`, which can contain preview changes. To install a published version, use the tag from the GitHub Release, for example `bash bootstrap.sh --branch v1.4.0`.

To include local AI calibration and dart-tip models on a new install, opt in with:

```sh
bash bootstrap.sh -- --with-ai-models
```

This downloads the verified model files into persistent storage and builds the optional AI runtime. AI detection stays off until you enable it in **Settings → Vision → Overview → Configure AI**. See the [local AI guide](vision-phase-3-usage.md#install-the-optional-runtime-and-model-data) for model details and license information.

On an existing installation, run `bash scripts/pi/install-vision-ai.sh` from the app checkout to add the optional runtime and models. This rebuilds and restarts only Vision.

The installer first checks whether the repository is public. If it is, setup skips credentials and continues automatically. For a **private repository**, it prints a public deploy key and pauses so the Pi can receive read-only access:

1. On GitHub, open the repository's **Settings → Deploy keys → Add deploy key**. The repository owner may need to do this for you.
2. Give the key a recognisable title, such as “Darts room Pi”.
3. Paste the complete public key printed by the installer.
4. Leave **Allow write access** unchecked, then add the key.
5. Return to the Pi command window and press Enter.

GitHub's [deploy-key guide](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys) explains this single-repository access. Only the public key is copied to GitHub.

Review the setup wizard before installing. It asks about the hostname, kiosk, Vision AI models, ports, and other installation settings. Press Enter at the hostname prompt to keep the current name, including `dartscorator`. Fresh installations use Node.js and SQLite. The database port option applies to existing MariaDB deployments. The SMTP port is outbound. After confirmation, the installer shows numbered stages. Choose verbose output for command details, or read the full log at `~/dartscorator-install.log`.

The default installation also sets up **kiosk mode**: a browser that opens full-screen automatically on a connected Pi display. For a Pi with no local screen, run this instead of the command above:

```sh
bash bootstrap.sh -- --no-kiosk
```

At the end, the installer prints an app address. Open it on a device on the same network, usually `http://dartscorator.local/` for the example name above. If you renamed the Pi, use the new name.

This route installs a dedicated darts system. On an existing Pi, the installer can stop older Apache/MySQL/MariaDB services to free the ports it needs. Use a fresh card for these instructions rather than running them on a Pi that hosts another important service.

## 4. Check your first game

![Dart Scorator start page with players and match settings](images/home.png)

1. Open **Add / Edit Players → New Player**, save a player and add them to the match. Repeat for another player if wanted.
2. Choose **301**, **First to**, **1 set**, **1 leg**, **Straight in** and **Straight out**.
3. Press **Start Game**.
4. Open **Connect Phone**, scan the QR code on a phone on the same network and enter 20. Check the correct player's score drops from 301 to 281.
5. Press **Undo** to take back that test dart. You can finish the short game or return home and discard it.
6. Open **Live Display** on a second screen and confirm that it follows a running game.

The game page must remain open for phone input and the audience display to follow it. See the [playing guide](playing.md) for the full rules and controls.

## 5. Add the optional extras

### Add a hardware keypad

Plug a compatible Dartkeypad into the Pi's USB connection. The keypad bridge is already running, including on a new installation where no keypad was connected during setup. Open **Settings → Keypad**, select the USB serial port, press **Use this port**, and press buttons on the physical keypad in the key test.

Do not assume every USB number pad speaks the Dartkeypad protocol. In tournaments the shared Pi hardware keypad is enabled by default on Board 1, including when you open the scoring page from another device on the local network. You can turn it off on the Board 1 page under **Display and hardware keypad**. Use phone or tablet pairing for other boards.

### Add sound

In **Settings → Sounds**, choose the event sounds and output, set a volume and use **Recorded** score announcements if wanted. Start quietly and test it. If the screen has no speakers, choose the Pi's connected speaker or another output that exists.

For TV sound, enable **Also play on the display**. A browser may require a tap or click before playing sound. The installer prepares local Piper and Kokoro voices for generated calls and [Dynamic Commentary](playing.md#dynamic-commentary). Check the voice preview before play.

### Try Vision

The Linux installer includes the experimental Vision service. Connect supported USB cameras, turn on **Vision enabled** in **Settings → Vision**, and use calibration and the live scoring test to check camera estimates. [Vision setup](playing.md#vision-camera-setup-and-scoring-tests) · [Camera requirements](vision-install.md)

### Add a TV or projector

Open the app's **Live Display** on a browser connected to the TV or projector. If you use a Fire TV, the [optional Fire TV app guide](../FireTV/README.md) covers its separate installation. A normal browser display does not require that app.

### Adjust the Pi's screen

Use **Settings → Display** for the supported screen size and rotation on a Pi kiosk. **Apply and restart display** can leave the screen black briefly while the browser restarts. These hardware screen controls are not available when the app runs only in a normal desktop browser.

On the Pi kiosk or in the browser opened by the Linux **DartScorator** desktop launcher, use **Power** at the bottom right of the home screen. **Close browser** exits that DartScorator session and leaves the machine running. **Shut down system** turns off the host after confirmation.

Existing installations receive the host controls through the application update. Reopen the desktop app from its launcher after updating. In a regular browser, use **Close browser** to close the tab if the browser permits it, or close the tab yourself.

### Enable e-mail reports

Open **Settings → Mail**, enter the mail-server details and use **Send test e-mail**. Ask the person managing the mail account for the server, port, encryption and account details. For an automatic game report, also enable **E-mail summary** in the match settings. Reports can be sent manually from game history or tournament results.

### Bring across existing results

On the old installation, download a backup from **Settings → Advanced**. SQLite app ZIPs include the database, saved app settings and custom WAV files. On the new installation, use **Restore backup** and select the SQLite ZIP. Convert legacy MariaDB ZIPs or SQL backups before restoring them to SQLite. Keep backups private because they can contain your mail password. [Legacy backup conversion](migration/database-migration-guide.md#import-from-an-existing-sql-or-zip-backup)

On Raspberry Pi, follow the restore message to restart Vision or the keypad bridge if their settings changed. From the Compose directory, use `docker compose restart vision` for Vision and `docker compose restart keyserver` for the USB keypad. Camera and kiosk settings depend on the connected hardware. Host settings in `.env` and preferences saved in individual browsers are managed separately.

## Updates and backups

### Install an update

Finish any game first and download a backup from **Settings → Advanced**. In **Settings → General → Software update**, choose **Check for updates**, then **Install version …** when a newer release is available. **Other versions and preview changes** lists older releases and **Try the latest changes (preview)** for changes on `main` since the last release. Leave the Pi powered on while the app downloads the changes, rebuilds and restarts.

To update a branch-based checkout from the Pi command window:

```sh
dartscorator-update
```

Use the app's version selector for a checkout pinned to a release tag. For the GitHub Docker Compose bundle, follow the [prebuilt Docker update steps](docker-install.md#backups-and-updates). For Pi images built and copied from another computer, follow the [Pi Docker reference](raspberry-pi-docker.md#update-to-a-new-version).

The database, uploaded sounds and display settings are kept by the normal update process. A database backup is also made before updating. Keep important backup downloads on another device as well.

### Check that backups work

Open **Settings → Advanced → Recent backups** after installation. The production backup service runs at startup and checks hourly, keeping at most one automatic backup per local calendar day and retaining the newest eight. It resumes checking when the Pi is powered on again.

Use **Create backup** when you want a download now. The newest 20 manual and pre-restore safety backups are kept separately. Backups stored only on the Pi will not help if its storage fails, so download important copies elsewhere.

If automatic backups do not appear, the person maintaining the Pi can check:

```sh
cd ~/dartscorator
docker compose ps -a
docker compose logs --tail=20 backup
```

Expect `web`, `backup`, `keyserver` and `vision` to be running and `db` to be healthy. The keypad bridge stays running even when no keypad is attached so Settings can detect one later. The desktop development stack omits the backup service.

If the commands report a Docker permission problem immediately after installation, reconnect your SSH session so the new permissions take effect, or use `sudo docker` for the checks.

## Uninstall

Run `bash uninstall.sh` from the [installation checkout](linux-install.md#uninstall) as the user who installed Dart Scorator. This removes the app containers and host services and keeps your data and credentials for reinstallation.

## If installation gets stuck

| Problem | Next step |
| --- | --- |
| The Pi cannot be found | Check power and network, confirm its name, or use its router-listed IP address. |
| GitHub refuses access | Check the public key was added to the correct repository. Ask its owner if you cannot manage deploy keys. |
| The script reports a 32-bit system | Prepare the card again with the **64-bit** OS. Writing it again erases the current card. |
| The first build seems slow | Give it time, particularly on a Pi 3. Keep power and internet connected. |
| The app page does not open | Use the address printed by the installer and check the phone/computer is on the same network. Check service status with the commands above. |
| The phone's QR link says `localhost` | Open the app using the Pi's network address and generate the code again. |
| The screen is blank but the app opens on your phone | The server is working; investigate the display/cable/kiosk settings in the [Pi reference](raspberry-pi-install.md#screen-size-and-rotation). |

To see the end of the installation log on the Pi:

```sh
tail -n 60 ~/dartscorator-install.log
```

When asking for help, include your Pi model, the step that failed and the error message. Do not share your passwords or the `.env` file, which contains database credentials.

## More detailed references

- [Playing and tournament guide](playing.md)
- [Detailed Pi installation and kiosk reference](raspberry-pi-install.md)
- [Docker and prebuilt-image reference](raspberry-pi-docker.md)
- [Local development on a computer](development.md)
- [Pi audio watchdog](pi-audio-watchdog.md)
