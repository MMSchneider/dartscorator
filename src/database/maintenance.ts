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

import { link, lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { backup, type DatabaseSync } from "node:sqlite";
import { openConnection, prepareDatabaseFile } from "./connection.js";
import { migrateDatabase, schemaVersion } from "./schema.js";

function verifyIntegrity(db: DatabaseSync): number {
  const version = schemaVersion(db);
  if (version === 0) throw new Error("The database is empty");
  const results = db.prepare("PRAGMA integrity_check").all();
  if (results.length !== 1 || results[0].integrity_check !== "ok") {
    throw new Error("SQLite integrity check failed");
  }
  if (db.prepare("PRAGMA foreign_key_check").get()) {
    throw new Error("SQLite foreign key check failed");
  }
  return version;
}

export function checkDatabase(file: string): number {
  const db = openConnection(file, true);
  try {
    return verifyIntegrity(db);
  } finally {
    db.close();
  }
}

async function requireUnusedDestination(destination: string): Promise<void> {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    try {
      await lstat(destination + suffix);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    throw new Error("The destination or one of its SQLite sidecars already exists");
  }
}

async function snapshotDatabase(source: string, target: string, restore: boolean): Promise<number> {
  const destination = resolve(target);
  await requireUnusedDestination(destination);
  const db = openConnection(source, true);
  let stagingDirectory: string | undefined;
  try {
    if (schemaVersion(db) === 0) throw new Error("The database is empty");
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    stagingDirectory = await mkdtemp(join(dirname(destination), ".dartscorator-snapshot-"));
    const stagedFile = join(stagingDirectory, "snapshot.db");
    prepareDatabaseFile(stagedFile);
    await backup(db, stagedFile);

    const copy = openConnection(stagedFile);
    let version: number;
    try {
      // Publish a single independently readable file, even when the source uses WAL.
      if (copy.prepare("PRAGMA journal_mode = DELETE").get()?.journal_mode !== "delete") {
        throw new Error("The database snapshot could not switch to a standalone journal");
      }
      version = verifyIntegrity(copy);
      if (restore) {
        migrateDatabase(copy);
        version = verifyIntegrity(copy);
      }
    } finally {
      copy.close();
    }

    await requireUnusedDestination(destination);
    // A hard link publishes atomically without overwriting an existing file.
    await link(stagedFile, destination);
    return version;
  } finally {
    db.close();
    if (stagingDirectory) await rm(stagingDirectory, { recursive: true, force: true });
  }
}

export function backupDatabase(source: string, destination: string): Promise<number> {
  return snapshotDatabase(source, destination, false);
}

export function restoreDatabase(source: string, destination: string): Promise<number> {
  return snapshotDatabase(source, destination, true);
}
