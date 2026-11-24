# Install Dart Scorator on a Raspberry Pi

> New to the app? Start with the plain-language [installation guide](install.md). This page is the detailed technical reference. For game rules, see [How to play](playing.md).

Complete, start-to-finish installation: from a blank SD card to a running app, with the code coming from `MMSchneider/dartscorator`. Public repositories need no GitHub credentials; the installer requests a read-only deploy key only while the repository is private.

Works on a Raspberry Pi 3, 4 and 5 with a **64-bit** OS. The same installer is used for all of them and adapts to the board:

| Board | RAM | What differs |
|-------|-----|--------------|
| Pi 3 | 1 GB | Enough, but run nothing else on it. The installer adds 1 GB of swap and starts Chromium in a low-memory mode. The first build takes 10-20 minutes. |
| Pi 4 | 1-8 GB | 1 GB: like the Pi 3. 2 GB: 512 MB swap, normal browser. 4 GB and more: no extra swap. Much faster builds and a smoother display. |
| Pi 5 | 2-16 GB | Same rules as the Pi 4, and the fastest. Use the official 27 W (5 V / 5 A) power supply. Its two micro-HDMI ports appear as `HDMI-A-1` / `HDMI-A-2` under **Settings → Display → Monitor connection** when both are used. |

Choose the matching device in the Raspberry Pi Imager; everything after that is identical. A Pi 4 or Pi 5 can also boot from an SSD or USB stick, which is more robust than an SD card.

What you get: Docker containers `web` (Apache + PHP), `db` (MariaDB) and `keyserver` (Dartkeypad bridge and diagnostics). The bridge stays idle when no keypad is attached. Details and day-to-day operation are in [raspberry-pi-docker.md](./raspberry-pi-docker.md).

## Overview

| Step | Where | What |
|------|-------|------|
| 1 | PC | Flash Raspberry Pi OS Lite (64-bit) |
| 2 | PC | Copy `bootstrap-pi.sh` to the Pi |
| 3 | Pi | Run it: public/private check, clone, Docker, `.env`, build, start |
| 4 | Pi | Optional: keypad, e-mail, data import |

## 1. Flash the SD card

