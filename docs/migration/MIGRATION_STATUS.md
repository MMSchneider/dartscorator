# Migration status

## Phase 6 in progress

The Docker web image bundles the TypeScript service and forwards migrated routes to it on loopback. The standalone service also provides SQLite settings, player directory, name audio, roster, checkpoints, update timestamps, result recording, game history, deletion, game reports, player statistics and report email for testing. A separate CLI imports existing source data through a checksummed snapshot. [Migration plan](migration-plan.md) · [Tracking matrix](migration-tracking-matrix.md) · [Database migration guide](database-migration-guide.md)

| Item | Status |
|---|---|
| Development branch | `feature/nodejs-sqlite-migration` |
| Legacy baseline | `dartscorator-migration-baseline-v2.0.1` at `bbdc3a761ba96e5154a634b69211f79e88e4b06d` |
| Architecture decisions | Pin Node 24.22.3 LTS and keep the preview opt-in and same-origin. Use built-in `node:sqlite` and fixed-point decimal statistics. Isolate the importer and its MariaDB connector from the runtime, and replay SQL dumps through a disposable source engine. |
| Completed | Phase 1 inventory, Phase 2 regression baseline, Phase 3 TypeScript core, Phase 4 SQLite storage and maintenance, Phase 5 legacy database import, and the Phase 7 frontend changes for migrated workflows. |
| Pending | Remaining Phase 6 route cutovers and Phases 8–23. Keep the MariaDB readers, writers and backups together in the installed app until the SQLite cutover can preserve the full workflow. |
| Known migration regressions | None observed. The existing defects below are explicitly checked on the PHP reference. |

### Phase 6 route status

| Scope | Paths |
|---|---|
| Node in the web image | `/php/version.php`, `/php/runtime_config.php`, `/php/host_info.php`, `/php/desktop_autostart.php`, `/php/display.php`, `/php/display_slides.php`, `/php/update.php`, `/php/live_state.php`, `/php/mail_settings.php`, `/api/health` and `/api/x01/checkout`. |
| SQLite through the standalone service and isolated regression fixture | `GET /php/players.php`, `/php/player_name_audio.php`, `/php/load_settings.php`, `/php/save_settings.php`, `/php/load_players.php`, `/php/selected_players.php`, `/php/save_selected_players.php`, `/php/reset_selected_players.php`, `/php/active_game.php`, `/php/check_updates.php`, `/php/finishGame.php`, `/php/gameHistory.php`, `/php/deleteGame.php`, `/php/gameReportData.php`, `/php/emailGameStats.php`, `/php/playerStatsData.php`, `/php/emailPlayerStats.php` and `/php/emailOverallStats.php`. |
| PHP in the current deployment | Database-backed scoring and deletion, profiles and name audio, tournaments, phone keypad relay and pairing, reports and mail, audio/output management, backups, power controls, and older direct URLs. Installed gameplay continues to use MariaDB while these workflows move. |

The packaged image omits the superseded PHP handlers for the bundled routes. The classic Pi copy-based deployment still reads its handlers from the checkout. The PHP backup code continues to read the same slide JSON and autostart setting, and the kiosk host continues to read the same in-place request files. The live display uses the original versioned snapshot filenames and channel parameters. Node serializes writes to each channel and publishes each snapshot atomically.

The Node implementations use `Cache-Control: no-store`. The small JSON and form settings routes cap request bodies at 64 KiB. Checkpoint and finish requests have a 2 MiB raw body limit. Checkpoints retain the encoded-state limit of 1,500,000 bytes. Roster replacement accepts an ordered JSON array and returns 400 for malformed entries before changing the roster. Invalid methods on roster save return 405. Game settings ties use the highest ID, and a failed replacement rolls back. Unexpected database failures return a generic error. The browser receives the same decimal strings and nullable fields for roster statistics. The result recorder normalizes browser ISO timestamps to UTC and writes history, per-game statistics and career statistics in one transaction. Repeating the same game ID returns the existing duplicate response.

