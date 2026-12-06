# DartScorator 2.0 – Core Architecture Modernization

## 1. Project objective

Modernize the entire DartScorator application by migrating its existing PHP and MariaDB architecture to a unified Node.js, TypeScript and SQLite architecture.

Repository:
https://github.com/MMSchneider/dartscorator

The primary objective is to significantly simplify installation, deployment, maintenance, portability and future development while preserving all existing application functionality, data, integrations and user experience.

The new architecture must provide the foundation for future standalone application distributions:

- Windows Setup.exe
- Windows portable application
- Linux AppImage
- Linux DEB packages
- macOS DMG for Intel and Apple Silicon
- Raspberry Pi ARM64 headless installations
- Optional Docker deployments

This is an architectural migration, not a functional redesign.

Do not remove, simplify or replace existing features merely because their migration is complex.

## 2. Mandatory architectural requirements

The final production architecture must:

- Eliminate PHP completely as a runtime dependency.
- Eliminate Apache as a mandatory web server.
- Eliminate MariaDB and MySQL as runtime dependencies.
- Use SQLite as the standard embedded database.
- Use Node.js as the central application runtime.
- Use TypeScript for newly implemented backend functionality.
- Use Express.js or an equivalent lightweight HTTP framework, preferably reusing any suitable existing Node.js infrastructure.
- Use native SQLite support through `node:sqlite` where supported by the selected production runtime.
- Avoid unnecessary native Node.js dependencies that complicate cross-platform packaging.
- Retain the existing frontend wherever reasonably possible.
- Keep Docker optional.
- Require no Python installation for core scoring functionality.
- Retain Python-based Vision and TTS functionality where technically appropriate.
- Support Windows, Linux, macOS and Raspberry Pi ARM64.
- Support offline operation for all core scoring functionality.
- Maintain one shared application codebase across all operating systems.
- Prepare the application for future Electron-based desktop packaging or an equivalent lightweight launcher.

Select and pin an appropriate supported Node.js LTS version after evaluating SQLite support, platform compatibility and future desktop packaging requirements.

Do not introduce a new frontend framework merely as part of this migration.

## 3. Development and Git strategy

Create a dedicated development branch:

`feature/nodejs-sqlite-migration`

Before beginning:

1. Inspect the current repository and working tree.
2. Identify uncommitted changes and preserve them.
3. Review the current architecture and recent development history.
4. Identify any existing Node.js components that can be reused.
5. Establish a reproducible baseline of the existing application.
6. Document the migration plan.
7. Create a baseline Git reference where appropriate without overwriting existing tags.

Do not commit directly to main.

Do not force-push, delete existing branches or overwrite unrelated development work.

Do not automatically merge the migration into main or publish a public release.

Use logical, incremental commits with descriptive commit messages.

Keep the existing production installation operational until the new architecture has been fully validated.

## 4. Phase 1 – Complete application inventory

Before implementing the migration, perform a comprehensive audit of the entire repository.

Do not rely solely on the README or existing architecture documentation. Inspect the actual implementation.

Identify and document:

- All PHP files.
- All PHP API endpoints.
- PHP-generated HTML and templates.
- Embedded PHP logic within frontend pages.
- Authentication and authorization mechanisms.
- Session and cookie handling.
- Database connections.
- Database tables, columns, indexes and constraints.
- Database initialization and upgrade scripts.
- SQL queries and database-specific functionality.
- Existing Node.js applications and services.
- Existing JavaScript functionality.
- Python applications and services.
- WebSocket implementations.
- WebRTC and remote game functionality.
- Background jobs and scheduled tasks.
- Network discovery mechanisms.
- USB, serial, UDP, TCP and other hardware integrations.
- DartKeypad communication protocols.
- Vision integration.
- Audio playback and generation.
- TTS engines and configuration.
- File uploads and generated files.
- User settings and application configuration.
- Backup and restore functionality.
- Installation scripts for every supported platform.
- Docker configurations.
- External dependencies.
- Localization and translations.
- Security-related functionality.
- Existing automated and manual tests.
- Undocumented and legacy functionality that is still in use.

Create the following documentation:

`docs/migration/current-architecture.md`

`docs/migration/feature-inventory.md`

`docs/migration/api-inventory.md`

`docs/migration/database-inventory.md`

`docs/migration/dependency-inventory.md`

`docs/migration/migration-plan.md`

Create a migration tracking matrix containing:

- Existing component.
- Existing implementation.
- Proposed replacement.
- Dependencies.
- Migration status.
- Test coverage.
- Validation status.
- Known risks.
- Remaining work.

Maintain this matrix throughout the project.

Explicitly identify functionality that cannot yet be reliably understood or tested. Do not silently assume that undocumented functionality is obsolete.

## 5. Phase 2 – Regression testing and baseline

Before replacing existing functionality, establish automated regression tests wherever possible.

The current working application is the functional reference implementation.

Capture representative existing API requests and responses, game states, database records and expected outcomes.

