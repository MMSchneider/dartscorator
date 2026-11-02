# Tournament feature - progress

Branch: `feature/tournaments`. Design and decisions: [tournament.md](./tournament.md). Last update: 2026-11-02.

Legend: **done** = implemented and tested, **in progress**, **todo**.

## Overview

| Phase | Content | Status |
|---|---|---|
| 0 Foundation | Atomic finish, server copy of the running game, channels for live state and keypad | **done** (to be reviewed/merged) |
| 1 Engine + data | Tables, bracket/round robin engine, setup wizard, admin PIN, bracket page | todo |
| 2 Multi-client play | Claim/lease, `game.html?match=`, iPad hub, keypad pairing, finish of a match | todo |
| 3 Statistics | Tournament statistics, history, e-mail | todo |
| 4 Display | All-boards grid, one display per board, bracket rotation | todo |
| 5 More formats | Double elimination, groups + knockout, Swiss | todo |

## Phase 0 - Foundation (done)

Goal: remove the weaknesses of the single game that tournaments would amplify. All of it also improves normal games.

| Item | Status | Details |
|---|---|---|
| Atomic, idempotent finish | **done** | `php/lib/game_finish.php` + `php/finishGame.php`. One transaction writes `game_history`, `game_player_stats`, the all-time values of `players` (calculated on the server with row locks) and `player_averages`. The same game id is recorded only once (`status: duplicate`). Prepared statements only. |
| Client sends one call and retries | **done** | `js/gameFinish.js`: the finished game is kept in `localStorage` until the server confirmed it, re-sent after a lost connection / crash / power loss (every 30 s, on `online`, on the next page load). `js/playerStats.js` builds the payload (`buildFinishPayload`, `finishGameOnServer`); `js/GameData.js` uses it; the e-mail summary is only sent when the game is saved. |
| Old finish endpoints removed | **done** | `recordGameCompletion.php`, `updatePlayerAllTimeStats.php`, `storePlayerAverage.php` deleted (they overwrote all-time values with numbers from the browser = lost updates, and built SQL by string interpolation). |
| Server copy of the running game | **done** | Table `active_games` (`sql/schema.sql`, also created on first use), `php/lib/active_game_store.php`, `php/active_game.php`. Versioned saves (a stale device gets 409 `conflict`/`gone`), `force` for a game that is started on purpose. `js/activeGameSync.js` pushes after every change (debounced, undo history trimmed to 5 steps, ~30 KB), flushes when the page closes, pulls on the start page / before resume. `check_updates.php` reports `active_gameUpdated` so another device's start page shows the resume card. |
| Resume on another device | **done** | Start page and `game.html?resume=1` take over the server copy (`DartScoratorActiveGame.syncFromServer`). A game that ended elsewhere is dropped locally. A second device that keeps playing a taken-over game is told so (`activegame-conflict`). |
| Channels for live state and keypad | **done** | `js/channel.js` (`?channel=<id>`, default `main`). `php/live_state.php` and `php/remote_keys.php` keep one state / one key queue per channel (`data/live_state-<channel>.json`, `data/remote_keys-<channel>.json`). Game page, keypad and display send/poll their channel. |
| Hardware keypad only on its own board | **done** | Only the main channel (or a page with `&hw=1`) opens the keyserver WebSocket and talks to it (`js/game.js`, `js/keyserverConnect.js`). Before, every game page did. |
| Tests | **done** | `tests/php/run.php` (54 checks): finish (all-time maths, idempotency, rollback, validation, time zones) and the server copy (versioning, conflict, gone, validation, size). |
| Documentation / skills | **done** | This file, `docs/tournament.md`, `.github/skills/dartscorator-ui`, `.github/skills/dartscorator-dev`. |

Verified end to end on the Docker dev stack (PHP 8.2 + MariaDB): a full game via the UI (finish recorded once, correct all-time
values), finish while the network is down (kept, sent later, counted once), resume on a second "device" (start page card, game
page restore, further saves), stale device refused, channel isolation of the keypad relay and live state, regression of
index / game / display / keypad pages (no console errors).

### Behaviour changes to know about

- **All-time average and checkout quote keep their decimals** (23.50 instead of 23.00): the old update bound every value as an
  integer and truncated them. Existing rows are not changed.
- The all-time numbers are now computed on the server from the stored values; the browser still keeps a local copy for display.
- `save_settings.php` accepts partial updates (a missing field keeps its value) and validates text fields; settings are saved by
  the start page (match settings) and the sounds tab (score announcements) independently. The deprecated `FILTER_SANITIZE_STRING`
  notices that broke the JSON answers on the dev stack are gone.
- `check_updates.php` no longer prints a PHP notice for an empty table and detects deletions (value changes, not only increases).
- Running games are also stored in the database (`active_games`); `docker`/Pi deployments need no manual migration.

### Known gaps / next steps for phase 0

- The key of the server copy is fixed to `main` (one running game). Tournament matches will use their own keys (phase 2).
- The e-mail summary is not retried when the game could only be saved later.
- `tests/php` runs inside the container only (no PHP on the host); there is no JavaScript test runner yet.
- Merge into `main` only after a manual check on the Pi (audio, hardware keypad, display) - see below.

### Checklist before merging phase 0 into `main`

1. `docker compose exec -T web php tests/php/run.php` -> 0 failures.
2. Play a full game on the Pi, finish it, check *Game History* and the player statistics.
3. Hardware keypad still drives the game; phone keypad (`keypad.html`) works; display shows the game.
4. Start a game on one device, resume it on another; discard it, see the other device drop it.
5. Pull the network cable while a game finishes; plug in again; the game must appear once.

## Phase 1 - Engine + data (todo)

- [ ] Tables `tournaments`, `tournament_players`, `tournament_matches`, `match_state`, `tournament_board_clients`, `players.is_guest`, `game_history.tournament_*` (schema + `ensure...()` migration)
- [ ] Pure engine: single elimination (byes, seeding random / by average / manual, third place), round robin (circle method, tie-breaks)
- [ ] Engine tests (bracket sizes 2..32, advancement, schedule, standings)
- [ ] `php/tournament.php`: `create`, `get`, `list`, `start`, `unlock`/admin PIN
- [ ] Setup wizard in the Tournament tab of the game settings (guests on the fly, per round match settings)
- [ ] `tournament.html` with the SVG bracket / standings (responsive)

## Phase 2 - Multi-client play (todo)

- [ ] claim / heartbeat / take over, `game.html?match=<id>`, scorer hub per board
- [ ] keypad pairing per board (QR / chooser), board-bound keypad token
- [ ] `finish_match` (uses `finishGameRecord`) + advancement of winners
- [ ] iPad specifics (wake lock, sound unlock, offline queue)

## Phase 3 - Statistics (todo) / Phase 4 - Display (todo) / Phase 5 - More formats (todo)

See [tournament.md](./tournament.md), sections 9, 11 and 6.
