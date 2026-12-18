# DartScorator online portal on Linux

**Feasibility assessment and proposed implementation plan · 18 December 2026**

A private online X01 game with phones and a live scoreboard is a realistic first release. The main engineering work is keeping one trustworthy match state when people play from different places, switch devices or lose connectivity. Login is a smaller part of the project. Existing USB keypads can stay in service through a small program running where the dartboard is.

**The portal server runs on Linux only.** Browser clients still include phones, tablets, laptops, Fire TV and kiosk displays. A computer beside a physical board may run an optional hardware bridge. Dart Mac can remain a standalone installation while the portal is developed and tested separately.

## Scope and effort

These are planning estimates for one experienced full-time developer familiar with this repository. They include implementation, automated tests and a private pilot. They assume a managed login provider, an existing Linux host and private invitation-only games. Validate them after the first prototype.

| Increment | Additional effort | What players can do |
| --- | ---: | --- |
| Prove the scoring model | 1–2 weeks | Replay X01 darts on Linux and compare results with the existing browser scorer. Test two clients competing for the same turn. |
| Accounts and private rooms | 2–3 weeks | Sign in, create a game, invite a friend, choose settings and keep personal results separate. |
| Shared board and live view | 2–3 weeks | Score from a browser or paired phone, watch on a TV and resume after disconnecting. |
| Remote opponents and pilot | 2–4 weeks | Play from two venues, enforce turns, correct scores, recover interrupted games and operate a backed-up service. |
| USB bridge and hardware feedback | 2–4 weeks | Pair a physical board, submit keypad input and receive score feedback on supported devices. |

Allow **5–8 developer-weeks** for a shared-board pilot, **7–12** for remote X01 with software keypads, or **9–16** including the USB bridge. These ranges are cumulative. Public registration at scale, video calls, automated camera scoring, competitive anti-cheating, tournaments, other game modes and full historical imports need separate estimates.

## What playing would look like

1. A player signs in from any browser, selects 501 double-out and creates a private room. The host chooses one shared board or a board at each location.
2. A friend accepts an invitation using their own account. A local guest can instead occupy a seat without claiming an account. Each player sees the same settings, throwing order and score.
3. At home the host pairs a phone keypad and opens a read-only display on a TV. The friend can use a phone alone or pair a second display and USB keypad at their venue.
4. Only the device assigned to the active seat can score. A shared keypad follows the current player at its board. Every screen shows the last accepted dart, remaining points and whose turn it is.
5. The result appears once in each participant’s history. **Play again** creates a fresh game ID, rotates the starter and retains the room, assignments and rules. Each player can later sign in elsewhere to review their own statistics.

## Changes to the existing application

| Area | Existing implementation | Portal change |
| --- | --- | --- |
| Scoring | [GameData.js](../js/GameData.js) applies throws and triggers UI, sounds and result submission. [record-result.ts](../src/games/record-result.ts) accepts completed browser totals. | Extract deterministic X01 rules into shared TypeScript. Linux validates every action and calculates results. Keep rendering, sound and device handling in the browser. |
| Players and settings | [Roster](../src/api/roster.ts), [game settings](../src/api/game-settings.ts) and player IDs belong to one installation. | Separate login identity, player profile, venue membership, guest seat and per-match settings. Freeze the rules for each match. |
| Active games | [Channels](../js/channel.js) default to `main`. [Checkpoints](../src/api/checkpoints.ts) and [browser sync](../js/activeGameSync.js) support resuming play. | Scope each operation to an authorized room and match. Use server-issued IDs, a match revision and a device assignment. Scope browser caches and pending requests by account and clear them on logout. |
| Phone keypad | [keypad.js](../js/keypad.js) sends presses through [remote-keys.ts](../src/api/remote-keys.ts). A scoring browser consumes them. | Reuse the layout and retry identifiers. Submit a complete dart to the portal directly. The match can continue after the host closes the original tab. |
| Displays | [liveState.js](../js/liveState.js) publishes snapshots and cues. [live-state.ts](../src/api/live-state.ts) serves polling clients. | Publish accepted state from the server. Reuse the scoreboard UI and animation cues. Give each display an independent read-only session. |
| Hardware | [keyserverConnect.js](../js/keyserverConnect.js) supports USB routing and direct BLE. [keyserver.js](../RP5/server/keyserver.js) owns USB serial access. | Keep device access beside the board. Add an outbound authenticated connection to the portal and translate existing key codes locally. |
| History and administration | [History](../src/games/history.ts), [player statistics](../src/games/player-statistics.ts) and [server routes](../src/server/app.ts) serve one installation. | Filter queries, comparisons, exports and notifications by permission. Build an explicit portal route list. Keep machine controls private. |

