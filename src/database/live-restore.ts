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

/** Publish a validated SQLite snapshot into the database used by open application connections. */

import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { migrateDatabase } from "./schema.js";
import { writeTransaction } from "./transaction.js";

/** Describe the app-owned schema, excluding SQLite's bookkeeping and optional statistics tables. */
function structure(db: DatabaseSync, schema: "main" | "staged") {
  const rows = db.prepare(`
    SELECT type, name, sql FROM ${schema}.sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type, name
  `).all();
  return rows.map(({ type, name, sql }) => ({ type, name, sql: String(sql).replaceAll("\r\n", "\n") }));
}

/** Quote identifiers derived only from DartScorator's checked schema. */
function identifier(name: unknown): string {
  return '"' + String(name).replaceAll('"', '""') + '"';
}

/**
 * Replace all persisted rows, including sequences, without renaming a live SQLite file.
 * The companion work runs synchronously before commit and its caller owns filesystem rollback.
 */
export function publishDatabaseRestore(db: DatabaseSync, snapshot: string, companions: () => void): void {
  const canonical = new DatabaseSync(":memory:");
  let expected: ReturnType<typeof structure>;
  try {
    migrateDatabase(canonical);
    expected = structure(canonical, "main");
  } finally {
    canonical.close();
  }
  const expectedJson = JSON.stringify(expected);
  if (JSON.stringify(structure(db, "main")) !== expectedJson) throw new Error("The current SQLite schema differs from DartScorator");
  const url = pathToFileURL(snapshot);
  url.searchParams.set("mode", "ro");
  db.prepare("ATTACH DATABASE ? AS staged").run(url.href);
  try {
    if (JSON.stringify(structure(db, "staged")) !== expectedJson) throw new Error("The backup has an unexpected SQLite schema");
    const tables = expected.filter(row => row.type === "table").map(row => identifier(row.name));
    writeTransaction(db, () => {
      // The copied rows can be inserted in any order. The transaction verifies their final references.
      db.exec("PRAGMA defer_foreign_keys = ON");
      for (const table of tables) db.exec(`DELETE FROM main.${table}`);
      for (const table of tables) db.exec(`INSERT INTO main.${table} SELECT * FROM staged.${table}`);
      db.exec("DELETE FROM main.sqlite_sequence; INSERT INTO main.sqlite_sequence SELECT * FROM staged.sqlite_sequence");
      if (db.prepare("PRAGMA main.foreign_key_check").get()) throw new Error("The backup contains broken database references");
      companions();
    });
  } finally {
    db.exec("DETACH DATABASE staged");
  }
}
