---
name: dartscorator-dev
description: Develop and verify Dart Scorator backend and database changes with Node.js, TypeScript, SQLite, and disposable Docker browser regressions. Use for migration work and local checks of existing callers.
---

# Dart Scorator development workflow

## Migration target

- Implement new backend work in Node.js and TypeScript under `src/`. Use SQLite and the existing versioned migration system for new persistent data. Keep the web backend independent of the keypad bridge in `RP5/server/`.
- The target runtime serves the app through Node.js and stores its data in SQLite. Retire PHP, Apache, and MariaDB/MySQL from the installed app. Limit the old stack to existing workflows during the transition and to isolated compatibility, import, and regression tooling. A legacy `.php` URL can remain as a Node compatibility route.
- Migrate one workflow at a time. Check browser, integration, scheduled-job, and installer callers. Preserve their contracts and keep readers, writers, and backups on the same database when enabling SQLite in the installed app. Verify fresh installs and upgrades on the affected targets. See the [migration status](../../../docs/migration/MIGRATION_STATUS.md) and [repository guidance](../../../AGENTS.md).

## Local verification

Use the Node.js version in [`.nvmrc`](../../../.nvmrc) locally or in a matching Node Docker image. Run `npm ci` to install dependencies and `npm test` to compile and run the core suites. Run browser-independent JavaScript checks with Node, for example `node tests/js/finishes_test.js`. For manual core checks, set `DARTSCORATOR_DB_PATH` to a disposable SQLite file, run `npm start` after compiling, and check `GET /api/health`.

The [development guide](../../../docs/development.md) has the current Compose setup and PHP baseline commands. Rebuild the web image after changing TypeScript or the Dockerfile. Use the Docker regression harness to exercise the real browser and integration entry points on an isolated stack.

```powershell
python tests/regression/run.py --node-web
python tests/regression/run.py --node-web --mariadb-import
```

Use the second command when verifying imported data or comparing an SQLite workflow with its MariaDB reference.

## Browser checks (end to end)

- Open pages on the Compose project's published origin. Drive the game without the hardware keypad by calling
  `processKeypadData('<char>')` in the page (`O` = triple, `N` = double, `J` = 20, `A` = 11, `K` = 25, `M` = 0).
- Use separate Playwright contexts to simulate two devices. If using a single browser context, leave the game page before clearing local storage so its `pagehide` handler saves the old checkpoint first.
- Remove any request mocks before checking the real backend. Load the affected pages, check for browser errors, and exercise the real flow through the normal controls. Run database resets separately from browser actions.

## Test data hygiene

Use the disposable harness or an isolated local database for scoring and deletion checks. Finished games update history and career statistics. When a check needs a shared development database, use fixture players named `ZZ ...` and save the settings and roster before the run. Remove only the test data you created and restore the saved settings and roster.

## Source documentation and license headers

- Put a purpose comment near the top of every new first-party source file, after the GPL-3.0-or-later header. Add missing purpose comments when editing existing files. Use nearby documentation for formats that cannot contain comments.
- Document named functions, methods, classes, and data structures using the language's usual documentation style. Explain their purpose, inputs and outputs, and any relevant units, invariants, side effects, errors, or compatibility behavior. Explain why complex logic or non-obvious choices work the way they do close to the code.
- Review every changed source file for missing, stale, or misleading comments. Run `python scripts/add-license-headers.py` after adding source files and `python scripts/add-license-headers.py --check` before handoff.

## Git

- Use a feature branch for changes headed to `main` and merge through a pull request. Use the `feature/vision-*` prefix for branches intended for the Vision preview channel.
- Run the normal-game regression check before pushing changes to `main`. The Pi updates from `main`.
- Never commit `FireTV/` changes that belong to someone else's work; stage files explicitly.
- Progress of the tournament feature is tracked in `docs/progress.md`, the design in `docs/tournament.md`.
