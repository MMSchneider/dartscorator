# Migration plan

[Status](MIGRATION_STATUS.md) · [Tracking matrix](migration-tracking-matrix.md) · [Architecture](current-architecture.md) · [Features](feature-inventory.md) · [API](api-inventory.md) · [Database](database-inventory.md) · [SQLite storage](sqlite-storage.md) · [Database migration](database-migration-guide.md) · [Dependencies](dependency-inventory.md)

## Decisions for implementation

- Keep `main` as the working production version throughout the transition. Use `feature/nodejs-sqlite-migration` and compare against tag `dartscorator-migration-baseline-v2.0.1`. Record per-workflow contracts, results and unresolved evidence in the matrix with each migration commit.
- Establish the old application as the executable reference before porting it. Use tagged source, an empty schema, synthetic data and throw sequences, independent browser contexts, and a distinct Compose project. Capture deterministic API/data/error fixtures. Normalize volatile times, IDs and token values where comparisons require it and assert their shape separately.
- Phase 3 pins **Node.js 24.22.3 LTS** for the TypeScript service. The Express layer owns request parsing, response contracts, and error mapping. The first domain module reuses the browser checkout rules as a pure function. Node 24 has official target builds and aligns with the Node major embedded in the stable Electron release line reviewed for this phase. The bridge has its own runtime. Add workflow repositories as their normal callers move to Node. [Node release schedule](https://nodejs.org/en/about/previous-releases) · [24.22.3 release](https://nodejs.org/en/blog/release/v24.22.3) · [Supported platforms](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list) · [Electron releases](https://releases.electronjs.org/)
- Phase 4 uses built-in `node:sqlite` for the preview. Use versioned migrations, fixed-point integers for decimal statistics, WAL with full synchronization, short write transactions, and a local integrity/backup/restore CLI. Verify storage on macOS and Raspberry Pi with the native packages, and measure event-loop impact under scoring workloads before choosing a worker strategy. [SQLite storage](sqlite-storage.md)
- Phase 5 uses a separate CLI and a checksummed intermediate backup. Read source tables within a read-only InnoDB snapshot. Restore SQL dumps using the original database engine in a disposable instance, then follow the same import and validation path. Promote only to a new path and retain the original installation for the writable route cutovers. [Database migration guide](database-migration-guide.md)
- Phase 6 starts the core inside the existing web image and proxies the migrated routes over loopback. Keep the existing public origin, files and volume mappings. Enable each SQLite workflow in the installed app when its remaining readers, writers and backup paths are ready for a joint cutover. [Route status](MIGRATION_STATUS.md#phase-6-in-progress)
- Keep the recognizable browser UI and one public origin. Begin with compatible `.php` route paths and one workflow at a time. A shadow backend can compare read responses against fixtures. A live write workflow needs a single writer and a complete rollback route. Keep the existing web server until static behavior, path privacy, limits, proxy upgrades and installer volume/port mappings have parity.
- Extract scoring into a deterministic backend engine behind existing client interactions. Keep idempotent finish, checkpoint/version semantics, user-visible result acknowledgment and board ordering in the baseline. Add stale-write, event ordering, deduplication and recovery cases before switching the source of truth.
- Keep Vision and hardware bridge independent. Reuse the commentary worker and TTS voice assets where practical. Define optional-provider and launcher interfaces, and exercise the core with the modules absent and external networking disabled.

## Phase gates

| Phases | Work and exit evidence |
|---|---|
| 1 | Repository audit, tagged source baseline, disposable smoke and existing suites, seven supporting files plus status. Record legacy/unknown integrations and keep them tracked. |
| 2 | Establish repeatable browser/API/DB tests for each mode, representative older schemas, compatibility errors, LAN/per-board and hardware protocols, and disabled-module fallbacks. Record baseline defects and any physical hardware checks that remain open. |
| 3 | Pin the TypeScript runtime, implement a standalone HTTP service and compare its read contracts through the optional same-origin preview. Establish the module boundaries and preserve the original scoring workflow during the preview. |
| 4 | Initialize and upgrade the SQLite database, document SQL compatibility, verify competing writes and snapshots, and compare the schema and sample stats against the MariaDB baseline. |
| 5 | Build the read-only MariaDB importer. Verify representative older source schemas, dry runs, exact IDs/data/BLOBs, duplicate and invalid input, and verified promotion to a new file using synthetic fixtures. |
| 6–7 | Move the previewed runtime config and version routes into supported deployments. Continue with settings, selection, profiles, checkpoints, finish/history/reporting, tournament play and administration, and then mail/backup/host adapters. Verify normal browser/installer callers plus API success and failure after each slice. |
| 8–12 | Verify versioned displays, phone keypad, USB, optional Vision/TTS and any confirmed external remote protocol. Preserve reconnects, capture/calibration data, audio queues, leases and tool-free scoring with modules disabled. |
| 13–18 | Verify configuration and persistent data, service lifecycle, first start, backup/restore, security and diagnostics. Preserve typed or file-based host boundaries and redact secrets in logs and exported reports. |
| 19–22 | Cross-platform lifecycle and packaging readiness, optional Docker, performance/concurrency, and CI across supported architectures. Verify fresh install, upgrade, interruption and source/target restore on each affected deployment. |
| 23 | Retire PHP, Apache, MariaDB/MySQL and superseded scripts after parity, user-data migration and deployment verification. Keep legacy import tooling isolated and versioned. |

## Known compatibility questions

The tracking matrix covers open questions about old PHP consumers, source schema variants, hardware and host behavior, and unconfirmed remote-play and discovery contracts. Before removing a legacy path, record the caller search, released-client/installation evidence, result from the corresponding fixtures, and the replacement or compatibility decision.
