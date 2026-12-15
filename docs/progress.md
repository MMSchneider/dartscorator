# Tournament feature - progress

Branch: `feature/tournaments`. Design and decisions: [tournament.md](./tournament.md). Last update: 2026-11-02.

Legend: **done** = implemented and tested, **in progress**, **todo**.

## Overview

| Phase | Content | Status |
|---|---|---|
| 0 Foundation | Atomic finish, server copy of the running game, channels for live state and keypad | **done** (to be reviewed/merged) |
| 1 Engine + data | Tables, bracket/round robin engine, setup wizard, admin PIN, bracket page | **done** (results entered by the admin) |
| 2 Multi-client play | Claim/lease, scoring page of a match, board page, keypad pairing, finish of a match | **done** (not tried on real devices yet) |
| 3 Statistics | Tournament statistics, hall of fame, player page, e-mail | **done** |
| 4 Display | All-boards tiles, one display per board, rotation with bracket / table / podium, display menu | **done** (not tried on the real screens yet) |
| 5 More formats | Double elimination, groups + knockout, Swiss system | **done** |

## Status of the whole feature and checklist for the merge into `main`

All phases (0-5) are built and tested on the dev stack (1519 PHP checks, browser checks of every page, a full match played through the
scoring page into the tournament with the display showing it). The branch is `feature/tournaments`; it is **not merged yet**.

Left for the people with the devices (cannot be checked on the dev stack):

1. `docker compose exec -T web php tests/php/run.php` -> 0 failures (run it once more on the final commit).
2. Pi: play a normal game (audio, hardware keypad, display, game history, player statistics) - nothing of the normal game was changed on purpose, but phase 0 touched its core (finish, saving, channels).
3. Pi: a tournament with 2 boards. Assign the hardware keypad from one scoring page, then move it to the other board during play. Pair a phone keypad by QR code and check that its throws stay on its board. Open a display for each board and the all-boards display (Fire TV start URL `display.html?t=<id>`).
4. iPad / iPhone: scoring page (the screen stays on, `js/wakeLock.js`), keypad pairing by QR and by board chooser, "wrong board" refused, take over a match on a second device (PIN), pull the power of the scorer and resume.
5. Finish a match while the network is down: the game must appear once in the history after the network is back.
6. Fire TV: `display.html?t=<id>&board=<n>` in the WebView (layout, no frame around the logo).
7. Then: merge `feature/tournaments` into `main`; the Pi updates from `main`. The new tables are created on first use, no manual migration.

Known limits: the legs of a match with several sets are those of the last set; the Swiss and group tables have no head-to-head tie-break; sounds are played by the Pi (the scoring devices do not play sound, so no sound unlock is needed on iPad); a result cannot be corrected after it was entered (only a match in progress can be reset).

## Scoring fixes: darts thrown, undo / redo (found by testing, fixed)

A wrong number of darts that could not be reproduced was traced with about 20,000 random throw / undo / redo steps in the browser (the
scoring page driven with `processKeypadData`). Plain throws with undo / redo were always right; these cases were not:

| Problem | Fix (`js/GameData.js` unless noted) |
| --- | --- |
| After the winning dart of a game the page waited for the server before it blocked the keypad. Darts and Undo in that moment changed the game that was already saved (extra darts, a "winner" popup on an undone state). | `handleGameWin` sets `gameFinished` / `pendingWin = "game"` at once. A finished game cannot be undone (it is saved and final): the status bar says so. |
| For about 0.2 s after a won leg the popup was not "shown" yet, so a dart was still accepted (a dart too many for the next starter). | `pendingWin` ("leg" / "set" / "game") is set at the moment of the win and blocks darts until OK; the OK key (`R`, `js/keyserverConnect.js`) uses it too. |
| Undo after OK of a leg went back into the finished leg without a popup (winner at 0, leg already counted); redo of a winning dart did the same. The next dart corrupted the state. | `pendingWin` is part of the undo snapshots. Undo / redo into such a state shows the popup again (`syncWinnerModal`), the next leg starter is derived again at OK. |
| A busted turn counted only the darts before the bust (0 for a bust with the first dart) and left the points of the turn in the averages and in the highest round. | `handleBust`: the turn counts as 3 darts without points; the busting dart is in the throw statistics. |
| Undo did not take back the throw statistics (single / double / triple per number): every undone dart stayed in the chart, a redo counted it again. | `throwStats` / `setThrowStats` are part of the snapshots. |
| The display of the hardware keypad threw an error at the start of a leg (no round of the previous player yet). | `displayGameDataOnKeyserver` shows an empty round. |

