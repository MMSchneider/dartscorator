# Optional scoring providers

The core owns every score. A separate, administrator-trusted process submits draft visits over authenticated HTTP IPC on the existing loopback listener. There is no provider port or dynamic script loading. No additional installation is needed for normal keypad or manual games. Keep this endpoint off reverse proxies. In containers run the two processes under distinct users in a shared loopback network namespace with no separately published bridge. Keep administrative files on the host. A process boundary and Node permissions are defense in depth, not a sandbox.

## Help before installation

Open **Administration → Plugins → Plugin help** or visit `/plugins.html#pluginHelp`. The built-in guide works without sign-in, pairing or an installed provider. To name the required board application on the local scoring computer, set `DARTSCORATOR_BOARD_APP` to its display name alongside `DARTSCORATOR_PROVIDER_DIR` before starting the core. This optional label grants no access and never starts software.

## Play after installation

Once installed and paired, the plugin console opens without a PIN on localhost. Anyone with access to that computer can manage the plugin. Keep the computer and scoring network trusted. The main game can select **Automatic Scoring** over the LAN without a host code. Its separate same-origin scoring route checks the current scorer and visit and accepts no administration or provider commands. Solo training uses the same local network restrictions. Choose Automatic Scoring on the solo setup screen or during practice. The browser remembers the choice separately for games and practice. Pause automatic scoring to turn it off for future games.

Select **Automatic Scoring** once. The game waits for the service and an empty board, then checks again in a fresh session. Select **Cancel** to return to manual input. If an earlier visit was interrupted, check the score when the game reconnects. Wait for **Ready**. Each detected dart scores immediately. **Undo** removes the last dart. Enter a replacement, using **2x** or **3x** first if needed. Add missed detections manually or press **0** for a miss. Clear the board after the visit and wait for **Ready**. **Pause** keeps the score and returns to manual input. In X01, enable **Sound → Announce each dart** for individual calls. Recorded voices call points. AI and Hybrid can call the segment. Turn on **Dart impact** for a thud instead of or before each spoken hit. **Board clear** signals removal after a completed turn. Assign the clips under **Settings → Sounds → Individual sounds → X01**.

## Optional administrator PIN for initial setup

On the scoring computer, run `npm run provider -- pin` in the built app folder to create or replace a six-digit PIN. Read `admin-pin` in the same protected directory as `admin`. Keep both files private. The PIN is independent of tournament PINs and grants plugin administrator access. Use `npm run provider -- pin-off` to remove it.

Open `/plugins.html` on localhost. Five incorrect PINs pause PIN sign-in for 15 minutes across all browsers and server restarts. **Use full access code** remains available. A PIN session lasts 30 minutes. Signing out, starting another PIN session, rotating the PIN or restarting the server ends it.

## Try a synthetic board

Use the Node version from .nvmrc and a new private directory outside the web root and backups. These examples use a POSIX shell. On Windows set the same environment variables in PowerShell and restrict the directory ACL to the installing account.

```sh
npm ci
npm run build
export DARTSCORATOR_PROVIDER_DIR="$HOME/.dartscorator-providers"
npm run provider -- pair simulator practice-board 3000
export DARTSCORATOR_PROVIDER_DEV=1 DARTSCORATOR_PUBLIC_WEB=1
export DARTSCORATOR_TEST_GAME=1
export DARTSCORATOR_DB_PATH="$DARTSCORATOR_PROVIDER_DIR/test.db"
export DARTS_DATA_DIR="$DARTSCORATOR_PROVIDER_DIR/test-data"
npm start
```

In another terminal run `PROVIDER_PAIR="$HOME/.dartscorator-providers/client.json" node scripts/recognition-simulator.cjs`. Development mode admits paired local source instead of checking the activated manifest. Never enable the test-game flag on a production database. Remove both flags in production.

1. Open http://127.0.0.1:3000/plugins.html on the host. Use the contents of the protected admin file as the access code. Only an administrator can enable the registered provider, disable it, invalidate the connection or revoke pairing.
2. Open Diagnostics. The board plots measured positions only. Pause freezes this view and Clear discards the diagnostic draft. Processing time measures validation and state handling inside the core. Neither action injects a dart into a game.
3. Start a local game with test players. Choose Automatic Scoring and confirm simulation. Verify each throw appears before removal and the corrected visit totals 140.
4. During a live connection loss, stop throwing and clear the board. The game retries automatically with delays from 0.5 to 8 seconds. If a throw may already have scored, a reminder to check the score appears without blocking play. Wait for **Ready**. Choose **Cancel** for manual scoring. A lost visit closure still requires manual review.

## Managed installation

Run `npm run provider -- init` as the installation owner and export the same provider directory to the core. Keep the directory exclusive to that installation. Use Administration → Plugins → Installation & updates for validated command examples. Only a local operator runs commands. Never give the provider the directory, an administrator session, a database, a developer identity or a Docker socket. Managed start limits file reads to the release, client.json and optional board.json and drops inherited environment secrets. Use OS isolation as appropriate.

