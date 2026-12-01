# Migration status

## Phase 1 complete

The source audit is complete. Phases 2–23 remain, beginning with repeatable regression fixtures. The route and PHP file census, schema, runtime boundaries, dependencies, legacy paths and unanswered compatibility questions are recorded in the [migration plan](migration-plan.md) and [tracking matrix](migration-tracking-matrix.md).

| Item | Status |
|---|---|
| Development branch | `feature/nodejs-sqlite-migration` |
| Legacy baseline | `dartscorator-migration-baseline-v2.0.1` at `bbdc3a761ba96e5154a634b69211f79e88e4b06d` |
| Architecture decisions | Preserve one public origin and the existing frontend. Evaluate Node 24 LTS and built-in SQLite, with a TypeScript backend and independent Vision/TTS/keypad modules. Port one workflow at a time after a regression baseline. |
| Completed | Source inventory, Docker baseline and the verification below. |
| Pending | Repeatable API/browser/data fixtures, hardware and cross-platform validation, and all runtime migration work. |
| Known migration regressions | None observed during this documentation phase. The existing defects below were reproduced on the PHP baseline. |

## Verification

Baseline run on December 1, 2026 using Docker Desktop on Windows x64, with Linux containers from tagged source and synthetic data. PHP 8.2.36, MariaDB 10.11.19, Node 20.19.2 in the web image, Node 20.20.2 for standalone JS tests, and Python 3.11.2 in the Vision image. The test project used its own volumes and bound only the web service to loopback. The standard Vision simulation was enabled for proxy checks. TTS installation, actual SMTP delivery and the physical USB bridge were outside this run.

| Check | Result and coverage |
|---|---|
| `tests/php/run.php` | 1,672 checks, 0 failures. Uses a disposable `darts_test` database. Covers result idempotency, rollback, timestamps, checkpoints, five tournament formats, PIN/leases/board pairing and tournament stats, display settings, older mode schema updates, per-mode persistence and game/tournament deletion. |
| `tests/js/*_test.js` | All 12 passed. Around the World, Cricket, Connect Four, finishes, commentary logic/worker, audio queue, live event player, home quick actions, bridge connection, recorded score availability and tournament setup. |
| `python -m unittest discover -s vision/tests` and `tests/vision_switch_test.py` | 83 tests and the independent switch test passed. Covers simulation, camera identity/streams, calibration/placement, AI logic, detection, quality and service diagnostics. |
| `tests/scripts/platform_detection_test.sh` | Passed under Bash 5.2 in a container. |
| `tests/ui/update_settings_test.py` | Passed using Playwright Chromium with a mocked host update endpoint. |
| `scripts/build-help.py --check` | Confirmed the generated Help matches `docs/playing.md`. |
| Docker HTTP and schema | Verified app version, fresh settings and update response, malformed settings rejection, protected paths, commentary revision, Vision health and the first same-origin Vision WebSocket status. Tournament list/bootstrap produced the expected empty list and 13 application tables. |
| Inventory consistency | Checked the local links and table layout of all eight documents. Cross-checked the 173 tracked PHP files, 44 listed PHP routes and all 155 live columns across the 13 tables. |
| Real browser scoring | Started 501 with two fixture players. T20 moved the first score from 501 to 441, undo restored 501, redo restored 441, and a single 20 through the LAN relay moved it to 421. A second browser context showed the player on the live display and the resume card. Stale checkpoint write returned 409, and an invalid keypad character returned 400. |
| Backup smoke | Created and downloaded a fixture ZIP via PHP and checked the archive integrity and SQL/app/sound settings entries. Restoring it after changing the game type to 701 returned the saved 501 settings and created a safety backup. Automatic scheduling, rollback on failure and comprehensive file restore remain open. |
| Node candidate | A Linux x64 container with Node 24.22.3 and SQLite 3.54.1 opened an in-memory strict table and round-tripped a prepared insert and select. Runtime pinning, file-backed DB and target-platform checks remain later-phase work. |

The repository also has a packaged release smoke script for secret separation, restart persistence and scheduled backup. Regression sources include manual workflows in the development skill, gameplay instructions, Vision notes and platform guides. Their supported target environments still need live validation. [Development skill](../../.github/skills/dartscorator-dev/SKILL.md) · [Gameplay](../playing.md) · [Vision](../vision.md) · [Pi Docker](../raspberry-pi-docker.md) · [Fire TV](../../FireTV/README.md)

### Reproduce the baseline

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
- The tracked sources describe the default LAN trust model. General account registration, favorites, WebRTC/internet match signalling and separate UDP discovery lack a matching implementation. Confirm released/out-of-tree clients or prior firmware before marking those migration requirements inapplicable.
- Native Windows camera/serial, Pi hardware and kiosk controls, ALSA playback, install/update variants, scheduled backup, restore rollback and SMTP need fixture or target-host verification.
- For Phase 2, turn the normal-game smoke into a checked-in fixture, add deterministic complete mode and tournament flows plus old-schema variants, and capture exact HTTP shapes and storage results. Establish backup restore and compatibility baselines before replacing the backend.
