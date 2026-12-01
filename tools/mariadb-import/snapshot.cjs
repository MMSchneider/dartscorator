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

const { createHash } = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { open, link, lstat, mkdir, mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { dirname, join, resolve } = require("node:path");
const { pipeline } = require("node:stream/promises");
const { openDatabase } = require("../../dist/core/src/database/database.js");
const { checkDatabase, restoreDatabase } = require("../../dist/core/src/database/maintenance.js");
const { MigrationError, requireValid, tables, validateSchema, timeZone, toSqliteValue } = require("./model.cjs");

const format = "dartscorator-mariadb-export";
const quoteSource = name => "`" + name + "`";
const quoteTarget = name => '"' + name + '"';

async function* snapshotLines(header, readRows) {
  const hash = createHash("sha256");
  function encode(record) {
    const line = JSON.stringify(record) + "\n";
    hash.update(line);
    return line;
  }
  yield encode(header);
  for (const table of header.tables) {
    let rows = 0;
    for await (const row of readRows(table)) {
      rows++;
      yield encode(row);
    }
    requireValid(rows === table.count, `${table.name}: source row count changed during export`);
  }
  yield JSON.stringify({ sha256: hash.digest("hex") }) + "\n";
}

function sourceValue(value) {
  if (value === null || typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("base64");
  requireValid(typeof value === "bigint" || (typeof value === "number" && Number.isFinite(value)),
    "source value has an unsupported representation");
  return String(value);
}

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

function addSourceReport(report, header, schema) {
  report.source = { ...header.source, layout: schema.layout, schemaFingerprint: schema.signature };
  report.tables = Object.fromEntries(tables.map(name => {
    const table = schema.mapped.get(name);
    return [name, {
      sourceRows: table?.count ?? 0, targetRows: null, presentInSource: Boolean(table),
      defaultedColumns: table?.defaults ?? [], nextId: table?.nextId ?? null,
    }];
  }));
}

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

function decode(line) {
  requireValid(typeof line === "string", "The export is incomplete");
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(line, "latin1"));
    return [JSON.parse(text), text];
  } catch {
    throw new MigrationError("Invalid UTF-8 or JSON in the export");
  }
}

const statFields = ["total_game_points", "game_throws", "game_average", "checkout_quote",
  "legs_won", "sets_won", "game_won"];
const softRefs = [
  ["selected_players", "player_id", "players", "id"],
  ["game_history", "winner_id", "players", "id"],
  ["game_history", "tournament_id", "tournaments", "id"],
  ["game_history", "tournament_match_id", "tournament_matches", "id"],
  ["player_averages", "game_id", "game_history", "game_id"],
  ["active_games", "game_id", "game_history", "game_id"],
  ["tournaments", "winner_id", "players", "id"],
  ["tournament_matches", "p1_id", "players", "id"],
  ["tournament_matches", "p2_id", "players", "id"],
  ["tournament_matches", "winner_id", "players", "id"],
  ["tournament_matches", "p1_from", "tournament_matches", "id"],
  ["tournament_matches", "p2_from", "tournament_matches", "id"],
  ["tournament_matches", "game_id", "game_history", "game_id"],
];

function validateImportedData(db, sums, report) {
  for (const [table, item] of Object.entries(report.tables)) {
    const row = db.prepare(`SELECT COUNT(*) AS count FROM ${quoteTarget(table)}`).get();
    item.targetRows = row.count;
    requireValid(item.sourceRows === item.targetRows, `${table}: imported row count differs from source`);
  }
  const aggregates = statFields.map(field => `COALESCE(SUM(${quoteTarget(field)}), 0) AS ${quoteTarget(field)}`);
  const query = db.prepare("SELECT " + aggregates.join(", ") + " FROM game_player_stats");
  query.setReadBigInts(true);
  const actual = query.get();
  for (const field of statFields) {
    requireValid(actual[field] === sums[field], `Aggregate differs from source for game_player_stats.${field}`);
  }
  report.statistics = Object.fromEntries(statFields.map(field => [field, sums[field].toString()]));
  report.unresolvedSoftReferences = {};
  report.retainedCheckpointRows = report.tables.active_games.targetRows;
  for (const [table, field, target, key] of softRefs) {
    const ref = "s." + quoteTarget(field);
    const { count } = db.prepare(`SELECT COUNT(*) AS count FROM ${quoteTarget(table)} AS s
      WHERE ${ref} IS NOT NULL AND ${ref} <> '' AND NOT EXISTS
        (SELECT 1 FROM ${quoteTarget(target)} AS t WHERE t.${quoteTarget(key)} = ${ref})`).get();
    if (count) report.unresolvedSoftReferences[table + "." + field] = count;
  }
  report.tournamentPinHashes = report.tables.tournaments.targetRows;
  report.legacySessionsImported = false;
}

