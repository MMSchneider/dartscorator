# Dart Scorator on a Raspberry Pi with Docker

> For the normal installer and in-app updates, start with [Install on Raspberry Pi](install.md). This page covers manual builds and copying Pi images. For the Compose bundle downloaded from GitHub Releases, use the [Docker installation guide](docker-install.md).

This guide installs the whole app on a Raspberry Pi as containers:

| Container | What it does |
|-----------|--------------|
| `web` | App, commentary worker and access to the Pi audio device |
| `db` | MariaDB with the empty database schema created on first start |
| `keyserver` | Dartkeypad bridge and diagnostics: serial port to WebSocket on port 8080 |
| `vision` | Experimental camera setup, calibration and scoring test |
| `tts-init` | Prepares the local Piper and Kokoro engines and voices |
| `backup` | Scheduled app backups |

The Pi does **not** need the project folder, PHP, Apache, MariaDB or Node. It only needs Docker, a `docker-compose.yml` and a `.env` file.

Works on a Raspberry Pi 3, 4 and 5 running a **64-bit** OS. The Pi 3 has only 1 GB of RAM: it is enough, but tight, so run nothing else on it.

> `docker-compose.yml` in the project root is for development on the PC. The Pi uses `docker-compose.pi.yml`.

---

## Quick install (script)

The bootstrap script clones the repository and runs the installer. It sets up read-only GitHub access if the repository is private. After flashing the 64-bit OS and logging in over SSH, run the script to install Docker, generate database passwords, build and start the app. [Detailed Pi installer walkthrough](raspberry-pi-install.md)

```bash
bash bootstrap.sh      # copied from the repository root with scp
```

If the repository is already cloned on the Pi, `bash install.sh` does the same without the GitHub step.

The first build takes 10-20 minutes on a Pi 3. Use `--no-build` if you loaded prebuilt images from the PC (Option A below), and `--swap 0` to leave the swap size alone. The script can be re-run safely; an existing `.env` is kept. The manual steps follow if you prefer to do it yourself.

## 1. Prepare the Pi

1. Flash **Raspberry Pi OS Lite (64-bit)** with the Raspberry Pi Imager. In the Imager settings:
   - hostname: `dartscorator` (reachable as `dartscorator.local`; the keypad WebSocket falls back to the address of the web page)
   - enable SSH, set user and password, enter the WiFi (if used)
2. Boot the Pi and log in: `ssh <user>@dartscorator.local`
3. Check that the OS is 64-bit:
   ```bash
   uname -m        # must print: aarch64
   ```
   If it prints `armv7l` you have a 32-bit OS. MariaDB does not publish images for it. Re-flash with the 64-bit image.
4. If the old, classic install runs on this Pi, stop it first so the ports are free:
   ```bash
   sudo systemctl disable --now apache2 mariadb
   ```
5. Optional but recommended on a Pi 3: increase swap to 1 GB.
   ```bash
   sudo sed -i 's/^CONF_SWAPSIZE=.*/CONF_SWAPSIZE=1024/' /etc/dphys-swapfile
   sudo systemctl restart dphys-swapfile
   ```

## 2. Install Docker on the Pi

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Log out and in again, then check:

```bash
docker run --rm hello-world
docker compose version
```

Docker starts automatically on boot, and the containers use `restart: unless-stopped`, so the app comes back after a reboot or power loss.

## 3. Get the app onto the Pi

Choose **one** of the two ways.

### Option A: build on the PC, send to the Pi

