# Tournaments - feasibility study and implementation notes

Status: **study; phase 0 (foundation) is implemented, see [progress.md](./progress.md).** This file collects everything that is needed to build tournaments
so the work can be split into small, safe steps.

## 1a. Decisions taken (2026-11-02)

| Question | Decision |
|---|---|
| Formats of the first release | **Single elimination and round robin.** Double elimination, groups + knockout and Swiss follow later (engine is built so they can be added without changing the API). |
| Tournament games and the all-time player statistics | **They count.** No per-tournament switch (the column `counts_for_all_time` of the first draft is dropped; it can be added later if ever needed). |
| Scoring device | **Both modes, per board** (section 4.5): *combined* (one iPad runs the scoring page and shows the on-screen keypad) or *split* (one client shows the scoring page, a second device is the keypad of that board). |
| Boards | **Maximum 4 boards** per tournament, each with its own independent scoring page and its own independent keypad. The **hardware keypad on the Pi belongs to board 1 only**; keypads of the other boards are phones/tablets that are paired with a specific board (section 4.5). |
| Displays | **One display for all boards and additionally one display per board** (`display.html?board=<n>`). The display to open is selectable on the start page (menu next to *Live Display*: all boards / board 1-4). A keypad paired with a board works **only on that board** (enforced by the server, section 4.5). |
| Match settings per round | **Required in the first release** (e.g. best of 3 early, best of 5 semi final, best of 7 final; for round robin one setting for all rounds). |
| Player limits, guests | 2-32 players for single elimination, 3-12 for round robin. **Guests can be created on the fly** during tournament setup (section 8). |
| Admin PIN | **Yes.** Set during the tournament setup; afterwards only the admin (PIN) can change the tournament (section 4.6). |
| Seeding | **Random, manual (drag and drop) or by average** (all-time average from the players table). |
| Round robin tie-break | **Points, leg difference, legs won, head-to-head, average** (in this order). |
| Keypad pairing | **QR/link per board and the "Which board?" chooser, selectable in the tournament setup** (`QR only`, `Chooser only`, `Both`; default both). |

## 1. Verdict

**Feasible, but it is not a feature that can simply be added on top.** Today a game is owned by the browser that plays it
(state in `localStorage`, global single-row tables for players and settings, one live-state file, one keypad queue).
Tournaments need the opposite: a *match* that lives on the server, can be played on any client (iPad/iPhone), survives a power
loss, and runs next to other matches on other boards.

The good news: the pieces that are needed already exist in a form that can be generalised.

| Need | Already there | What is missing |
|---|---|---|
| Resume a running game | `js/activeGame.js` serialises the whole `GameData` (incl. undo snapshots, `buildState`) and restores it (`restore`) | The checkpoint only lives in the browser's `localStorage` of one device |
| Several clients watching/controlling | Long polling in `php/live_state.php` and `php/remote_keys.php` | Both are singletons (one file / one queue), no notion of "which game / board" |
| Game results and statistics | `game_history`, `game_player_stats`, `stats_lib.php`, `stats_profiles.php` aggregate from stored games | No link between a game and a tournament; the finish flow is not atomic (see risks) |
| Display | `display.html` + `js/display.js`, driven by `live_state.php` | Shows exactly one game; no multi-board or bracket view |
| Phone/tablet input | `keypad.html` -> `php/remote_keys.php` -> game page | Keys are not addressed to a board/match |

Recommended order: first build the **foundation** (server-side match state, atomic finish, addressed channels). It also improves
normal games (resume on another device, no data loss when iOS clears `localStorage`). Then add the tournament engine on top.

## 2. What the code does today (findings that drive the design)

1. **Game state is client-only.** `js/activeGame.js` stores `dartscorator.activeGame.v1` in `localStorage`; `js/game.js` (top)
   restores it when `?resume=1` or a saved game exists. Another device cannot resume it. iOS/Safari may also evict
   `localStorage` (ITP, low storage), so an iPad must not be the only place a running match exists.
2. **Players and settings are global singletons.** `php/save_selected_players.php` does `TRUNCATE selected_players`
   (constant `game_id = 1`), `php/save_settings.php` does `TRUNCATE game_settings`. `js/loadData.js` (`loadSettings()`,
   `loadPlayers(url)`) reads them when a game starts. A tournament match needs *its own* players and settings. `loadPlayers`
   already accepts a URL, `loadSettings` does not (needs a parameter).
3. **The finish of a game is client-orchestrated and not atomic.** `GameData.finishGame` (`js/GameData.js`, around the
   `game_win` sound) calls, one after the other: `updatePlayersAllTimeStats()` (-> `php/updatePlayerAllTimeStats.php`),
   `recordGameCompletion()` (-> `php/recordGameCompletion.php`), `storePlayerAverage.php` per player, optional e-mail. A crash or
   power loss between these calls leaves half-written statistics; retrying can double count.