Reuse the existing [tournament scoring lease](../src/tournaments/scoring-lease.ts) and [board pairing](../src/tournaments/board-devices.ts) concepts. A channel name, player ID or game URL identifies a resource. Access requires a separate permission check.

## Linux deployment

```text
Phone, scorer browser, TV ── HTTPS / WSS ──┐
Venue A USB keypad → local bridge ── WSS ──┼→ Linux reverse proxy → Node.js portal → SQLite
Venue B USB keypad → local bridge ── WSS ──┘                           │
                                                           private backups
```

- Start with one Linux host, a domain, TLS termination through Caddy or Nginx, and one Node.js/TypeScript process managed by systemd. Bind Node to loopback. Serve pages, HTTP APIs and WebSocket upgrades from one public origin. Use the repository’s pinned Node version and versioned SQLite migrations. No mandatory Docker or additional database service.
- Give the portal its own unprivileged Linux account, database, data directory and secrets. Keep SQLite on local storage. Monitor write latency, lock contention, disk space, connected displays and reconnect rates. Measure a representative busy evening before considering multiple application instances or a different database.
- Keep the existing LAN product independently usable. Exclude host power controls, installers, software updates, raw database restore/download, local audio configuration, private files and unrestricted Vision proxies from the public route list. Restrict operational access separately.
- Automate certificate renewal, encrypted off-host backups and restore drills. Rehearse upgrades against a copy, drain live games before incompatible releases and keep the previous application and matching database backup together.

## Identity, permissions and data

Use a managed OpenID Connect provider for the pilot. Map the provider and subject to an internal account ID. Give each player a display name independent of the login email. Support private guest profiles and explicit account linking. Never merge players just because names or email strings match.

| Role | Allowed operations |
| --- | --- |
| Room host | Invite participants, assign boards, revoke devices, pause or abandon a game. |
| Player | Join an assigned seat, score on their turn and propose corrections. |
| Shared scorer or keypad | Submit input for its assigned board while authorized. No access to account settings or personal history. |
| Display or invited spectator | Read the permitted scoreboard and public cues only. |
| Venue administrator | Manage that venue’s devices and membership within its own scope. |

Add versioned tables for accounts and sessions, profile links, rooms and memberships, board assignments, expiring invitations, device grants, matches, seats, accepted actions and checkpoints. Link existing results to the match and participating profiles. Use a unique match result and one player result per seat. Index membership, match revision and player history lookups.

Default to private rooms. Issue short-lived, single-use pairing codes, rate-limit guesses and let hosts revoke devices. Use secure session cookies, CSRF protection for writes, origin checks on WebSocket upgrades and authorization on every subscription and command. Expire live access on logout or revocation. Keep credentials, raw invites and private camera data out of logs. Restrict player links and statistics to what the viewer may see. Follow the [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) and [WebSocket guidance](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html).

## Scoring and recovery

For an online game, Linux owns the score. The browser may show a pending dart immediately. Only an accepted action changes the shared score or triggers an announcement.

