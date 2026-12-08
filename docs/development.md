# Development and documentation maintenance

This page is for people changing the code. For a new darts setup, use [Install from scratch](install.md). For everyday use, read [How to play](playing.md).

## Local Docker setup

Install and start Docker Desktop, then open a terminal in the project folder. The development stack expects `sql/darts-dump.sql` as its first-start database seed. That file is deliberately not tracked because it can contain personal data.

For a fresh demo database, copy the empty schema **only if the dump file does not already exist**:

```sh
# macOS / Linux
[ -e sql/darts-dump.sql ] || cp sql/schema.sql sql/darts-dump.sql
```

```powershell
# Windows PowerShell
if (!(Test-Path sql/darts-dump.sql)) { Copy-Item sql/schema.sql sql/darts-dump.sql }
```

On a fresh development install, generate the database passwords once. Run this in Bash on Linux or macOS, or in Git Bash on Windows:

```sh
bash scripts/init-db-env.sh
```

For an existing development database, put its current `DB_PASSWORD` and `DB_ROOT_PASSWORD` in `.env` before starting Compose. MariaDB only uses those variables to set passwords when it initializes an empty volume.

Then start:

```sh
docker compose --parallel 1 build
docker compose up -d --no-build
```

- App: `http://localhost` (or the port selected with `WEB_PORT`).
- Development mail catcher: `http://localhost:8025`.
- Local MariaDB: `127.0.0.1:3306`, database `darts`, user `dart`. Both passwords are in `.env`.

The project folder is mounted into the web container, so browser and PHP edits appear without rebuilding. `docker/config.php` and `docker/config_smtp.php` supply the legacy PHP configuration. The Compose environment supplies the same local Mailpit defaults to Node. Rebuild the web image after changing the Dockerfile or TypeScript code.

The seed runs only when the database volume is empty. Replacing a seed file does not replace an existing database. For an intentional data transfer, prefer the application's database backup/restore workflow; do not delete your database volume merely to refresh the code.

The default desktop stack does not include scheduled backups. Direct Pi speaker output and USB keypad passthrough are not available through ordinary Docker Desktop on Windows/macOS. Phone keypads work without the hardware bridge. The production Pi Compose file includes the backup service and optional hardware bridge.

## Tests

```sh
docker compose exec -T db printenv MARIADB_ROOT_PASSWORD | docker compose exec -T web php tests/php/run.php
node tests/js/finishes_test.js
node tests/js/cricket_test.js
node tests/js/connect_four_test.js
node tests/js/commentary_test.js
node tests/js/commentary_worker_test.js
node tests/js/audio_queue_test.js
node tests/js/vision_text_test.js
```

The PHP suite uses its own `darts_test` database. See the test runner and local database permissions if it cannot create that database.

