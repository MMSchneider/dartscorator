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

### Tests

```powershell
docker compose exec -T web php tests/php/run.php
```

The PHP tests use their own database (`darts_test`) and leave the normal data alone. A running game is also stored on the server (`active_games`), so it can be resumed on another device; a finished game is recorded by one atomic, repeatable call (`php/finishGame.php`). Work on tournaments is described in [docs/tournament.md](docs/tournament.md), the current state in [docs/progress.md](docs/progress.md).

## Tournaments

The start page has a tab **Tournament**: single elimination, double elimination, round robin, groups + knock-out and Swiss system, up to four boards,
admin PIN, guests, seeding (random / by average / manual) and match settings per round. Every board is played on its own scoring device
(`board.html` -> `game.html?t=..&m=..&board=..`) with its own keypad (QR code or board chooser) and display (`display.html?t=..` for all boards,
`&board=n` for one). Tournament games count for the statistics of the players; the tournament page shows statistics, a hall of fame and can e-mail the result.
The tables are created on first use (the `data` folder must be writable: it also holds the secret for the admin tokens). Design: [docs/tournament.md](docs/tournament.md),
state and checklist: [docs/progress.md](docs/progress.md).
## Run on a Raspberry Pi (Docker)

The whole app (web, database, keypad bridge) can run as containers on a Raspberry Pi 3/4/5. See [docs/raspberry-pi-docker.md](docs/raspberry-pi-docker.md) for the step-by-step installation.

## Beamer display

`display.html` is a read-only live scoreboard for a beamer or TV (also works on a Fire TV Stick): big animated player cards, overlays for 180 / 140 / bust / leg, set and game won, a winner screen with confetti and a scrolling stats ticker. Open `http://<address of the app>/display.html` on that device; the address is also shown on the settings page. The game page (`game.html`) publishes its state to `php/live_state.php` after every change and the display follows it (long polling, no input needed). Between games it shows a waiting screen. On a Fire TV Stick use the Silk browser or "Fully Kiosk Browser" in full screen.

## Sounds

Event sounds (bust, leg/set/game won, 180, 140, 100+, Klassiker, Big Fish, Champagne, Shanghai) are wav files in `audio/events/<event>/`. Choose, upload and delete them on the settings page (`settings.html`, tab "Sounds"); the selection is stored in `data/sound_settings.json`. An event without a selected file is silent. The same page has an "Audio output" setting: device speaker, browser, both, or automatic (device speaker with the browser as fallback when the device has no sound card). Score announcements (`audio/en/en-<n>.wav`) are separate and use the same output; whether and in which voice they are spoken (Off / Recorded / AI voice, language) is set in the "Score announcements" panel of the same tab. The "Volume" slider (0-100%) is applied to the sound itself: SoX `vol` on the device speaker (`php/audio/announceScoreWAV.php`) and `Audio.volume` in the browser, with the same curve. The separate "Device mixer" slider controls the Pi's ALSA playback level (`amixer`) and is shown when the sound card provides a playback volume control. "Also play on the display" makes every open `display.html` (for example on the Fire TV) play the sounds and announcements itself: the game publishes the file as a live event (`type: "sound"`) and the display plays it from the server. Volume, output and display setting are stored in `data/sound_settings.json`. `python scripts/generate-sounds.py` regenerates the synthesized default sounds (180, 140, leg won).

## Database backup

Settings → Advanced can create and download a full SQL backup and restore one later. Backups are kept in the persistent
`data/database_backups` folder and cannot be downloaded directly through Apache. The production stack creates a backup
at startup and checks hourly, keeping one automatic backup per local calendar day and rotating the newest eight. The newest
20 manual and safety backups are retained as a separate group. Every listed backup can be downloaded or restored directly. A restore
accepts full Dart Scorator, MariaDB or MySQL dumps up to 64 MB, creates a safety backup first and automatically rolls back
to it if the import fails. The generated dumps contain the complete schema and data, so they can also initialize the empty
database of a new installation through the same UI or `dartscorator-import-db`.

## Deploy to the Pi (classic install)

Use the VS Code tasks "Deploy to Pi (dry run)" and "Deploy to Pi" (`scripts/deploy.ps1`). A backup of the live code is saved to `~/backups` on the Pi first.

If the sound on the Pi sometimes stops until the next reboot, install the audio watchdog: [docs/pi-audio-watchdog.md](docs/pi-audio-watchdog.md).