Include tests for all existing game modes and functionality discovered during the audit.

Pay particular attention to:

### Scoring

- All X01 game variants.
- Single, double and triple scores.
- Bull and double bull.
- Bust handling.
- Double-in and double-out rules.
- Checkout calculations and suggestions.
- Player rotation.
- Starting player selection.
- Alternate starting players.
- Legs and sets.
- Undo and redo.
- Correction of individual throws.
- Game restart.
- Game completion.
- Game cancellation.
- Throw history.
- Averages.
- Checkout percentages.
- Other existing statistics.

### Other games

- Cricket.
- Cricket opening and closing behaviour.
- Cricket scoring and announcements.
- Connect Four Darts, if present.
- All other game modes discovered in the repository.

### User management

- Registration and login.
- Logout.
- Password handling.
- Session persistence.
- User roles.
- Permissions.
- Ad-hoc players.
- Player favourites.
- User preferences.
- Administrative functions.

### Tournaments

- Tournament creation.
- Player registration.
- Match scheduling.
- Multiple simultaneous boards.
- Tournament progression.
- Results.
- Rankings.
- Statistics.
- Tournament completion.

### Integration tests

- DartKeypad communication.
- Automatic dart recognition.
- Camera calibration.
- Audio announcements.
- Player name announcements.
- Dynamic commentary.
- TTS generation.
- Live displays.
- Remote games.
- WebRTC signalling.
- Network discovery.
- Backup and restore.

Where automated comparison is possible, run equivalent scenarios against both the existing and new implementations and compare results.

Use deterministic test data.

Never use real production credentials or modify production data during testing.

Document existing bugs separately from migration regressions. Do not silently change existing game rules or expected behaviour.

## 6. Phase 3 – New application architecture

Implement a modular Node.js and TypeScript architecture.

The following structure is a proposal. Adapt it to the actual repository after completing the audit.

```text
dartscorator/
├── src/
│   ├── server/
│   ├── api/
│   ├── authentication/
│   ├── middleware/
│   ├── configuration/
│   ├── database/
│   │   ├── migrations/
│   │   ├── repositories/
│   │   ├── schema/
│   │   └── backup/
│   ├── games/
│   │   ├── engine/
│   │   ├── x01/
│   │   ├── cricket/
│   │   └── other-games/
│   ├── players/
│   ├── tournaments/
│   ├── statistics/
│   ├── realtime/
│   ├── hardware/
│   ├── vision/
│   ├── audio/
│   ├── tts/
│   ├── remote/
│   ├── services/
│   ├── diagnostics/
│   └── shared/
├── public/
├── modules/
│   ├── vision/
│   ├── tts/
│   └── keypad/
├── tools/
│   ├── migration/
│   └── diagnostics/
├── tests/
├── scripts/
├── docs/
├── package.json
├── tsconfig.json
└── .github/
```

Architectural principles:

- Separate API handling from business logic.
- Separate game logic from persistence.
- Separate database access from frontend functionality.
- Use reusable services.
- Avoid duplicated scoring logic.
- Establish clear module interfaces.
- Centralize configuration.
- Centralize error handling.
- Centralize authentication and authorization.
- Centralize logging.
- Use typed request and response models.
- Validate API input.
- Avoid circular dependencies.
- Avoid unnecessary abstractions and frameworks.
- Maintain compatibility with future desktop and server distributions.

Game engines should be independently testable without running an HTTP server or requiring a production database.

The frontend must not become the authoritative source of scores or game state. The backend must validate and persist authoritative game events.

## 7. Phase 4 – SQLite database architecture

Replace MariaDB with SQLite.

Use a configurable local database file, with the default filename:

`dartscorator.db`

Use the selected Node.js runtime's built-in SQLite module if it meets production requirements.

If an alternative SQLite library is necessary, document the reason and evaluate the impact on Windows, Linux, macOS, ARM64 and Electron packaging.

### Database requirements

- Enable foreign key enforcement on every database connection.
- Use WAL mode where supported and appropriate.
- Configure a suitable busy timeout.
- Use prepared statements.
- Use parameterized queries.
- Use explicit transactions for related changes.
- Keep write transactions short.
- Use suitable indexes.
- Avoid unnecessary database locks.
- Prevent SQL injection.
- Implement versioned database migrations.
- Support safe upgrades from earlier SQLite schema versions.
- Validate database integrity.
- Provide automated backup and restore.
- Support Unicode player names and multilingual content.
- Preserve existing application data semantics.

Evaluate the appropriate durability settings and document the trade-offs.

Use a centralized database access architecture.

The SQLite database file must be accessed only by the DartScorator backend. Other devices and network clients must use the application API.

Do not place an active SQLite database on a network filesystem or cloud-synchronized directory.

### SQL compatibility

Identify and correctly migrate all MariaDB-specific functionality, including:

