# API inventory

Paths are relative to the application origin unless specified. The PHP files document the legacy contracts and error paths. The verified Node cutovers and preview routes are listed in the [migration status](MIGRATION_STATUS.md#phase-6-route-status). A read or write label describes its use by tracked callers. Routes without a method guard can accept additional methods and need contract fixtures before changes. Ordinary calls use the trusted LAN model described in the [architecture inventory](current-architecture.md#access-controls-and-server-responsibilities).

## PHP routes used by checked-in callers

| Route under `/php/` | Current request and response | Caller or boundary |
|---|---|---|
| [active_game.php](../../php/active_game.php) | GET `key` defaults to main and returns `exists`, version, game/client IDs, timestamp and state. JSON POST supports `save` and `delete`. Save takes `client_id`, `state`, `base_version` and optional `force`. A SQLite save with `retry: true` returns the existing version when that client's exact checkpoint is still current. Other retries check the original base version. SQLite tournament mutations check match ownership and the page's claim. Returns 409 for ownership changes, conflict or gone, and 413 for a snapshot over 1,500,000 encoded bytes. | `activeGameSync.js` |
| [check_updates.php](../../php/check_updates.php) | GET synchronization timestamps for players, roster, settings and active game, with zero defaults. | `settings.js` |
| [deleteGame.php](../../php/deleteGame.php) | JSON POST `game_id` or `tournament_id`. Deletes a game or tournament and recalculates affected stats. | `gameHistory.js` |
| [finishGame.php](../../php/finishGame.php) | JSON POST `{gameInfo,players}` returns `{success,status,players}` with status `recorded` or `duplicate`. Rejects missing fields with 400 and removes tournament linkage from this path. | `gameFinish.js` persisted retry queue |
| [gameHistory.php](../../php/gameHistory.php) | GET grouped game/tournament history, players and summary counts. | `gameHistory.js` |
| [gameReportData.php](../../php/gameReportData.php) | GET takes optional `gameId` or finds the latest X01 game. Returns mode-specific game, player and navigation JSON for X01, Cricket and Around the World. | `gameReportPage.js` |
| [playerStatsData.php](../../php/playerStatsData.php) | GET accepts `all`, `12m` or `30d` and optional comma-separated `players`. Returns X01 profiles, opponents, monthly activity, recent games and all-time finished-tournament records for shown players. | `playerStatsPage.js` |
| [load_settings.php](../../php/load_settings.php) | GET game and speech settings plus mode configs. The empty DB response uses camelCase for legacy game keys. Persisted rows use snake_case. | `loadData.js`, `settings.js`, `soundSettings.js`, installers and health checks |
| [save_settings.php](../../php/save_settings.php) | JSON POST takes partial game/speech settings, optional email and mode configs. Carries other values forward, replaces the settings row and returns `success`. Invalid parameters return 400. | `settings.js`, `soundSettings.js` |
| [players.php](../../php/players.php) | GET non-guest rows. JSON POST name/email and optional voice/preview creates a profile, returns ID and possible name audio warning. | Settings, tournament setup, commentary settings, mail UI and release smoke |
| [update_player.php](../../php/update_player.php) | JSON POST updates player details and optionally changes/regenerates name audio. | `settings.js` |
| [delete_player.php](../../php/delete_player.php) | The browser supplies `id` as a query parameter. Setup or running tournament membership returns a JSON error with HTTP 200. Average-history references block deletion. The SQLite preview returns HTTP 500 with a JSON error when deletion fails. | `settings.js` uses legacy mutation by GET |
| [load_players.php](../../php/load_players.php) | GET selected roster joined with complete player rows, ordered by position. | `loadData.js` |
| [selected_players.php](../../php/selected_players.php) | GET selected roster projection ordered by position. | `settings.js` |
| [save_selected_players.php](../../php/save_selected_players.php) | JSON POST takes an ordered array of entries with `id`, truncates and inserts the shared roster, and returns success. | `settings.js` |
| [reset_selected_players.php](../../php/reset_selected_players.php) | GET truncates the roster and returns success/error. | `settings.js` uses legacy mutation by GET |
| [player_name_audio.php](../../php/player_name_audio.php) | GET config or metadata by `id`. GET/HEAD `id&wav=1` serves WAV. JSON POST `preview` returns a token and base64 WAV. The `save` action checks name and revision. | Settings and game, PHP session for previews |
| [display.php](../../php/display.php) | GET `action=get` reports managed kiosk status, modes and settings. Form POST `save` takes output, mode, rotation and pointer and returns 409 where unavailable. | `displaySettings.js` and kiosk shared files |
| [display_records.php](../../src/games/display-records.ts) | GET uses `players`, `names` or the saved roster and returns X01 head-to-head stats and club records. | `displayGame.js`. Node in installed SQLite mode. |
| [display_slides.php](../../php/display_slides.php) | GET profiles and metadata. JSON POST persists normalized profiles. | `slideSettings.js`, `displayGame.js`, `displayTournament.js` |
| [host_info.php](../../php/host_info.php) | GET LAN host info and optional kiosk status. | `hostAddress.js` for accessible URLs and QR |
| [live_state.php](../../php/live_state.php) | JSON POST publishes channel state, up to 200,000 bytes. On SQLite, tournament board writes require the assigned match's `game_id` and a `scorer` query parameter matching the board publisher. New claims return `display_claim`. The scorer sends that ID and an increasing positive `sequence` query parameter with each snapshot. A retired claim or an already superseded sequence returns 409. The publisher can show or clear the scored result until the next claim. GET current or long poll `since` for up to about 12 seconds. GET `tournament` aggregates board versions and recent events. | Scorer, display and phone keypad |
| [remote_keys.php](../../php/remote_keys.php) | Form POST `action=press&key=…`. SQLite accepts an optional 32-character lowercase hex `press_id`. Reusing that ID on the same channel within two minutes returns the original event ID. Using it for a different key returns 409. HEAD advertises this behavior with `X-Dart-Scorator-Keypad-Idempotency: 1`. GET `poll` takes `channel`, `after` and `wait` (0–25s). JSON returns keys and a cursor and omits historical keys on first poll. Every board press and retry requires a current `X-Keypad-Token` (403 if rejected). | `keypad.js`, `keyserverConnect.js`, `homeQuickActions.js` |
| [tournament.php](../../php/tournament.php) | GET and JSON POST action dispatch. See below. | Setup, tournament page, board, scorer and display clients |
| [emailGameStats.php](../../php/emailGameStats.php) | Accepts `gameId` from a JSON body, query or form. Sends the report to the configured administrator and player BCC addresses and returns the recipient count. | Scorer, game report and history |
| [emailOverallStats.php](../../php/emailOverallStats.php) | Accepts `period` (`all`, `12m`, or `30d`) and optional `players`. Sends to the administrator and, if `to_players` is true, blind-copies players with results in the report. Returns the recipient count. | `statsMail.js` in Add / Edit Players |
| [emailPlayerStats.php](../../php/emailPlayerStats.php) | Accepts `period` and resolves the recipients from `players`, `playerId`, or the saved roster, in that order. Returns the recipient count or 404 when no selection is available. The e-mail routes accept JSON, query or form fields. | `playerStatsPage.js` |
| [mail_settings.php](../../php/mail_settings.php) | GET `get`. Form POST `save`, `test` or `reset`. Returns configuration state while keeping the password write-only. | `mailSettings.js`, settings and reports |
| [sounds.php](../../src/api/sounds.ts) | GET/default `list`. POST form actions `caller`, `announce_player_names`, `name_tts_engine`, `score_tts_voice`, `output`, `volume`, `x01_sound`, `mixer_volume`, `display_sound`, `select`, multipart `upload`, and `delete`. | `soundSettings.js`, scorer and event playback. Node in installed SQLite mode. |
| [audio/announceScoreAI.php](../../src/api/score-speech.ts) | Form POST `score` or `benchmark` returns the clip URL, engine/voice and generation time. GET/HEAD with `clip` serves WAV metadata or bytes. Clips expire after 15 minutes. | Scorer and sound settings. Node in installed SQLite mode. |
| [audio/announceScoreWAV.php](../../src/api/speaker.ts) | Form POST playback with file, optional volume/playback ID, or `stop`. Checks allowed audio paths and reads valid name recordings directly from SQLite in the installed mode. | Browser requests optional speaker playback: SoX, or `pw-play`/`paplay`/`aplay` on desktop Linux. |
| [database_backup.php](../../php/database_backup.php) | GET `list` or `download&file=…`. Form POST `create`, `restore_stored`, or multipart `restore` with `backup`. Installed SQLite mode restores SQLite ZIPs and database files, lists legacy downloads, and schedules backups within the web service. PHP's `automatic` remains CLI-only in legacy mode. | `databaseBackup.js`, backup service |
| [desktop_autostart.php](../../php/desktop_autostart.php) | GET availability/enabled. JSON POST boolean `enabled` returns 409 when marker unavailable, 415 for incorrect content type. | Linux desktop launcher and settings |
| [power.php](../../src/api/power.ts) | JSON POST `status`, `close` or `poweroff` requires loopback Host, matching Origin and `X-DartScorator-Power` capability. A native Linux install accepts the header without a launcher token and runs `systemctl poweroff` itself. | `powerMenu.js`, launcher/kiosk host watcher. Node in installed SQLite mode. |
| [update.php](../../php/update.php) | GET `status` for app or OS. Form POST supports `check`, `install`, OS `reboot`, app `install-release` and app `install-branch`. Checks host availability, state and action. | App and OS update settings, update notice, systemd watchers |
| [runtime_config.php](../../php/runtime_config.php) | GET JavaScript assigning browser runtime ports, proxy paths and desktop platform. | Home, game and settings script tags |
| [version.php](../../php/version.php) | GET `{version}` read from `VERSION`, with `unknown` fallback. | App and update UI |

Live cues carry a page-scoped `event_source` on the snapshot and keep their numeric `id`. Each cue can carry its age in `age_ms` and, for timed commentary, the remaining playback window in `expires_in_ms`. Displays combine those durations with the snapshot's age on the server. Legacy snapshots still use numeric cue IDs and timestamps.

### Tournament actions

After an SQLite claim, the scorer sends the returned `display_claim` in the JSON body for checkpoint saves and deletes, `heartbeat`, `release` and `finish_match`. A new claim for the same match replaces the previous page's claim, even with the same device ID. Stale mutations return HTTP 409. A result already recorded still acknowledges a retry. Existing sessions carried forward by the schema upgrade can use their original requests until the next claim.

| Access | Actions and response dependencies |
|---|---|
| Read | `list` (also the default GET action) returns `{tournaments}`. `get` by `id` returns the public draw and any standings. It accepts optional `since` and returns `{unchanged: true, version}` for a matching version. `match` takes `id` and `match_id` and returns scoring setup. `boards` returns match and device presence by `id`. `stats` takes `id` and returns player statistics, highlights, match statistics and paths. `hall` returns finished podiums and an all-time player table. All six actions are available in the SQLite preview. Missing tournament or match IDs return 404 on their respective reads. |
| Setup | POST `preview` returns the draw and rule blocks. POST `create` saves the draft, hashes the PIN and returns the detail with a 30-minute tournament-scoped admin token. POST `unlock` accepts imported and newly hashed PINs and enforces the persisted per-tournament lockout. These actions run in the SQLite preview. |
| Admin | POST `update`, `start`, `set_result`, `email_result`, `abort`, `delete`, `reset_match`, `assign_board`, `board_remove`, and forced `claim`. Requires tournament-scoped `X-Admin-Token` (401 when missing or invalid). All are available in the SQLite preview. |
| Play and pairing | POST `claim`, `heartbeat`, `release`, and `finish_match` use tournament/match and device IDs. `board_join`, `board_ping` and `board_leave` coordinate role/board presence. `board_join` issues a keypad token under current pairing policy, with an optional admin override. Lease and workflow conflicts return conflict data. The SQLite preview serves these actions and checks current pairing when a keypad posts to `/php/remote_keys.php`. |

## PHP routes without a tracked application caller

| Route under `/php/` | Current behavior and validation needed |
|---|---|
| [generatePlayerAverageChart.php](../../php/generatePlayerAverageChart.php), [generateStaticChart.php](../../php/generateStaticChart.php) | Legacy standalone PNG charts with `players` query, MariaDB and GD. Check old reports, bookmarks and direct clients. |
| [getAllGames.php](../../php/getAllGames.php), [getGameCompletion.php](../../php/getGameCompletion.php) | Legacy game list and completion JSON. Completion takes optional `gameId` and falls back to latest. Current browser uses `gameHistory.php` and `gameReportData.php`. |
| [getPlayerAverageHistory.php](../../php/getPlayerAverageHistory.php), [player_stats.php](../../php/player_stats.php) | Legacy chart series (`players`) and single-profile stats (`id`). Check prior client versions and schema-dependent behavior. |
| [load_selected_players.php](../../php/load_selected_players.php) | Older selected-player projection. References `average`, `legs_played` and `legs_against`, which the tracked fresh schema lacks. |

## PHP file census

The baseline tracked tree had 173 PHP files. The preceding route tables cover 44 under `php/`, including two under `php/audio/`. The rest of the 78 in `php/` are helpers or configuration shipped under the document root. This classification describes intended use. The web server's access rules must independently control published paths.

| Location | Files or groups |
|---|---|
| `php/` include/config | `config.php`, `config_smtp.example.php`, `cricket_report.php`, `game_settings_schema.php`, `log.php`, `mail_charts.php`, `mail_config.php`, `mail_layout.php`, `mail_reports.php`, `mail_send.php`, `sendMailWithPHPMailer.php`, `stats_lib.php`, `stats_profiles.php`. The PHPMailer wrapper is a legacy helper with no tracked caller. |
| `php/lib/` | `active_game_store.php`, `alsa_mixer.php`, `app_backup_settings.php`, `cricket_stats.php`, `db.php`, `display_slides.php`, `game_delete.php`, `game_finish.php`, `player_name_audio.php`, `player_name_tts.php`, `score_tts_clip.php`, `sound_backup.php`, `sound_library.php`, `speaker_playback.php`, `tournament_engine.php`, `tournament_mail.php`, `tournament_play.php`, `tournament_repo.php`, `tournament_schema.php`, `tournament_stats.php`, `tournament_swiss.php`. |
| `docker/` | `config.php`, `config.prod.php`, `config_smtp.php`, `config_smtp.prod.php`. Mounted into dev or copied over app config in production. |
| `scripts/` | `database-auto-backup.php` and `restore-mixer-volume.php` are used in legacy mode. The former `commentary-tts.php` adapter moved to the bundled [Node synthesis CLI](../../src/services/commentary-tts.ts). |
| `tests/php/` | `run.php`, `around_world_test.php`, `connect_four_test.php`, `cricket_test.php`, `display_slides_test.php`, `engine_test.php`, `engine_formats_test.php`, `engine_swiss_test.php`, `game_delete_test.php`, `tournament_test.php`, `tournament_formats_test.php`, `tournament_play_test.php`, `tournament_stats_test.php`. |
| `vendor/` | 75 tracked PHP files in Composer bootstrap/metadata and PHPMailer source, translation and OAuth helper trees. Enumerate the exact baseline with `git ls-tree -r --name-only dartscorator-migration-baseline-v2.0.1 vendor` and filter for `.php`. |

## Commentary and hardware service contracts

| Route or protocol | Current behavior |
|---|---|
| `/commentary-api/revision`, `/config` | GET configuration/library/voices or revision. PUT `/config` with current revision, settings and optional library/restoration request. 409 on stale revision. |
| `/commentary-api/cached`, `/jobs`, `/jobs/{id}` | POST cache lookup and generation (202), GET job status. Returns a generated audio URL when ready. |
| `/commentary-api/status`, `/queue`, `/coverage`, `/clear` | GET queue/cache status, POST pause/resume/cancel/retry, voice phrase coverage and cache cleanup. Worker uses JSON requests up to 1 MiB and checks Origin on writes when supplied. |
| `/commentary-api/audio/{hash}.wav` | GET/HEAD streamed WAV with cache headers and 404 for absent audio. [Worker](../../commentary/server.js) · [Client](../../js/commentaryApi.js) |
| `ws://<host>:8080` or `/keyserver-ws` | Optional USB bridge status/data/control on a configurable port. The direct bridge uses WS over TCP. The Windows native helper binds locally behind Apache. [Serial and LAN phone protocols](current-architecture.md#real-time-flows) |

## Vision routes

The paths below are relative to Vision's internal `/api` prefix. Browser callers normally use the Apache `/vision-api` prefix. The FastAPI declarations are the definitive request/response definitions. Health and enable controls remain available while detection/camera features are disabled. The WebSocket transport, frame streaming and cutoff/timeout behavior require separate proxy fixtures. [Vision API](../../vision/app/api.py) · [Settings client](../../js/vision31.js) · [Scoring client](../../js/visionBoard.js)

| Area | Methods and paths |
|---|---|
| Status and geometry | GET/PUT `/vision`. GET `/health`, `/system`, `/geometry`, `/devices`. POST `/board/score`. |
| Camera controls | GET `/cameras`. PUT `/cameras/{camera_id}` to update a camera. On that camera path, GET `/capabilities`, `/reference`. POST/PUT `/settings/preview`. POST `/settings/cancel`, `/reconnect`, `/identity/confirm`, `/orientation/proposal`, `/optimize`, `/score`, `/snapshot`. |
| Camera calibration | GET/PUT `/cameras/{camera_id}/calibration`. On that path, GET `/placement`. POST `/reset`, `/auto`, `/ai`, `/capture`, `/reference-field`, `/quality`, `/compare`, `/refine`, `/views`. |
| Camera calibration session | Under `/cameras/{camera_id}/calibration/sessions/{frame_id}`, GET `/stage/{stage}`, `/quality/{stage}`, `/quality-report` and POST `/ai-landmarks`. |
| Shared calibration | GET `/calibration/landmarks`, `/calibration/sessions`, `/calibration/sessions/{frame_id}/photo`, `/calibration/sessions/{frame_id}/bundle`. POST `/calibration/sessions/{frame_id}/compare-algorithms`, `/calibration/sessions/compare`, `/calibration/sessions/compare-calibrations`, `/calibration/placed-darts/refine`. |
| AI and detection | GET/PUT `/ai`. GET `/detection`, `/detection/events`, `/detection/sessions`. PUT `/detection/settings`. POST `/detection/start`, `/detection/stop`, `/detection/reset`, `/detection/test/miss`, `/detection/tune`, `/detection/events/{event_id}`, `/detection/events/{event_id}/save`. WebSocket `/detection/ws`. |
| Images, streams and diagnostics | GET `/diagnostics`, `/diagnostics/logs`, `/cameras/{camera_id}/diagnostics/{stage}`, `/detection/events/{event_id}/diagnostics/{filename}`, `/detection/debug/{camera_id}/stream`, `/snapshots/{filename}`, `/cameras/{camera_id}/stream`, `/cameras/{camera_id}/frame`, `/cameras/{camera_id}/rectified-stream`. |