function insertRow(statement, table, row, rowNumber, options, sums) {
  const { name, columns } = table;
  const context = `${name}, row ${rowNumber}`;
  requireValid(Array.isArray(row) && row.length === columns.length, `${context}: wrong number of values`);
  const values = columns.map((column, i) => {
    try {
      const value = toSqliteValue(name, column, row[i], options);
      if (name === "game_player_stats" && Object.hasOwn(sums, column.name)) sums[column.name] += value;
      return value;
    } catch (error) {
      if (error instanceof MigrationError) throw new MigrationError(`${context}, ${column.name}: ${error.message}`);
      throw error;
    }
  });
  let inserted;
  try {
    inserted = statement.get(...values);
  } catch (error) {
    if (error.code === "ERR_SQLITE_ERROR") {
      throw new MigrationError(`${context}: SQLite rejected the row (code ${error.errcode})`);
    }
    throw error;
  }
  columns.forEach(({ name: column }, index) => {
    const value = values[index];
    const stored = inserted[column];
    requireValid(Buffer.isBuffer(value) ? value.equals(stored) : value === stored,
      `${context}, ${column}: value did not round-trip`);
  });
}

async function installSnapshot(db, source, options, report) {
  const input = await open(source, "r");
  const lines = input.readLines({ encoding: "latin1", crlfDelay: Infinity });
  const iterator = lines[Symbol.asyncIterator]();
  const hash = createHash("sha256");
  async function nextRecord(updateHash = true) {
    const [record, line] = decode((await iterator.next()).value);
    if (updateHash) hash.update(line + "\n");
    return record;
  }
  try {
    const header = await nextRecord();
    requireValid(header?.format === format && header.version === 1 && typeof header.source?.server === "string" &&
      /^[a-zA-Z0-9._+~-]{1,120}$/.test(header.source.server), "Unrecognized snapshot format or source metadata");
    const schema = validateSchema(header.tables);
    header.source = {
      server: header.source.server,
      applicationTimeZone: timeZone(header.source.applicationTimeZone),
      databaseTimeZone: timeZone(header.source.databaseTimeZone),
    };
    addSourceReport(report, header, schema);
    const dateOptions = { ...header.source, ambiguous: options.ambiguous, resolvedDates: 0 };
    const sums = Object.fromEntries(statFields.map(field => [field, 0n]));
    db.exec("BEGIN IMMEDIATE");
    for (const table of schema.mapped.values()) {
      const columns = table.columns.map(column => quoteTarget(column.name));
      const fields = columns.join(", ");
      const statement = db.prepare(`INSERT INTO ${quoteTarget(table.name)} (${fields})
        VALUES (${columns.map(() => "?").join(", ")}) RETURNING ${fields}`);
      statement.setReadBigInts(true);
      for (let rowNumber = 1; rowNumber <= table.count; rowNumber++) {
        insertRow(statement, table, await nextRecord(), rowNumber, dateOptions, sums);
      }
      if (table.nextId !== null) {
        const nextId = Number(table.nextId);
        const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = ?").get(table.name);
        if (sequence === undefined) {
          db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)").run(table.name, nextId - 1);
        } else if (sequence.seq < nextId - 1) {
          db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = ?").run(nextId - 1, table.name);
        }
      }
    }
    const footer = await nextRecord(false);
    const sha256 = hash.digest("hex");
    requireValid(footer?.sha256 === sha256 && (await iterator.next()).done, "Export checksum or record count differs");
    report.backupSha256 = sha256;
    report.ambiguousDates = { policy: options.ambiguous, resolved: dateOptions.resolvedDates };
    validateImportedData(db, sums, report);
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  } finally {
    lines.close();
    await input.close();
  }
}

async function importSnapshot(options, report) {
  const stage = await mkdtemp(join(tmpdir(), "dartscorator-import-"));
  const stagedFile = join(stage, "dartscorator.db");
  try {
    const db = openDatabase(stagedFile);
    try {
      await installSnapshot(db, options.source, options, report);
    } finally {
      db.close();
    }
    report.schemaVersion = checkDatabase(stagedFile);
    report.integrity = { sqlite: "ok", foreignKeys: "ok" };
    if (!options.dryRun) await restoreDatabase(stagedFile, options.destination);
    report.promoted = !options.dryRun;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

module.exports = { exportSnapshot, importSnapshot };
