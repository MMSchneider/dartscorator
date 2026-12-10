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

/** Validate MariaDB snapshots against the imported portion of the SQLite schema. */
const { createHash } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { Temporal } = require("@js-temporal/polyfill");
const { migrateDatabase } = require("./schema.js");

/** Tables known to the importer, ordered so referenced records are available when inserting rows. */
const tables = [
  "players", "game_settings", "selected_players", "game_history", "game_player_stats",
  "player_averages", "cricket_player_stats", "player_name_audio", "active_games",
  "tournaments", "tournament_players", "tournament_matches", "tournament_board_clients",
];
const requiredTables = tables.slice(0, 3);
/** Columns missing from supported older layouts. SQLite supplies their migration defaults. */
const optionalColumns = {
  players: ["is_guest"],
  game_settings: ["email_summary", "connect_config", "cricket_config", "around_config", "bull_off", "royale_config"],
  game_history: ["tournament_id", "tournament_match_id"],
  tournament_matches: ["claimed_by", "claim_label", "claim_expires", "p1_ref", "p2_ref"],
};
/** Decimal statistics stored as integers in SQLite, keyed by field and decimal places. */
const scales = new Map([
  ["players.allTimeCheckoutQuote", 2], ["players.allTimeAverage", 2],
  ["game_player_stats.checkout_quote", 2], ["game_player_stats.game_average", 6],
]);
/** DATETIME fields whose wall-clock values were written in the PHP application's time zone. */
const applicationDates = new Set([
  "game_history.game_start_datetime", "game_history.game_end_datetime", "player_averages.date_time",
  "tournaments.pin_locked_until",
]);
const dateColumns = new Set([...applicationDates,
  "players.created_at", "players.updated_at", "selected_players.created_at",
  "game_settings.created_at", "game_settings.updated_at", "active_games.updated_at",
  "tournaments.created_at", "tournaments.started_at", "tournaments.finished_at",
  "tournament_matches.started_at", "tournament_matches.finished_at", "tournament_matches.claim_expires",
  "tournament_board_clients.last_seen",
]);

/** Validation failures that restore can report without logging private row values. */
class MigrationError extends Error {}

/** Stop on an unsupported schema or value before publishing a database. */
function requireValid(condition, message) {
  if (!condition) throw new MigrationError(message);
}

/** Describe the columns a MariaDB snapshot can supply. Scoring claims are created by the installed app. */
function sqliteSchema() {
  const db = new DatabaseSync(":memory:");
  try {
    migrateDatabase(db);
    return new Map(tables.map(name => {
      const columns = db.prepare("SELECT name, type, [notnull], pk FROM pragma_table_info(?)").all(name)
        .filter(column => name !== "tournament_matches" || column.name !== "scoring_claim");
      const primaryKey = columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk).map(column => column.name);
      const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE name = ?").get(name);
      return [name, { columns, primaryKey, autoIncrement: sql.includes("AUTOINCREMENT") }];
    }));
  } finally {
    db.close();
  }
}

/** Match a legacy SQL type to a column's SQLite storage and conversion rules. */
function compatibleType(table, column, sourceType) {
  const field = table + "." + column.name;
  if (dateColumns.has(field)) return /^(datetime|timestamp)$/.test(sourceType);
  if (scales.has(field)) return /^(decimal|numeric)$/.test(sourceType);
  switch (column.type) {
    case "INTEGER": return /^(tinyint|smallint|mediumint|int|bigint)$/.test(sourceType);
    case "REAL": return sourceType === "float";
    case "TEXT": return /^(char|varchar|tinytext|text|mediumtext|longtext|json)$/.test(sourceType);
    case "BLOB": return /^(tinyblob|blob|mediumblob|longblob)$/.test(sourceType);
    default: return false;
  }
}

