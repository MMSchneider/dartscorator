import type { DatabaseSync } from "node:sqlite";

export function writeTransaction<T>(db: DatabaseSync, work: () => T): T {
  // Acquire the write lock before reading any state used to make a write decision.
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    if (result instanceof Promise) throw new TypeError("SQLite write transactions must be synchronous");
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