1. The input client sends the match ID, unique action ID, expected revision and dart field with multiplier. Derive the sender from the authenticated session. Keep multiplier selection local until a complete dart is ready.
2. Check for an already accepted action before testing the revision. Return the original receipt on retry. Reject reuse with different content. Verify membership, active board, seat, turn and legal field. Serialize competing actions in a SQLite transaction.
3. Apply the rules, append the action and update the checkpoint and revision atomically. On a winning dart, also write the match result, statistics and signature visits exactly once. Publish after commit.
4. Clients discard old revisions. On a gap or reconnect, request missed actions or a fresh snapshot. Resume from the last acknowledged revision and suppress expired audio and animations. A replacement scorer invalidates the previous device’s scoring permission.
5. Record undo as a correction linked to the original action. Recompute affected statistics. For remote play, require opponent approval once the turn has passed. Resolve disputed results before finalization.

If a venue loses internet, show the last confirmed state and pause online input. Retry an unacknowledged dart with its original ID. Avoid replaying an offline queue into a later turn. Standalone LAN games can continue separately. Remote matches initially rely on honest score entry, since software cannot establish where a physical dart landed.

## Keypads and live view

| Device | Recommended behavior | Failure to test |
| --- | --- | --- |
| Phone or tablet | Pair by QR code or short code. Show the assigned board, active player and pending input. Disable scoring out of turn. | Double tap, sleeping browser, expired grant or a second phone taking over. |
| Existing USB keypad | Run an optional bridge on the venue computer. Preserve serial protocol and USB support across Windows, Linux, macOS and Raspberry Pi OS. The bridge initiates outbound WSS, so venues need no inbound port forwarding. | Unplug, reconnect, duplicate delivery, or a stale key arriving after reassignment. |
| BLE keypad | Retain direct browser pairing where supported and offer the phone or USB path elsewhere. Choose one active input source. Prefer ESP32-S3 for future hardware. | Simultaneous USB and BLE delivery, lost browser focus or pairing cancellation. |
| TV, Fire TV or projector | Pair in display mode. Send a snapshot followed by updates over WSS, with authorized long polling as a fallback. Show a disconnected indicator and resume without replaying old celebrations. | Ten viewers reconnecting together, revoked display, stale score or duplicated audio. |

**Live scoreboard and live video are separate features.** The scoreboard needs scores, turn information and short-lived cues. Keep camera frames and Vision training archives local by default. If players want to see remote throws, price a separate opt-in WebRTC pilot with signaling, TURN relay capacity, access controls and consent. Local Vision could later propose a dart through the same validated input path.

## Migration and acceptance

Start with an empty portal and synthetic accounts. Keep Dart Mac unchanged during the pilot. For a later opt-in import, use a read-only backup and a persistent mapping from installation ID plus local player/game ID to portal IDs. Preview account matches, guest records and conflicts. Import each result once, preserve dates and rule settings, and compare totals before enabling writes. Leave missing throw sequences and historical signature counts unknown. Exclude machine credentials, camera archives and device pairings.

### Checks before inviting external players

- Two unrelated rooms play concurrently without leaking names, scores, key presses or history. Guessing another room’s IDs and reusing a revoked invite both fail.
- Replayed X01 fixtures agree on check-in, busts, bull, double-out, legs, sets, undo, rematches and statistics. A lost finish response and server restart still produce one result.
- Two players on different networks finish a match using phones only. A third device watches. Closing the host browser, refreshing the TV and switching input devices preserve the score.
- A hardware pilot can unplug and reconnect a USB keypad without duplicate darts. A display cannot send commands. No venue opens an inbound network port.
- Measure accepted-dart-to-display delay under normal and impaired connections. A proposed pilot target is under 500 ms for 95% of updates on the intended networks. Record actual performance before setting a public service target.
- Restore a backup to a clean Linux host and verify account isolation, match recovery and player statistics.

### Recommended first milestone

Run one private 501 double-out match between two browsers on separate networks with a third read-only scoreboard. Force a disconnect during checkout and verify exactly one saved result. This proves the central design before investing in hardware distribution or video.