Tested after the fix: 100 x 70 random throws with undo / redo (counters, scores, turn order), 100 x 90 random throws with busts, leg wins,
undo / redo and OK (state after undo = state before the dart, after redo = after it, popup shown, correct starter), the slow-server and
popup races, resume after a reload, and a tournament match with a bust, undo / redo and the checkout.

## Checkout statistics and finish proposals (`js/finishes.js`)

| Topic | Before | Now |
| --- | --- | --- |
| Checkout % | every dart from a score of 170 or less counted as a chance (checkouts / darts below 171) | like the PDC: checkouts / **darts thrown at a double** (double out: the dart is thrown from 2, 4 ... 40 or 50). Busts after such a dart count as attempts. Straight out: a dart that can bring the score to zero; bulls out: from 25 or 50. The quote is updated at the checkout too (it was one dart behind in the saved game). |
| Proposals | one fixed table for double out, shown for every rule; "Kein Finish" shown as two boxes; 25 was wrong (S25 D20), 50 and 110 used more darts than needed | every route is calculated for the rule of the game (double / straight / bulls out) and for the **darts that are left in the turn**: after one dart a 130 no longer shows a 3-dart route, nothing is shown without a finish (bogey numbers 159, 162, 163, 165, 166, 168, 169) |
| Data | `data/limited_dart_finishes_modified.json` (not part of the repository, so missing on the Pi) | the usual routes are part of the code; the file is not needed any more |

`tests/js/finishes_test.js` checks every score for every rule against a brute-force search (valid route, fewest darts, nothing when the darts
do not suffice, the darts at a double): `docker run --rm -v "${PWD}:/app" -w /app node:20-alpine node tests/js/finishes_test.js`.
Games that were saved before keep their old checkout numbers.

## Player rotation over a full game (checked with 2, 3 and 4 players, found and fixed)

Full games (legs, sets, busts, several games in a row) were simulated in the browser and compared with a model of the rules:

| Topic | Before | Now |
| --- | --- | --- |
| Who starts a leg | the player after the starter of the previous leg (correct, also with more than 2 players) | unchanged |
| Who starts a **set** | continued the leg rotation, so with 2 players the same player could start two sets in a row (set of 2 legs: A, B - then A again) | PDC rule: the first thrower of a set alternates - the player after the starter of the previous set; the legs of the set rotate from there (`startedSet` flag next to `startedLeg`, part of undo and resume) |
| Set number | went 1, 3, 5 ... (raised twice: when the set was won and when OK was pressed) | 1, 2, 3 ... |
| Round counter ("Round" on the display) | stuck at 1 | counts up when the turn is back at the starter of the leg |

Tested: 3 games each of 3 players (1 set / 3 legs, 3 sets / 2 legs), 4 players (best of 2 sets / 3 legs, double out), 2 players (3 sets / 2 legs):
0 deviations in who is on after every visit, after every leg / set, the set / leg / round counters, and the first thrower of the next game.
Random undo / redo with 3 players around set wins: 0 deviations.

## Phone / tablet keypad (`keypad.html`)

| Topic | Details |
| --- | --- |
| Keys | the four special keys have two lines like the rest of the pad: **0** / Miss, **25** / Bull, **2x** / Double, **3x** / Triple (2x and 3x light up while active, as before). The green action key shows its current action (**Redo**, **Next leg**, **Next set**, **Play again**, **New game** or **Back to board**) and is disabled as **Not needed now** during ordinary dart entry. |
| Game or board | the chip at the top of the keypad ("Single game" or "Board 2") opens a sheet (a dialog from the bottom on phones, centred on tablets and landscape): the single game and every board of the running tournaments, with the match that is played there and the number of keypads. The current choice is marked "This keypad". A keypad that is paired with a board leaves it first and joins the new one (the server allows one board per keypad); tournaments that pair keypads only with the QR code of the board are shown but cannot be chosen here. |
| During a game | the scoring page has a **Connect Phone** button (QR code and address in a dialog, `js/gameKeypad.js`) and a separate **Show Keypad** / **Hide Keypad** control for the on-screen scoring buttons. A tournament match shows the QR code of its board; every other game uses the current game channel. Phones and tablets place the game actions in an accessible **Menu**, and the compact on-screen keypad keeps the scores visible. |

Checked in the browser at 390x844, 844x390 and 820x1180: pad, sheet, pairing with a board, switching board -> board -> single game (the
server list of keypads of the boards follows), no horizontal overflow, themes 1-3 of the scoring page.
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

## Phase 1 - Engine + data (done)

Tournaments can be set up, drawn, started, played (results entered by the admin) and finished. Playing a match on a board with the
scoring page is phase 2.

