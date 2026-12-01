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
import { openConnection, prepareDatabaseFile } from "./connection.js";
import { migrateDatabase } from "./schema.js";

export function openDatabase(file: string): DatabaseSync {
  prepareDatabaseFile(file);
  const db = openConnection(file);
  try {
    migrateDatabase(db);
    if (db.prepare("PRAGMA journal_mode = WAL").get()?.journal_mode !== "wal") {
      throw new Error("The database could not enable WAL. Use a local disk");
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