- AUTO_INCREMENT.
- ENUM and SET types.
- UNSIGNED types.
- DECIMAL precision.
- BOOLEAN representations.
- JSON columns.
- Date and time handling.
- Default timestamps.
- ON UPDATE timestamp behaviour.
- ON DUPLICATE KEY UPDATE.
- INSERT IGNORE.
- REPLACE INTO.
- Database-specific string functions.
- Database-specific date functions.
- Collations and case-insensitive comparisons.
- Full-text searches, if used.
- Views.
- Triggers.
- Stored procedures, if used.
- Foreign key constraints.
- Transaction behaviour.
- Indexes.
- Null and empty-string semantics.

Do not mechanically replace SQL syntax without verifying behavioural equivalence.

Preserve existing data types and numeric accuracy wherever required.

Pay particular attention to statistical calculations, sorting, player identifiers, game timestamps and unique constraints.

### Database concurrency

DartScorator must support multiple simultaneous clients and dartboards.

Design the database layer for:

- Simultaneous scoring on multiple boards.
- Tournament operation.
- Live statistics queries.
- Automatic dart recognition events.
- Remote matches.
- Background audio generation.
- Administrative operations.

SQLite supports concurrent readers but serializes database writers. Design write operations accordingly.

Evaluate whether synchronous SQLite operations could block the Node.js event loop during expensive queries or backups.

Use worker threads or another appropriate mechanism only where testing demonstrates a need.

Do not introduce an external database server as a mandatory requirement.

## 8. Phase 5 – MariaDB to SQLite migration utility

Implement a dedicated, one-time migration utility for existing DartScorator installations.

The migration utility must be able to import data from:

1. An existing running MariaDB or MySQL instance.
2. Existing SQL database backups where supported.
3. A documented intermediate export format if direct SQL dump conversion is not reliable.

Any MariaDB-specific drivers or tools required for migration must remain isolated from the normal production runtime.

They must not become mandatory dependencies for new DartScorator installations.

### Migration workflow

The utility must:

1. Identify the source database schema version.
2. Inspect the existing database.
3. Validate source database compatibility.
4. Create or request a verified backup.
5. Create a new temporary SQLite database.
6. Apply the latest supported SQLite schema.
7. Import all relevant tables and records.
8. Preserve existing primary keys.
9. Preserve foreign key relationships.
10. Preserve password hashes where safely compatible.
11. Preserve historical game data.
12. Preserve player data.
13. Preserve tournament data.
14. Preserve settings.
15. Preserve statistics and relationships.
16. Validate imported records.
17. Produce a comprehensive migration report.
18. Promote the temporary SQLite database only after successful validation.

Include support for a dry-run mode.

Never modify or delete the original MariaDB database.

Never overwrite an existing SQLite production database without explicit confirmation.

The migration utility should be safe to rerun against a new destination.

Do not silently skip failed records.

### Migration validation

Validate:

- Record counts per table.
- Primary key consistency.
- Foreign key relationships.
- Unique constraints.
- Player accounts.
- Game history.
- Individual throws.
- Legs and sets.
- Tournament relationships.
- Statistical results.
- Settings.
- Date and time values.
- Character encoding.
- Database integrity.
- Application login compatibility.

Where practical, compare calculated statistics between the original MariaDB installation and the new SQLite installation.

If existing authentication sessions cannot safely be migrated, invalidate them and require users to log in again. Preserve user accounts and passwords where technically possible.

Provide clear warnings about unsupported legacy password formats and implement a safe upgrade or password reset mechanism where necessary.

Create:

`docs/migration/database-migration-guide.md`

Include migration instructions for Windows, Linux, macOS, Raspberry Pi and Docker-based installations.

## 9. Phase 6 – PHP backend migration

Migrate all existing PHP backend functionality to Node.js and TypeScript.

Where possible, preserve existing API contracts to minimize required frontend and hardware changes.

Preserve:

- Endpoint paths.
- HTTP methods.
- Request parameters.
- JSON request formats.
- Response structures.
- Response status codes.
- Error semantics.
- Authentication requirements.
- Authorization rules.
- Session behaviour.

If an existing endpoint includes a `.php` suffix, temporary compatibility routes may retain that URL while being implemented entirely in Node.js.

No PHP interpreter may be required to handle these compatibility routes.

Document all intentional API changes.

Do not introduce breaking changes to DartKeypad, Vision or other integrations without providing a compatibility strategy.

Replace all PHP-generated page functionality with suitable HTML templates, static pages, server-rendered templates or JavaScript-based frontend logic.

Choose the least disruptive implementation.

At the end of the migration, no PHP execution must be required anywhere in the application.

## 10. Phase 7 – Frontend preservation

Preserve the existing DartScorator user experience.

Do not redesign the entire frontend as part of this project.

Retain:

- Existing layouts.
- Navigation.
- Game screens.
- Game animations.
- Throw boxes.
- Score displays.
- Player indicators.
- Statistics screens.
- Tournament screens.
- Administrative screens.
- Settings.
- Camera configuration.
- Calibration workflows.
- Audio settings.
- Themes.
- Logos.
- Translations.
- Mobile and tablet compatibility.
- Live display functionality.
- Existing responsive behaviour.

Replace PHP dependencies with appropriate API calls or templates.

replace JavaScript Alert messages with css styled messages

Ensure loading states and error messages remain consistent.

Avoid introducing visual flickering, especially during:

- Leg transitions.
- Set transitions.
- Player changes.
- Score updates.
- Undo and redo.
- Game completion.

Maintain compatibility with existing browsers and dedicated displays.

Any UI changes required by the architecture migration must be documented and limited to what is necessary.

## 11. Phase 8 – Real-time communication

Review all existing real-time communication mechanisms.

Reuse compatible implementations wherever possible.

Use WebSockets, Socket.IO or another appropriate solution for real-time functionality.

Do not replace an existing stable communication protocol unnecessarily.

Support:

- Score updates.
- Player rotation.
- Throw events.
- Leg and set changes.
- Undo and redo.
- Game completion.
- Tournament progression.
- Multiple boards.
- Live displays.
- Remote games.
- DartKeypads.
- Vision events.
- Service status.
- Audio generation progress.

Use a clear event architecture.

Implement appropriate event ordering, deduplication and reconnect handling.

Prevent duplicate throws caused by retries, reconnects or repeated Vision events.

Ensure stale clients cannot overwrite newer authoritative game states.

Use appropriate transaction boundaries and event identifiers.

Do not transmit entire database contents for routine score updates.

## 12. Phase 9 – DartKeypad and hardware integration

Preserve all existing DartKeypad functionality and communication protocols.

Audit the actual implementation before making changes.

Maintain compatibility with existing firmware wherever possible.

Cover all currently supported communication mechanisms, including those discovered in the repository:

- UDP discovery.
- mDNS.
- WebSockets.
- HTTP.
- Serial communication.
- USB communication.
- Network-based devices.

Preserve:

- Automatic server discovery.
- Device registration.
- Board assignment.
- Score submission.
- Single, double and triple input.
- Undo and redo.
- Game state synchronization.
- Player information.
- Device configuration.
- Connection status.
- Existing firmware compatibility.

Ensure the Node.js backend can discover and communicate with hardware on Windows, Linux, macOS and Raspberry Pi, subject to platform-specific capabilities.

Use a platform abstraction where required.

Do not require administrator privileges for normal application operation unless technically unavoidable.

Document platform-specific hardware permissions.

## 13. Phase 10 – Vision integration

Preserve the existing automatic dart recognition system.

Do not rewrite Python-based computer vision functionality in JavaScript merely to eliminate PHP.

Python remains acceptable for dedicated optional AI and computer vision modules.

Preserve all existing functionality, including where implemented:

- Camera discovery.
- Multiple camera support.
- Persistent camera identification.
- Camera configuration.
- Resolution and FPS settings.
- Calibration.
- AI-based board detection.
- OpenCV-based detection.
- Image processing.
- Empty-board reference images.
- Dart detection.
- Score calculation.
- Debugging and diagnostics.
- Test screens.
- Calibration data.
- Model management.

Introduce a documented interface between the Node.js core and Vision service.

Use the existing communication mechanism if appropriate.

The interface must support:

- Service discovery.
- Service startup.
- Health checks.
- Configuration.
- Camera status.
- Calibration status.
- Dart detection events.
- Confidence information where available.
- Error reporting.
- Service restart.
- Graceful shutdown.

Vision must remain optional.

DartScorator core must start and operate correctly without:

- Python.
- OpenCV.
- Connected cameras.
- AI models.
- Vision service.

Missing or malfunctioning Vision components must not prevent manual scoring.

Prepare the Vision module for future independent installation and updates.

Do not implement a full installer for Vision during this migration unless required for existing deployment compatibility.

## 14. Phase 11 – Audio, TTS and commentary

Preserve all existing audio functionality.

Audit existing implementations, engines, scripts, generated files and configuration.

Maintain support for all currently available TTS engines and models, including Piper, Kokoro or other engines actually present in the repository.

Preserve:

- Score announcements.
- Checkout announcements.
- Game completion announcements.
- Cricket announcements.
- Player name announcements.
- Existing caller voices.
- Language selection.
- Voice selection.
- Voice previews.
- WAV generation.
- Dynamic commentary.
- Funny and contextual announcements.
- Existing audio configuration.
- Existing generated audio files.
- Audio caching.
- Audio volume settings.

TTS generation must not block scoring or real-time communication.

Implement or preserve an appropriate asynchronous job queue for audio generation.

Consider:

- Slow local AI models.
- Generation progress.
- Background generation.
- Caching.
- Duplicate generation prevention.
- Job cancellation.
- Timeouts.
- Failed job recovery.
- Audio playback priorities.
- Stale announcements.
- Commentary that is no longer relevant when generation finishes.