| Item | Status | Details |
|---|---|---|
| Pure engine | **done** | `php/lib/tournament_engine.php`: seeding order, single elimination (2-32 players, byes for the best seeds, optional third place match), round robin (3-12 players, circle method, optional second round), result entry with winner/loser advancement, round robin standings (points, leg difference, legs won, head-to-head, average), final ranks. |
| Tables | **done** | `tournaments`, `tournament_players`, `tournament_matches` (+ `players.is_guest`), created on first use (`php/lib/tournament_schema.php`, existing databases need no manual step); `players.is_guest` also in `sql/schema.sql`. |
| Repository + API | **done** | `php/lib/tournament_repo.php`, `php/tournament.php`: `list`, `get` (with `since` for cheap polling), `preview`, `create`, `unlock`, `start`, `set_result`, `abort`, `delete`. Input is validated (formats, 2-32 / 3-12 players, boards 1-4, match settings per round, best-of needs odd numbers). Results are applied in one transaction. |
| Admin PIN | **done** | Set at setup (4-8 digits, stored as `password_hash`, never returned). `unlock` gives a signed token bound to the tournament (HMAC with `data/tournament_secret`, 30 minutes, header `X-Admin-Token`). Start, result, abort and delete need it; wrong PINs are counted and lock the tournament (5 tries, then 15 s doubling up to 5 min). |
| Guests | **done** | Created on the fly in the setup, stored as players flagged `is_guest` and not shown in the normal player list (`php/players.php`). |
| Player protection | **done** | `php/delete_player.php` refuses a player who takes part in a tournament that is not over. |
| Setup wizard | **done** | Tournament tab on the start page (tabs Match / Tournament) with the list of tournaments, and a modal wizard (full screen on small screens): 1 Basics (name, format, boards 1-4, third place / points / second round, keypad pairing option, PIN), 2 Players (search, pick from all players, guests, seeding random / by average / manual with drag and drop and arrows), 3 Matches (settings per round, copy to later rounds / apply to all), 4 Review (summary and bracket preview from the server). |
| Tournament page | **done** | `tournament.html` + `js/tournament.js`: header with status, progress, admin actions; podium when finished; bracket (SVG, scrolls on phones) or match list (default on phones); round robin schedule and standings; players with seeds and places; PIN dialog; result dialog (winner + legs); refreshes every 3 s. |
| Shared drawing code | **done** | `js/tournamentView.js` (bracket, table, cards, podium) and `css/tournament.css`, used by the wizard preview and the tournament page. |
| Tests | **done** | `tests/php/engine_test.php` and `tests/php/tournament_test.php`; the whole suite: 304 checks. |

Verified in the browser on the dev stack: full wizard (validation, 6 players incl. a guest, by-average seeding, per round settings,
review), creation, start, playing a knock-out to the end (third place, podium), round robin with standings, PIN prompt (wrong and
right PIN), phone width (390 px, no horizontal scroll), 401 without or with another tournament's token, player delete guard.

### Known gaps / notes

- Results can be entered by the admin on the tournament page; matches that are played with the scorer enter their result by themselves (phase 2).
- The average used as the last tie-break of the round robin comes from the games of the tournament (phase 2).
- `reopen_match` / correcting a result is not there yet (the engine only moves forward).
- The tournament page polls `get&since=` every 3 s; long polling can replace it if many clients are connected.
- Statistics over tournaments (hall of fame, per player), the home page card "tournament in progress" and the display are phases 3 and 4.
## Phase 2 - Multi-client play (done, to be checked on the real devices)

A match is played on one device at a time. The server hands it out (claim with a lease), the running game is saved per match,
the keypad of a board is paired with exactly this board, and a finished match stores the statistics and moves the winner on in
one transaction.