1. Install the [Raspberry Pi Imager](https://www.raspberrypi.com/software/) on the PC.
2. Choose the device (Pi 3, Pi 4 or Pi 5), then **Raspberry Pi OS Lite (64-bit)** (under *Raspberry Pi OS (other)*), and an SD card of at least 16 GB.
3. In the OS customisation dialog set:
   - hostname: a **unique** name, e.g. `dartscorator-test` (two devices with the same name on one network clash; the installer checks this and lets you rename later)
   - username and password
   - WiFi (SSID, password, country) if no network cable is used
   - **enable SSH** (password or your public key)
   - time zone and keyboard layout
4. Write the card, put it in the Pi, power on, wait about 2 minutes.

## 2. Copy the bootstrap script to the Pi

Copy the script from the PC project folder (this also works while the repository is private):

```powershell
scp scripts/pi/bootstrap-pi.sh <user>@<hostname>.local:
ssh <user>@<hostname>.local
```

If `<hostname>.local` is not found (no mDNS on your PC or on the fresh Pi), use the Pi's IP address from the router's device list instead. **If an older Pi on the network already uses the same name, `.local` may reach that one instead**, so prefer the IP address in that case.

(Without the project folder: open `scripts/pi/bootstrap-pi.sh` on github.com, copy the content and save it on the Pi with `nano bootstrap-pi.sh`.)

Check the OS is 64-bit; this must print `aarch64`:

```bash
uname -m
```

## 3. Run the installer

```bash
bash bootstrap-pi.sh
```

What it does, in order:

1. Installs `git` and `curl`.
2. Checks the public HTTPS repository first. If it is public, no credentials are created. If it is private, setup **creates an SSH deploy key** on the Pi and shows the public key. Add it to GitHub (read-only access to just this repository):
   - open `https://github.com/MMSchneider/dartscorator/settings/keys/new`
   - title `dartscorator-pi`, paste the key, leave *Allow write access* **unchecked**, click *Add key*
   - go back to the terminal and press Enter
3. Clones the repository to `~/dartscorator`.
4. Runs `scripts/pi/install-pi.sh`, which:
   - **asks for the hostname** (default: the current one) and rejects a name another device already answers to, then installs and starts mDNS (`avahi-daemon`) so the Pi is reachable as `<hostname>.local`
   - frees ports 80/8080 on a dedicated Pi (stops a classic Apache/MariaDB install if present), then checks the selected web and keypad ports and offers another port if one is occupied
   - sets the swap by the installed RAM: 1 GB → 1 GB swap, 2 GB → 512 MB, 4 GB and more → none (uses the swap setting of the OS, or adds a swap file when there is none; `bash scripts/pi/setup-swap.sh [MB]` does the same later, and every update checks it)
   - installs Docker and adds your user to the `docker` group
   - creates `.env` with random database passwords
   - builds the images on the Pi (**10-20 minutes on a Pi 3**) and starts the containers
   - waits for the database, then **sets up the kiosk** (see below)
   - disables cloud-init, which is only needed for the first boot (undo with `sudo rm /etc/cloud/cloud-init.disabled`)
   - prints the URL

When it finishes, open `http://<hostname>.local/` (or the IP address it prints). If the hostname was changed, reconnect SSH with the new name.

For a private repository, the Pi's deploy key applies to **this repository only**, and it can only read. To revoke access later, delete the key under *Settings → Deploy keys* on GitHub. A public installation has no deploy key to revoke.

### Hostname and mDNS

`scripts/pi/set-hostname.sh` handles both, and can be run on its own at any time:

```bash
bash scripts/pi/set-hostname.sh --name dartscorator-test   # rename without asking
bash scripts/pi/set-hostname.sh --keep                     # keep the name, only make sure mDNS works
```

It validates the name (lowercase letters, digits, `-`), checks that no other device answers to `<name>.local`, updates `/etc/hostname`, `/etc/hosts` and cloud-init, restarts Avahi and verifies the name resolves to this Pi. Two Pis with the same name cannot both be reached by name: Avahi silently renames the second one to `name-2.local`.

The PC needs mDNS too: macOS, Linux and current Windows 10/11 have it. If `.local` names do not resolve on Windows, install Apple's Bonjour or use the IP address (give the Pi a fixed address in the router).

### Kiosk mode (screen on the Pi)

`scripts/pi/setup-kiosk.sh` (called by the installer, safe to re-run) turns the Pi into a dedicated display:

- installs a minimal graphical stack only: Xorg, Openbox and Chromium. No full desktop and no display manager, so Raspberry Pi OS **Lite** is enough
- creates the systemd service `dartscorator-kiosk`, enabled at boot, which starts X and Chromium full screen on `http://localhost/index.html`; it waits until the web container answers, and restarts the browser if it exits or crashes
- turns off screen blanking; the mouse pointer is shown (it can be hidden when idle in **Settings → Display**)
- starts Chromium with an empty browser cache on every start (the kiosk service restart, a reboot or **Apply and restart display**), so an updated page is never shown from an old copy; cookies and settings stay. The web server also tells every browser (phones included) to revalidate pages, scripts and styles on each load.

Together with Docker (enabled at boot, containers `restart: unless-stopped`) everything starts by itself after power-on: Docker → containers → browser. Connect an HDMI screen to the Pi before booting.

| Task | Command |
|------|---------|
| Change URL, extra Chromium flags | `sudo nano /etc/default/dartscorator-kiosk`, then `sudo systemctl restart dartscorator-kiosk` |
| Browser log | `journalctl -u dartscorator-kiosk -f` |
| Stop the browser temporarily (get the console back) | `sudo systemctl stop dartscorator-kiosk` |
| Disable autostart | `sudo systemctl disable --now dartscorator-kiosk` or `bash scripts/pi/setup-kiosk.sh --uninstall` |
| Skip kiosk during install (headless Pi) | `bash bootstrap-pi.sh -- --no-kiosk` |

To exit the kiosk with a keyboard attached press `Ctrl+Alt+F2` for a text console (log in and stop the service). `Alt+F4` closes Chromium, but the service starts it again after 10 seconds.

Use **Power → Close browser** in DartScorator to stop the kiosk for this boot. The server keeps running. To reopen the screen without rebooting, run `sudo systemctl start dartscorator-kiosk.service` on the Pi. **Power → Shut down system** powers off the Pi after confirmation. The shutdown control is available in the locally launched session.

The **dubmajor logo** in the header of every page leads back to the start page. On the **Display** page (opened in its own window from the start page, the settings or the game) it closes that window and returns to the page that opened it, i.e. the running game or the start page; when the display was opened on its own it goes to the start page. On the game page the logo behaves like **Back** and asks first while a game is in progress.

### Screen size and rotation

In the app: **Settings → Display** shows the resolutions the connected monitor supports and a rotation selector (landscape, portrait right, upside down, portrait left). **Apply and restart display** saves the choice; the screen goes black for 10-20 seconds while the kiosk restarts with the new settings. The choice is kept across reboots and updates.

The same tab has a **Mouse pointer** option: always shown (default) or hidden after a few seconds without movement (uses `unclutter-xfixes`, installed with the kiosk). Older installs started X with `-nocursor`, which hid the pointer for good; the update removes that flag from `/etc/default/dartscorator-kiosk`.

How it works: the web container cannot change the screen itself. The settings page writes `display.conf` into the shared folder `/var/lib/dartscorator/display` (mounted into the container as `data/display`). The systemd path unit `dartscorator-display.path` notices the change and restarts the kiosk; the kiosk start-up script applies it with `xrandr` (and rotates a touchscreen's input to match) and publishes the supported resolutions to `xrandr.txt` for the settings page.

| Task | Command |
|------|---------|
| Current settings | `cat /var/lib/dartscorator/display/display.conf` |
| Reset to automatic landscape | `printf 'output=auto\nmode=auto\nrotation=normal\npointer=show\n' > /var/lib/dartscorator/display/display.conf` |
| Monitor info on the Pi | `cat /var/lib/dartscorator/display/xrandr.txt` |

The Display tab only works on the Pi kiosk; elsewhere it says so. On a Pi that was installed before this feature, run `bash scripts/pi/update-pi.sh` once: it creates the shared folder, recreates the web container with the new mount and refreshes the kiosk.

If the monitor shows nothing after a change, plug in a keyboard, press `Ctrl+Alt+F2`, log in and run the reset command above, then `sudo systemctl restart dartscorator-kiosk`. A resolution the monitor rejects falls back to automatic by itself.

### Phone / tablet keypad

For players without the hardware Dartkeypad (or in addition to it), an iPhone, iPad or Android device works as a keypad. On the start page press **Phone Keypad**: a QR code and the address of the keypad page (`keypad.html`) are shown. Scan the code with the camera of a device on the same WiFi and the keypad opens. It has the numbers 1-20, Miss, Bull, Double, Triple, Undo and OK, and shows the current player, score, darts of the round and checkout hint. It fits phones and tablets in portrait and landscape. Several devices can be used at the same time, and together with the hardware keypad.

The keys use the same characters as the Dartkeypad, so the game handles them exactly alike. The phone posts them to `php/remote_keys.php` and the game page (`game.html`) receives them by long polling, so no keyserver, serial device or extra container is needed. The status on the phone comes from the same live state as the beamer display.

The kiosk browser opens the app as `http://localhost`, which a phone cannot use. The kiosk start-up script therefore publishes the Pi's LAN address (`hostname=` / `ip=` lines in `/var/lib/dartscorator/display/host.txt`, refreshed every minute) and the dialog builds the QR code from it: IP addresses first, then `<hostname>.local`. On a Pi without the kiosk, or when the app is opened through its network address, the address of the page itself is used.

| Problem | Check |
|---------|-------|
| QR code shows `localhost` and a warning | No address published yet: `cat /var/lib/dartscorator/display/host.txt`; run `dartscorator-update` once on a Pi installed before this feature, then `sudo systemctl restart dartscorator-kiosk` |
| Phone cannot open the page | Phone and Pi must be in the same network (not a guest WiFi with client isolation); try the IP address instead of the `.local` name |
| Keys are not counted | A game must be running on the Pi (`game.html` open); the phone shows "Waiting for a game" otherwise |

### Variations

| Need | Command |
|------|---------|
| Need | Command |
|------|---------|
| Set the hostname without being asked | `bash bootstrap-pi.sh --hostname dartscorator-test` |
| Keep the current hostname | `bash bootstrap-pi.sh --keep-hostname` |
| Use a token over HTTPS instead of a deploy key | `bash bootstrap-pi.sh --https` (fine-grained token, only this repository, *Contents: Read-only*) |
| Other repository, folder or branch | `bash bootstrap-pi.sh --repo OWNER/NAME --dir ~/darts --branch main` |
| Skip the build, use images sent from the PC | `bash bootstrap-pi.sh -- --no-build` and then `scripts\build-pi-images.ps1` on the PC (see [raspberry-pi-docker.md](./raspberry-pi-docker.md), option A) |
| Leave the swap size alone | `bash bootstrap-pi.sh -- --swap 0` |

The scripts can be re-run safely: an existing checkout is updated and an existing `.env` is kept.

## 4. Optional configuration

All in `~/dartscorator/.env`; after changes run `docker compose up -d` in that folder.

- **E-mail statistics:** enter the mail server in the app under **Settings → Mail** (server, port, encryption, user name, password, sender and administrator address) and press **Send test e-mail** to check it. The statistics e-mail after a game is only sent when **Send an e-mail summary after each game** is ticked in the Game Settings on the start page (off by default). What is saved there overrides the `SMTP_*` / `SMTP_FROM_EMAIL` / `ADMIN_EMAIL` defaults in `.env`; **Use the server default** removes it again. The password is stored on the Pi (`data/mail_settings.json`, only readable by the web server, not downloadable) and never shown again.
- **Dartkeypad:** plug it in, then open **Settings → Keypad** to select the detected USB serial port and test the buttons. No `.env` change is needed.
- **Existing data:** copy a dump to the Pi and import it, see "Import existing data" in [raspberry-pi-docker.md](./raspberry-pi-docker.md).
- **Audio watchdog** (sound output on the Pi): see [pi-audio-watchdog.md](./pi-audio-watchdog.md).

`.env` holds the passwords: keep it private and note the DB passwords, as they cannot be changed in an existing database by editing the file.

### Statistics e-mails and Game History

With the mail server set up (Settings → Mail) the app sends two kinds of detailed, mobile-friendly HTML e-mails:

- **Game report** after each game, if **Send an e-mail summary after each game** is ticked in the Game Settings. It contains the result, the game in numbers, auto-generated highlights (personal bests, form against the player's previous average, head-to-head record, winning streaks, milestones), a side-by-side comparison of all players with the best value of each line highlighted, an average trend chart and the standing after the game. It can also be sent later for any game from the **Game History** page (open a game, **E-mail report**).
- **Overall statistics** with the button **E-mail Statistics** in the *All Players* section of the start page: pick the period (all time, last 12 months, last 30 days) and whether the players with an e-mail address get it too. It contains totals, a leaderboard with form, the average trend of every player, scoring and checkout figures, records, a head-to-head matrix, activity per month and the latest games. The **Player Stats** page sends the same layout for one player.

The administrator address is the main recipient; players receive the mail as a **blind copy**, so nobody sees the addresses of the others. The numbers are calculated from the stored games (`game_history`, `game_player_stats`), not from the all-time columns of the players. The charts are drawn on the server (PHP GD with the DejaVu font that the Docker image installs) and attached to the mail, because e-mail clients cannot run JavaScript.

The **Game History** page (`Game History` on the start page) shows the totals, the standings, the tournaments and every game, with search, player / game / period filters, sorting and a detail view per game; it adapts to phones and tablets. **Delete** in the detail view removes a game and takes it out of the statistics of its players (standings, records and the all-time values of the player statistics). A game of a tournament can only be deleted with its whole tournament; the **Tournaments** panel lists the games of each tournament and deletes it with all of them. Deleting cannot be undone and needs no PIN.

The **Player Statistics** page (`Player Statistics` on the start page) profiles one or several players. Tap the player chips to add or remove players (up to six are compared side by side) and choose the period (all time, last 12 months, last 30 days). Each player gets a card with rank, 3-dart average and trend, win rate, record and current form. Below that: highlights, a 3-dart average chart over the last games (filled dot = win, hollow = loss), a comparison table with the best value of each line highlighted, the scoring profile (60+/100+/140+/180), results per game type, monthly activity, a head-to-head matrix, personal records and the latest games. **E-mail** sends the same selection and period as a statistics mail. The link `playerStats.html?players=1,2&period=12m` opens a selection directly.

The **Game Report** page (`gameCompletionStats.html?gameId=...`, opened with **Full details** in the Game History) shows one finished game: result and score, a card per player (average with change against the history, highest round, checkout rate, form), highlights, the game in numbers, a side-by-side comparison, this game against the players' usual game, the scoring profile, an average chart with this game ringed, the head-to-head record and the standing after the game. **Previous game / Next game** step through the history, **E-mail** sends this game's report, **New Game** starts the next one.

## Updating

Updates are never installed automatically. Push your changes from the PC to GitHub, then update the Pi in one of two ways.

**In the app:** open **Settings → General → Software update** and press **Check for updates**. It compares the Pi's version with GitHub and lists the new changes. **Install update** then updates and restarts the app; the page shows the progress, and the app is unavailable for a while (10-20 minutes on a Pi 3, do not switch the Pi off). If the update fails, the end of the log is shown there and the old database is untouched.

**On the Pi:** run the command

```bash
dartscorator-update              # add --no-backup to skip the database backup
```

(it is the same as `bash ~/dartscorator/scripts/pi/update-pi.sh`). Both ways back up the database to `~/dartscorator-backups/`, run `git pull`, rebuild and restart the containers and refresh the kiosk. The database, sounds and display settings are kept.

How the button works: the web container has no access to GitHub or to the Pi itself. The page writes a request file into the shared folder `/var/lib/dartscorator/update`; the systemd path unit `dartscorator-update.path` notices it and runs `scripts/pi/update-service.sh` as root, which does the `git fetch` / update with the Pi's GitHub deploy key and writes `status.txt` and `update.log` back into the folder. Check it with `systemctl status dartscorator-update.path`, `cat /var/lib/dartscorator/update/status.txt`.

A Pi installed before the update button existed needs the one-time step `cd ~/dartscorator && git pull && bash scripts/pi/update-pi.sh`; after that the command and the button are there.

## Quick reference

Run in `~/dartscorator` (the `.env` sets `COMPOSE_FILE`, so plain `docker compose` works):

| Task | Command |
|------|---------|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f web` (also `db`, `keyserver`) |
| Stop / start | `docker compose stop` / `docker compose up -d` |
| Backup | `docker compose exec -T db sh -c 'mariadb-dump --single-transaction --routines --triggers -udart -p"$MARIADB_PASSWORD" darts' > backup.sql` |

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Pi resets or SSH drops during the install | Almost always the power supply (use the official 5V 2.5A one) or a bad SD card. The installer keeps running through a dropped SSH session and logs to `~/dartscorator-install.log`; after a reset just run it again, it continues where it stopped. The cause is in `journalctl -b -1` and `vcgencmd get_throttled` (`0x0` = fine) |
| Browser does not start / black screen | `journalctl -u dartscorator-kiosk -n 50`; check an HDMI screen was connected at boot; `sudo systemctl restart dartscorator-kiosk` |
| Pi 5 (or Pi 4): only a blinking cursor, `no screens found` in `/var/log/Xorg.0.log`, kiosk restarts every 10 seconds | Xorg picked the 3D chip (`/dev/dri/card0`, v3d) instead of the display (`card1`, vc4). The kiosk setup installs `/etc/X11/xorg.conf.d/99-dartscorator-vc4.conf` to prevent this; if it is missing, run `bash scripts/pi/setup-kiosk.sh` (or `dartscorator-update`) |
| `invalid option name: set: pipefail` or `\r: command not found` | The script has Windows line endings. Copy it again from a fresh checkout, or fix it on the Pi: `sed -i 's/\r$//' bootstrap-pi.sh` |
| `uname -m` prints `armv7l` | 32-bit OS: re-flash the 64-bit image (MariaDB has no 32-bit image) |
| `Permission denied (publickey)` while cloning | The deploy key is not added to the right repository, or *Deploy keys* was added to another repo. Re-run the script; it shows the key again |
| `Repository not found` with `--https` | Token does not cover this repository or lacks *Contents: Read* |
| `docker: permission denied` | Log out and in again (docker group), or prefix with `sudo` |
| Port 80 busy | Old Apache still running: `sudo systemctl disable --now apache2`, or set `WEB_PORT` in `.env` |
| Browser tab shows "Aw, Snap!" and has to be reloaded | The tab ran out of memory (1 GB RAM is shared with the database and web server) or the Pi is under-powered. Run `dartscorator-diagnose`: it lists memory/swap, out-of-memory kills, under-voltage, browser crashes and container memory. Updating checks the swap against the RAM of the board and starts Chromium in a low-memory mode only on boards with less than 2 GB. Close the extra display tab when it is not needed. |
| Build killed / Pi freezes | Out of memory: check `free -m`, make sure swap is 1 GB (`bash scripts/pi/setup-swap.sh`), close other programs |
| `<hostname>.local` not found | Use the IP address (`hostname -I` on the Pi, or the router's device list). On the Pi check `systemctl status avahi-daemon` and run `bash scripts/pi/set-hostname.sh --keep`; on a Windows PC install Bonjour |
| `.local` opens the wrong Pi / name ends in `-2` | Two devices share a hostname: rename the new one with `bash scripts/pi/set-hostname.sh --name <unique-name>` |

### Chrome blocks a same-host request by address space

A `.local` hostname can resolve to both a globally scoped IPv6 address and a private LAN address. If Chrome loads the page over the global address and uses the local address for a later request, Chrome can block that request under its Local Network Access rules. Open the app using the Pi’s private IPv4 address to keep the page and its requests in the same address space. [Chrome Local Network Access guidance](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)

On an IPv4 LAN, keep using the hostname by opting into IPv4-only Avahi discovery on the server. This applies to the host’s mDNS announcements and leaves normal IPv6 networking available. The script saves the original Avahi configuration in `/etc/avahi/avahi-daemon.conf.dartscorator-backup`.

```bash
bash scripts/pi/set-hostname.sh --keep --ipv4-mdns
```

More in [raspberry-pi-docker.md](./raspberry-pi-docker.md#troubleshooting).