Do not allow delayed commentary to interrupt important game announcements.

TTS engines must remain optional where existing functionality permits.

The core scoring application must operate without a locally installed TTS engine.

Prepare TTS engines and downloadable voice models for future independent module installation.

Do not automatically distribute third-party models or voices without validating their redistribution licenses.

## 15. Phase 12 – Remote games and WebRTC

Internet play is planned for a later release. Migration acceptance covers the existing LAN keypad, live displays, and tournament workflows through Phases 8 and 9.

### Future internet-play work

Preserve all existing remote game functionality.

Audit and migrate:

- Host and guest roles.
- Room creation.
- Room codes.
- Room joining.
- Match synchronization.
- WebRTC signalling.
- Audio and video communication.
- Remote player information.
- Live overlays.
- Network connection handling.
- Reconnection.
- Error handling.

Preserve existing communication protocols where possible.

Ensure that the migration does not introduce unnecessary latency.

Maintain the distinction between local network matches and internet-based remote matches.

Do not automatically expose the DartScorator backend to the public internet.

Document any requirements for HTTPS, secure browser contexts, signalling services, STUN and TURN.

## 16. Phase 13 – Configuration and persistent data

Separate installed application files from persistent user data.

Application updates must never overwrite user-generated data.

Introduce a centralized, configurable application data directory.

Use appropriate platform-specific defaults:

Windows:

`%LOCALAPPDATA%/DartScorator/`

macOS:

`~/Library/Application Support/DartScorator/`

Linux:

Use the XDG Base Directory specification, with a default data location such as:

`~/.local/share/dartscorator/`

Dedicated Linux server:

Use a configurable persistent location such as:

`/var/lib/dartscorator/`

Allow portable installations to explicitly select an alternative data directory.

Use an architecture similar to:

```text
DartScorator Data/
├── database/
│   └── dartscorator.db
├── config/
├── backups/
├── audio/
│   ├── callers/
│   ├── players/
│   └── commentary/
├── vision/
│   ├── models/
│   └── calibration/
├── uploads/
├── cache/
├── logs/
└── modules/
```

Adapt this structure to the actual application requirements.

Provide:

- Sensible default configuration.
- Environment variable overrides.
- Command-line overrides where appropriate.
- Configuration validation.
- Configuration schema versioning.
- Automatic directory creation.
- Secure file permissions.
- Cross-platform path handling.
- Clear error messages.

Never hardcode platform-specific filesystem paths inside business logic.

Provide a migration strategy for existing audio files, uploads, camera configurations, AI models and other persistent application data.

## 17. Phase 14 – Application startup and service management

Implement a unified application startup process.

A development or source installation should ideally be startable using:

```bash
npm ci
npm run build
npm start
```

Provide appropriate development commands, for example:

```bash
npm run dev
npm run test
npm run test:integration
npm run db:migrate
npm run db:backup
npm run db:restore
```

Adjust command names to match the final project conventions.

The application startup process must:

1. Resolve the application data directory.
2. Load configuration.
3. Validate configuration.
4. Create required directories.
5. Initialize logging.
6. Initialize the SQLite database if necessary.
7. Apply pending database migrations safely.
8. Validate database availability.
9. Initialize application services.
10. Start the HTTP server.
11. Start real-time communication.
12. Initialize optional hardware integrations.
13. Detect optional Vision and TTS modules.
14. Report application readiness.

Provide:

- Graceful shutdown.
- Automatic cleanup of child processes.
- Configurable service startup.
- Port conflict detection.
- Clear startup diagnostics.
- Protection against multiple incompatible instances accessing the same data directory.
- Appropriate handling of interrupted startup and shutdown.
- Clean restart behaviour.

Avoid shell-specific implementation where cross-platform alternatives exist.

The core server must be able to run headlessly without a graphical interface.

## 18. Phase 15 – First-start experience

Implement or adapt a browser-based first-start configuration experience.

A completely new installation must not require manual database setup.

On first startup:

- Automatically create the SQLite database.
- Initialize the database schema.
- Initialize application settings.
- Configure the first administrative account securely.
- Allow language selection.
- Allow basic application configuration.
- Provide optional local network access.
- Detect optional modules.
- Provide a migration option for existing installations.
- Guide the user to the application dashboard.

Do not create insecure default administrative passwords.

Do not expose an unauthenticated first-start configuration wizard to the local network or public internet.

The application should bind to localhost initially unless an existing explicit configuration requires otherwise.

LAN access must be configurable and clearly explained.

Use the existing DartScorator visual identity.

Make the experience suitable for users without technical knowledge.

## 19. Phase 16 – Backup and restore

Implement a reliable backup and restore service.

A backup must support the complete application state where selected, including:

- SQLite database.
- Players.
- Games.
- Statistics.
- Tournaments.
- Settings.
- Audio files.
- Player voice files.
- Camera calibration.
- Hardware configuration.
- Uploads.
- Other relevant persistent data.