| Item | Status | Details |
| --- | --- | --- |
| Claim / lease | **done** | `php/lib/tournament_play.php`: `claim` (45 s lease, renewed by `heartbeat` every 15 s, `release` on Back). A match is held by one device; a device holds one match; a board plays one match at a time. A dead device loses the match after the lease, the admin can take it over at once (PIN). Admin can `reset_match` (discards the running game) and `assign_board`. |
| Scoring page of a match | **done** | `game.html?t=<id>&m=<match>&board=<n>` (`js/channel.js` makes the channel `t<id>-b<n>`, `js/matchMode.js` claims the match, takes the rules from the round settings and the two players from the match, sets game id `T<id>M<match>`). Full page message when the match is held by another device (with PIN take-over) or taken over while playing. The Pi hardware keypad only with `&hw=1`. |
| Resume on another device | **done** | The running game is saved on the server under the key `t<id>-m<match>` (`js/activeGameSync.js` / `js/activeGame.js` use per-match keys). A device that takes the match over adopts the server copy (`syncFromServer(true)`), also when it had unsent changes of its own. |
| `finish_match` | **done** | One transaction: row locks on tournament and match, `finishGameRecord` joins the transaction (game history, per-game stats, **all-time stats of the players**, averages), the match result with legs/sets, advancement of the winner, final ranks, deletes the saved game. Settings and game id come from the match, not the client. Idempotent (`duplicate`), retried by `js/gameFinish.js` (entries have their own endpoint). `game_history.tournament_id/tournament_match_id` link the games. |
| Board page | **done** | `board.html?t=<id>[&board=<n>]` + `js/board.js`: board chooser, the matches of the board (Start / Resume / Take over), keypad QR codes (QR and/or chooser as set up), devices and keypads of the board, device name, "this is the Pi with the hardware keypad" for board 1, link to the display of the board. |
| Keypad pairing | **done** | `keypad.html?t=<id>&board=<n>&via=qr` or `?t=<id>&via=chooser` (`js/keypad.js`): `board_join` gives a keypad token (HMAC, 14 days, bound to tournament + board + device). `php/remote_keys.php` refuses keys for `t<id>-b<n>` without the token for exactly this board (403), also after the admin removed the keypad. A paired keypad cannot jump to another board (403). The pairing is remembered, the plain keypad address opens the same board; the "pairing" setting of the tournament decides whether QR, chooser or both are allowed. |
| Tournament page | **done** | Boards panel (match, scoring device, keypads with online dot, remove keypad, links to the board page and the display), "Score a match" button, per match: result by hand, reset (admin), board assignment (admin). |
| Shared | **done** | `js/device.js` (device id + name), `js/hostAddress.js` (LAN addresses + QR, also used by the "Phone Keypad" dialog). |
| Tests | **done** | `tests/php/tournament_play_test.php`: claims, lease expiry, take-over, finish (statistics, linking, idempotency, rejected winners/players), keypad token (board binding, admin token is not a keypad token, tampering, unpair), board assignment. The whole suite: 369 checks. |

### Verified in the browser (dev stack)

Board page, claim, play, simulated second device (take-over with PIN, resume from the server copy), finishing a match (history row with
tournament link, winner moved to the final, saved game deleted), keypad pairing (QR link, chooser, "already paired with board 1",
redirect from the plain address), key press with / without / wrong-board token, admin removes a keypad, normal game unchanged, 375 px width
without horizontal scroll.

### Known gaps / notes

- Not tried on real iPads, Fire TV and the Pi yet (see the checklist in tournament.md).
- A game that was finished on a device that lost its claim to another device in the meantime is rejected (409); this should not
  happen because the page stops scoring as soon as it learns that the match was taken over.
- The legs of a match with several sets are the legs of the last set (`currentNumberOfLegsWon`); the tie-break "leg difference" is exact for legs-only matches.
- iPad: the scoring page keeps the screen on (js/wakeLock.js); sound is played by the Pi, so no sound unlock is needed.
- Display of the boards and statistics of tournaments: phases 3 and 4.
## Phase 3 - Statistics (done)

| Item | Status | Details |
| --- | --- | --- |
| Tournament statistics | **done** | `php/lib/tournament_stats.php` (`GET php/tournament.php?action=stats&id=`): per player matches won/lost, legs, **tournament average** (points / darts over all games of the tournament), best game average, 180s, highest round, checkout rate, fastest win (darts); highlights (best average, highest round, most 180s, fastest win, biggest upset by seed, best checkout rate); path of every player through the draw; numbers per match. Calculated from `game_history.tournament_id` + `game_player_stats`; results entered by hand count for the match record but have no game numbers. |
| Tournament page | **done** | Highlights, statistics table (best value of a column in green, player column stays visible when scrolling on phones), bars of the tournament average, round robin head-to-head matrix, "tap a player for the way through the tournament". |
| Hall of fame | **done** | `GET ?action=hall`: winners/podium of finished tournaments and a table of titles, finals, podiums per player (guests left out). Shown in the Tournament tab of the start page. |
| Player statistics page | **done** | `php/playerStatsData.php` returns the tournament record per shown player (titles, finals, podiums, match record, last tournaments); `playerStats.html` shows a card "Tournaments" (hidden when nobody took part in one). |
| E-mail result | **done** | `POST {action: "email_result"}` (admin): `php/lib/tournament_mail.php` builds the mail in the look of the game report (final ranking, highlights, player table, average bars); to the administrator address of the mail settings, players with an address in blind copy. Button "E-mail result" on a finished tournament. |
| Layout fix | **done** | `.t-stack` is a `minmax(0, 1fr)` grid (wide tables no longer widen the page); selected player rows on the start page wrap their buttons on phones. |
| Tests | **done** | `tests/php/tournament_stats_test.php`; whole suite: 406 checks. |

