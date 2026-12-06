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

/** Stream and validate legacy row snapshots before publishing a standalone SQLite database. */
const { createHash } = require("node:crypto");
const { open, mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { openDatabase } = require("./database.js");
const { checkDatabase, restoreDatabase } = require("./maintenance.js");
const { MigrationError, requireValid, tables, validateSchema, timeZone, toSqliteValue } = require("./legacy-model.cjs");

const format = "dartscorator-mariadb-export";
/** Quote identifiers approved by the SQLite schema validator. */
const quoteTarget = name => '"' + name + '"';

/** Yield the header and ordered rows as JSON Lines, followed by their SHA-256 checksum. */
async function* snapshotLines(header, readRows) {
  const hash = createHash("sha256");
  /** Encode and include a single data record in the checksum. */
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

/** Record the detected source layout, row counts, defaults and next IDs in the migration report. */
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

/** Recover the original bytes from the line reader and reject malformed UTF-8 before parsing JSON. */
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
/** Historical relationships that may already be unresolved and are retained for review. */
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

/** Compare imported row counts and aggregates with the source and report unresolved historical links. */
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

/** Bind a single row and verify SQLite stored each value exactly as converted. */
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

/** Load a complete snapshot in one transaction, including checksums, rows and identity sequences. */
async function installSnapshot(db, source, options, report) {
  const input = await open(source, "r");
  const lines = input.readLines({ encoding: "latin1", crlfDelay: Infinity });
  const iterator = lines[Symbol.asyncIterator]();
  const hash = createHash("sha256");
  /** Read the next JSON record, hashing each line before the checksum footer. */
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

/** Build and check an isolated database, then publish to a new destination unless this is a dry run. */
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

module.exports = { format, snapshotLines, addSourceReport, importSnapshot };
