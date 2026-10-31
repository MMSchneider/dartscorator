# Dart Scorator

## Run locally (Docker)

Requires Docker Desktop.

```powershell
docker compose up -d --build
```

- App: http://localhost (set `WEB_PORT` to use another port, e.g. `$env:WEB_PORT=8081`)
- Mail catcher (all outgoing mail ends up here): http://localhost:8025
- MariaDB: `127.0.0.1:3306`, database `darts`, user `dart`, password `dart` (root password `root`)

The project folder is mounted into the container, so edits are live. `php/config.php` and `php/config_smtp.php` are replaced inside the container by `docker/config.php` and `docker/config_smtp.php`.

The database is seeded from `sql/darts-dump.sql` on the first start only. To reload it from the Pi:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/pull-db.ps1
docker compose down -v
docker compose up -d
```

Not available locally: the Raspberry Pi hardware key server (`RP5/server/keyserver.js`, port 8080), the camera stream and audio playback. On a Linux host the key server can be started as a container with `docker compose --profile keypad up -d`.

## Run on a Raspberry Pi (Docker)

The whole app (web, database, keypad bridge) can run as containers on a Raspberry Pi 3/4/5. See [docs/raspberry-pi-docker.md](docs/raspberry-pi-docker.md) for the step-by-step installation.

## Deploy to the Pi (classic install)

Use the VS Code tasks "Deploy to Pi (dry run)" and "Deploy to Pi" (`scripts/deploy.ps1`). A backup of the live code is saved to `~/backups` on the Pi first.

If the sound on the Pi sometimes stops until the next reboot, install the audio watchdog: [docs/pi-audio-watchdog.md](docs/pi-audio-watchdog.md).