Notes: the game history (`gameStats.html`) lists tournament games like every other game; "fastest leg / longest leg" is not available because legs are not stored per game.
## Phase 4 - Display (done, to be checked on the real screens)

| Item | Status | Details |
| --- | --- | --- |
| All boards | **done** | `display.html?t=<id>` (`js/displayTournament.js`, `css/displayTournament.css`): a tile per board (1-4) with the live score of the match (player names, remaining score, current thrower, last darts, checkout suggestion, legs/sets, average); idle boards show the next match or "Free"; the tiles use the biggest possible size (columns chosen like `fitBoard` in `js/display.js`). |
| Rotation | **done** | boards (40 s), bracket (12 s) or the table of a round robin (8 s); after the end the podium (15 s) and the bracket / table. URL parameters set the seconds (`&boards=40&bracket=12&standings=8&final=15`, 0 skips a view) or pin one view (`&view=boards\|bracket\|table\|final`). A match that starts or ends brings the boards back, with a banner ("A beats B 3:1"); 180s and won legs/sets of the boards are announced in the banner. |
| One display per board | **done** | `display.html?t=<id>&board=<n>`: the familiar scoreboard (`js/display.js`) of this board's channel; the top bar shows tournament and round; the waiting screen shows the next match of the board (or the winner when the tournament is over). The slides of the board display are described below (display slides). Sounds are only those of this board (the channel); the all boards display plays none. |
| Live state of all boards | **done** | `php/live_state.php?tournament=<id>` returns the states of boards 1-4 in one answer (long polling, version = sum of the board versions, last 5 events per board). The scoring page adds `tournament` (name, round, board) to its live state. A state counts only for the match with its game id (`T<id>M<match>`), old files do not show up. |
| Menu on the start page | **done** | "Live Display" opens a menu while a tournament runs (single game, all boards, board 1-4, each with open + copy link); without a running tournament it opens the display as before (`js/displayMenu.js`). The tournament page has a "Display" button, the board page a link to the display of its board. |
| Podium and table | **done** | Big winner screen, table with the latest results and the next matches, bracket scaled to the screen (`TournamentView.renderBracket`). |

Notes: the layout was checked at 1280x720, 1920x1080, portrait 600x900 and 375x700 (no overflow). Portrait screens show the tiles below each other with smaller type.

### Display slides (settings)

| Item | Status | Details |
| --- | --- | --- |
| Slides | **done** | live boards, bracket, standings, **highlights** (best average, highest round, most 180s, fastest win, upset, checkout rate) and **statistics** (players ranked by average with 180s, highest round, checkout %, legs, W-L), plus the podium when the tournament is over. Each slide is a full view with its own progress dots; slides without data (no game finished yet) or without meaning for the format (bracket for Swiss) are skipped. |
| Settings | **done** | Settings > Display > Tournament slides (`js/slideSettings.js`, `php/display_slides.php`, `php/lib/display_slides.php`, stored in `data/display_slides.json`): switch every slide on/off, seconds per slide (3-300), order with the arrows, "back to the defaults". Saved at once; the displays read it every 30 s. |
| One board | **done** | Replaces the old bracket overlay: the slides take over the whole screen (top bar stays) while the board is idle (default), also during the games, or never (Settings > Displays of a single board, or `&slides=idle\|always\|off`). |
| Bug fixed | **done** | The bracket was drawn over the tiles of the boards ("overlay"): `#tv-boards` set `display: grid` by its id, which won against the rule that hides inactive views. |

URL parameters still override the settings: `&boards=&bracket=&standings=&highlights=&stats=&final=` (seconds, 0 = skip), `&view=boards|bracket|table|highlights|stats|final` (one slide).

### Slides for the display of a single game (`display.html`)

| Item | Status | Details |
| --- | --- | --- |
| Slides | **done** | **Scoreboard** (the live display as before; without a game the waiting screen), **Highlights** of the running game (best average, highest round, 180s / 140+, best checkout rate, who leads, who is closest to the finish with the route), **Statistics** (score, average, leg average, 180s, highest round, checkout %, sets, legs), **Head to head** (club rank, games, wins, average, best, last five results and streak of every player, and the score of the players against each other) and **Records** of the club (best average, highest round, most 180s, best checkout rate, most wins, shortest game). Highlights and statistics come from the live state, head to head and records from `php/display_records.php` (the players of the running game by name, or the selected players on the waiting screen). |
| Settings | **done** | Settings > Display > Slides has a switch **Single game / Tournament**: on / off, seconds (3-300) and order of every slide, "back to the defaults" resets only the profile that is shown. Single game: **during the game and on the waiting screen** (default), only on the waiting screen, or never. Stored in the same file, key `game` (`php/lib/display_slides.php`). |
| Behaviour | **done** | Slides without data are skipped (no round played yet = no highlights). While the winner is celebrated the scoreboard stays. Same dots at the bottom as the tournament display. URL parameters: `&live=&highlights=&stats=&versus=&records=` (seconds, 0 = skip), `&view=highlights\|stats\|versus\|records`, `&slides=off\|idle\|always`. |
| Code | **done** | `js/displaySlides.js` (cards, table and the rotation, shared with the tournament display), `js/displayGame.js`, `js/display.js` publishes the state to it (`dart-state` event). The tournament display was moved to the shared parts and re-checked (all boards, board displays idle / always / off). |