The SQLite history handler serves the existing History page contract. Its game list includes X01, Cricket and Around the World. Its standings, totals and records use X01 results. The handler reads game and tournament summaries in one SQLite snapshot. Deletion reverses X01 career totals, including the legacy weighted-average fallback for incomplete histories. Deleting a tournament game removes the tournament, all associated results and its match checkpoints in the same transaction.

The SQLite game report serves the existing X01 comparison, Cricket and Around the World payloads. X01 reports include results through the selected game's end second and up to 20 qualifying trend points per player. Cricket reports estimate marks from the recorded average and dart count when target totals are unavailable. Installed deployments serve history, deletion, reports and mail through PHP so these routes share the MariaDB results used by scoring and tournament administration.

Game-report email in the preview uses the same SQLite results as the report page. It sends a plain-text and HTML message to the configured administrator and blind-copies eligible players. X01 messages embed a PNG trend chart rendered locally from the last 12 qualifying results. Transport errors return a generic message that omits SMTP responses and addresses.

The bundled Mail settings route and the preview sender share the SMTP settings reader and transport. Saved `data/mail_settings.json` fields override the `SMTP_*` and `ADMIN_EMAIL` defaults. The installed PHP report senders and ZIP backups continue to read this file. The Node route saves changes atomically with file mode `0600` on Linux. An empty password retains the previous password only for the same nonempty username. The browser receives a `password_set` flag. Testing sends a message with the form values and leaves the saved file untouched. SMTP test responses describe the failure category without including the provider response or credentials. The classic Pi checkout supplies the PHP endpoint.

The preview Player Statistics page uses X01 results for period-filtered standings, scoring, trends, opponents and recent games. It picks known players from the URL or the saved roster, then falls back to the three most active players when neither supplies IDs. Finished-tournament records keep their all-time scope. The core uses the Temporal polyfill already pinned by the importer to calculate period cutoffs and activity months in the application time zone. The picker compares names without case or accent distinctions and uses the player ID to order ties.

Player and overall statistics email in the SQLite preview share calendar cutoffs, X01 aggregates and SMTP transport. Overall mail defaults to the administrator and can blind-copy players who appear in the report. Player mail blind-copies selected players with valid addresses, including people with no results in the period. Both reports embed a Node-rendered trend PNG when qualifying data is present, with up to 15 games each for the six most active players. The existing overall email dialog is accessible from Add / Edit Players. Installed deployments read player statistics and send both reports through PHP while their results are still stored in MariaDB.

The preview player directory returns regular profile rows in ascending ID order. It retains the roster's decimal strings, nullable values and stored timestamps. Tournament guests remain available to tournament workflows and stay out of the directory. The preview route accepts GET and returns 405 with `Allow: GET` for other methods. Installed deployments serve the directory and profile writes from MariaDB through PHP.

The SQLite name-audio route selects the Piper or Kokoro catalog according to `data/sound_settings.json`. It returns saved voice labels and revisions for regular profiles. A WAV is available when the stored recording name exactly matches the current player name and the row has audio bytes. The browser checks availability with HEAD and streams the recording with GET.

The same route accepts the existing POST preview and save requests. It uses the installed local speech models and checks the generated mono PCM WAV before returning or saving it. Preview tokens bind to the browser session, trimmed name and voice. Tokens expire after 15 minutes. The bounded in-memory cache keeps up to four previews per session and clears on service restart. Saving synthesizes a fresh clip when a token cannot be reused. SQLite verifies the current name and recording revision inside the write transaction, after synthesis. Installed name-audio workflows and host speaker playback still use PHP and MariaDB.

### Service boundaries

