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