The default for a single game is to rotate during the game as well (scoreboard 60 s, the others 10-12 s); choose "Only on the waiting screen" in
the settings to keep the scoreboard on screen during a game.

### Result view (leg / set / game won, `game.html`)

| Item | Status | Details |
| --- | --- | --- |
| Layout | **done** | The three winner pop-ups were replaced by one **result view** that fills the area below the header (`js/resultView.js`, `css/result.css`): winner and score of the leg / set / game on top (blue / purple / gold), up to three highlights (checkout route, average and darts, highest round, legs in the set), and a table of all players. No scrolling: the font follows the free height, columns and highlights drop out on narrower screens (tablet portrait: fewer columns, phone: one or two highlights and Player / Sets / Leg Ø / Game Ø, landscape phone: compact). |
| Buttons | **done** | **OK** (next leg / next set / new game, key `R` on the keypad) and **Undo** (back to before the winning dart). The finished **game** has no Undo (it is already saved); in a tournament match OK is "Back to board". The game shows "saving / saved / retry" for the server save. |
| Data | **done** | The result is calculated when the leg / set / game is won and stored in the undo snapshot (`pendingResult`), so undo, redo and a reload show exactly the same result (before, a restored set win showed reset values). The throw chart was dropped to avoid scrolling. |
| Checked | done | Fuzz runs with undo / redo / leg / set wins, rotation over full games, reload while a leg or set result is shown, tournament match game; 1280x800, 820x1180, 390x844 and 844x390 with 2-4 players. **Not tested on real iPad / iPhone / Pi.** |

### Dart Royale (game type "Dart Royale", `docs/royale.md`)

| Part | Status | Notes |
| --- | --- | --- |
| Rules engine | **done** | `js/royale.js` (pure, seeded, snapshot-safe) with `tests/js/royale_test.js` (rules, presets, retrieve flow, undo determinism, fuzz games). |
| Game page, display, phone keypad, Dartkeypad | **done** | `js/royaleGame.js`, `royaleView.js`, `royaleBoard.js`, `displayRoyale.js`, keypad keys 0 (Miss key: bank) / R (continue / darts out). |
| Settings and storage | **done** | Start page group, deck and handicap dialogs; `game_settings.royale_config` and `royale_player_stats` (migration 011). |
| Sounds | **done** | 15 `royale_*` sound events, spoken phrases (EN/DE, optional humour). |
| Statistics views | **open** | Stats are stored per game; no Royale report page or career view yet. Tournaments stay with 301 / 501 / 701. |
| Minigame expansion and Arcade | **done** | 36 shared rules handlers and card designs, live scoring, dashboard settings and practice, standalone single games and random tournaments, deterministic recovery and SQLite result journals. See [the minigame guide](minigames.md). Camera integration is deferred. |
| Minigame balancing | **done** | Seeded 100,000-game validation through the production engine. The simulator reports draw frequency, fairness, throw counts, rewards, and player skill and risk comparisons. |

### Connect Four Darts (game type "Connect Four", `docs/connectFourGame.md`)