4. **All-time statistics are written as absolute values computed in the browser.** `updatePlayersAllTimeStats()`
   (`js/playerStats.js`) adds the game to the values loaded at game start and `updatePlayerAllTimeStats.php` does
   `UPDATE players SET allTimeX = ?`. Two clients that finish at the same time can overwrite each other (lost update).
   For tournaments the finish must happen **on the server in one transaction**, ideally with increments or by recomputing from
   `game_player_stats` (which `stats_lib.php` can already aggregate).
5. **`php/recordGameCompletion.php` builds SQL by string interpolation** (`{$gameInfo['numSets']}`, `{$gameInfo['winnerId']}`
   are not cast). It should be replaced by a prepared-statement library function when it is reused (also a security fix).
6. **`php/live_state.php`** keeps one JSON file (`data/live_state.json`, max 200 KB) with a version counter and long polling.
   `js/liveState.js` publishes from the game page; `js/display.js` renders exactly one game.
7. **`php/remote_keys.php`** is one key queue (`data/remote_keys.json`); `js/keyserverConnect.js` `listenToRemoteKeys()` polls it.
   The hardware keypad (`RP5/server`, WebSocket) is also global.
8. **There is no authentication anywhere** (home network assumption). Anybody on the LAN can claim a match or change a result.
9. **Long polling holds one Apache/PHP worker per waiting client.** Fine for a few clients; with 8+ iPads plus displays on a
   Raspberry Pi 3 (1 GB) keep `wait` short (<= 10-15 s) and keep the poll query cheap (single indexed `SELECT version`).

## 3. Requirements (from the discussion)

- A **Tournament tab** in the game settings (next to the existing *Match* settings): name, format, number of players, seeding,
  match settings per round, number of boards.
- Players are chosen from the existing **all players list** (the Add/Edit Players dialog gets a "select N players" mode).
- Classic formats (see section 6).
- **Multi-client:** another client (iPhone/iPad) shows the playable matches of the tournament, claims one and plays it there,
  with **resume**, also after a power loss or a crashed browser.
- **Persistence:** tournament and running matches are stored in the database; nothing important lives only in a browser or in
  a file that is lost on power loss.
- **Statistics for tournaments** (new) plus the normal per-game statistics.
- **Graphical bracket** with scores (live), usable on the PC, tablets and on the display.
- **Display extension:** `display.html` shows the players of the running matches per board and shows the bracket / standings
  from time to time.

## 4. Architecture

```
 iPad / iPhone (scorer)          PC (admin)                 Display (beamer / Fire TV)
 tournament.html (match hub)     index.html -> Tournament   display.html (boards + bracket)
 game.html?match=<id>            tournament.html?id=
        |  claim / heartbeat / checkpoint / finish  |            | long poll (version)
        +----------------------+--------------------+------------+
                               v
                      php/tournament.php  (+ php/lib/*.php)
                               v
                      MariaDB: tournaments, tournament_players, tournament_matches,
                               match_state, game_history (+tournament link), game_player_stats
```

Principles:

- **The server owns the truth.** The browser keeps a working copy (and `localStorage` as an offline buffer), but every turn
  is checkpointed to the server.
- **Everything that changes a tournament goes through one PHP entry point** with a transaction and a `version` counter on the
  tournament. Clients and displays long-poll that version (same pattern as `live_state.php`).
- **Matches are addressed by id.** `game.html?match=<id>` loads players and settings of the match, not the global singletons.
- **Pure engine, thin API.** Bracket generation, advancing winners and standings are pure functions (no DB, no HTTP) so they
  can be tested on their own (CLI PHP tests, see section 12).

### 4.1 Checkpoints and resume (the core of the multi-client requirement)

- Table `match_state(match_id PK, state LONGTEXT/JSON, version INT, updated_at)`. `state` is the same JSON that
  `activeGame.js` already builds (`buildState`), optionally with only the last ~5 undo snapshots to keep the row small
  (the localStorage version keeps 30).
- **When to save:** after every completed turn (3 darts or bust) and debounced (~1 s) after every dart; on `pagehide` /
  `visibilitychange` with `navigator.sendBeacon`. Worst case after a crash: the last one or two darts have to be re-entered.
- **Optimistic locking:** every save sends the `version` it started from; the server rejects stale writes (HTTP 409). This
  prevents two devices from silently overwriting each other after a take-over.
