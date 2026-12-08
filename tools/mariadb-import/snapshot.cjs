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

/** Export rows from a live legacy database using the shared migration snapshot format. */
const { createWriteStream } = require("node:fs");
const { link, lstat, mkdir, mkdtemp, rm } = require("node:fs/promises");
const { dirname, join, resolve } = require("node:path");
const { pipeline } = require("node:stream/promises");
const { MigrationError, requireValid, tables, validateSchema, timeZone } = require("./model.cjs");
const { format, snapshotLines, addSourceReport, importSnapshot } = require("../../dist/core/src/database/legacy-snapshot.cjs");

/** Quote source identifiers checked against the supported DartScorator schema. */
const quoteSource = name => "`" + name + "`";

/** Encode the database client's scalar or binary value for the row snapshot. */
function sourceValue(value) {
  if (value === null || typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("base64");
  requireValid(typeof value === "bigint" || (typeof value === "number" && Number.isFinite(value)),
    "source value has an unsupported representation");
  return String(value);
}

/** Read the table layout, identity counters and row counts inside the source transaction. */
async function readSourceSchema(db) {
  const inventory = await db.execute(`SELECT TABLE_NAME, ENGINE, AUTO_INCREMENT
    FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`);
  const available = new Map(inventory.map(([name, engine, nextId]) => [name, { engine, nextId }]));
  requireValid([...available.keys()].every(name => tables.includes(name)), "Source contains an unrecognized table");
  const metadata = [];
  for (const name of tables) {
    if (!available.has(name)) continue;
    const { engine, nextId } = available.get(name);
    requireValid(engine === "InnoDB", `${name}: an InnoDB table is required for a consistent snapshot`);
    const [[count]] = await db.execute("SELECT COUNT(*) FROM " + quoteSource(name));
    const columns = await db.execute(`SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`, [name]);
    const keys = await db.execute(`SELECT COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
      ORDER BY ORDINAL_POSITION`, [name]);
    metadata.push({
      name, columns, primaryKey: keys.map(([column]) => column), count: Number(count),
      nextId: nextId === null ? null : String(nextId),
    });
  }
  return metadata;
}

/** Read a consistent source snapshot and publish it to a new private file. */
async function exportSnapshot(options, report) {
  const destination = resolve(options.output);
  try {
    await lstat(destination);
    throw new MigrationError("The export file already exists");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const applicationTimeZone = timeZone(options.applicationTimeZone);
  const databaseTimeZone = timeZone(options.databaseTimeZone);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(dirname(destination), ".dartscorator-export-"));
  try {
    const db = await require("mariadb").createConnection({
      ...options.connection,
      charset: "utf8mb4",
      rowsAsArray: true, dateStrings: true, jsonStrings: true, autoJsonMap: false,
      connectTimeout: 5000,
    });
    const stagedFile = join(stage, "snapshot.jsonl");
    try {
      const [[server]] = await db.execute("SELECT VERSION()");
      await db.query("SET SESSION time_zone = '+00:00'");
      await db.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await db.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
      const metadata = await readSourceSchema(db);
      const header = {
        format, version: 1, source: { server, applicationTimeZone, databaseTimeZone }, tables: metadata,
      };
      addSourceReport(report, header, validateSchema(metadata));

      /** Stream one table in primary-key order and release its cursor on failure. */
      async function* readRows({ name, columns, primaryKey }) {
        const fields = columns.map(([field]) => quoteSource(field)).join(", ");
        const order = primaryKey.map(quoteSource).join(", ");
        const statement = await db.prepare(`SELECT ${fields} FROM ${quoteSource(name)} ORDER BY ${order}`);
        const stream = statement.executeStream([]);
        try {
          for await (const row of stream) yield row.map(sourceValue);
        } finally {
          stream.close();
          statement.close();
        }
      }

      await pipeline(snapshotLines(header, readRows), createWriteStream(stagedFile, {
        flags: "wx", mode: 0o600, flush: true,
      }));
      await db.rollback();
    } finally {
      await db.end();
    }
    await link(stagedFile, destination);
    report.exportCreated = true;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

module.exports = { exportSnapshot, importSnapshot };
