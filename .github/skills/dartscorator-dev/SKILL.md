---
name: dartscorator-dev
description: Run, test and verify the Dart Scorator app locally (Docker dev stack with PHP + MariaDB, PHP tests, browser checks, cleaning up test data). Use before and after backend or database changes.
---

# Dart Scorator development workflow

## Dev stack

```powershell
$env:WEB_PORT = "8081"                       # port 80 may be taken
docker compose up -d --build web db          # PHP 8.2 + Apache, MariaDB 10.11 (seeded from sql/darts-dump.sql)
curl.exe -s http://127.0.0.1:8081/php/check_updates.php
```

- The project folder is bind-mounted, so PHP/JS/CSS edits are live. `docker/config.php` points PHP to the `db` container
  (database `darts`, user/password `dart`).
- No PHP or Node on the host: run PHP inside the container, for example `docker compose exec -T web php -l php/xyz.php`.
- DB shell: `docker compose exec -T db mariadb -udart -pdart darts -e "SELECT ..."` (root password `root`).

## PHP tests

```powershell
docker compose exec -T web php tests/php/run.php
```

`tests/php/run.php` creates its own database `darts_test` from `sql/schema.sql`, runs the tests and drops it again; the normal data is
never touched. Add new tests there (plain `test('name', function () {...})` with `check()` / `checkEquals()`), and keep every new
table in `sql/schema.sql` **and** create it lazily in PHP (`ensure...` pattern, see `php/lib/active_game_store.php`) so existing
databases upgrade without a manual migration.

## JavaScript tests

Pure logic without the browser (`js/finishes.js`) is tested with node; the host has none, so use a container:

```powershell
docker run --rm -v "${PWD}:/app" -w /app node:20-alpine node tests/js/finishes_test.js
```

Test data hygiene for browser checks that play games: a finished game is recorded for real (game history and the all-time statistics
of the players). Play with `ZZ ...` players or stop before the end of the game.

## Browser checks (end to end)

- Open pages with the integrated browser on `http://127.0.0.1:8081/...`. Drive the game without the hardware keypad by calling
  `processKeypadData('<char>')` in the page (`O` = triple, `N` = double, `J` = 20, `A` = 11, `K` = 25, `M` = 0).
- Two devices: the browser tool cannot create a second context. Simulate a second device by opening a plain file of the same origin
  (for example `/docs/tournament.md`), clearing `localStorage`, and loading the page again (navigate away from a game page first, its
  `pagehide` handler would write the old game back).
- Pages that were opened with `page.route(...)` mocks keep them: call `page.unrouteAll()` before testing against the real backend.
- After every JS edit made by a script (PowerShell string replacement) load all pages and look for `pageerror` / console errors: a lost comma
  or backtick does not show in the PHP tests (this once broke the live state for a whole phase). Test the real flow, not hand-made data
  (play a match through `game.html`, do not post a live state by hand). Do not run a browser step and a database reset in the same
  parallel tool call.

## Test data hygiene

Tests against the dev database must restore it: back up `selected_players` / `game_settings` first, use players named `ZZ ...`, then delete
their `player_averages`, `game_history` rows and players, empty `active_games` and reset `data/live_state.json`
(`{"active":false,"players":[]}`).

## License headers

Every new first-party source file needs the GPL-3.0-or-later header. After creating files run
`python scripts/add-license-headers.py`; verify with `python scripts/add-license-headers.py --check` (exit code 1 lists missing headers).

## Git

- Use a feature branch for changes headed to `main` and merge through a pull request. Use the `feature/vision-*` prefix for branches intended for the Vision preview channel.
- Run the normal-game regression check before pushing changes to `main`. The Pi updates from `main`.
- Never commit `FireTV/` changes that belong to someone else's work; stage files explicitly.
- Progress of the tournament feature is tracked in `docs/progress.md`, the design in `docs/tournament.md`.
