# Import an existing DartScorator database

The Phase 5 tool reads an existing MariaDB or MySQL database and produces a standalone SQLite file. It supports the current schema, the older three-table roster and six-table history layouts, and the known columns and tables that PHP creates on first use. It records a schema fingerprint because the PHP application has no schema version counter. [Legacy database inventory](database-inventory.md) · [SQLite storage](sqlite-storage.md)

The tool reads through an InnoDB repeatable-read, read-only snapshot. For a final export, pause scoring and administration and avoid schema changes while the snapshot runs so all intended changes are in the export. Use a dedicated account with `SELECT` access to the application schema. Keep the final SQLite file, its staged copies, and snapshots on private local storage. Export files contain player data, name audio and tournament PIN hashes. Use a new path for each backup and result. [MariaDB snapshot semantics](https://mariadb.com/docs/server/ha-and-performance/standard-replication/enhancements-for-start-transaction-with-consistent-snapshot) · [MySQL transaction modes](https://dev.mysql.com/doc/refman/8.4/en/commit.html)

## Install the one-time tool

Use the Node.js version in `.nvmrc` on Windows, Linux, macOS, or 64-bit Raspberry Pi OS. From the repository root, run the following. On Windows PowerShell, use `npm.cmd` if script execution policy blocks `npm`.

```sh
npm ci
npm run build
npm ci --prefix tools/mariadb-import --omit=dev
node tools/mariadb-import/cli.cjs --help
```

Only the separate migration package uses the MariaDB connector and the timezone conversion library. The normal Node application install and image use their existing dependencies. On Docker-based installations you can build the dedicated image instead. [MariaDB Connector/Node.js](https://mariadb.com/docs/connectors/mariadb-connector-nodejs/mariadb-connector-node-js-guide)

```sh
docker build -f tools/mariadb-import/Dockerfile -t dartscorator-mariadb-import .
```

## Export from a running database

Set `DARTSCORATOR_MIGRATION_USER` and either `DARTSCORATOR_MIGRATION_PASSWORD_FILE` or `DARTSCORATOR_MIGRATION_PASSWORD` in the tool's environment. A password file contains only the password with an optional final newline. Set `--host`, `--port`, and `--database` if the source differs from `127.0.0.1:3306` and `darts`. Off loopback, the tool uses TLS by default. Supply `--tls-ca FILE` for a privately issued server certificate. `--allow-plaintext` is intended for a trusted private network such as the local Compose network. [Connector security options](https://mariadb.com/docs/connectors/mariadb-connector-nodejs/node-js-connection-options)

In PowerShell you can configure a password file with the following commands. Use `export NAME=value` for the same variables in a POSIX shell.

```powershell
$env:DARTSCORATOR_MIGRATION_USER = 'migration_reader'
$env:DARTSCORATOR_MIGRATION_PASSWORD_FILE = 'C:\private\migration-reader-password.txt'
```

Supply both historic time zones. `--application-time-zone` applies to PHP-written `DATETIME` fields such as game start/end, per-player average dates, and tournament PIN lockout. `--database-time-zone` applies to database-written `DATETIME` fields such as profiles/settings timestamps and tournament/board activity. The tracked PHP Docker image uses `Europe/Berlin`. Verify the original MariaDB session time zone and what `SYSTEM` resolved to before using `UTC` or another zone. The export session reads actual `TIMESTAMP` values in UTC and preserves their instants. A zero date, invalid local time, or nonzero fractional seconds produce a validation error. Review the source if a repeated local time crosses a DST transition. Use `--ambiguous earlier` or `--ambiguous later` only when that choice is correct for the affected records. The report counts resolved values. [Source date conventions](database-inventory.md#initialization-upgrades-and-data-transfer)

Run these commands from the repository root, with the working directory on private local storage or an absolute private path in each file argument. Both commands are compatible with PowerShell and POSIX shells as written.

```sh
node tools/mariadb-import/cli.cjs export --application-time-zone Europe/Berlin --database-time-zone UTC --output /private/migration/legacy.jsonl
node tools/mariadb-import/cli.cjs import --source /private/migration/legacy.jsonl --dry-run
node tools/mariadb-import/cli.cjs import --source /private/migration/legacy.jsonl --destination /private/migration/dartscorator.db
```

Replace `/private/migration/...` with your own paths, for example `C:\private\migration\legacy.jsonl` on Windows. The combined command `migrate --backup FILE --destination FILE` performs export and import together. It keeps the intermediate snapshot when validation fails. `migrate --backup FILE --dry-run` verifies the live export and creates only the requested backup.

### Docker

Attach the dedicated CLI container to the existing database's private Compose network with `--network`. Look up the actual network name with `docker network ls`. The service alias is commonly `db`. Mount a private local output directory at `/migration`. This example uses a password supplied through the caller's environment. You can also mount a password file read-only and set `DARTSCORATOR_MIGRATION_PASSWORD_FILE` to its container path. On Docker Desktop for Windows, use an absolute Windows directory with `--mount`, omit the Unix `--user` option, and enter the command on one line or use PowerShell continuations.

```sh
docker run --rm --network dartscorator_default --user "$(id -u):$(id -g)" \
  --env DARTSCORATOR_MIGRATION_USER --env DARTSCORATOR_MIGRATION_PASSWORD \
  --mount type=bind,source=/private/migration,target=/migration \
  dartscorator-mariadb-import migrate --host db --allow-plaintext \
  --application-time-zone Europe/Berlin --database-time-zone UTC \
  --backup /migration/legacy.jsonl --destination /migration/dartscorator.db
```

To replay or dry-run a snapshot without database access, use the same local mount, `--network none`, and the CLI's `import` command.

## Import from an existing SQL or ZIP backup

In the Node.js app, open **Settings → Advanced → Database backup** and select the old Dart Scorator ZIP or SQL file. Restore detects full Dart Scorator MariaDB or MySQL dumps, validates and converts their data to SQLite, and creates a safety backup before replacing the current data. A legacy app ZIP also restores the settings and media it contains. The same workflow works for legacy backups already listed on the server.

Automatic conversion supports full UTF-8 dumps up to 64 MiB with table definitions, UTC `TIMESTAMP` values and hex-encoded nonempty BLOBs. It recognizes the MariaDB session and transaction wrappers used in legacy Docker app backups. For `DATETIME` fields, restore defaults to the current app time zone for app dates and UTC for database dates. Set both original zones under **Time zones for older SQL backups** if the old installation used different values. Incomplete or unsupported dumps and ambiguous local timestamps stop the restore before the current data is replaced.

Use the isolated workflow below if automatic conversion rejects the backup or you need to resolve ambiguous times explicitly.

Restore a trusted SQL dump into a disposable MariaDB or MySQL instance compatible with the original dump, such as a separate container with a new volume and a private network. Use that server's native restore client. Check the client exit status without `--force`. A dump can include `USE` and schema-management statements, so the disposable server must be isolated from production credentials and storage. For a DartScorator ZIP, extract its SQL entry and keep the original archive for the companion settings and audio files. [MariaDB restore guide](https://mariadb.com/docs/server/mariadb-quickstart-guides/mariadb-restore-guide)

For example, after creating the empty database in the disposable MariaDB container, with that container's password already in `MARIADB_ROOT_PASSWORD`:

```sh
docker cp legacy.sql disposable-mariadb:/tmp/legacy.sql
docker exec disposable-mariadb sh -ec 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --binary-mode -uroot darts < /tmp/legacy.sql'
```

For MySQL, use the `mysql` client and that container's credential. Grant the migration reader access to the restored schema and follow the live export steps against the disposable server. If the historical exporter interpreted a `TIMESTAMP` in a specific session zone, use a dump and restore procedure that preserves that session zone. The dump client's directives normally capture it when supplied in the backup. [MariaDB dump and restore options](https://mariadb.com/docs/server/clients-and-utilities/backup-and-restore/backup-and-restore-clients/mariadb-dump)

After converting the SQL from a legacy ZIP, pair that SQLite result with the original archive's settings, sounds and Vision references. Run this from a built checkout with its Node dependencies installed. The command publishes a new ZIP and leaves both inputs in place.

```sh
node dist/core/src/backup/cli.js convert-zip legacy.zip imported.db converted.zip
```

Upload `converted.zip` from Advanced settings in an installed SQLite deployment. For a database-only migration, upload the imported SQLite file or provision it as the installed database. [Installed SQLite mode](sqlite-storage.md#opt-in-on-docker)

### Intermediate format

The exporter writes version 1 of `dartscorator-mariadb-export`, a UTF-8 JSON Lines file. Its first record contains the source server and time zones plus each table's ordered column names and data types, primary key, row count and optional next ID. The following records are positional row arrays in table order. Cells are strings or JSON null. Numbers use decimal text and BLOBs use standard padded base64. The final record holds the SHA-256 of the UTF-8 header and row lines with LF separators. Keep the original file and check it with `import --dry-run` before using it as a migration source.

## Review the report and use the result

The command prints JSON and exits nonzero on failure. Review the source layout and signature, per-table counts, known columns initialized from target defaults, the backup checksum, integrity results, and any unresolved soft references. For errors that affect a row, the report identifies its table and one-based position in source primary-key order. The tool stops on the first failure and retains the source export so you can diagnose it without writing to MariaDB. Unknown tables or columns, unexpected types or keys, hard orphans and uniqueness conflicts require review before import. Legacy soft links such as a selected player no longer present are preserved and counted.

The validation compares each normalized imported row with the value returned by SQLite, checks the target row counts, and compares sums of points, throws, exact scaled averages and checkout quotes, legs and sets won, and games won. Profile and tournament IDs, guest status, settings, WAV bytes, checkpoint JSON and recorded match/tournament links stay with their source rows. Legacy finished-game history contains aggregate leg, set and throw data. Individual throws in a saved checkpoint stay in that JSON. The tracked source schema has no separate accounts, completed individual-throw archive or login database.

Tournament PINs created by the legacy app are stored as bcrypt hashes and copied byte-for-byte. The importer refuses unsupported hash formats. Reset the tournament PIN through the legacy administration screen using an authorized admin before taking a new export. If it cannot be reset within the application, retain the original installation and resolve the PIN with its administrator. PHP login cookies, name-preview sessions and token signing secrets are outside the SQL import. Enter the tournament PIN and pair clients again after the relevant workflows move to Node. [Legacy PIN verification](../../php/lib/tournament_repo.php)

Only a fully validated file is promoted. Promotion requires a local hard-link-capable destination, such as NTFS, ext4 or APFS. An existing file or SQLite sidecar at the destination is an error. The Node preview can open the result using `DARTSCORATOR_DB_PATH`; verify it with `npm run db -- check`. PHP gameplay still uses the original database. The importer leaves the active PHP installation and the non-SQL settings, audio and host files in place. Keep the original full DartScorator backup for the later deployment cutover. [Node database maintenance](sqlite-storage.md#check-backup-and-restore)
