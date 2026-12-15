# DartScorator repository guidance

DartScorator supports Windows, Linux, macOS and Raspberry Pi OS. Keep host changes portable across all four. Prefer ESP32-S3 development boards for new hardware keypads and preserve USB support for existing boards.

## Architecture: Node.js, TypeScript and SQLite (no PHP, Apache, MariaDB or required Docker)

Dart Scorator 2.0 runs as one Node.js process that serves the web app and stores its data in SQLite. Progress and open acceptance work are tracked in [`docs/migration/MIGRATION_STATUS.md`](docs/migration/MIGRATION_STATUS.md); the requirements are in [`docs/migration.md`](docs/migration.md).

- **Runtime**: Node.js (version in `.nvmrc`), TypeScript in `src/`, built-in `node:sqlite`, Express. `npm start` runs `dist/core/src/server/main.js` and the same process serves the static pages, `/api/*`, the legacy-compatible `/php/*.php` URLs (now Node handlers), WebSockets and the same-origin Vision proxy. Fresh installs use the Docker-free installers (`Install-DartScorator-Native.cmd`, `install.sh --native`); Docker is an optional deployment method, not a requirement.
- **Not part of the runtime**: PHP, Apache, MariaDB/MySQL and phpMyAdmin. Do not add features, dependencies, tests or docs that need them. The remaining `php/`, `docker/` and MariaDB files are legacy: they exist only for upgrades from 1.x installations, the isolated importer in `tools/mariadb-import/`, and regression comparison fixtures. They are removed in Phase 23 of the migration once supported upgrades and rollbacks are signed off.
- **New backend code** is Node.js/TypeScript with SQLite and the existing versioned migrations for schema changes. Keep it independent of the hardware keypad bridge in `RP5/server/`. Python is only for the optional Vision and speech/commentary workers.
- **Existing PHP files**: do not extend them. If a task touches a PHP endpoint, library or script, check its callers and port the behavior to Node.js, or leave it untouched and say why in the handoff. Remove superseded PHP code once no supported caller uses it.
- **Compatibility**: keep the single public origin and the published port. Preserve existing URLs (FireTV, Pi kiosk and tablets use `/display.html`, `/keypad.html`, `/index.html` and `/php/*.php`) or update every supported caller together. Preserve request and response formats, authorization, data behavior, and file or hardware integrations unless the task changes them.
- **Web server duties now live in Node** (`src/server/`): static assets and cache behavior, the allowlist for public files, private data access restrictions, request and upload limits, and the Vision HTTP/WebSocket proxy. Change them there and keep the tests in `tests/node-core/` current.
- **Verification**: run `npm test` (build plus the Node core suites) and the browser-independent JS checks. For manual checks, set `DARTSCORATOR_DB_PATH` to a disposable SQLite file, run `npm start`, and check `GET /api/health` and the affected workflow in a browser. Cover success and failure paths, and check that fresh native installs and upgrades from existing data still work. Use disposable Docker only for the isolated regression harness or when the task targets the Docker deployment.

## License headers

- Dart Scorator is licensed under GPL-3.0-or-later (see `LICENSE`). Every new first-party source file (PHP, JS/CJS/TS, CSS, HTML, Python, shell, PowerShell, batch/cmd, SQL, YAML/Compose, Dockerfile, conf/service/timer, Gradle, Java, XML) must start with the license notice defined in `scripts/add-license-headers.py`, after any shebang, `<?php`, `<!DOCTYPE>`, `<?xml?>`, `@charset` or Dockerfile `# syntax` line.
- Run `python scripts/add-license-headers.py` after adding files and `python scripts/add-license-headers.py --check` to verify. Do not add headers to vendored or third-party code (`vendor/`, `js/lib/`, the Gradle wrapper), generated files, data, docs, or formats without comments such as JSON.

## Source documentation

- Document the purpose of every new first-party source file near the top, after the license header where applicable. When editing an existing source file, add a missing purpose comment and fill documentation gaps in the code you touch. Use nearby project documentation for formats that cannot contain comments.
- Document named functions, methods, classes, and data structures using the language's usual documentation style. Explain their purpose, relevant inputs and outputs, units, invariants, side effects, errors, and compatibility behavior.
- Explain complex logic and the reasons for non-obvious implementation choices. Put the explanation near the relevant code and avoid restating what the code already says.
- Before handing off, check every new or modified source file for missing, stale or misleading documentation. Update comments and docstrings alongside the behavior they describe.

For local setup and verification, see [development documentation](docs/development.md) and the [DartScorator development skill](.github/skills/dartscorator-dev/SKILL.md).