Use SQLite-supported consistent backup mechanisms rather than blindly copying an active database file.

Include:

- Manual backup.
- Scheduled backup.
- Automatic pre-migration backup.
- Automatic pre-upgrade backup.
- Configurable backup retention.
- Backup integrity validation.
- Backup manifest.
- Application version information.
- Database schema version information.
- Restore compatibility checks.
- Restore progress.
- Restore validation.
- Clear error reporting.

Support exporting a portable backup archive that can be transferred between Windows, Linux, macOS and Raspberry Pi.

Do not include unnecessary temporary files or cache data.

Treat backups as sensitive because they may contain user accounts and personal information.

Never overwrite existing user data during restore without explicit confirmation.

Test restoring backups into a clean installation.

## 20. Phase 17 – Security

Perform a security review as part of the migration.

Preserve existing security controls and improve weaknesses where clearly required.

Implement or validate:

- Secure password hashing.
- Compatibility with existing password hashes.
- Secure session handling.
- Appropriate session expiration.
- Secure cookie settings.
- Authentication middleware.
- Authorization middleware.
- Role-based permissions.
- CSRF protection where required.
- Appropriate CORS configuration.
- Request validation.
- Rate limiting where appropriate.
- SQL injection protection.
- Cross-site scripting protection.
- Secure file uploads.
- Path traversal protection.
- Secure secret storage.
- Dependency security.
- Protection of administrative endpoints.
- Secure WebSocket authentication.
- Appropriate WebSocket origin checks.
- Protection of Vision and TTS internal endpoints.
- Safe handling of uploaded and imported backups.

Do not expose secrets, credentials or sensitive personal data in logs.

Do not commit production credentials, API keys, database files, backups, user-generated content or personal information to GitHub.

Review `.gitignore` and GitHub workflow permissions.

Do not expose migration endpoints after migration functionality is no longer required.

Document the security implications of enabling local network access.

Do not silently change user permissions during migration.

## 21. Phase 18 – Diagnostics and service health

Introduce a centralized diagnostics and health-check mechanism.

Provide a suitable API and, where appropriate, an administrative diagnostics interface.

The application should report:

- DartScorator version.
- Node.js version.
- Operating system.
- CPU architecture.
- Application startup time.
- Web server status.
- Database status.
- Database schema version.
- Database integrity status.
- Database file size.
- Application data directory.
- Available disk space.
- Memory usage.
- Network addresses.
- Configured web port.
- Connected dartboards.
- Connected DartKeypads.
- Vision service status.
- Connected cameras.
- TTS service status.
- Audio queue status.
- Backup status.
- Recent service errors.

Provide structured logging and configurable log levels.

Support log rotation.

Provide a way to export a diagnostics report suitable for GitHub issue reporting.

Automatically redact:

- Passwords.
- API keys.
- Authentication tokens.
- Session identifiers.
- Personal information where practical.

Diagnostics must not require an internet connection.

## 22. Phase 19 – Cross-platform readiness

