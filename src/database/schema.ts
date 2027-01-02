/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

/** Validate DartScorator's SQLite file header and apply pending migrations atomically. */

import type { DatabaseSync } from "node:sqlite";
import { initialSchema } from "./migrations/001-initial.js";
import { accessIndexes } from "./migrations/002-access-indexes.js";
import { tournamentTokenKey } from "./migrations/003-tournament-token-key.js";
import { remoteKeysSchema } from "./migrations/004-remote-keys.js";
import { remoteKeyReceipts } from "./migrations/005-remote-key-receipts.js";
import { tournamentBoardPublishers } from "./migrations/006-tournament-board-publishers.js";
import { tournamentDisplayClaims } from "./migrations/007-tournament-display-claims.js";
import { tournamentScoringClaims } from "./migrations/008-tournament-scoring-claims.js";
import { gameResultCounters } from "./migrations/009-game-result-counters.js";
import { gameSettingsBullOff } from "./migrations/010-game-settings-bull-off.js";
import { dartRoyale } from "./migrations/011-dart-royale.js";
import { minigameRecords } from "./migrations/012-minigame-records.js";
import { signatureVisits } from "./migrations/013-signature-visits.js";
import { landingPoints } from "./migrations/015-landing-points.js";
import { gameThrows } from "./migrations/014-game-throws.js";
import { writeTransaction } from "./transaction.js";

export const APPLICATION_ID = 0x44415254; // DART
const migrations = [
  initialSchema, accessIndexes, tournamentTokenKey, remoteKeysSchema,
  remoteKeyReceipts, tournamentBoardPublishers, tournamentDisplayClaims, tournamentScoringClaims,
  gameResultCounters, gameSettingsBullOff, dartRoyale, minigameRecords, signatureVisits, gameThrows, landingPoints,
];
export const SCHEMA_VERSION = migrations.length;

/** Identify an empty or supported database and reject a foreign or newer file before modifying it. */
export function schemaVersion(db: DatabaseSync): number {
  const header = db.prepare(`
      SELECT (SELECT application_id FROM pragma_application_id) AS application_id,
             (SELECT user_version FROM pragma_user_version) AS user_version,
             EXISTS (SELECT 1 FROM sqlite_schema) AS has_schema
  `).get()!;
  const applicationId = Number(header.application_id);
  const version = Number(header.user_version);
  if (applicationId === 0 && version === 0 && header.has_schema === 0) {
    return 0;
  }
  if (applicationId !== APPLICATION_ID || version < 1) {
    throw new Error("The file is not a DartScorator database");
  }
  if (version > SCHEMA_VERSION) {
    throw new Error(`Database schema version ${version} is newer than supported version ${SCHEMA_VERSION}`);
  }
  return version;
}

/** Apply all pending migrations in version order under one SQLite write lock. */
export function migrateDatabase(db: DatabaseSync): void {
  if (schemaVersion(db) === SCHEMA_VERSION) return;

  writeTransaction(db, () => {
    // Re-read under the write lock in case another connection finished the upgrade.
    const version = schemaVersion(db);
    if (version === SCHEMA_VERSION) return;
    for (const migration of migrations.slice(version)) db.exec(migration);
    db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}
