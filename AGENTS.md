# DartScorator repository guidance

## Move the web backend to Node.js incrementally

- Prefer Node.js for new server-side functionality. The web app currently runs on PHP and Apache, and the existing Node.js keypad bridge in `RP5/server/` is a separate hardware service. Keep web application code independent of the bridge so the web app can run without a hardware keypad.
- When a task touches a PHP endpoint, library, or script, check its callers and decide whether the affected functionality can move to Node.js within the scope of the task. Migrate it when the change can be verified through its normal entry points. For a small fix or a migration that would require broader changes, keep the PHP edit focused and briefly explain in the handoff why the functionality stayed in PHP.
- Migrate one endpoint or workflow at a time. Check browser calls, integrations, scheduled jobs, and deployment scripts as applicable. Preserve existing URLs or update all supported callers together. Preserve request and response formats, authorization, database and persistent data behavior, and file or hardware integrations unless the task changes them. Remove superseded PHP code once its callers have moved.
- Verify a migrated workflow through its normal client or job on the Docker dev stack. Cover the relevant success and failure paths with existing tests or focused regression coverage. Check that fresh installs and upgrades continue to work on the affected deployment targets.

## Work toward retiring Apache

- Prefer a single public origin throughout the transition. Consider replacing Apache in a dedicated infrastructure change once the remaining PHP routes and Apache duties have a migration path.
- Before switching the web server, account for static assets and cache behavior, access restrictions for private files and data, request and upload limits, and the same-origin Vision HTTP and WebSocket proxy. Check the desktop and Raspberry Pi Compose and release setups. Keep persistent data and the published port compatible across the upgrade.

## License headers

- Dart Scorator is licensed under GPL-3.0-or-later (see `LICENSE`). Every new first-party source file (PHP, JS/CJS/TS, CSS, HTML, Python, shell, PowerShell, batch/cmd, SQL, YAML/Compose, Dockerfile, conf/service/timer, Gradle, Java, XML) must start with the license notice defined in `scripts/add-license-headers.py`, after any shebang, `<?php`, `<!DOCTYPE>`, `<?xml?>`, `@charset` or Dockerfile `# syntax` line.
- Run `python scripts/add-license-headers.py` after adding files and `python scripts/add-license-headers.py --check` to verify. Do not add headers to vendored or third-party code (`vendor/`, `js/lib/`, the Gradle wrapper), generated files, data, docs, or formats without comments such as JSON.

For local setup and verification, see [development documentation](docs/development.md) and the [DartScorator development skill](.github/skills/dartscorator-dev/SKILL.md).