/** Map ordered source columns to SQLite, rejecting unknown fields and recording allowed defaults. */
function validateSchema(metadata) {
  requireValid(Array.isArray(metadata), "Snapshot table metadata is invalid");
  const target = sqliteSchema();
  const mapped = new Map();
  for (const table of metadata) {
    const schema = target.get(table?.name);
    requireValid(schema && !mapped.has(table.name), "Source contains an unrecognized or duplicate table");
    const { name, columns, primaryKey, count, nextId } = table;
    requireValid(Array.isArray(columns) && Number.isSafeInteger(count) && count >= 0,
      `${name}: invalid columns or row count`);
    requireValid(JSON.stringify(primaryKey) === JSON.stringify(schema.primaryKey), `${name}: unexpected primary key`);
    requireValid(nextId === null || (schema.autoIncrement && typeof nextId === "string" && /^[1-9][0-9]*$/.test(nextId) &&
      Number.isSafeInteger(Number(nextId))), `${name}: invalid auto-increment counter`);
    const seen = new Set();
    const mappedColumns = columns.map(entry => {
      requireValid(Array.isArray(entry) && entry.length === 2, `${name}: invalid column metadata`);
      const [columnName, sourceType] = entry;
      const column = schema.columns.find(item => item.name === columnName);
      requireValid(column && !seen.has(columnName), `${name}: unrecognized or duplicate source column`);
      requireValid(typeof sourceType === "string" && compatibleType(name, column, sourceType),
        `${name}.${columnName}: unsupported source type`);
      seen.add(columnName);
      return { ...column, sourceType };
    });
    const defaults = schema.columns.map(column => column.name).filter(column => !seen.has(column));
    for (const column of defaults) {
      requireValid(optionalColumns[name]?.includes(column), `${name}.${column}: required column is missing`);
    }
    mapped.set(name, { ...table, columns: mappedColumns, defaults });
  }
  for (const name of requiredTables) {
    requireValid(mapped.has(name), `${name}: required table is missing`);
  }
  requireValid(metadata.every((table, i) => i === 0 || tables.indexOf(metadata[i - 1].name) < tables.indexOf(table.name)),
    "Snapshot tables are out of dependency order");

  const signature = metadata.map(({ name, columns, primaryKey }) =>
    [name, [...columns].sort(([a], [b]) => a.localeCompare(b, "en")), primaryKey]);
  const allColumns = [...mapped.values()].every(table => table.defaults.length === 0);
  let layout = "legacy-partial";
  if (mapped.size === tables.length && allColumns) layout = "current";
  if (mapped.size === requiredTables.length) layout = "legacy-profiles";
  if (mapped.size === 6 && tables.slice(0, 6).every(name => mapped.has(name))) layout = "legacy-history";
  return {
    mapped, layout, signature: createHash("sha256").update(JSON.stringify(signature)).digest("hex"),
  };
}

/** Validate a named IANA zone and return its canonical runtime name. */
function timeZone(zone) {
  requireValid(typeof zone === "string" && /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone), "Specify a named IANA time zone");
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    throw new MigrationError("Unrecognized IANA time zone");
  }
}

/** Convert a wall-clock value to SQLite's second-precision UTC text using the supplied DST policy. */
function utcDate(value, zone, options) {
  requireValid(/^[1-9]\d{3}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.0{1,6})?$/.test(value), "invalid second-precision date");
  let date;
  try {
    date = Temporal.PlainDateTime.from(value.slice(0, 19), { overflow: "reject" });
  } catch {
    throw new MigrationError("invalid calendar date");
  }
  requireValid(date.toString({ smallestUnit: "second" }) === value.slice(0, 19).replace(" ", "T"),
    "invalid calendar date");
  let zoned;
  try {
    zoned = date.toZonedDateTime(zone, { disambiguation: "reject" });
  } catch {
    const earlier = date.toZonedDateTime(zone, { disambiguation: "earlier" });
    const later = date.toZonedDateTime(zone, { disambiguation: "later" });
    requireValid(earlier.toPlainDateTime().equals(date) && later.toPlainDateTime().equals(date),
      "local time does not exist in its source time zone");
    requireValid(options.ambiguous !== "reject", "ambiguous local time, review the source before choosing --ambiguous earlier or later");
    options.resolvedDates++;
    zoned = options.ambiguous === "earlier" ? earlier : later;
  }
  const utc = zoned.toInstant().toString({ smallestUnit: "second" });
  requireValid(/^\d{4}-/.test(utc), "UTC date exceeds the supported range");
  return utc.slice(0, 19).replace("T", " ");
}

/** Decode one validated source literal to its SQLite bind value without losing numeric precision. */
function toSqliteValue(table, column, value, options) {
  if (value === null) {
    requireValid(!column.notnull && !column.pk, "required value is null");
    return value;
  }
  requireValid(typeof value === "string" && value.isWellFormed(), "value is not well-formed text");
  const field = table + "." + column.name;
  if (dateColumns.has(field)) {
    const zone = column.sourceType === "timestamp" ? "UTC"
      : applicationDates.has(field) ? options.applicationTimeZone : options.databaseTimeZone;
    return utcDate(value, zone, options);
  }
  const scale = scales.get(field);
  if (scale) {
    const parts = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
    requireValid(parts && (parts[3]?.length ?? 0) <= scale, "invalid fixed-point decimal");
    const amount = BigInt(parts[1] + parts[2] + (parts[3] ?? "").padEnd(scale, "0"));
    const limit = scale === 2 ? 99999n : 9999999999n;
    requireValid(amount >= -limit && amount <= limit, "decimal exceeds the supported range");
    return amount;
  }
  switch (column.type) {
    case "INTEGER":
      requireValid(/^-?\d+$/.test(value) && Number.isSafeInteger(Number(value)), "invalid or out-of-range integer");
      return BigInt(value);
    case "REAL": {
      const float = Math.fround(Number(value));
      requireValid(value.trim() !== "" && Number.isFinite(float), "invalid floating-point value");
      return float;
    }
    case "BLOB": {
      const bytes = Buffer.from(value, "base64");
      requireValid(bytes.toString("base64") === value, "invalid base64 BLOB");
      return bytes;
    }
    default:
      if (field === "tournaments.admin_pin_hash") {
        requireValid(/^\$2[aby]\$(0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/.test(value),
          "unsupported tournament PIN hash; reset the PIN in the legacy app and export again");
      }
      return value;
  }
}

module.exports = { MigrationError, requireValid, tables, validateSchema, timeZone, toSqliteValue };