| Item | Status | Details |
| --- | --- | --- |
| Rules | **done** | `js/connectFour.js`: pure functions without DOM (tested with node). Matrix 4-8 x 4-8 (default 4 x 5) of singles / doubles / triples in any combination (at least one), drawn at random but evenly (no target more than `ceil(fields / targets) + 1` times) and **stored in the game state** (a reload sees the same matrix). A dart claims a free field with exactly its number and multiplier; with "doubles and triples count as singles" a double / triple falls back to a free single field of the number when no exact field is free (exact fields always first). A miss, the bull and a number without a free field use up the dart. Four in a row (horizontal, vertical, both diagonals) wins the leg. A **draw** as soon as no line of four is possible any more (every line has cells of both players; free fields may be left, a full matrix is the special case; the win is checked first): nobody gets the leg, the leg is played again with a new matrix and the other player starting. Legs / sets: the normal format (First to / Best of), the starter alternates every leg. 2 to 4 players (blue, red, purple, orange). |
| Keypad | **done** | The keys are the same everywhere (hardware keypad, phone keypad, on-screen keypad). One field fits: claimed at once. Several fit: mode `FIELD_SELECTION`, the fields get green badges 1, 2, 3 ... in row-major order and **the next key is the field number**, not a dart (the keypad has 1-9, 0 = 10, A-J = 11-20; at most 20 fields can match). A selection is no dart. Wrong keys, Double, Triple, Bull and Miss are refused while choosing, **Undo cancels** the selection without using up a dart. The prompt says `ENTER DART` or `SELECT FIELD - D20`. The phone keypad shows the prompt, lights up the field numbers and dims the other keys; the display of the hardware keypad shows `PICK 1-3`. |
| Game page | **done** | `game.html`: `js/connectFourGame.js` (`ConnectFourGame extends GameData`: snapshots / undo / redo, saved game, resume, result view, finishing the game) and `js/connectFourView.js` (players, matrix, prompt) with `css/connectFour.css` (scoreboard colours of the three themes). The matrix is never clicked. The keyboard button of the title bar shows / hides the on-screen keypad as in every game (on small screens it is a sheet over the lower edge that shrinks to the field numbers while choosing). Undo restores fields, player, dart and the leg / set status; a pending selection is saved with the game. Layout: matrix next to the players from an aspect ratio of 1:1 (stacked on portrait screens); the status card is hidden in Connect Four and Cricket (messages appear in the prompt for a few seconds) and the title text is hidden below 900 px so the title bar stays on one row. |
| Settings | **done** | Start page: "Connect Four" in the game type; it replaces the check-in / check-out rules by rows, columns, the three target kinds and "doubles and triples count as singles". Stored in `game_settings.connect_config` (JSON, added automatically on older databases; `php/game_settings_schema.php` checks it, a wrong request is refused with 400). The game type id is `connect4` because `game_type` is a `varchar(10)`. |
| Display and statistics | **done** | `display.html` shows the matrix, the players and the field selection (`js/displayConnect.js`); the slides and the ticker are about darts scores and stay off. A finished game is recorded in `game_history` / `game_player_stats` but **not counted in the darts statistics** (`players` all-time values, averages, `php/stats_lib.php`). Tournaments stay with 301 / 501 / 701. |
| Checked | done | `tests/js/connect_four_test.js` (rules, draw detection, 187,000 checks) and the PHP tests; in the browser at 1280x800, 820x1180, 390x844, 844x390 and the three themes: field selection with the numbers 1-3, wrong keys, Undo as cancel, reload during a selection, win by selection, undo / redo of a won leg, leg / game result, draw and replay, phone keypad, display at 1920x1080, settings page. **Not tested on the ESP32 DartPad, real iPad / iPhone / Pi.** |
### Cricket (game type "Cricket")

| Item | Status | Details |
| --- | --- | --- |
| Rules | **done** | `js/cricket.js`: pure functions without DOM (tested with node, `tests/js/cricket_test.js`). Numbers 20, 19, 18, 17, 16, 15 and the bull; a single is one mark, a double two, a triple three (single bull one, double bull two, no triple bull), three marks close a number. Every other number and a miss use up the dart. Marks beyond the third score the number (25 for the bull) while at least one opponent has not closed it; a number that everybody closed is dead. Variants (`game_settings.cricket_config`, `{"variant": ..., "numbers": "classic" | "custom" | "random", "customNumbers": [six numbers 1-20], "bullLast": false}`): **standard** (points for the thrower, highest score wins), **cut-throat** (the points go to every opponent who has the number open, lowest score wins), **no score** (first to close everything wins). The targets are six numbers and the bull: classic 20-15, six picked numbers (dialog on the start page) or six random numbers per leg; "bull last" makes bull hits count only after the player closed all other numbers. The board shows the leg MPR and the game MPR. Per-number hit statistics of reports still cover 15-20 and the bull only. A player wins as soon as he has closed all seven numbers and, in standard / cut-throat, has at least as many / at most as many points as every opponent. Legs / sets as in every game (First to / Best of), the starter alternates every leg, 1 to 4+ players. |
| Game page | **done** | `js/cricketGame.js` (`CricketGame extends GameData`: snapshots / undo / redo, saved game, resume, result view, finishing the game, marks per round), `js/cricketBoard.js` (the board: numbers in the middle, the marks of every player beside them as / X and a circled X, points or closed numbers, marks per round, the darts of the visit; green frame = closed by this player but still open for an opponent, gold = leader) and `js/cricketView.js` (board, prompt, on-screen keypad 20-15, Bull, Double, Triple, Miss, Undo, Redo) with `css/cricket.css`. On small screens the keypad is a sheet over the lower edge. |
| Settings | **done** | Start page: "Cricket" in the game type; it replaces the check-in / check-out rules by the scoring variant. `php/game_settings_schema.php` (`cricketConfigClean`, column added automatically on older databases), the game type id is `cricket`. |
| Display and statistics | **done** | `display.html` draws the same board from the live state (`state.cricket`, `js/displayCricket.js`, bigger for the beamer); the winner overlay shows marks per round. The first state of a display that loads slowly is now drawn too (Connect Four had the same race). The phone keypad shows the points, the marks of the visit and the open numbers. Two sound events (Settings -> Sounds, `audio/events/cricket_open/`, `cricket_closed/`): a number that a player closes while it is still open for the others, and a number that the last player closes (dead). A finished game is recorded (`game_average` = marks per round, `total_game_points` = points) but, like Connect Four, **not counted in the darts statistics** (`players` all-time values, averages, `php/stats_lib.php`, `gfCountsForAverages`). Tournaments stay with 301 / 501 / 701. |
| Checked | done | `tests/js/cricket_test.js` (rules, variants, random games, 900,000 checks) and the PHP tests; in the browser at 1280x720, 1920x1080, 390x844 with 2 and 4 players, standard / cut-throat / no score: marks, closing, points, undo / redo, leg and game result, resume, new game, game recorded on the server, display with the winner overlay, settings. **Not tested on real iPad / iPhone / Pi / ESP32 DartPad.** |

