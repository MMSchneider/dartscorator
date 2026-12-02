# DartScorator repository guidance

## Move the web backend to Node.js and SQLite

- Implement new web backend functionality in Node.js and TypeScript. Use SQLite for persistence and the existing versioned migrations for schema changes. Keep web application code independent of the hardware keypad bridge in `RP5/server/`.
- The target installed app uses Node.js to serve the web app and SQLite to store its data. Retire PHP, Apache, and MariaDB/MySQL from the runtime. Limit the old stack to existing workflows during the transition and to isolated compatibility, import, and regression tooling.
- When a task touches a PHP endpoint, library, or script, check its callers and decide whether the affected functionality can move to Node.js within the scope of the task. Migrate it when the change can be verified through its normal entry points. For a small fix or a migration that would require broader changes, keep the PHP edit focused and briefly explain in the handoff why the functionality stayed in PHP.
- Migrate one endpoint or workflow at a time. Check browser calls, integrations, scheduled jobs, and deployment scripts as applicable. Preserve existing URLs or update all supported callers together. Preserve request and response formats, authorization, database and persistent data behavior, and file or hardware integrations unless the task changes them. Remove superseded PHP code once its callers have moved.
- Verify a migrated workflow through its normal client or job on the Docker dev stack. Cover the relevant success and failure paths with existing tests or focused regression coverage. Check that fresh installs and upgrades continue to work on the affected deployment targets.

## Retire Apache after verifying its responsibilities

- Keep a single public origin throughout the transition. Replace Apache in a dedicated infrastructure change once the remaining PHP routes and Apache duties have a migration path.
- Before switching the web server, account for static assets and cache behavior, access restrictions for private files and data, request and upload limits, and the same-origin Vision HTTP and WebSocket proxy. Check the desktop and Raspberry Pi Compose and release setups. Keep persistent data and the published port compatible across the upgrade.

## License headers

- Dart Scorator is licensed under GPL-3.0-or-later (see `LICENSE`). Every new first-party source file (PHP, JS/CJS/TS, CSS, HTML, Python, shell, PowerShell, batch/cmd, SQL, YAML/Compose, Dockerfile, conf/service/timer, Gradle, Java, XML) must start with the license notice defined in `scripts/add-license-headers.py`, after any shebang, `<?php`, `<!DOCTYPE>`, `<?xml?>`, `@charset` or Dockerfile `# syntax` line.
- Run `python scripts/add-license-headers.py` after adding files and `python scripts/add-license-headers.py --check` to verify. Do not add headers to vendored or third-party code (`vendor/`, `js/lib/`, the Gradle wrapper), generated files, data, docs, or formats without comments such as JSON.

## Source documentation

- Document the purpose of every new first-party source file near the top, after the license header where applicable. When editing an existing source file, add a missing purpose comment and fill documentation gaps in the code you touch. Use nearby project documentation for formats that cannot contain comments.
- Document named functions, methods, classes, and data structures using the language's usual documentation style. Explain their purpose, relevant inputs and outputs, units, invariants, side effects, errors, and compatibility behavior.
- Explain complex logic and the reasons for non-obvious implementation choices. Put the explanation near the relevant code and avoid restating what the code already says.
- Before handing off, check every new or modified source file for missing, stale or misleading documentation. Update comments and docstrings alongside the behavior they describe.

For local setup and verification, see [development documentation](docs/development.md) and the [DartScorator development skill](.github/skills/dartscorator-dev/SKILL.md).
