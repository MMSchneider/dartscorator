# SQLite storage

The Node service uses the built-in `node:sqlite` module in the pinned Node.js runtime. It opens and migrates its database before listening for requests. The same-origin preview uses a private Docker volume and can start with an empty SQLite database or a verified import. PHP gameplay and its MariaDB database continue to supply the comparison baseline. [Database inventory](database-inventory.md) · [Database migration guide](database-migration-guide.md) · [Node SQLite API](https://raw.githubusercontent.com/nodejs/node/v24.22.3/doc/api/sqlite.md)

## Database location and upgrades

The default filename is `dartscorator.db`. The standalone service creates it in `.dartscorator` under the runtime user's home directory. Override the location with `DARTSCORATOR_DB_PATH`. The bundled web service uses `/var/lib/dartscorator-core/dartscorator.db` in `core-data`. The separate preview image uses `/var/lib/dartscorator/dartscorator.db` in `node-data`. Keep database and journal files on a local disk within the service's private data directory. Exclude active database files from network shares and cloud synchronization. Clients on all boards use the application's API. The service and local maintenance command own direct file access. [SQLite write-ahead logging](https://sqlite.org/wal.html)

Migration 1 creates the 13 application tables. Migration 2 adds access indexes for history and reports, roster/settings retrieval, tournament seeding and claims, and checkpoint activity. Migration 3 adds the private tournament signing-key table. The first successful creation, PIN unlock or keypad pairing initializes the key, which is included in SQLite backups. Imported PIN hashes are preserved and the SQLite key is independent of the legacy PHP secret. Migration 4 adds the phone keypad queue and its per-channel position. New preview channels start at zero and the poll contract lets clients catch up when they see a reset. Migration 5 adds short-lived press receipts to deduplicate keypad retries and preserves existing queues and cursors.

Migration 6 records which scorer can publish each tournament board and seeds existing boards from their latest running claim. The scoreboard keeps its existing snapshot files and version counters. Reload open tournament scorers after upgrading so they send their device ID with display updates.

Migration 7 assigns a new display claim ID when a scorer opens a match, including a reload from the same device. Each claim starts its own snapshot sequence. An open scorer from schema v6 can continue using its existing claim until the board is claimed again.

Migration 8 also stores that claim on the match. Checkpoint writes, heartbeats, releases and results for a newly claimed match use the page's claim ID. A released match keeps its claim so the original page can retry a pending result after the board moves on. Existing sessions and queued results can continue through the upgrade until the match receives a new claim.

The schema version is recorded in `PRAGMA user_version` and the file identity in `PRAGMA application_id`. Startup rejects unrelated and too-new databases. It checks the version again inside a write transaction and commits each upgrade and its version together. An unsuccessful upgrade rolls back its changes and prevents the HTTP listener from starting. Back up the current database before deploying a binary with new migrations. Use a pre-upgrade snapshot when rolling back to a binary that requires an older schema.

## MariaDB compatibility

| Legacy contract | SQLite representation and query changes |
|---|---|
| Integer identities and references | Preserve existing primary keys. Tables that allocated IDs use `INTEGER PRIMARY KEY AUTOINCREMENT`. The name audio ID is supplied by its caller. Preserve the existing foreign-key actions, including cascades and restrictions. References that were optional or soft retain that behavior. |
| Exact decimal statistics | Store `DECIMAL(5,2)` values as signed hundredths and `DECIMAL(10,6)` values as signed millionths, with range constraints. Import from decimal text and use integer arithmetic before applying the existing rounding in reporting and aggregation. Preserve the legacy `FLOAT` as a single-precision value widened to SQLite `REAL`, using `Math.fround` at the write boundary. |
| Flags, nullable values, JSON and audio | Flags are integers checked against 0 and 1. Preserve SQL `NULL` separately from an empty string, zero, or JSON's literal `null`. JSON columns hold validated UTF-8 text. Name audio stays a `BLOB`. The importer must report invalid historical values. |
| Timestamps | Store canonical UTC text with second precision in `YYYY-MM-DD HH:MM:SS` format. `CURRENT_TIMESTAMP` supplies new defaults. Row-level triggers refresh `updated_at` on actual value changes and preserve explicitly changed timestamps. An explicit assignment of the same timestamp as the existing value follows the regular refresh rule. Import saved timestamps via inserts. Convert source `DATETIME` values from their known application timezone and treat MariaDB `TIMESTAMP` according to the source session timezone. Surface missing timezone information and ambiguous legacy times during import. |
| Text and ordering | Keep Unicode text and field length limits. Use `NOCASE` for the ASCII identifiers compared case-insensitively by the legacy schema. SQLite's built-in `NOCASE` folds ASCII only. Test migrated name search and sort against the legacy Unicode behavior and use a suitable comparator where the visible order depends on it. Use explicit secondary sort keys on ties. |
| Upserts, ignored inserts and replacements | Use a parameterized `ON CONFLICT (key) DO UPDATE` with `excluded` for upserts. An intentionally ignored duplicate uses `DO NOTHING` on the intended key. Use a targeted update/upsert when an existing row and its references must survive. No active `REPLACE INTO` workflow was found in the baseline inventory. |
| Conditional, string and date functions | Translate `IF` and roster `FIELD` ordering to explicit `CASE` or ordered joins. Use `datetime` and `unixepoch` for UTC lease arithmetic. Preserve boolean and null semantics with explicit comparisons. Translate any legacy `TRUNCATE` into transactional `DELETE` and handle identity reset only where the caller depends on it. |
| Enums, sets, unsigned values and other database objects | The tracked MariaDB schema uses no `ENUM`, `SET`, unsigned columns, full-text indexes, user views, triggers or stored routines. Keep application-defined modes as text so existing values survive. Version the SQLite timestamp triggers with the tables. |

Use the [legacy database inventory](database-inventory.md) and browser/HTTP fixtures to verify each query when its repository and callers move to Node.

## Durability and concurrency

Each connection enables foreign keys and uses a 1,000 ms busy timeout. The application opens its database in WAL mode with `synchronous=FULL`. A reader can see committed state while a writer is active, and writers serialize. `FULL` synchronizes each commit to protect accepted scoring data through power loss at the cost of additional disk flushes. `NORMAL` reduces flushes and can lose recent acknowledged transactions after power loss. Review that trade-off with target-device measurements before changing the setting. [SQLite write-ahead logging](https://sqlite.org/wal.html) · [SQLite PRAGMA reference](https://sqlite.org/pragma.html)

Use bound parameters in prepared statements. Use `writeTransaction` for related writes, keep the transaction synchronous and short, and finish validation and external I/O outside it when possible. Put lease/version checks and their mutations in the same transaction. The Node suite exercises a reader during an uncommitted write, a competing writer with a 60 ms lock deadline, and a rollback followed by a successful write. A contended synchronous query can block the Node event loop for its configured wait. The CLI runs integrity scans in a separate process, and SQLite's online backup API copies pages asynchronously. Gameplay queries and four-board workloads need measurement during their cutover to determine whether they need another execution boundary. [Node SQLite API](https://raw.githubusercontent.com/nodejs/node/v24.22.3/doc/api/sqlite.md)

In a Linux x64 container on Docker Desktop, a one-off fixture with 20,000 checkpoint rows occupied about 21 MiB. A synchronous unindexed JSON scan took 25 ms. A contended write with the production timeout delayed a pending timer by about 1 second. Backup with integrity checks finished in 293 ms and produced a 157 ms gap between timer ticks when run in the same process. This supports running maintenance as a separate CLI process and keeping interactive queries indexed and bounded. These measurements describe the fixture and host used for Phase 4. [Verification](MIGRATION_STATUS.md#verification)

## Check, backup and restore

After building the Node service, the maintenance command runs independently of the HTTP listener. Each invocation returns JSON on success and a nonzero exit status on failure. Use a new destination filename for each scheduled snapshot.

```sh
npm run db -- check
npm run db -- backup /private/local/backups/dartscorator-2026-12-01.db
npm run db -- restore /private/local/backups/dartscorator-2026-12-01.db /private/local/dartscorator-restored.db
```

`check` and `backup` read the configured active path. Backup uses SQLite's online API so committed data in the WAL is included. Each copy is checked for file integrity and foreign-key consistency. Restore validates the snapshot and applies pending migrations to the restored copy. Publication uses a hard link on the destination's local filesystem to place a complete file at an unused path. On Windows, use a local filesystem with hard-link support such as NTFS. Existing files or SQLite sidecars at the target cause the operation to fail. Stop the service and point `DARTSCORATOR_DB_PATH` at the verified restored file when switching databases.

### Installed app backups

The Advanced settings tab creates, downloads and restores app ZIPs when installed SQLite mode is active. The archive contains `database.sqlite3`, a versioned manifest, sound settings and WAVs, and available app settings and calibrated Vision references. A raw SQLite upload restores database rows alone. ZIPs can contain up to 256 MiB of uncompressed data. Restore validates the archive privately, waits for current requests to finish, creates a safety ZIP, and applies the snapshot on the existing SQLite connection. Close open scorers before restoring and reload devices afterward. Restart Vision or the USB bridge when the restore response asks for it. A saved mixer level is applied when the web service restarts.

ZIPs are kept in a private directory beside the installation's database file. The service checks hourly and keeps one automatic backup per configured local calendar day. It retains eight automatic archives and 20 manual or safety archives. Legacy SQL and ZIP files remain downloadable from the previous directory. Convert the database in an isolated import before restoring an old archive on SQLite. [Legacy backup conversion](database-migration-guide.md#import-from-an-existing-sql-or-zip-backup)

### Opt in on Docker

Keep the existing `core-data`, app data, sounds and optional Vision volumes. First save a full legacy app backup and stop scoring and editing profiles on all devices. Import the MariaDB database through the migration tool and put the verified SQLite file at `/var/lib/dartscorator-core/installed.db` in the web service's `core-data` volume. Use a new destination and make the file readable and writable by `www-data`. For example, with the verified import privately mounted as `/migration/import.db` in the web container:

```sh
docker compose exec -T web runuser -u www-data -- node /opt/dartscorator/core/dist/core/src/database/cli.js restore /migration/import.db /var/lib/dartscorator-core/installed.db
```

Set `DARTSCORATOR_SQLITE_MODE=imported` in the deployment's `.env` and recreate the web and backup services where present. Imported mode refuses missing or invalid databases. Use `DARTSCORATOR_SQLITE_MODE=fresh` for a new installation with a separate empty volume. The host URL and volumes stay the same. Once the installed routes use SQLite, the web process schedules its backups and the legacy Compose backup container idles. The existing Compose database service remains available during the transition. Older chart and data URLs without tracked callers return 410 in SQLite mode.

The installed sound routes use the existing caller packs, custom WAV library and audio settings. The speaker adapter reads player pronunciation directly from SQLite, and the score adapter uses the installed optional Piper and Kokoro models. Pi launcher power controls use the existing loopback origin, session capability and host request files.

Set `DARTSCORATOR_SQLITE_MODE=legacy` to recreate the previous routing before accepting any SQLite writes. After new SQLite data exists, the live database is the SQLite file. Recover with its safety or scheduled ZIP so gameplay changes made after the cutover are accounted for. [Phase 6 status](MIGRATION_STATUS.md#phase-6-route-status)

### Serve SQLite through Node

The `sqlite` image serves the app directly on container port 80. It packages the compiled Node services and allowlisted browser assets, with optional Piper, Kokoro, and ALSA support. Use `fresh` for a new SQLite installation or `imported` after installing the verified database as described above.

Use the same Compose project and base file as the installation so the published port and existing volumes follow the web service. From a development checkout:

```sh
docker compose -f docker-compose.yml -f docker-compose.sqlite.yml up -d --build --wait web
```

For the Pi source deployment, keep `docker-compose.pi.yml` and the existing hardware overrides in the installation's `COMPOSE_FILE` setting and append `:docker-compose.sqlite.yml`. With a verified imported database in place, the installer and updater preserve that overlay and start the web, Vision and keypad services. The updater creates an app ZIP from the running SQLite service before replacing the image. Find it in Settings → Advanced → Backup.

On Windows, keep the existing installation's port and database settings in `%LOCALAPPDATA%\DartScorator\.env`. After placing the verified import in the private SQLite volume, set `DARTSCORATOR_SQLITE_MODE=imported` there and rerun the source installer. The installer builds the Node image, persists its Compose overlay, and reuses it when the Windows shortcut opens the app.

For a manual desktop switch, build the image from the checkout with `docker build --target sqlite -f docker/Dockerfile -t dartscorator-web:sqlite .`. Use the same overlay and `--no-build` against the installed desktop Compose project. Keep the existing project name, env file and optional-device overrides.

The override lets `web` start with the speech initializer and the existing volumes independently of the legacy database. Existing project services outside the selected web deployment can still be managed separately. To roll back the listener during the SQLite transition, recreate the web service with its original Compose files and the same SQLite mode and filename. This keeps the data written after the cutover in the same SQLite database.

The commands support unattended invocation. Scheduled retention, restore orchestration and backing up companion files are part of the production backup phase. [Node SQLite API](https://raw.githubusercontent.com/nodejs/node/v24.22.3/doc/api/sqlite.md)