For browser, HTTP and storage regression tests, use the isolated migration harness. It creates and removes its own Docker project and synthetic database. [Run the regression baseline](migration/MIGRATION_STATUS.md#run-the-phase-2-suite)

For real-time browser changes, run the focused Node/SQLite checks together on one disposable app container.

```sh
python tests/regression/realtime.py
```

Pass `--image IMAGE` to reuse a locally built SQLite web image. The suite covers home shortcuts, phone keypads, live displays, recovery from a dropped score publication, checkpoint recovery and tournament handoff. For the live-read faults, it advances the browser clock after the server responds so those checks can exercise a stalled reply without waiting through each deadline. Run the broader import and cutover checks when changing storage or deployment.

For concurrency testing, run the load scenarios against one disposable stack. The suite provisions separate Chromium contexts and runs up to four boards per tournament. It records the elapsed time from the first input in a visit batch through the aggregate live displays and the last confirmed checkpoint. Each session creates a SQLite backup while the boards are active.

```powershell
python tests/regression/realtime.py --board-load-only --boards 1 4 8 16 32 --visits 6
python tests/regression/realtime.py --board-load-only --boards 4 --visits 40
```

## TypeScript service

The core service runs on Node.js 24.22.3 LTS. Use the version in `.nvmrc` when running the compiler and tests locally.

```sh
npm ci
npm test
npm start
```

`npm test` compiles the service and runs its HTTP, domain and SQLite tests. The standalone service binds to `127.0.0.1:3000` by default. Set `DARTSCORATOR_CORE_HOST` and `DARTSCORATOR_CORE_PORT` to change the listener. It exposes these metadata and checkout paths.

| Path | Contract |
|---|---|
| `/api/health` | Liveness for the core HTTP service after the SQLite database opens and migrates. |
| `/php/version.php` | JSON version from the root `VERSION` file, with `unknown` for an invalid or unavailable file. |
| `/php/runtime_config.php` | JavaScript assignment with the public keypad and Vision ports, proxy paths, and desktop platform. Uses the same environment variables as the PHP configuration script. |
| `/api/x01/checkout?score=161&darts=3&rule=Double` | Checkout suggestions and whether the score can be finished in one dart. The score is an integer from 0 to 701, darts defaults to 3, and the rule defaults to `Straight`. The available rules are `Straight`, `Double`, and `Bulls`. |

The transitional web image bundles the core and uses Apache as the public origin. The SQLite web image serves the app directly from Node. The browser uses its existing URLs for version, runtime configuration, host information, update controls, desktop autostart, display settings, slide settings and live display state. The development overlay can run the metadata and checkout routes in a separate Node container for compatibility testing. [Phase 6 route status](migration/MIGRATION_STATUS.md#phase-6-route-status)

The development, Pi, desktop and packaged Docker web services run a Node readiness probe against the public origin. It checks `/api/health` and reads the active installation's game settings. The commentary worker uses the compiled Node speech adapter for optional Piper and Kokoro voices and keeps the existing audio cache.

```sh
docker compose -f docker-compose.yml -f docker-compose.node.yml up -d --build web
python tests/regression/run.py --node-preview
python tests/regression/run.py --node-web
```

Both Python tests use disposable Compose projects. The standalone preview checks metadata parity and SQLite storage. The bundled web check exercises the migrated HTTP paths and switches on SQLite settings, roster, checkpoints and result recording in its fixture after the legacy gameplay run. Use the base Compose file and recreate `web` to switch back to the bundled Node service from the separate container.

The standalone service creates `dartscorator.db` in the runtime user's home directory under `.dartscorator`. Set `DARTSCORATOR_DB_PATH` to use another local file. The bundled service stores the file in the `core-data` volume and the separate preview uses `node-data`. Use `npm run db -- check` on a standalone build. In the bundled web image run `runuser -u www-data -- node /opt/dartscorator/core/dist/core/src/database/cli.js check`. [SQLite storage, backup and restore](migration/sqlite-storage.md)

To exercise the one-time database migration CLI against the browser fixtures, pass `--mariadb-import` to `tests/regression/run.py`. The harness uses a disposable MariaDB instance, builds the separate importer image, and checks the live and restored backup layouts. [Database migration guide](migration/database-migration-guide.md)

The release workflow rehearses the upgrade using both manifests from the generated Docker release ZIP. With the ZIP's three image tags and the importer built locally, run:

```sh
python tests/regression/release_cutover.py /path/to/dartscorator-docker-VERSION.zip --importer-image dartscorator-mariadb-import
```

The fixture scores a game before and after the import on one loopback port. It checks converted backups, restart, the phone-keypad relay and rollback through the transitional listener. It uses disposable volumes and skips optional voice model downloads.

## Dynamic commentary

Enable it in **Settings → Dynamic Commentary**. The Voice tab uses the Piper and Kokoro installations shared with the caller and player names. Choose a language and voice and generate a preview. The Cache tab can prepare phrases for that voice ahead of a game. Comments are off by default, and names, negative remarks, idle remarks and background preparation are independently opt-in. Normal game setup can override commentary settings for one match.

Apache routes `/commentary-api/` to the Node worker in the web container. The worker starts alongside Apache and calls the existing PHP TTS provider adapter from a CLI-only entry point. The browser collects game events from the accepted scorer input, then applies timing and relevance checks before it shares audio through the existing display feed. Commentary yields to score calls and event sounds. A scorer can continue when the worker or a local voice is unavailable.

The initial library uses the 83 rules in the repository root, with German phrases supplied in `commentary/german.json`. X01 and Cricket provide visit metrics. Cross Four and Around the Clock provide turn and match events for general commentary. The Library marks `missed_match_darts`, `missed_three_doubles` and `double_trouble` as unavailable because a scored dart does not record its intended target. Undo discards pending commentary, so the `undo` announcement is disabled.

Settings and edited rules live in `data/commentary_settings.json` and are included in application backups. Generated WAVs live in `data/commentary/` on the existing persistent app-data volume. The WAVs can be rebuilt from the library and installed voices. Clear them in the Cache tab when removing generated speech that contains names. The Debug tab can simulate a delay, a provider failure or a change in match context without altering scores or player statistics.

## Documentation map

| File | Purpose |
| --- | --- |
| `README.md` | GitHub introduction, features and screenshots. |
| `docs/playing.md` | Player and organiser instructions; source for in-app Help. |
| `help.html` | Generated, self-contained Help page linked from the app. |
| `docs/install.md` | Beginner installation and maintenance route. |
| `docs/raspberry-pi-install.md`, `docs/raspberry-pi-docker.md` | Detailed technical references. |
| `ux.md` | Observed interaction findings, open improvements and future user sessions. |
| `docs/images/` | Actual application screenshots and capture notes. |

## Update the in-app Help

Edit `docs/playing.md`, then regenerate `help.html`. The generator uses Python and the pinned dependency in `scripts/docs-requirements.txt`:

```sh
python3 -m venv .venv-docs
.venv-docs/bin/pip install -r scripts/docs-requirements.txt
.venv-docs/bin/python scripts/build-help.py
```

On Windows use `py -m venv .venv-docs`, then `.venv-docs\Scripts\pip` and `.venv-docs\Scripts\python` for the last two commands.

Commit both the Markdown source and generated HTML. The installed app reads the HTML directly: it needs no Markdown renderer, documentation build tool, CDN or internet connection to show Help and its images. The normal production image copies the page, stylesheet and screenshots, so installation/update builds include them. The documentation generator itself does not need to be shipped in the image.

Use `scripts/build-help.py --check` to check that the committed HTML matches its source. Check every new relative link, image and heading anchor. Keep user-facing Help separate from implementation/design documents such as `docs/tournament.md`.

## Screenshots

Use a separate installation and fictional names with blank e-mail addresses. Start real games and use real application actions; do not draw replacement screens or rewrite the DOM for a screenshot. Capture desktop scoring, phone input, the audience display and the relevant tournament steps. Record the viewport, app revision and scenario in [the screenshot notes](images/README.md).

The documentation capture used Playwright with an existing Chrome installation. Neither Playwright nor Chrome is a runtime requirement for Dart Scorator. Keep temporary browser profiles and sample databases outside the repository and away from the live Pi.

For a Help change, check a wide screen and a narrow phone screen, keyboard navigation, section links, image loading and the Help link from a running game. Opening Help must not replace or submit the running game.

## Other maintenance

The classic, non-Docker Pi deployment script is `scripts/deploy.ps1`. It is separate from `dartscorator-update`; use the method appropriate to the target installation. The tournament design notes are in [tournament.md](tournament.md), and implementation progress is recorded in [progress.md](progress.md).