- **Offline tolerance:** if the iPad loses Wi-Fi, scoring continues from `localStorage`; checkpoints are queued and sent when
  the connection returns. If the match was taken over meanwhile, the 409 tells the old device to stop ("this match is now
  played on another device").
- **Resume:** `game.html?match=<id>` -> `claim` -> if `match_state` exists, restore it with the existing code path of
  `DartScoratorActiveGame.restore(gameData)` (fed from the server instead of `localStorage`), otherwise start fresh with the
  match settings. This also works after power loss of the Pi:
  InnoDB has the last committed checkpoint.
- The normal single game can use the same checkpoint table (`match_id` NULL, a `game_key`) so *normal* games become resumable
  on another device too. Optional, but it falls out of the foundation for free.

### 4.2 Claiming a match (who is playing it)

- `claim(match_id, client_id, label)` sets `claimed_by`, `claim_expires = now + 45 s`; the scorer calls `heartbeat` every
  ~15 s. A claim that is not renewed expires, so a dead iPad does not block the match.
- Another client sees "Playing on iPad 1" and may **take over** after the lease expired, or immediately after a confirmation
  ("Take over from iPad 1?"). The old device is stopped by the version check (section 4.1).
- `client_id` is a random UUID in `localStorage` plus a human label ("iPad Board 2") chosen once. If the iPad lost its
  `localStorage`, it simply takes over its own match like any other client.
- One client can claim only one running match at a time (it is a single scorer).

### 4.3 Finishing a match (atomic and idempotent)

`finish_match(match_id, payload)` = **one DB transaction**:

1. verify the caller holds the claim (or admin override),
2. insert `game_history` + `game_player_stats` (same payload the client sends to `recordGameCompletion.php` today),
   `game_id` is deterministic (`T<tid>M<mid>`) so a retry after a lost response is a no-op (`INSERT ... ON DUPLICATE`/check),
3. update all-time player statistics **server-side** (increments or recompute from `game_player_stats`; never absolute values
   from a client),
4. store `player_averages` (what `storePlayerAverage.php` does),
5. set the match to `finished`, write result (winner, legs/sets per side), delete `match_state`,
6. advance the winner (and for double elimination the loser) into the next match slots, mark the next match `ready` when both
   slots are filled, update standings for round robin,
7. increment `tournaments.version`.

The e-mail summary and sounds stay client/after-commit actions and are not part of the transaction.

### 4.4 Live state per board

- Generalise `live_state.php` with a channel: `?channel=board-2` (default `main`, so today's single game keeps working unchanged;
  **implemented in phase 0**, see `js/channel.js`).
  Storage: either one JSON file per key in `data/live/` or a small table `live_state(key PK, json, version)`. A table is
  recommended (consistent with the rest, atomic, no file locking), but the single-game path can stay on the file.
  In a tournament the key is `t<tournamentId>-b<boardNo>`.
- A tournament display needs *all* running boards: `live_state.php?tournament=<id>` returns the live states of all running
  matches of the tournament (at most 4) plus the tournament `version`.

### 4.5 Boards, scoring pages and keypads (max. 4 boards)

A **board** (1-4) is a physical dartboard. At any time a board has at most one running match, one *scoring page* and zero or
more *keypads*. The scoring page and the keypad are independent roles that may sit on the same device or on different ones:

| Mode | Devices | How it works |
|---|---|---|
| **Combined** | one iPad | `game.html?match=<id>` is the scoring page and shows its on-screen input (the existing "Show or hide the on-screen input" button), no relay needed |
| **Split** | scoring page on device A (PC, TV, second iPad, the Pi screen), keypad on device B (phone/iPad) | `keypad.html` sends keys for **board N**; the scoring page that holds board N's match polls the relay for board N |
| **Pi board (board 1)** | scoring page on the Pi (or any client on board 1) + the hardware Dartkeypad | keys arrive through the WebSocket keyserver; phone keypads can additionally be paired with board 1 |

Rules:

1. **Keypads are addressed to a board, not to a match.** The key relay (`php/remote_keys.php`) gets `?board=<key>` and keeps one
   queue per key (`data/remote_keys.json` becomes one file/table row per key; the default key `main` keeps the current
   single-game behaviour). A keypad stays valid while matches on the board change; whoever currently runs the board's match
   consumes the keys.
2. **The hardware keypad belongs to board 1 only.** Today *every* game page opens the keyserver WebSocket
   (`listenToKeyserver()` in `js/keyserverConnect.js`, called from `js/game.js`), so an iPad playing board 3 would also react to
   keys of the Pi keypad. In tournament mode the WebSocket is only opened by a scoring page that is on board 1 **and** runs on
   the Pi host (flag `hardware_keypad` of the board, set only for board 1), and `listenToRemoteKeys()` polls only the key of its
   own board. Boards 2-4 can only be fed by paired phone/tablet keypads or the combined on-screen input.
3. **Pairing a keypad with a board.** Which methods are offered is a tournament setup option `keypad_pairing` =
   `qr` | `chooser` | `both` (default `both`):
   - **QR/link:** the tournament page shows a card per board with a **QR code and link** `keypad.html?t=<id>&board=<n>`
     (generated with the existing `js/keypadQr.js`), plus a second QR for the *scoring page* of that board
     (`tournament.html?id=<id>&board=<n>`, see the hub in section 8);
   - **Chooser:** `keypad.html?t=<id>` without a board asks on first open "Which board?" (buttons 1-4, only the boards of the
     running tournament) and remembers the choice in `localStorage`; a "Board 2" badge stays visible. With `qr` only, a keypad
     opened without a board shows "Scan the QR code of a board" instead of the chooser;
   - the keypad shows the live state of **its** board (current player, remaining score, "next match: A vs B"), because
     `js/keypad.js` already reads the live state (`live_state.php`), only with the board key;
   - the keypad sends a presence heartbeat; the admin page shows per board: scoring page (who, last seen), keypad(s) (last seen),
     hardware keypad (board 1). A keypad without a scoring page shows "No scoring page on this board - open the board link
     on a device that should score" (a keypad can never score by itself, the game logic runs in the scoring page).
   - **A keypad works only on its own board - enforced by the server, not just by the page.** `board_join` (role `keypad`)
     returns a signed **keypad token** bound to `(tournament, board)`. `remote_keys.php` accepts a `press` for the key
     `t<id>-b<n>` only with a valid token for exactly that board and answers 403 otherwise; a keypad cannot be redirected to
     another board by editing the URL. Once paired, a keypad is locked to its board; changing the board needs the admin PIN
     (section 4.6) so a keypad cannot wander between boards during a match.
   - A new/changed match on a board does not unpair the keypad (the pairing is with the board).
4. **Board assignment of matches:** the scheduler gives the next `ready` match to a free board (lowest number first); the
   admin can pin a match to a board. A scoring page claims *a match on its board*; when a match ends, the same page/keypad
   pair simply continues with the next match of the board (hub shows "Next: A vs B - Start").
5. **A board without a scoring page** is shown in the admin overview as "waiting for a scoring device"; its matches stay `ready`
   and can also be claimed by any other client from the hub.

Data: besides `tournament_matches.board` a small presence table is needed (section 5, `tournament_board_clients`). It is
ephemeral information (leases/heartbeats) and does not have to survive a restart.

### 4.6 Admin PIN

- **Set during the tournament setup** (PIN + confirmation, 4-8 digits, required). Stored only as a hash
  (`password_hash`) in `tournaments.admin_pin_hash`; the PIN itself is never stored or logged.
- **What needs the PIN (admin actions):** change the tournament in any way after creation - edit settings, players, seeding and
  per round match settings (only before the start), start, abort, delete, `set_result`, `reopen_match`, `assign_board`,
  changing the board of a paired keypad, resetting a claim of a match that is running elsewhere ("force take-over"),
  changing the PIN.
- **What does not need it:** playing - claim, checkpoint, finish of the claimed match, keypad input, viewing the bracket and the
  displays. Anybody on the network can watch and score; only the organiser can change the tournament.
- **Unlock flow:** `unlock(pin)` -> the server verifies the hash and returns a short-lived **admin token** (signed with a
  server secret kept in `data/tournament_secret`, valid ~30 min, renewed on use). The browser keeps it in `sessionStorage`
  (gone when the tab closes) and sends it with admin calls. The UI shows a lock icon; admin buttons ask for the PIN on demand.
- **Brute force:** at most 5 wrong PINs, then a growing delay (stored per tournament and per client IP); every failure is logged.
- **Forgotten PIN:** a CLI script `scripts/reset-tournament-pin.php <tournamentId>` (needs shell access to the Pi/container)
  sets a new PIN; nothing is lost.
- The existing app has no login at all; this PIN protects tournaments only and is intentionally not a general user system.

## 5. Data model (draft)

Create with the existing pattern: add to `sql/schema.sql` (fresh installs, Docker init) **and** an `ensure...()` migration
function like `php/game_settings_schema.php` so existing databases upgrade on first use.

```sql
CREATE TABLE tournaments (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  format        VARCHAR(20)  NOT NULL,   -- single_elim | double_elim | round_robin | groups_ko | swiss
  status        VARCHAR(12)  NOT NULL DEFAULT 'setup',  -- setup | running | finished | aborted
  boards        TINYINT      NOT NULL DEFAULT 1,     -- 1-4
  admin_pin_hash VARCHAR(255) NOT NULL,            -- password_hash of the admin PIN (section 4.6)
  keypad_pairing VARCHAR(8)  NOT NULL DEFAULT 'both',   -- qr | chooser | both
  settings      JSON         NOT NULL,   -- seeding mode, third place, points, tiebreakers, round_settings[] (per round match settings)
  version       INT          NOT NULL DEFAULT 0,   -- +1 on every change, polled by clients/displays
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  started_at    DATETIME NULL,
  finished_at   DATETIME NULL,
  winner_id     INT NULL
);

CREATE TABLE tournament_players (
  tournament_id INT NOT NULL,
  player_id     INT NOT NULL,
  seed          INT NOT NULL,
  group_no      TINYINT NULL,
  final_rank    INT NULL,
  PRIMARY KEY (tournament_id, player_id),
  FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE,
  FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
);

CREATE TABLE tournament_matches (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  tournament_id INT NOT NULL,
  stage         VARCHAR(8) NOT NULL,      -- W (winners/main) | L (losers) | G<n> (group n) | F (final) | 3 (third place)
  round         INT NOT NULL,
  slot          INT NOT NULL,             -- position inside the round (for drawing)
  p1_id         INT NULL, p2_id INT NULL, -- NULL until known (previous matches) or bye
  p1_from       INT NULL, p2_from INT NULL,        -- match whose winner/loser feeds this slot
  p1_from_kind  CHAR(1) NULL, p2_from_kind CHAR(1) NULL,   -- 'W' winner of / 'L' loser of
  status        VARCHAR(10) NOT NULL DEFAULT 'pending',    -- pending | ready | running | finished | bye
  board         TINYINT NULL,             -- assigned board (NULL = any)
  settings      JSON NOT NULL,            -- gameType, format, sets, legs, checkin, checkout for this match
  claimed_by    VARCHAR(40) NULL, claim_label VARCHAR(40) NULL, claim_expires DATETIME NULL,
  game_id       VARCHAR(50) NULL,         -- -> game_history.game_id once finished
  winner_id     INT NULL,
  p1_legs INT NULL, p2_legs INT NULL, p1_sets INT NULL, p2_sets INT NULL,
  started_at DATETIME NULL, finished_at DATETIME NULL,
  KEY (tournament_id, status),
  FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE
);

CREATE TABLE match_state (
  match_id   INT PRIMARY KEY,
  state      LONGTEXT NOT NULL,           -- GameData checkpoint (JSON)
  version    INT NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (match_id) REFERENCES tournament_matches(id) ON DELETE CASCADE
);

ALTER TABLE game_history
  ADD COLUMN tournament_id INT NULL,
  ADD COLUMN tournament_match_id INT NULL,
  ADD KEY (tournament_id);

ALTER TABLE players ADD COLUMN is_guest TINYINT(1) NOT NULL DEFAULT 0;   -- created on the fly in a tournament setup

-- who is attached to a board right now (heartbeats, ephemeral)
CREATE TABLE tournament_board_clients (
  tournament_id INT NOT NULL,
  board_no      TINYINT NOT NULL,                 -- 1-4
  role          VARCHAR(8) NOT NULL,              -- scorer | keypad
  client_id     VARCHAR(40) NOT NULL,
  label         VARCHAR(40) NULL,                 -- "iPad Board 2"
  last_seen     DATETIME NOT NULL,
  PRIMARY KEY (tournament_id, board_no, role, client_id),
  FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE
);
```

Notes:

- `game_history` / `game_player_stats` stay the single source for per-game statistics, so every existing statistics page keeps
  working; tournament statistics are *queries filtered by `tournament_id`* through `stats_lib.php`.
- A bye is a `tournament_matches` row with status `bye` and the advancing player already set (keeps the bracket drawing simple).
- `settings` per match allows the classic "longer matches in later rounds" (e.g. best of 3, best of 5 semi final, best of 7
  final) without extra tables.
- Deleting a player is cascaded; protect running tournaments (refuse to delete players that are in a running tournament).

## 6. Formats and algorithms

All generators are pure functions `(players[], options) -> {matches[]}` with `p1_from/p2_from` links, so advancing a winner is
the same code for every format.

| Format | Players | Release | Notes |
|---|---|---|---|
| **Single elimination** | 2-32 | **1st release** | Bracket size = next power of two, byes for the top seeds. Standard seeding (1 v n, 2 v n-1, ...). Optional 3rd place match. Seeding modes: random, by all-time average, manual. |
| **Round robin** ("jeder gegen jeden") | 3-12 | **1st release** | Circle method for the schedule, optional double round. Standings: points (win 2 / loss 0, configurable), then leg difference, legs won, head-to-head, average. |
| Double elimination | 4-32 | **built (phase 5)** | Winners + losers bracket + grand final (optional bracket reset). Loser of a winners match feeds a defined losers-round slot (standard mapping table). |
| Groups + knockout | 6-32 | **built (phase 5)** | Groups sized 3-5, top 1-2 advance; crossing rule (A1 v B2, B1 v A2) to avoid early rematches; knock-out stage generated when the group stage is finished (or pre-created with placeholders). |
| Swiss | 4-32 | **built (phase 5)** | Pairings per round by score. |

Per round the admin can override the match settings (e.g. legs). Matches of a round are scheduled to free boards by
`(round, slot)`; the admin may pin a match to a board.

Draws: darts matches normally have no draw (a winner is always decided) - draws only matter if a "time limited" mode is added
later; leave out.

## 7. API (`php/tournament.php`, JSON, all POST except reads)

| Action | Who | Purpose |
|---|---|---|
| `list` / `get&id=` | all | tournaments / one tournament with players, matches, standings, `version` (never returns the PIN hash) |
| `poll&id=&since=` | all | long poll on `tournaments.version` (<= 10-15 s) |
| `unlock` | admin | verify the PIN, return a short-lived admin token (section 4.6) |
| `create` | setup | creates tournament + players (incl. guests) + generated matches (status `setup`) and stores the PIN hash |
| `update`, `reseed`, `delete`, `set_pin` | admin | edit/delete (edit only in status `setup`; delete also later with confirmation) |
| `start` | admin | status `running`, matches without open slots -> `ready` |
| `claim`, `heartbeat`, `release` | scorer | lease handling (section 4.2) |
| `match_players&id=` | scorer | players + settings of one match for `game.html?match=` (replaces the global singletons) |
| `checkpoint` | scorer | save `match_state` with version check (409 on conflict) |
| `finish_match` | scorer | atomic finish (section 4.3), idempotent |
| `set_result` / `reopen_match` | admin | correct a wrong result (reopen = revert advancement if the next match is not started) |
| `assign_board` | admin | pin match to a board (1-4) |
| `board_join`, `board_heartbeat` | scorer, keypad | register a device as scorer/keypad of a board, presence for the admin overview (section 4.5) |
| `boards&id=` | all | per board: current/next match, scoring page and keypad presence, QR/links |
| `abort` | admin | status `aborted` (matches and statistics are kept) |
| `update` | admin | only in status `setup`: same fields as `create` (+ optional `new_pin`); the draw is made again, guests that were removed are deleted. The tournament page has an **Edit** button that opens the setup wizard (`index.html?edit=ID`) filled with the tournament |

Implement against a small library (`php/lib/tournament_engine.php` pure logic, `php/lib/tournament_repo.php` DB) so the entry
point stays thin. Use prepared statements and transactions everywhere.

## 8. Client flows

- **Create** (index.html, Game settings -> *Tournament* tab; the existing panel becomes tabs *Match* | *Tournament*). A short
  wizard inside the tab:
  1. **Basics:** name, format (single elimination | round robin), number of boards (1-4), **admin PIN + confirmation**,
     **keypad pairing** (`QR only` | `Chooser only` | `Both`), optional "third place match" (single elimination).
  2. **Players:** number of players (2-32 single elimination, 3-12 round robin) and *Select players* - the Add/Edit Players
     dialog in "select exactly N" mode (counter "5 / 8"). **Guests can be created on the fly** (name, e-mail optional): a guest
     is a normal row of `players` (so statistics and the all-time values work), optionally flagged `is_guest` so it can be hidden
     from the all-players list later. **Seeding:** `Random` | `By average` (all-time average, new players last) | `Manual`
     (drag and drop list, the bracket preview updates).
  3. **Match settings per round:** a table with one row per round (names from the format: Round of 32/16, Quarter finals,
     Semi finals, Final, 3rd place; round robin has one row for all rounds). Each row has game type, format (first to / best
     of), sets, legs, check-in, check-out; defaults come from the *Match* tab, a "copy to following rounds" button speeds it up.
     Typical use: best of 3 early rounds, best of 5 semi finals, best of 7 final. Stored in `settings.round_settings[]` and copied
     into `tournament_matches.settings` when the matches are generated.
  4. **Review:** bracket preview, boards, PIN set -> *Create tournament* opens `tournament.html?id=`.
- **Admin overview** `tournament.html?id=`: bracket graphic, standings, match list with status and board, buttons *Start
  tournament*, *Play here*, *Take over*, *Edit result*, *Abort*. The start page shows a "Tournament in progress" card (same
  pattern as the resume card) while one is running.
- **Scorer hub** (iPad/iPhone): the same page in a compact "Play" mode, opened for a board (`tournament.html?id=<id>&board=<n>`,
  QR on the admin page) - shows the next/running match of that board (or all `ready` matches if no board is chosen); one tap
  on *Play here* = `board_join` + `claim` + `game.html?match=<id>`. After the match it returns to the hub, which offers the
  next match of the board. The hub also shows the **keypad QR of the board** so a second device can be paired without leaving
  the page (combined mode needs nothing: the on-screen input of the scoring page is used).
- **Keypad** (`keypad.html?t=<id>&board=<n>`): paired with a board (section 4.5), shows that board's live state and sends keys
  with the board key.
- **Scorer** (`game.html?match=<id>`): `loadPlayers`/`loadSettings` use the match; `activeGame` saves to localStorage *and*
  `checkpoint`; at the end `finish_match` replaces the three separate finish calls (the existing winner modal is kept; its
  "close" returns to the hub).
- **Resume after a crash**: reopening the hub shows the match as "running - your claim expired"; *Play here* claims it and
  restores the checkpoint.

## 9. Statistics for tournaments

New page/section `tournament.html?id=` (finished or running) and entries in the history:

- Final ranking (and for round robin the standings table with all tiebreak columns).
- Per player in the tournament: matches won/lost, legs won/lost, **tournament average** (3-dart average over all tournament
  games), highest checkout, 180s/140s/100+, checkout quote, best/worst game average, longest leg (fewest darts).
- Highlights: highest finish, best average, most 180s, fastest leg, biggest upset (lowest seed beating highest seed).
- Head-to-head matrix (round robin) and the path through the bracket for each player.
- Tournament history list with winners ("hall of fame"); per player: tournaments played, titles, finals, best placement - shown
  on the player statistics page (`playerStats.html`).
- E-mail report of the final result (reuse `mail_layout.php`/`mail_reports.php`), optional like the game summary.

Implementation: aggregate with `stats_lib.php` over `game_history JOIN game_player_stats WHERE tournament_id = ?`; the
functions already take row sets and do not care where they come from. Tournament games **always count for the all-time player
values** (decision 2026-11-02): they are ordinary rows of `game_history`/`game_player_stats` and go through the same
server-side finish as every other game.

## 10. Graphics

- **Bracket:** hand written SVG (no framework, consistent with the rest of the app). Layout: columns per round, boxes with
  both players, the score (legs/sets), winner highlighted, connectors, "running" marker with board number, TBD placeholders
  ("Winner of M3"). Double elimination: winners bracket on top, losers bracket below, grand final at the end. Round robin: a
  standings table plus a result matrix. Groups: one table per group plus the knockout bracket.
- One renderer `js/tournamentView.js` used in three places: admin page (interactive: click a match), display (large type,
  auto-fit to the screen like `fitBoard` in `js/display.js`, no interaction) and mobile hub (list instead of graph).
- Live updating through the version long poll; animate only the changed match.
- Print/export (PNG/PDF) is optional; the SVG makes it straightforward.

## 11. Display (display.html)

- New display modes. The start page's **Live Display** button becomes a menu: *All boards*, *Board 1 ... Board 4* (only the boards
  of the running tournament) and *Single game* (today's behaviour, also the default without a tournament). The choice is part
  of the URL (`display.html?tournament=<id>` for all boards, `display.html?board=<n>` for one board), so every screen/Fire TV
  can be set up with its own bookmark/QR code; the Fire TV app only needs a different start URL. (The existing *Settings ->
  Display* tab only handles the Pi monitor resolution/rotation via `php/display.php` and is unrelated.)
  1. **Single game** (today),
  2. **All boards**: a grid of cards, one per running match, **up to 4 boards (2x2 grid)**: player names, remaining scores,
     current thrower, legs/sets, board number; idle boards show "next match: A vs B",
  3. **One board** (`?board=<n>`): the familiar full-screen scoreboard of that board's running match (same renderer as today),
     fed by the live state of that board; between matches it shows the next match of the board,
  4. **Tournament**: bracket / standings.
- **Auto rotation** between *All boards* and *Bracket*/*Standings* (for example 40 s boards, 12 s bracket, 8 s standings;
  configurable). A *single-board* display can optionally show the bracket from time to time as well (setting in the URL,
  `&bracket=1`, default off). A finished match or a started match can interrupt the rotation for a few seconds (banner +
  winner animation exist already).
- Data: `live_state.php?tournament=<id>` (all running boards + version) or `live_state.php?channel=t<id>-b<n>` for one board.
  `js/display.js` currently assumes one `state`; it has to be refactored so a board card renderer is reusable
  (`buildCards`/`updateCards` per board, `fitBoard` for the grid).
- Sounds: "also play on the display" is **per display and per board**: a `display.html?board=<n>` plays only the sounds of its
  board; the all-boards display plays none by default (setting) to avoid overlapping announcements.

## 12. Phasing (suggested)

| Phase | Content | Value on its own |
|---|---|---|
| **0 Foundation** (done, see [progress.md](./progress.md)) | Server copy of the running game + resume on another device; atomic idempotent `finish` library (prepared statements, server-side all-time stats, replaces the three client calls); `?channel=` for live state and **keypad relay (queue per channel)**; gate the hardware-keypad WebSocket (main channel / `hw=1`). | Normal games become resumable on any device, no half-written statistics, no lost updates |
| **1 Engine + data** | Tables + migration, pure engine (**single elimination + round robin**, seeding random/average/manual, tie-breaks) with CLI tests, `tournament.php` create/get/start incl. **admin PIN** and **per round match settings**, setup wizard (guests on the fly), `tournament.html` with SVG bracket (static, polling) | Tournament can be created and viewed |
| **2 Multi-client play** | claim/heartbeat/takeover, `game.html?match=`, scorer hub per board, **keypad pairing per board (QR / board chooser, presence)**, `finish_match` + advancement, iPad specifics (wake lock, sounds unlock, offline queue) | Playable on up to 4 boards with several devices, crash-safe |
| **3 Statistics** | Tournament aggregation, history/hall of fame, player page extension, mail | |
| **4 Display** | All-boards grid (2x2), one display per board (`?board=<n>`, menu on the start page), tournament view, rotation | |
| **5 More formats** | Double elimination, groups + knockout, (Swiss) | |

Rough effort (one developer, with tests): phase 0 about 4-5 days (keypad queue per key included), 1 about 6-7 (setup wizard,
PIN, per round settings), 2 about 6-7 (board-bound keypad tokens included), 3 about 3, 4 about 5-6, 5 about 4-5. The riskiest
parts are phase 0 (touches the game core) and phase 4 (`display.js` refactor).

## 13. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Lost updates of all-time statistics when matches finish concurrently | Server-side finish in one transaction; increments/recompute, never absolute client values |
| Two devices play the same match | Lease + heartbeat, version check on every checkpoint (409), explicit take-over |
| Power loss of the Pi | All state in InnoDB; checkpoint after every turn; existing `update-pi.sh` already backs up the DB - also schedule a nightly dump while a tournament runs; do not keep tournament state in `data/*.json` files |
| iOS clears `localStorage` / the tab is discarded in the background | Server checkpoint is the truth; hub offers "Play here" to restore; use the Screen Wake Lock API and a visible warning when the connection is lost |
| iOS blocks audio until a tap | Already handled for the game page (`waitForUserGesture`), keep; display plays only if enabled |
| Too many long-polling clients on a Pi 3 | `wait` <= 10-15 s, cheap query, consider raising `MaxRequestWorkers` / use PHP-FPM, or Server-Sent Events later |
| Wrong result entered | Admin `reopen_match`/`set_result` with automatic revert of downstream matches (only while they are not started) |
| No authentication in the app | Tournament admin PIN set at setup (section 4.6): hashed, signed short-lived admin token, rate limited, reset by CLI; scorer actions only need the claim, keypad actions the board-bound keypad token; the app itself stays a trusted-LAN application |
| `display.js` refactor breaks the current display | Keep `mode=single` as the default and add a regression checklist (idle, running, bust, 180, finished) |
| The Pi's hardware keypad drives a scoring page on another board | Only a scoring page of board 1 on the Pi host opens the keyserver WebSocket (today every game page does); remote keys are always addressed by board key |
| A keypad is paired with the wrong board | Board badge always visible on the keypad, live state of the paired board shown (player names), admin overview lists keypads per board with last-seen |
| Keypad without a scoring page | Clear message on the keypad; the admin overview flags the board; any device can open the board's scoring link |
| Schema migration on existing installations | `ensure...()` functions like `game_settings_schema.php`, plus `sql/schema.sql` for new installs; tested on a copy of `sql/backup/darts_data.sql` |

## 14. Decisions and details to confirm while implementing

All questions of the study are answered (section 1a). Small details that have a proposal and only need a quick OK when the
phase is built:

1. **Guests:** flag `players.is_guest` and hide guests from the normal all-players list (shown only in tournaments)? (proposal:
   yes, with a "convert to regular player" action).
2. **Round robin points:** win 2 / loss 0 (no draws in darts); configurable in the setup (e.g. 3/0).
3. **Third place match:** off by default, option in the setup.
4. **Round robin legs:** one match per pair; "double round" (home/away) as an option.
5. **Manual seeding:** drag and drop list; by-average seeding uses `players.allTimeAverage`, players without games are placed
   last in random order.
6. **PIN length:** 4-8 digits, forgotten-PIN recovery only by the CLI script (section 4.6).
7. **Display per board:** URL based (`display.html?board=<n>`); the menu on the start page only builds the link and opens it.

## 15. Test plan

- Engine unit tests (pure PHP/JS, run from the CLI): bracket sizes 2..64 with byes, seeding, advancement incl. byes, double
  elimination loser mapping, round robin schedule (every pair exactly once, no player twice in a round), standings and
  tie-breaks, regeneration/reopen.
- API tests against a throw-away database: claim/heartbeat/expiry/take-over, 409 on stale checkpoint, `finish_match`
  idempotency (call twice), concurrent finish of two matches, resume from a checkpoint.
- Crash tests: kill the browser mid-leg, stop the web container mid-match, restart, resume; unplug test on the Pi.
- UI checks: bracket rendering for each format at several sizes and aspect ratios (also on the Fire TV WebView), iPad Safari
  (audio unlock, wake lock, background/foreground), two devices at once.
- Regression: the normal single game (new, resume, finish, statistics, display) must behave exactly as before.