The Pi 3 is slow at building. Your PC builds the ARM images (Docker Desktop includes the emulation needed) and sends them over SSH. Run in the project folder on the PC:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-pi-images.ps1 -PiHost <user>@dartscorator.local
```

This builds the Node web image and keypad bridge for `linux/arm64`, copies the Compose files and `.env.example` to `~/dartscorator` on the Pi, and loads the images there. Use `-Legacy` when you need to rebuild a retained MariaDB deployment.

Build and transfer Vision from the same revision so the Pi stack can start the camera service:

```powershell
docker buildx build --platform linux/arm64 -f vision/Dockerfile -t dartscorator-vision:pi --load .
docker save -o dartscorator-vision-pi.tar dartscorator-vision:pi
scp dartscorator-vision-pi.tar user@dartscorator.local:dartscorator/
ssh user@dartscorator.local "docker load -i ~/dartscorator/dartscorator-vision-pi.tar"
```

Use `-BuildOnly` to just build without touching a Pi.

> Use the address of the **new Docker Pi** for `-PiHost`, not the `dartscorator` ssh alias of the live system, unless you really want to use that one.

The working folder on the Pi is `~/dartscorator`.

### Option B: build on the Pi from the git repository

```bash
sudo apt install -y git
git clone <repository-url> ~/dartscorator
cd ~/dartscorator
bash scripts/init-db-env.sh .env .env.pi.example
printf '\nCOMPOSE_FILE=docker-compose.pi.yml:docker-compose.sqlite.yml\nDARTSCORATOR_SQLITE_MODE=fresh\n' >> .env
docker compose build web vision keyserver
```

`COMPOSE_FILE` makes every `docker compose` command use the Pi file, so the commands below work unchanged. On a Pi 3 the build takes 10-20 minutes.

## 4. Configure

On the Pi, in `~/dartscorator` (with Option B the `.env` already exists):

```bash
cd ~/dartscorator
cp -n .env.example .env
nano .env
```

Set at least:

- `COMPOSE_FILE`: use `docker-compose.yml:docker-compose.sqlite.yml` if you transferred the images from a PC. Use `docker-compose.pi.yml:docker-compose.sqlite.yml` from a source checkout.
- `DARTSCORATOR_SQLITE_MODE=fresh` for an empty installation. Use `imported` after installing a verified SQLite import.
- `DB_ROOT_PASSWORD` and `DB_PASSWORD`: keep these nonempty for the shared Compose configuration. The SQLite web service does not connect to MariaDB.
- `SMTP_*`, `SMTP_FROM_EMAIL`, `ADMIN_EMAIL`: optional defaults for the statistics e-mails. Easier: leave them empty and enter the mail server in the app under Settings → Mail (it overrides these values).
- `WEB_PORT`: browser port, normally `80`.
- `KEYSERVER_PORT`: hardware-keypad WebSocket port, normally `8080`.
- `VISION_PORT`: direct Vision diagnostics port, normally `8001`. The app reaches Vision through the web port.
- `SMTP_PORT`: outbound destination port on the configured mail server; it does not reserve a local host port.

Keep `.env` private: it holds passwords and is excluded from git.

## 5. Start

```bash
cd ~/dartscorator
docker compose up -d --wait web vision keyserver
docker compose ps
```

When `web` is healthy, open `http://dartscorator.local/` (or `http://<ip-of-the-pi>/`) in a browser.

The database starts **empty** (schema only). Add the players in the app, or import existing data (next step).

## 6. Import existing data (optional)