- `src/server/` creates the Express application and owns error responses, structured logs and the listener lifecycle. The standalone listener uses loopback by default. The image can run without the PHP, MariaDB, Vision, speech and keypad services.
- `src/configuration/` validates listener settings and selects the public values used by the existing browser pages. `src/api/` validates checkout requests and exposes the configured metadata. `src/services/` reads the release version, with the legacy `unknown` fallback.
- `src/games/x01/` provides a typed pure checkout function shared through the existing browser rules in `js/finishes.js`. It can run independently of HTTP and storage. Checkout guidance is read-only. Move event validation and persistent state together when the scoring workflow migrates, with a single writer for each game. Use the existing tournament and keypad access contracts when migrating protected routes.
- The default development and production stacks use the loopback Node core for the bundled routes. The optional Compose overlay still exercises a separate metadata and checkout backend on the private network. [Development commands](../development.md#typescript-service) · [Comparison fixture](../../tests/regression/node_preview.py)

## Phase 7 frontend preservation

- The existing screens call the same-origin `/api/version`, `/api/host-info`, `/api/desktop-autostart`, `/api/display`, `/api/display-slides`, `/api/update` and `/api/live-state` routes. They use the same request and response contracts. On classic installs the client uses the compatibility URL after an HTML 404 for the API route. API errors and network failures leave the original response or error with the caller. A page-exit beacon uses the known route or the compatibility URL and sends once. Keep the synchronous runtime configuration script at its existing URL during the transition so the keypad, Vision and desktop settings are available at startup. [Browser API helper](../../js/appApi.js)
- Native JavaScript alerts and confirmations were replaced by styled in-page dialogs. Confirmations focus Cancel on entry, Escape dismisses them, and focus returns to the previous control. The dialogs use the existing translation system and render dynamic names as text. The game’s return-home confirmation stays in the scorer until approved, then uses the existing checkpoint and resume workflow. [Dialog helper](../../js/appMessages.js) · [Dialog styles](../../css/appMessages.css)
- Apache uses dedicated workers for live-state polling on both URLs so the backend has time to complete an unchanged 12-second poll. The version and channel fields, live scoreboard rendering, and tournament and keypad file/API contracts remain the same. [Apache proxy worker sharing](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html#workers)
- Scoring, profile editing, tournament administration, report generation and other PHP-dependent actions use their established compatibility routes while the related Phase 6 workflows migrate. The change is limited to transport and dialogs on the existing screens.

### Run the Phase 2 suite

Use Python 3.12 or newer, Git, and a local Docker Engine with Docker Compose 2.24.4 or newer. From the repository root, install the pinned Playwright dependency and Chromium, then run the suite.

```sh
python -m pip install -r tests/regression/requirements.txt
python -m playwright install chromium
python tests/regression/run.py
python tests/regression/run.py --with-tts
python tests/regression/run.py --node-preview
python tests/regression/run.py --node-preview --mariadb-import
python tests/regression/run.py --node-web --mariadb-import
```

By default the harness archives the tagged source and starts a fresh Compose project. The Docker web and test bridge ports are allocated on loopback. MariaDB, Vision and Mailpit stay on the private test network. Each run uses synthetic profiles, ZIP/SQL archives, role tokens and database credentials. The harness cleans up the project and fixture volumes when it exits. The legacy frontend still loads its configured CDN assets, so run with network access. The optional speech run also downloads local Piper and Kokoro models.

Use `--ref <local-git-revision>` to test a committed legacy layout. The `--node-preview` option builds the current TypeScript source over that reference and compares the metadata and SQLite schema. The `--node-web` option also overlays the current HTML, CSS and JavaScript for the migrated frontend and exercises those screens through the normal browser URLs. Treat generated identifiers, times and opaque tokens as dynamic and assert stable field values, types and relationships. [Harness](../../tests/regression/run.py) · [Scoring expectations](../../tests/regression/scoring.py) · [Integration expectations](../../tests/regression/integrations.py)

### Coverage

| Area | Regression scenarios |
|---|---|
| X01 | Completed 301, 501 and 701, single/double/triple, bull and double bull, manual Double In, straight and double checkout, bust and checkout suggestion, roster order, alternating starters, legs and sets, correction using undo/redo, restart and discard, throw history, cross-device resume and stale or missing checkpoint conflicts. Captured the actual finish request, duplicate reply, retry after a transient failure, report and career rows. |
| Other modes | Cricket Standard, Cut-Throat and No Score, closing and scoring, open/closed display events and marks versus hits. Connect Four completion and correction on a seeded grid. Around the World miss, correction and bull finish, with report and non-X01 career isolation checks. |
| Profiles and tournaments | Fresh defaults, historical settings upgrade, profile create/edit/delete, language persistence, tournament-only guests and locked roster members. Completed a two-board knockout with real scoring pages, PIN and board-token checks, progression, statistics, ranks and hall of fame. Existing PHP tests cover the other tournament formats and leases. |
| Integrations | Real LAN keypad and display paths, USB bridge status without a serial device, Vision simulation with camera capture and same-origin WebSocket, SMTP reports through Mailpit, and optional speech and commentary generation. The separate JS/Vision suites cover scoring rules, worker errors, audio queues, detector behavior and camera calibration algorithms. |
| Persistence | Sound upload, archived bytes, ZIP restore, SQL import failure and rollback, and automatic backup deduplication. No field from a user's local dumps is used. |

## Verification

Baseline verified on December 1, 2026 using Docker Desktop on Windows x64, with Linux containers and synthetic data. The reference uses PHP 8.2.36, MariaDB 10.11.19, Node 20.19.2 in the web image and Python 3.11.2 in the Vision image. Phase 2 reran the existing PHP, JavaScript, Vision, platform and update UI suites in addition to the browser and integration fixtures.

| Check | Result and coverage |
|---|---|
| Phase 7 current frontend | `--node-web --mariadb-import` passed with the current HTML, CSS and JavaScript. Checked API alias parity, a full unchanged live poll, mobile cancel and return-to-home, tablet resume and phone-keypad input, a kiosk-settings cancel and apply, and the scoring, tournament, display, Vision, sound, backup and import regressions. The phone and desktop page startup smoke found no uncaught script errors. |
| Phase 7 dialogs and API fallbacks | Playwright Chromium, Firefox and WebKit passed the small-screen, German, keyboard focus, Escape, HTML text safety and older-dialog fallback checks. The request fixture verified base-path handling, page-exit beacon URLs and fallback behavior. A separate disposable classic Apache stack exercised the fallback for version, host info and a live-state write. The update UI fixture verified that Cancel sends no install request. [Dialog and API fixture](../../tests/ui/app_messages_test.py) · [Update fixture](../../tests/ui/update_settings_test.py) |
| Phase 6 bundled web regression | `--node-web --mariadb-import` passed. Checked version and browser startup against PHP, exercised the host file endpoints without the PHP handlers and restored Node-written slide settings from a ZIP. Verified parallel live-state writes, long polling, the two-board tournament, same-origin Vision and keypad, the database importer, and SQLite settings, roster and two-device resume. Replayed the browser's X01 finish in the PHP reference and compared the persisted statistics field by field. |
| Phase 6 game history | The bundled web regression read a newly recorded SQLite result, compared the history, tournament summaries, standings, totals and records against PHP on imported data, and loaded `gameStats.html` through the Node route. The Windows and Linux core suites passed all 17 tests, including empty history, game ordering, average rounding and game-type filters. |
| Phase 6 game and tournament deletion | `--node-web --mariadb-import` passed. The existing History page deleted an individual game and a tournament through the SQLite route, and the resulting history and career totals matched the PHP reference. The suite also checked invalid requests and missing targets. All 19 core tests passed on Windows and Linux, including tournament rollback and checkpoint cleanup. The desktop, Pi and release Compose configurations validated. |
| Phase 6 game reports | `--node-web --mariadb-import` matched the full X01, Cricket and Around the World JSON payloads against PHP, including the latest report and missing or deleted game responses. The browser opened each mode's report from History and sent a report via the existing PHP handler to the local Mailpit fixture. All 21 core tests passed on Windows and Linux, including historical Cricket data and the X01 trend limit. The packaged Node core served the report route offline with a fresh database and after upgrading a populated SQLite schema v1 fixture. |
| Phase 6 game-report email | The Docker regression exercised automatic mail after recording a SQLite game and manual sends from the History and Report pages. It matched PHP subjects, plain text and SMTP recipients for X01, Cricket and Around the World and verified the inline PNG and HTML report sections. Saving SMTP settings through PHP changed the Node sender and removed duplicate recipients. The fixture covered missing requests and failed delivery. Additional Mailpit checks on the production image passed authenticated STARTTLS and implicit TLS, including rejection of bad credentials. All 21 Node tests passed on Windows and Linux. |
| Phase 6 Mail settings | The bundled route matched the PHP defaults and form validation. The existing Mail tab saved settings, sent a test through Mailpit without saving, and confirmed a reset. The PHP ZIP backup restored settings saved by Node. The production image passed fresh startup, upgrade and rollback on the same origin with the saved password retained, and returned a delayed SMTP test result through Apache. All 22 Node tests passed on Windows and Linux, including queued saves and Linux file permissions. |
| Phase 6 player statistics | The Docker regression matched the complete PHP payload for imported players across all three periods, including profiles, opponents, a Unicode name, tournament records and roster fallback. The browser opened the player page from a game report, changed periods, showed the empty state and sent a fixture email through the installed PHP mail handler. All 24 Node tests passed on Windows and Linux, including daylight-saving and leap-day boundaries. The production image served the preview route offline on fresh and upgraded SQLite databases. |
| Phase 6 statistics email | `--node-web --mariadb-import` passed. The browser sent player and overall reports to Mailpit. The fixtures matched PHP recipients, subjects, plain text, HTML tables and inline PNG attachments. They covered all period options, administrator-only delivery, idle players, saved-roster selection and a missing roster. All 25 Node tests passed on Windows and Linux, including chart limits and games on both sides of the period cutoffs. The production image served both preview routes offline on fresh and upgraded SQLite databases. Development, Pi, desktop and rendered release Compose configurations validated. |
| Phase 6 player directory | The Docker regression matched the entire imported directory against PHP, including ID order, guest filtering, a Unicode name, timestamps and nullable decimal fields. It checked the empty directory and rejected methods, then loaded the list in Add / Edit Players, tournament setup, commentary settings and the statistics email dialog. The production image served the preview directory offline on fresh and upgraded SQLite databases. All 25 Node tests passed on Windows and Linux. |
| Phase 6 player name-audio reads | `--node-web --mariadb-import` passed. The fixture matched PHP for the Piper and Kokoro catalogs, recording metadata, WAV bytes, headers and availability checks. It exercised unknown players, guests, missing recordings and a recording for a previous name. Edit Player showed the saved voice and a live X01 scoring visit requested the imported WAV in Chromium. The production image served the preview routes offline on fresh and upgraded SQLite databases. All 25 Node tests passed on Windows and Linux. |
| Phase 6 player name-audio previews and saves | The Docker regression passed with a fixture synthesizer and with the installed Piper and Kokoro models. The browser reused its preview bytes in the saved recording. The fixtures verified provider errors, another session's token, simultaneous saves and a rename during synthesis. All 26 Node tests passed on Windows and Linux, including expiry and the per-session limit. The production image saved audio offline on fresh and upgraded SQLite databases. |
| Phase 6 packaged lifecycle | Docker Desktop passed a fresh install, upgrade from the tagged PHP image and rollback on the same published port. Verified existing player rows, slide preferences and live-state versions through image replacement. The Windows installer's staged image build and the Pi and Windows Compose configuration checks passed. The AMD64 and emulated ARM64 release images started offline and served the Node health check through Apache. |
| Phase 6 core and worker | All 16 Node tests passed on native Windows and Linux x64 containers, including result rollback, deduplication, precise aggregates and Cricket career isolation. The standalone `--node-preview` browser and SQLite regression and the Node 24 commentary worker fixture also passed. |
| Phase 5 database import | The combined Compose browser and import suite passed with MariaDB 10.11.19. Tested the live 13-table fixture with a SELECT-only user, SQLite preview, SQL dump restore, intermediate replay and dry-run, and three-table and six-table historical layouts. Compared exact stats, leg and set values, history and tournament IDs, a Unicode name, WAV bytes, checkpoint throws and timestamps, and a bcrypt PIN verified through the PHP password verifier. A subsequent dump of the original fixture matched the first. [Import fixture](../../tests/regression/mariadb_import.py) |
| Phase 5 MySQL live smoke | A MySQL 8.4.13 server in a separate disposable Docker network used a SELECT-only account with the default authentication plugin. Imported a nine-table unbootstrapped source and checked the preserved player ID, Unicode name, exact stored average and database integrity. |
| Phase 5 import error tests | Four groups passed on native Windows x64 and Linux x64 containers. Covered known layout defaults, preserved identity and next ID, separate timestamp clocks, DST handling, duplicate keys, orphaned foreign keys, invalid JSON and PIN hash format, damaged or truncated exports, invalid encoding, unknown columns, and failure on an occupied destination. |
| Phase 4 Node suite | All 14 tests passed on native Windows x64 and Linux x64 containers using Node 24.22.3. Tested fresh storage, upgrade and rollback, concurrent reads and writes, exact statistics, Unicode and audio bytes, online backup including WAL data, and refusal of corrupt snapshots and occupied destinations. |
| Phase 4 Compose regression | The same-origin preview and the full PHP baseline suite passed. All 13 tables and 155 columns matched MariaDB. The two 301 report rows retained the game and player IDs, exact decimal statistics and throw counts through container replacement and CLI backup/restore. Apache returned 404 for the database filename. |
| Phase 4 SQLite timing | A synthetic fixture of 20,000 checkpoint rows exercised an unindexed scan, a contended write and online backup. The measurement supports running integrity checks and snapshots in a separate process. [Fixture results](sqlite-storage.md#durability-and-concurrency) |
| Phase 3 Node suite | Six tests passed on native Windows x64 and Linux x64 containers using Node 24.22.3. Verified listener settings, version fallback, compatibility response types, absence of private config fields, checkout validation and unregistered paths. The original checkout suite passed 2,327 checks on the pinned runtime. |
| Same-origin Node preview | Compared version and runtime configuration payloads and media types with the PHP reference. Verified browser startup, checkout success and failure, and the complete existing browser and integration regression run with the overlay active. |
| Standalone and legacy deployments | Verified offline startup, configured health port, non-root execution and graceful SIGTERM in the Node image. The unchanged PHP production image built successfully, and the default PHP browser regression suite passed. |
| Phase 2 regression harness | Base run and `--with-tts` passed. Verified all six game types, completed a two-board knockout, checked the Vision simulation and USB bridge status, received an SMTP report in Mailpit, and verified backup restore and rollback. The optional run generated Piper and Kokoro score WAVs, checked session-bound name preview and storage, and downloaded the generated WAV from a dynamic commentary job. |
| `tests/php/run.php` | 1,672 checks, 0 failures. Uses a disposable `darts_test` database. Covers result idempotency, rollback, timestamps, checkpoints, five tournament formats, PIN/leases/board pairing and tournament stats, display settings, older mode schema updates, per-mode persistence and game/tournament deletion. |
| `tests/js/*_test.js` | All 12 passed. Around the World, Cricket, Connect Four, finishes, commentary logic/worker, audio queue, live event player, home quick actions, bridge connection, recorded score availability and tournament setup. |
| `python -m unittest discover -s vision/tests` and `tests/vision_switch_test.py` | 83 tests and the independent switch test passed. Covers simulation, camera identity/streams, calibration/placement, AI logic, detection, quality and service diagnostics. |
| `tests/scripts/platform_detection_test.sh` | Passed under Bash 5.2 in a container. |
| `tests/ui/update_settings_test.py` | Passed using Playwright Chromium with a mocked host update endpoint. |
| `scripts/build-help.py --check` | Confirmed the generated Help matches `docs/playing.md`. |
| Docker HTTP and schema | Verified app version, fresh settings and update response, malformed settings rejection, protected paths, commentary revision, Vision health and the first same-origin Vision WebSocket status. Tournament list/bootstrap produced the expected empty list and 13 application tables. |
| Inventory consistency | Checked the local links and table layout of all eight documents. Cross-checked the 173 tracked PHP files, 44 listed PHP routes and all 155 live columns across the 13 tables. |
| Real browser scoring | Started 501 with two fixture players. T20 moved the first score from 501 to 441, undo restored 501, redo restored 441, and a single 20 through the LAN relay moved it to 421. A second browser context showed the player on the live display and the resume card. Stale checkpoint write returned 409, and an invalid keypad character returned 400. |
| Phase 1 backup smoke | Created and downloaded a fixture ZIP via PHP and checked the archive integrity and SQL/app/sound settings entries. Restoring it after changing the game type to 701 returned the saved 501 settings and created a safety backup. |

The repository also has a packaged release smoke script for secret separation, restart persistence and scheduled backup. Regression sources include manual workflows in the development skill, gameplay instructions, Vision notes and platform guides. Their supported target environments still need live validation. [Development skill](../../.github/skills/dartscorator-dev/SKILL.md) · [Gameplay](../playing.md) · [Vision](../vision.md) · [Pi Docker](../raspberry-pi-docker.md) · [Fire TV](../../FireTV/README.md)

### Reproduce the Phase 1 smoke

Extract the tagged source to a disposable directory with `git archive`. Copy the tracked `sql/schema.sql` to `sql/darts-dump.sql` there and give that directory an `.env` with synthetic `DB_PASSWORD` and `DB_ROOT_PASSWORD`. Use a unique Compose project with fresh volumes. Compose v5.6.1 was used with the following override, which publishes the web port to loopback and allows scoring without downloading TTS.

```yaml
services:
  web:
    image: dartscorator-web:phase1-baseline
    ports: !override ["127.0.0.1:18081:80"]
    depends_on: !override
      db:
        condition: service_healthy
  db:
    ports: !reset []
  vision:
    ports: !reset []
```

Save it as `phase1.override.yml` in the disposable directory and run the following there in Bash.

```bash
phase1() { docker compose -p dartscorator-phase1-baseline -f docker-compose.yml -f phase1.override.yml "$@"; }
phase1 up -d --build web db vision
phase1 exec -T db printenv MARIADB_ROOT_PASSWORD | phase1 exec -T web php tests/php/run.php
docker run --rm -v "$PWD:/app:ro" -w /app node:20-alpine sh -ec 'for file in tests/js/*_test.js; do node "$file"; done'
docker run --rm -v "$PWD:/repo:ro" -w /repo --entrypoint sh dartscorator-phase1-baseline-vision \
  -ec 'python -m unittest discover -s vision/tests; python tests/vision_switch_test.py'
docker run --rm -v "$PWD:/repo:ro" -w /repo bash:5.2 bash tests/scripts/platform_detection_test.sh
```

For browser verification, create and select two fictional profiles, select **First to**, start a 501 game, and enter T20, undo and redo with the keypad input path. Open a separate browser context to observe the live display and the resume card. Use the phone relay to enter a single 20 and confirm the scorer updates. Test rejected stale checkpoint and invalid settings requests, then exercise `/vision-api/health` and the detection WebSocket in simulation. Remove only the disposable project and its fixture volumes when finished.

## Existing defects and open work

- On a fresh database the defaults response includes `gameFormat: "First To"`, while the home page offers `First to`. Binding the default clears the selection and a settings change can return HTTP 400. Starting after that failed save is blocked until the format is selected. Capture this case separately from migration regressions.
- The legacy `load_selected_players.php` query returns HTTP 500 because it references columns absent in the tracked schema. Confirm old schema/client history before changing its behavior or removing it.
- The legacy scorer displays Double In as a manual rule. A single still counts on the first visit. The baseline preserves this observed rule behavior.
- The tracked sources describe the default LAN trust model. General account registration, favorites, WebRTC/internet match signalling and separate UDP discovery lack a matching implementation. Confirm released/out-of-tree clients or prior firmware before marking those migration requirements inapplicable.
- Native Windows camera/serial, Pi hardware and kiosk controls, ALSA playback, installer upgrades, target-network Avahi and Fire TV still need platform verification. The backup CLI is covered directly. Production scheduling and physical Vision recognition still need target environments.
- The SQLite cutover needs joint validation of profiles, reports, mail selection, checkpoint cleanup, tournament state and automatic backups. Verify Unicode search and sorting against source data and exercise imported PINs in the real migrated tournament workflow. Native macOS and Raspberry Pi verification and four-board throughput remain open.
- Continue Phase 6 with profile creation and editing. Reuse the name-audio session and revision checks so profile changes and their pronunciation recordings work together in SQLite.
