# Migration status

## Phase 2 complete

The regression harness runs the DartScorator 2.0.1 reference through real browser, HTTP, WebSocket and database entry points. The route and PHP file census, schema, runtime boundaries and unanswered compatibility questions from Phase 1 are in the [migration plan](migration-plan.md) and [tracking matrix](migration-tracking-matrix.md).

| Item | Status |
|---|---|
| Development branch | `feature/nodejs-sqlite-migration` |
| Legacy baseline | `dartscorator-migration-baseline-v2.0.1` at `bbdc3a761ba96e5154a634b69211f79e88e4b06d` |
| Architecture decisions | Preserve one public origin and the existing frontend. Evaluate Node 24 LTS and built-in SQLite, with a TypeScript backend and independent Vision/TTS/keypad modules. Port one workflow at a time after a regression baseline. |
| Completed | Phase 1 source inventory and Phase 2 executable browser, HTTP, integration and storage baselines. |
| Pending | Phases 3–23, hardware and native platform validation, and comparison against a migrated backend. |
| Known migration regressions | None observed. The existing defects below are explicitly checked on the PHP reference. |

### Run the Phase 2 suite

Use Python 3.12 or newer, Git, and a local Docker Engine with Docker Compose 2.24.4 or newer. From the repository root, install the pinned Playwright dependency and Chromium, then run the suite.

```sh
python -m pip install -r tests/regression/requirements.txt
python -m playwright install chromium
python tests/regression/run.py
python tests/regression/run.py --with-tts
```

By default the harness archives the tagged source and starts a fresh Compose project. The Docker web and test bridge ports are allocated on loopback. MariaDB, Vision and Mailpit stay on the private test network. Each run uses synthetic profiles, ZIP/SQL archives, role tokens and database credentials. The harness cleans up the project and fixture volumes when it exits. The legacy frontend still loads its configured CDN assets, so run with network access. The optional speech run also downloads local Piper and Kokoro models.

Use `--ref <local-git-revision>` to apply the same browser and wire expectations to any committed revision with the legacy Compose layout. Once the Node stack exists, run the same scenarios against it and adapt the storage checks to its schema. Treat generated identifiers, times and opaque tokens as dynamic and keep assertions on stable field values, types and relationships. [Harness](../../tests/regression/run.py) · [Scoring expectations](../../tests/regression/scoring.py) · [Integration expectations](../../tests/regression/integrations.py)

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
| Node candidate | A Linux x64 container with Node 24.22.3 and SQLite 3.54.1 opened an in-memory strict table and round-tripped a prepared insert and select. Runtime pinning, file-backed DB and target-platform checks remain later-phase work. |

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
- In Phase 3, build the TypeScript service harness and preserve the executable PHP reference. Establish a way to run the browser and wire scenarios against both implementations before replacing a workflow.
