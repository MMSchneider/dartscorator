# Dart Scorator on a Raspberry Pi with Docker

> New to the app? Start with the plain-language [installation guide](install.md). This page is the detailed technical reference. For game rules, see [How to play](playing.md).

This guide installs the whole app on a Raspberry Pi as containers:

| Container | What it does |
|-----------|--------------|
| `web` | Apache + PHP with the app code, config and access to the Pi audio device |
| `db` | MariaDB with the empty database schema created on first start |
| `keyserver` | Dartkeypad bridge: serial port to WebSocket on port 8080 (optional, needs a keypad) |

The Pi does **not** need the project folder, PHP, Apache, MariaDB or Node. It only needs Docker, a `docker-compose.yml` and a `.env` file.

Works on a Raspberry Pi 3, 4 and 5 running a **64-bit** OS. The Pi 3 has only 1 GB of RAM: it is enough, but tight, so run nothing else on it.

> `docker-compose.yml` in the project root is for development on the PC. The Pi uses `docker-compose.pi.yml`.

---

## Quick install (script)

The repository is private, so use the bootstrap script, which sets up read-only GitHub access, clones the repository and runs the installer. The full walkthrough from a blank SD card is in [raspberry-pi-install.md](./raspberry-pi-install.md). In short, after flashing the 64-bit OS and logging in over SSH (step 1.1-1.2), this installs everything (Docker, `.env` with random DB passwords, swap, build, start):

```bash
bash bootstrap-pi.sh      # copied from scripts/pi/ with scp
```

If the repository is already cloned on the Pi, `bash scripts/pi/install-pi.sh` does the same without the GitHub step.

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

### Option A (recommended): build on the PC, send to the Pi

The Pi 3 is slow at building. Your PC builds the ARM images (Docker Desktop includes the emulation needed) and sends them over SSH. Run in the project folder on the PC:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-pi-images.ps1 -PiHost <user>@dartscorator.local
```

This builds the three images for `linux/arm64`, copies `docker-compose.pi.yml` to `~/dartscorator/docker-compose.yml` and `.env.pi.example` to `~/dartscorator/.env.example` on the Pi, and loads the images there. The first run takes several minutes; later runs are faster.

Use `-BuildOnly` to just build without touching a Pi.

> Use the address of the **new Docker Pi** for `-PiHost`, not the `dartscorator` ssh alias of the live system, unless you really want to use that one.

The working folder on the Pi is `~/dartscorator`.

### Option B: build on the Pi from the git repository

```bash
sudo apt install -y git
git clone <repository-url> ~/dartscorator
cd ~/dartscorator
cp .env.pi.example .env
echo "COMPOSE_FILE=docker-compose.pi.yml" >> .env
docker compose build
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

- `DB_ROOT_PASSWORD` and `DB_PASSWORD`: choose your own passwords. They are only used when the database is created for the first time; changing them later does not change an existing database.
- `SMTP_*`, `SMTP_FROM_EMAIL`, `ADMIN_EMAIL`: optional defaults for the statistics e-mails. Easier: leave them empty and enter the mail server in the app under Settings → Mail (it overrides these values).
- `WEB_PORT`: leave at `80` unless the port is in use.

Keep `.env` private: it holds passwords and is excluded from git.

## 5. Start

```bash
cd ~/dartscorator
docker compose up -d
docker compose ps
```

Wait until `db` is `healthy` (about 30-60 s on a Pi 3 the first time). Then open `http://dartscorator.local/` (or `http://<ip-of-the-pi>/`) in a browser.

The database starts **empty** (schema only). Add the players in the app, or import existing data (next step).

## 6. Import existing data (optional)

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

Plug the keypad in via USB, then:

```bash
cd ~/dartscorator
bash scripts/pi/setup-keypad.sh
```

It finds the USB serial adapter, writes `COMPOSE_PROFILES=keypad` and `KEYPAD_DEVICE=/dev/serial/by-id/...` into `.env`, builds and starts the `keyserver` container and shows its log. The installer does this by itself when a keypad is already plugged in during the installation; a keypad connected later needs the command above (a new Pi never has the bridge enabled by default). `bash scripts/pi/setup-keypad.sh --off` disables it again.

By hand, the same steps:

1. Find the device:
   ```bash
   ls /dev/serial/by-id/
   ls /dev/ttyUSB* /dev/ttyACM*
   ```
   The `/dev/serial/by-id/...` path is stable when you replug the keypad, so prefer it.
2. In `.env` uncomment and set:
   ```
   COMPOSE_PROFILES=keypad
   KEYPAD_DEVICE=/dev/serial/by-id/usb-XXXX
   ```
3. Start it:
   ```bash
   docker compose up -d
   docker compose logs -f keyserver
   ```
   `Successfully connected to /dev/ttyUSB0` means the keypad is attached (inside the container it always appears as `/dev/ttyUSB0`). Keypresses are printed as `SERIAL: ...`.

The browser connects to `ws://localhost:8080` (when the browser runs on the Pi itself) and otherwise to `ws://<address of the page>:8080` (for example `ws://dartscorator.local:8080`), see `js/GameData.js`. Port 8080 is published by the container, so no other setup is needed.

If the keypad is unplugged while `COMPOSE_PROFILES=keypad` is set, the `keyserver` container fails to start (the device does not exist). Plug it in and run `docker compose up -d` again, or disable the profile.

Bluetooth: `enableBluetooth` is `false` in `RP5/server/keyserver.js`. If you turn it on, bind the device on the Pi itself (`sudo rfcomm bind /dev/rfcomm0 <MAC>`) and pass `/dev/rfcomm0` as `KEYPAD_DEVICE`.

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

Option A: re-run `scripts/build-pi-images.ps1 -PiHost <user>@dartscorator.local` on the PC, then on the Pi:

```bash
cd ~/dartscorator
docker compose up -d
docker image prune -f
```

Option B: on the Pi run `git pull`, then `docker compose up -d --build`.

The database lives in a Docker volume and is kept.
Uploaded event sounds also live in a Docker volume and are kept. When the web container starts,
new sounds shipped with an update are added to that volume; existing and uploaded files are not replaced.

The web container receives `/dev/snd` and joins the `audio` group, so device-speaker playback and the
ALSA mixer slider under Settings → Sounds work inside Docker. The Pi must have an ALSA sound device;
check it on the host with `aplay -l` and `amixer scontrols`.

## Backup and restore

The browser UI under Settings → Advanced can create, download and restore SQL backups. It keeps the newest 20 manual and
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
| `keyserver` does not start | Keypad not plugged in, or wrong `KEYPAD_DEVICE`; see step 7 |
| Keypad connected, but nothing in the browser | `docker compose logs -f keyserver`; open the browser console and look for the WebSocket URL it tries |
| Pi gets slow or containers are killed | Out of memory: increase swap (step 1.5), close other programs, check with `free -m` and `docker stats` |
| Mail is not sent | Settings → Mail → **Send test e-mail** shows the error of the mail server. Values saved there override `SMTP_*` in `.env`; check `docker compose logs web` |

Changing values in `.env` needs `docker compose up -d` to take effect.