- Run `npm run provider -- key` once. Copy only the displayed public key to the target repository's Settings → Deploy keys → Add deploy key. Leave write access unchecked. Verify the fingerprint. The SSH host key is pinned to [GitHub's published Ed25519 key](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints).
- Run `npm run provider -- check OWNER/REPO`. Retry after correcting repository access. Use `rotate` for a new identity, authorize it, verify access again and revoke the old key. Remove retired secret files securely. Revocation only stops downloads.
- Independently review and approve the full 40-character commit ID. Run `npm run provider -- install OWNER/REPO COMMIT`. Only regular manifest.json and provider.mjs blobs are extracted. No package scripts, submodules, links or hooks run. The trusted module must exit successfully with --health without hardware, network or credentials.
- Run `npm run provider -- pair PROVIDER BOARD PORT` with the manifest ID, a unique board label and the core port. Re-pairing replaces the board credential. Run `npm run provider -- start` under a local supervisor. Enable the provider from Settings → Automatic Scoring. Never copy client.json into source control.
- Use `update OWNER/REPO COMMIT` with another approved revision. Failed verification or startup self-test leaves the old pointer intact. Restart the service after activation. For a runtime fault stop it, use `rollback` and start it again. Disable via the UI or `disable`. Stop the service before `uninstall`. This removes the current and previous managed releases and pairing. Revoke the deploy key separately.

## Protocol v1

POST /api/recognition at 127.0.0.1 with Content-Type application/json, X-Recognition 1 and Authorization Bearer followed by the client token. No redirects, browser Origin, compressed bodies or proxy headers. Maximum 8 KiB per request and 40 authenticated provider requests per second. Send a heartbeat within five seconds. Use one serialized request stream per board.

Each request contains action "provider", protocolVersion 1, providerId, boardId and a fresh process instance ID. Register with an additional register object containing name (identifier), version, simulation (boolean) and capabilities (segments and takeout, optionally corrections, position and manualReset). A heartbeat omits register and event. The response includes negotiated capabilities, enabled, game, sealed, sessionId and visitId. Stop emitting when disabled. On a changed scope discard cached frames and wait for an explicitly empty board. Re-register after interruption. Never retag old events into a new scope.

When a local provider advertises **manualReset**, the active scoring page can request a board reset for its current visit, including when waiting for a clear board before claiming. Remove the darts and select **Reset Autodarts** or hold **Double + Triple** for two seconds. The shortcut works on the game and solo practice touch pads, the main phone keypad and physical keypads with firmware 1.1.4. Wait for **Ready**, verify the displayed score and use normal correction controls if needed. A reset discards unprocessed detections and keeps all previously entered darts.

The core invalidates the old visit and delivers resetBoard once on a provider heartbeat. The provider checks local ownership, performs at most one reset and responds with resetResult (boolean) and the new visitId in its authenticated request. A successful response alone never signals readiness. Start a new draft and require an explicit empty baseline. On timeout, check the board and score before restarting automatic scoring. Never retry a reset automatically.

For input add one event conforming to [the schema](event.schema.json). See [synthetic examples](visit.json). Use UTC ISO timestamps with milliseconds. The first board.ready attests the board is clear. Use stable event IDs and append consecutive slots with unique dart IDs and revision 1. Corrections and withdrawals increment the same dart's revision by one. Only the last dart can be withdrawn outside removal. Ambiguous changes require review. Coordinates are optional, bull-centred, right/up positive in outer double radii. Misses may fall outside the board. Omit unknown coordinates. The scorer converts measured positions to millimetres using a 170 mm outer double radius. Positions never override scoring. Finished games store optional hit_x and hit_y in game_throws. Confirmed solo training for saved players stores measured throws separately in practice_throws. Diagnostics alone never write throws.

Heatmaps with measured throws default to **Combined**. Choose **Scatter** for individual points, **Precision** for local density (7 mm Gaussian smoothing on a 3 mm grid) or **Segments** for all recorded fields, including manual darts. Tap a measured board to magnify a cluster and tap again to reset. Live cards and email images use the combined view when available. The measured count can be smaller than the scored dart count.

Send takeout.started before disappearance and takeout.finished after clearance. The game scores changes as they arrive, undoing and replaying only the changed suffix. Takeout closes the visit without replay. Turn changes and busts stop further additions for that visit. The server fences closure until acknowledgement and generates new session IDs on restart. A lost response requires review.

Supported input is the main game on the local network and solo training on the local network. Tournament, remote, split-board, dual-training, bull-off and non-dart decision inputs remain manual. In Royale use manual input for zero where it may mean bank or pass. Corrections after takeout use ordinary undo. No provider settings can contain executable content.
