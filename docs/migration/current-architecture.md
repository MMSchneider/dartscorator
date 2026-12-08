# Current architecture

The audit uses DartScorator 2.0.1 at `bbdc3a761ba96e5154a634b69211f79e88e4b06d` (`dartscorator-migration-baseline-v2.0.1`). It covers tracked application, firmware, Fire TV, service, test and deployment source. Verification used the empty tracked schema and a disposable Docker instance.

## Application and service boundaries

| Component | Current implementation and data flow |
|---|---|
| Browser | Root HTML pages load CSS and plain JS. `index.html` sets up games and tournaments, `game.html` scores, `keypad.html` sends phone input, `display.html` composites games/tournaments, and `settings.html`, `gameStats.html`, `gameCompletionStats.html` and `playerStats.html` handle management and reporting. `dartboard.html`, `board.html` and `leg.html` provide input or display views. `playercardtest.html` is a standalone visual fixture. |
| PHP and MariaDB | Apache runs PHP and serves static assets. PHP handles JSON, forms, multipart uploads, binary downloads and a JavaScript configuration route. It validates reported results, stores them transactionally and computes persistent aggregates. Normal scoring rules and immediate state changes run in the browser. PDO and mysqli both access MariaDB. [Routes](api-inventory.md) · [Storage](database-inventory.md) |
| Commentary | `docker/run-web.sh` starts the dependency-free CommonJS worker `commentary/server.js` as `www-data` on loopback alongside Apache. Apache exposes `/commentary-api/`. Browser events select phrases and arbitrate playback. The worker queues and caches WAV jobs and spawns CLI-only `scripts/commentary-tts.php` through the same provider used for player-name synthesis. |
| Vision | Python/FastAPI under `vision/` manages camera identity, settings, calibration, capture, geometry, detection, diagnostics, optional IR models and event review. Browser settings and scoring use the HTTP API and detection WebSocket. Apache maps `/vision-api/` to service `vision:8001/api/`, including a dedicated upgrade path. Windows native Vision uses `host.docker.internal` behind the proxy. The development stack supports synthetic cameras. |
| USB bridge | `RP5/server/keyserver.js` is an independent CommonJS service using SerialPort and `ws`. Browsers connect to the bridge, with a same-origin `/keyserver-ws` proxy for the Windows native helper. The bridge scans and opens the USB serial device, relays key lines, and forwards display/LED messages. |
| Fire TV | Android Gradle project under `FireTV/`. A WebView visits a user-configured DartScorator host, preserving the address in Android preferences. Its build scripts and tracked APK are a client distribution. |
| Host helpers | Linux and Pi launcher, kiosk and systemd services own privileged operations. PHP reads status or writes narrowly formatted requests to shared files. The Windows PowerShell installer manages Docker and optional host processes. [Deployment map](dependency-inventory.md#deployment-entry-points) |

Tracked HTML contains no embedded PHP. `php/runtime_config.php` emits JavaScript consumed by the static home, game and settings pages. PHP produces HTML for e-mail reports in `mail_layout.php`, `mail_reports.php` and `lib/tournament_mail.php` with GD-generated PNG charts. PHP chart routes also return standalone images. The generated static `help.html` comes from `docs/playing.md`, `scripts/build-help.py` and `scripts/help-template.html`.

## Real-time flows

| Flow | Ownership and protocol |
|---|---|
| Scoring and resume | `GameData.js`, `game.js` and individual mode scripts manage input, state and undo/redo. `activeGame.js` stores a browser snapshot. `activeGameSync.js` checkpoints through `active_game.php` using version checks and a browser client ID. `gameFinish.js` retries submissions from a browser-persisted queue. |
| Audience displays | `liveState.js` posts snapshots, recent audio/display events and versioned updates to `live_state.php`. `display.js` long polls the file-backed endpoint. Tournament displays multiplex up to four channels (`t<id>-b<board>`) and can rotate slides and route audio across boards. |
| LAN phone keypads | `keypad.js` posts character input to `remote_keys.php`. The scorer or home quick actions long poll a per-channel JSON queue with a sequence cursor. QR URLs and a chooser pair to a tournament board. The main channel needs no bridge, database-backed board pairing or keypad token. |
| USB keypads | WebSocket text JSON envelopes include `{type:"keypress",data}` and `keypad-status`. The browser sends `keypad-control` actions `status`, `refresh`, and `select`. Other WebSocket payloads go to serial with a newline. Firmware emits newline-delimited keys at 115200 baud and accepts LED/display JSON and control characters. `N` selects double, `O` triple, `K` bull, `M` miss, `Q` undo and `R` redo or result acknowledgment. [Bridge](../../RP5/server/keyserver.js) · [Firmware](../../Arduino%20ESP32/dartKeyboard..cpp) |
| Vision scoring | HTTP loads configuration and health. MJPEG streams carry camera images, and the detection WebSocket delivers state/events to the scorer. Browser Vision controls feed recognized/manual corrected throws into the game path and coordinate dart removal. The Python service owns camera/detection state. |
| LAN discovery | `scripts/pi/set-hostname.sh` configures Avahi/mDNS and has an IPv4 advertisement option. The kiosk publishes host/IPv4 information, and `host_info.php`, `hostAddress.js` and QR helpers use it with browser-origin fallback. Serial-port enumeration and Vision camera enumeration are local device discovery. |

The tracked source confirms LAN control and display sharing. Searches for WebRTC APIs, ICE signalling, STUN/TURN configuration and application-level UDP discovery found no matching implementation. Bluetooth serial is commented out in the firmware. Earlier design documents mention remote play and WebRTC. Released or private companion software, other firmware variants and prior deployment-specific discovery remain unverified. Keep these questions open until installations and firmware owners can confirm them.

## Access controls and server responsibilities

- The normal scoring, player and settings flows use a trusted LAN model. Player IDs are scoring profiles with names and e-mail addresses. Source search found no general registration, login, logout, account passwords, roles, or favorites store. Device IDs in localStorage coordinate work and do not establish identity.
- Tournament PINs are stored with PHP `password_hash`. Unlock throttles attempts using database counters and lock expiry. Signed `X-Admin-Token` capabilities expire after 30 minutes. Board-specific `X-Keypad-Token` capabilities also bind the tournament, board and client and depend on active board membership. The signing secret is file-backed under the configured `DARTS_DATA_DIR` or the default app data directory. Match claims use expiring leases.
- The player-name TTS preview uses PHP sessions with strict mode and HttpOnly/SameSite Strict cookies. Preview tokens expire after 15 minutes and are checked against the session, requested pronunciation and voice. Session storage is process-environment dependent. There is no shared application login session.
- Power controls require local host/origin and a launcher capability. Update and kiosk display availability depend on the shared files, state and write permissions. Their privileges are enforced by the host helpers. SMTP passwords are write-only through settings and live on disk or come from deployment configuration.
- Apache enforces private path rules for SQL, `.env`, selected data files, backups and commentary internals. `data/.htaccess` also carries protections for classic Apache. The image revalidates HTML, JS, CSS, PHP and JSON, sets PHP upload/post limits of 256M/265M, proxies Vision requests including long streams, and proxies commentary. Release installs map published ports and persistent volumes separately from source. Apache retirement requires verifying all of these surfaces. [Web image](../../docker/Dockerfile) · [Windows proxy](../../scripts/windows/keyserver-proxy.conf)

## Scheduled and background work

| Job | Trigger and owner |
|---|---|
| Backup and mixer | Desktop, Pi and released Compose run the backup CLI hourly. PHP decides whether the daily automatic backup is due. Production startup seeds sound assets and restores saved hardware mixer volume. |
| Host updates and power | `scripts/pi/setup-updates.sh` installs systemd app and OS update services and triggers for their shared requests. `setup-power.sh` installs the host-side power service and request watcher. The kiosk session and desktop launcher manage browser lifecycle and display/autostart preferences. |
| Watchdogs | The Pi audio watchdog has checked-in systemd service/timer files and can restart sound services. The Vision watchdog restarts an unhealthy or stopped service. Device workers in Vision and the USB bridge independently reconnect. |
| Speech preparation | The commentary worker tracks generated clip jobs, expiry, cache coverage and batch queueing. Piper and Kokoro install scripts populate a TTS volume. The scorer queues pending final submissions in localStorage. |
| Release and maintenance | GitHub Actions builds and smoke-tests tagged Docker releases. Packaging, database imports, backup pulls, installer scripts, help generation, Vision model install/export and recording generation have explicit command-line entry points. |

File ownership and configuration details are in the [feature inventory](feature-inventory.md). Host-specific behavior and legacy consumers needing confirmation are listed in the [tracking matrix](migration-tracking-matrix.md).
