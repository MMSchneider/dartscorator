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

import type { DatabaseSync } from "node:sqlite";
import { initialSchema } from "./migrations/001-initial.js";
import { accessIndexes } from "./migrations/002-access-indexes.js";
import { writeTransaction } from "./transaction.js";

export const APPLICATION_ID = 0x44415254; // DART
const migrations = [initialSchema, accessIndexes];
export const SCHEMA_VERSION = migrations.length;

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