Provide a documented Docker-free installation, starting with Windows. Use the same Node.js and SQLite application as the Compose package. Continue to design for future signed desktop packages across the supported platforms. [Docker-free installation acceptance](migration/migration-plan.md#docker-free-installation-acceptance)

The final application must be suitable for:

- Windows x64.
- macOS ARM64.
- macOS x64.
- Linux x64.
- Linux ARM64.
- Raspberry Pi ARM64.

Avoid dependencies that require unnecessary platform-specific compilation.

Do not assume the presence of:

- Bash.
- Homebrew.
- apt.
- Docker.
- Apache.
- PHP.
- MariaDB.
- Python for core functionality.
- Unix-only filesystem conventions.
- Platform-specific networking commands.

Ensure the future desktop launcher can:

- Start the Node.js backend.
- Detect application readiness.
- Open the application in an embedded browser window.
- Open the application in an external browser.
- Monitor service health.
- Restart services.
- Shut down services safely.
- Configure automatic startup.
- Manage optional modules.
- Perform backups.
- Manage future application updates.

Prepare a clear service lifecycle interface for these operations.

Keep desktop integration separate from the core backend.

The same backend must support both desktop and headless server installations.

Do not introduce Electron as a mandatory server dependency.

Create:

`docs/architecture/desktop-packaging-readiness.md`

Document remaining work required for:

- Windows Setup.exe.
- Portable Windows distribution.
- Linux AppImage.
- Linux DEB.
- macOS DMG.
- Raspberry Pi headless installation.
- Automatic updates.
- Code signing.
- Notarization.
- Optional module downloads.

## 23. Phase 20 – Docker modernization

Retain Docker as an optional deployment method.

Simplify the Docker architecture.

Remove mandatory MariaDB and Apache containers from the new deployment architecture.

The standard deployment should ideally consist of:

- DartScorator core container.
- Persistent application data volume.
- Optional Vision container or service.
- Optional TTS container or service.

Evaluate existing networking and hardware discovery requirements before selecting Docker networking modes.

Preserve access to supported USB and camera hardware where technically possible.

Provide:

- Updated Dockerfile.
- Updated Docker Compose configuration.
- Persistent data mapping.
- Health checks.
- Graceful shutdown.
- Backup instructions.
- Migration instructions from existing Docker deployments.

The default Docker installation must not require an external database server.

Use appropriate non-root execution where possible.

## 24. Phase 21 – Performance and reliability testing

Test the migrated application under realistic conditions.

Include scenarios such as:

- Single-board manual scoring.
- Multiple simultaneous dartboards.
- Concurrent tournaments.
- Simultaneous statistics queries.
- Concurrent users and live displays.
- Automatic Vision events.
- DartKeypad communication.
- Background TTS generation.
- Remote matches.
- Large historical game databases.
- Database backup during normal operation.
- Unexpected application termination.
- Application restart.
- Network interruption.
- Optional service failure.
- Database lock contention.
- Insufficient disk space.
- Interrupted database migration.
- Duplicate and out-of-order scoring events.

Measure:

- Application startup time.
- Memory consumption.
- CPU consumption.
- API response times.
- Score update latency.
- WebSocket event latency.
- Database query performance.
- Database write latency.
- Event loop responsiveness.
- Backup duration.
- Restore duration.

Where practical, compare results with the existing architecture.

Evaluate concurrency with 1, 4, 8, 16 and 32 simulated dartboards.

These are initial test scenarios, not guaranteed production capacity requirements.

Use realistic workloads and representative game events.

Document actual supported capacity based on test results.

Do not claim platform support or performance improvements that have not been verified.

## 25. Phase 22 – CI/CD and automated testing

Update GitHub Actions to support the new architecture.

Implement appropriate CI pipelines for:

- Dependency installation.
- TypeScript compilation.
- Linting.
- Unit tests.
- API integration tests.
- Database initialization tests.
- Database migration tests.
- Backup and restore tests.
- Regression tests.
- Security checks.
- Cross-platform compatibility.

Run tests on:

- Windows.
- Linux.
- macOS.

Include ARM64 testing where runners or suitable test infrastructure are available.

Use synthetic and anonymized database fixtures.

Test clean installation and upgrades from previous SQLite schema versions.

Do not automatically publish releases or merge changes into main.

Prepare workflows so that future installer generation can be added without restructuring the entire CI/CD architecture.

Pin dependencies and use appropriate GitHub Actions permissions.

## 26. Phase 23 – Removal of legacy components

Only after functional equivalence and migration validation have been completed, remove obsolete production dependencies.

Remove or replace as appropriate:

- PHP application files.
- PHP runtime dependencies.
- Apache configuration.
- MariaDB runtime dependencies.
- MySQL runtime dependencies.
- phpMyAdmin.
- Legacy database initialization scripts.
- Obsolete Docker containers.
- Obsolete installation scripts.
- PHP-specific configuration.
- Unused packages.
- Obsolete documentation.

Retain isolated migration tooling where needed to support existing installations.

Do not remove shared assets or functionality that is still in use.

Check the entire repository for remaining production references to PHP and MariaDB.

Ensure that a clean installation can operate on a machine that has never had PHP, Apache, MariaDB or MySQL installed.

Keep the original architecture accessible through Git history and the existing production branch.

## 27. Documentation requirements

Update all user-facing and developer-facing documentation.

Provide:

- Updated README.
- Architecture overview.
- Developer setup instructions.
- Windows installation instructions.
- Linux installation instructions.
- macOS installation instructions.
- Raspberry Pi installation instructions.
- Docker installation instructions.
- Configuration reference.
- API documentation.
- Database architecture documentation.
- Existing installation migration guide.
- Backup and restore guide.
- Troubleshooting guide.
- Hardware integration guide.
- Vision integration guide.
- TTS integration guide.
- Security documentation.
- Performance test results.
- Future desktop packaging roadmap.

Clearly distinguish:

- Core requirements.
- Optional requirements.
- Development requirements.
- Migration-only requirements.

Ensure that documentation does not instruct users to install PHP, Apache or MariaDB for a new DartScorator installation.

## 28. Definition of done

The migration is complete only when all applicable acceptance criteria have been met.

### Architecture

- [ ] Node.js is the central application runtime.
- [ ] New backend functionality uses TypeScript.
- [ ] SQLite is the embedded production database.
- [ ] PHP is no longer required.
- [ ] Apache is no longer required.
- [ ] MariaDB and MySQL are no longer required.
- [ ] Docker is optional.
- [ ] Python is optional for core functionality.
- [ ] Application and persistent data are separated.
- [ ] The core backend can operate headlessly.

### Functionality

- [ ] All existing game modes work.
- [ ] Existing scoring behaviour is preserved.
- [ ] Undo and redo work correctly.
- [ ] Statistics remain correct.
- [ ] Player accounts and permissions work.
- [ ] Tournaments work.
- [ ] Multiple boards work.
- [ ] DartKeypads work.
- [ ] Vision integration works.
- [ ] Camera calibration is preserved.
- [ ] Audio announcements work.
- [ ] Existing TTS functionality works.
- [ ] Dynamic commentary works.
- [ ] Remote matches work.
- [ ] Live displays work.
- [ ] Existing user interface functionality is preserved.

### Data migration

- [ ] Existing MariaDB data can be migrated.
- [ ] Original databases remain unchanged.
- [ ] Primary keys and relationships are preserved.
- [ ] Player accounts are preserved.
- [ ] Historical games are preserved.
- [ ] Tournament data is preserved.
- [ ] Statistics are validated.
- [ ] Existing settings are preserved.
- [ ] Generated audio files are preserved.
- [ ] Camera calibration data is preserved.
- [ ] Migration produces a validation report.
- [ ] Backup and restore are tested.

### Quality

- [ ] Automated regression tests pass.
- [ ] Integration tests pass.
- [ ] Database migration tests pass.
- [ ] Concurrency tests pass.
- [ ] Security review is completed.
- [ ] No mandatory legacy runtime dependencies remain.
- [ ] Clean installation is tested.
- [ ] Upgrade installation is tested.
- [ ] Cross-platform test results are documented.
- [ ] Known limitations are documented.

### Future distribution

- [ ] Application is ready for future desktop packaging.
- [ ] Optional services have documented interfaces.
- [ ] Persistent data location is configurable.
- [ ] Application lifecycle management is implemented.
- [ ] Service health checks are implemented.
- [ ] Automatic database upgrades are supported.
- [ ] Automatic pre-upgrade backups are supported.
- [ ] Future installer requirements are documented.

Do not mark acceptance criteria as complete without supporting implementation and verification.

## 29. Implementation workflow and reporting

Execute this project incrementally.

Begin with the repository audit, architecture inventory and regression baseline.

Then implement the migration in logical phases.

After every phase:

1. Run relevant tests.
2. Update the migration tracking matrix.
3. Update documentation.
4. Identify remaining risks.
5. Record known issues.
6. Create an appropriate Git commit.
7. Provide a concise implementation summary.

Maintain a persistent project status file:

`docs/migration/MIGRATION_STATUS.md`

This file must contain:

- Current phase.
- Completed phases.
- Remaining phases.
- Architecture decisions.
- Completed functionality.
- Pending functionality.
- Test results.
- Known regressions.
- Open issues.
- Risks.
- Next recommended actions.

This is essential so that the migration can continue across multiple Codex sessions without losing architectural context.

Do not leave incomplete functionality hidden behind silent fallbacks.

Do not create placeholder implementations and mark them as finished.

Do not delete existing features because they are difficult to migrate.

Where uncertainty exists, inspect the existing implementation and establish tests before changing behaviour.

Continue with implementation after the initial audit. Do not stop after merely producing a migration proposal.

Pause for explicit approval only before destructive operations, changes to real production data, public releases, merges into main or architectural changes that materially conflict with these requirements.

## 30. Final delivery

At the end of the project, provide:

1. A working Node.js and SQLite-based DartScorator application.
2. A complete database migration utility.
3. Automated regression and integration tests.
4. Updated cross-platform deployment configurations.
5. Updated Docker deployment.
6. A simplified first-start experience.
7. Backup and restore functionality.
8. Service health and diagnostics functionality.
9. Complete user and developer documentation.
10. A feature compatibility report.
11. A database migration validation report.
12. A security review report.
13. A performance comparison report.
14. A list of removed legacy dependencies.
15. A list of remaining limitations.
16. A roadmap for standalone desktop installers.

The ultimate objective is that DartScorator becomes a modern, portable and maintainable application without requiring users to understand web servers, database servers, PHP, Docker or Python for normal scoring functionality.

Prioritize reliability, backward compatibility, data integrity, simplicity and maintainability over unnecessary architectural complexity.

Start now by inspecting the repository, establishing the existing application baseline and creating the migration documentation and development branch. Then proceed with the actual migration.

Recommended Codex project sequence
Project	Branch	Objective
1	feature/nodejs-sqlite-migration	Complete core modernization
2	feature/desktop-launcher	Graphical application and service manager
3	feature/cross-platform-packaging	EXE, AppImage, DEB and DMG
4	feature/module-manager	Downloadable Vision and TTS modules
5	feature/automatic-updates	Updates through GitHub Releases
6	feature/raspberry-pi-image	Ready-to-use dedicated dart system

One particularly important decision is to keep Python-based Vision and AI-based TTS independent of the core application. This means users who simply want to play darts can install a relatively lightweight application, while those interested in automatic recognition can download additional modules.

The proposed directory structure and technology choices are architectural recommendations, not verified requirements from a complete source-code audit. The prompt explicitly requires Codex to validate them against the actual repository before implementation.