## Phase 5 - More formats (done: double elimination, groups + knock-out, Swiss system)

| Item | Status | Details |
| --- | --- | --- |
| Engine | **done** | `php/lib/tournament_engine.php`: `tournamentNormalize` now repeats until nothing changes and knows "dead" slots (the loser of a bye does not exist), so byes can empty whole lines of a losers bracket. New match stages `L` (losers bracket), `F` (grand final, round 2 = bracket reset), `G1..G8` (groups); new feed kinds `A`/`B` (same player as in the grand final) and slot references `p1_ref`/`p2_ref` ("G2:1" = first of group 2). `tournamentSettle` fills the knock-out stage when a group is finished. |
| Double elimination (4-32 players) | **done** | Winners bracket + losers bracket (drop-ins in reversed order against early rematches) + grand final + optional bracket reset (skipped when the winners bracket player wins the grand final). Places: grand final, then by the losers bracket round of the second defeat. Bracket drawn with the losers bracket below and the final at the right. |
| Groups + knock-out (6-32 players) | **done** | 2-8 groups of 3-5 players (snake seeding, "automatic" = about four each), round robin in each group, the first one or two move on; the knock-out stage is drawn at once with placeholders ("Group A · 1st") and crossing so that group games are not repeated in round 1; optional third place match; points per win as in the round robin. Players that did not move on are placed after the others by their position in the group. |
| Swiss system (4-32 players) | **done** | `php/lib/tournament_swiss.php`. A fixed number of rounds (automatic: ceil(log2 n), 2-9, at most n-1). Round 1 pairs the upper half of the seeds with the lower half; every following round is paired when the round before is finished, by points (then Buchholz, leg difference, legs, average, seed), nobody meets twice while that is possible (backtracking, a rematch only as last resort). All matches of all rounds exist from the start; later rounds are empty (`p1_ref = "S"`) and are filled by `tournamentPairSwiss`. Odd number of players: one bye per round (counts as a win; nobody gets a second before everybody had one; the bye slots are not counted as matches). Table with Buchholz column; places = table order. |
| Match settings | **done** | Blocks per format (`setting_rounds`): single elimination keeps the round number as key; double elimination `W1..`, `L1..`, `F1`; groups `G` (all group games) and `W1..` for the knock-out rounds. |
| Pages | **done** | Setup wizard (format choice, groups / advance / bracket reset options, review with group tables and bracket), tournament page (groups with the players that move on highlighted, group matches, knock-out as bracket or list), display (rotation boards - table (groups) - bracket), match cards and statistics use the round name of the server (`round_name`). |
| Tests | **done** | `tests/php/engine_formats_test.php` (structure, every size 4-32 played with random results, places, groups, byes in the knock-out stage), `tests/php/tournament_formats_test.php` (database, settings per block, reset, group → knock-out, validation). The whole suite: 1519 checks; Swiss: `tests/php/engine_swiss_test.php` and the database tests. |

Notes: the matrix "head to head" is only shown for the round robin. The Swiss table has no head-to-head tie-break (Buchholz and leg difference decide).
See [tournament.md](./tournament.md), sections 9, 11 and 6.