For the Node deployment, convert the old MariaDB data before switching the web service. Keep the existing installation active until you have a verified SQLite file. [Database migration guide](migration/database-migration-guide.md) · [SQLite cutover instructions](migration/sqlite-storage.md#opt-in-on-docker)

### Restore to a retained MariaDB deployment

Take a dump from the old system. On the old Pi (classic install):

```bash
mysqldump --single-transaction --routines --triggers -udart -p darts > darts-dump.sql
```

or on the PC with `scripts/pull-db.ps1`, which creates `sql/darts-dump.sql`.

Copy `darts-dump.sql` to the new Pi (`scp`), then import it with the helper. The dump replaces the data, so do this on a fresh install, not on a database with data you want to keep:

```bash
dartscorator-import-db ~/darts-dump.sql
```

It needs no password (it is read from the database container), makes a safety backup of the current database in `~/dartscorator-backups/before-import-<date>.sql`, converts dumps that Windows PowerShell wrote as UTF-16, also accepts data-only dumps (`--no-create-info`; the tables are emptied first) and prints the number of players and games afterwards. Without the helper, the plain command is:

```bash
cd ~/dartscorator
docker compose exec -T db sh -c 'mariadb -udart -p"$MARIADB_PASSWORD" darts' < darts-dump.sql
```

Do not run `mariadb -u dart -p` with a typed password: the password is the random one in `~/dartscorator/.env` (`DB_PASSWORD`), and `docker exec -it` cannot read a file from your shell.

Check: `http://dartscorator.local/php/load_players.php` shows the players as JSON.

## 7. Connect the Dartkeypad (optional)

The installer always starts the `keyserver` bridge. It remains available when no keypad is attached, so a keypad can be added later without editing `.env` or restarting Docker.

1. Plug the keypad into USB.
2. Open **Settings → Keypad**.
3. Select the stable `/host/dev/serial/by-id/...` entry when available, then press **Add USB keypad**.
4. Press buttons on the keypad and check that they appear in the key test.

The choice is stored in the persistent application-data volume and survives container rebuilds and restarts. For command-line maintenance, `bash scripts/pi/setup-keypad.sh` starts/rebuilds the bridge and `--device /dev/serial/by-id/usb-XXXX` preselects a port.

The browser connects to `ws://localhost:8080` (when the browser runs on the Pi itself) and otherwise to `ws://<address of the page>:8080` (for example `ws://dartscorator.local:8080`), see `js/GameData.js`. Port 8080 is published by the container, so no other setup is needed.

If the keypad is unplugged, the bridge keeps running and reconnects to the selected port when it returns. Settings shows the USB and serial connection state separately.

## Daily use

All commands run in `~/dartscorator` on the Pi.

| Task | Command |
|------|---------|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f web` (also `db`, `keyserver`) |
| Stop | `docker compose stop` |
| Start | `docker compose up -d` |
| Restart one service | `docker compose restart web` |
| App log file | `docker compose exec web tail -f /var/www/html/logs/log.txt` |

## Update to a new version

Option A: download an app backup, then repeat [the build and transfer](#option-a-build-on-the-pc-send-to-the-pi) for all four images. On the Pi, apply the updated Compose file while keeping its existing `.env`:

```bash
cd ~/dartscorator
docker compose up -d --no-build
```

Option B: for a manual installation that tracks a branch, run `git pull --ff-only`, then `docker compose --parallel 1 build` and `docker compose up -d --no-build`. For an installation made with the bootstrap script, use [the in-app update flow](install.md#install-an-update).

The database lives in a Docker volume and is kept.
Uploaded event sounds also live in a Docker volume and are kept. When the web container starts,
new sounds shipped with an update are added to that volume; existing and uploaded files are not replaced.

The web container receives `/dev/snd` and joins the `audio` group, so device-speaker playback and the
ALSA mixer slider under Settings → Sounds work inside Docker. The Pi must have an ALSA sound device;
check it on the host with `aplay -l` and `amixer scontrols`.
Both volume sliders save their values in the persistent app-data volume. The selected ALSA mixer level is
restored when the web container starts, including after a Pi reboot.

The Pi web container proxies Vision requests at `/vision-api/`, so Settings and Vision use the same browser
origin even when `.local` resolves to an IPv6 address. The direct Vision port remains available for diagnostics.
The `dartscorator-vision-watchdog.timer` checks the container 90 seconds after boot and every minute afterward.
It starts a missing or stopped container and restarts one marked unhealthy by Docker. Inspect recovery attempts
with `journalctl -u dartscorator-vision-watchdog.service`.

## Backup and restore

The browser UI under Settings → Advanced can create, download and restore app ZIP backups with the database, saved settings and custom WAV files. It also accepts older SQL backups. It keeps the newest 20 manual and
safety backups in the persistent app-data volume. A small backup container runs at system startup and checks hourly. It creates no more
than one automatic backup per local calendar day and rotates the newest eight. Automatic backups are dated and can be
downloaded or restored directly from the browser. Every restore creates a safety backup first and attempts an automatic
rollback if the selected or uploaded dump cannot be imported. Generated backups contain both schema and data and can be
imported into the empty database of a new installation.

Backup (do this regularly and before updates):

```bash
cd ~/dartscorator
docker compose exec -T db sh -c 'mariadb-dump --single-transaction --routines --triggers -udart -p"$MARIADB_PASSWORD" darts' > backup-$(date +%F).sql
```

Restore into the running database (replaces the tables):

```bash
docker compose exec -T db sh -c 'mariadb -udart -p"$MARIADB_PASSWORD" darts' < backup-2026-01-01.sql
```

Start over with an empty database (**deletes all data**): `docker compose down -v`, then `docker compose up -d`.

## Troubleshooting

| Problem | Check |
|---------|-------|
| `no matching manifest for linux/arm/v7` | 32-bit OS, install the 64-bit one (step 1) |
| `port is already allocated` / port 80 busy | The old Apache is still running: `sudo systemctl disable --now apache2`, or set `WEB_PORT` |
| `Set DB_PASSWORD in .env` | `.env` is missing or not in the same folder as `docker-compose.yml` |
| Page loads, but no players / errors | `docker compose logs db web`; wait until `db` is healthy; check the DB passwords in `.env` match the ones used when the database was first created |
| `keyserver` does not start | `docker compose logs keyserver`; rebuild it with `docker compose up -d --build keyserver` |
| Keypad connected, but nothing in the browser | Open Settings → Keypad, refresh the device list, select the port and use the key test; also check `docker compose logs -f keyserver` |
| Pi gets slow or containers are killed | Out of memory: increase swap (step 1.5), close other programs, check with `free -m` and `docker stats` |
| Mail is not sent | Use **Settings → Mail → Send test e-mail** to check the connection, encryption and credentials. Saved values override `SMTP_*` in `.env`. |

Changing values in `.env` needs `docker compose up -d` to take effect.
