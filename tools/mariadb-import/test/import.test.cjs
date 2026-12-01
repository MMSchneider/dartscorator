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

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const { migrateDatabase } = require("../../../dist/core/src/database/schema.js");

const cli = join(__dirname, "..", "cli.cjs");
const coreTables = ["players", "game_settings", "selected_players"];
const sourceTypes = { INTEGER: "int", TEXT: "varchar", REAL: "float", BLOB: "mediumblob" };
const dateFields = new Set(["created_at", "updated_at", "pin_locked_until", "started_at", "finished_at"]);
const decimalFields = new Set(["allTimeAverage", "allTimeCheckoutQuote"]);

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "dartscorator-import-test-"));
  const source = join(directory, "fixture.jsonl");
  const destination = join(directory, "new.db");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  function write(rowsByTable, options = {}) {
    const schema = new DatabaseSync(":memory:");
    migrateDatabase(schema);
    const tables = coreTables.concat(Object.keys(rowsByTable).filter(name => !coreTables.includes(name)));
    const values = [];
    const metadata = tables.map(name => {
      const columns = schema.prepare("SELECT name, type, [notnull], pk FROM pragma_table_info(?)").all(name);
      const rows = rowsByTable[name] ?? [];
      const primaryKey = columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk).map(column => column.name);
      values.push(...rows.map(row => columns.map(column => {
        if (Object.hasOwn(row, column.name)) return row[column.name];
        if (!column.notnull && !column.pk) return null;
        if (dateFields.has(column.name)) return "2025-01-15 01:00:00";
        return column.type === "INTEGER" ? "1" : "";
      })));
      return {
        name, primaryKey, count: rows.length, nextId: name === "players" ? "500" : null,
        columns: columns.map(column => [column.name,
          dateFields.has(column.name) ? (name === "selected_players" || name === "active_games" ? "timestamp" : "datetime")
            : decimalFields.has(column.name) ? "decimal" : sourceTypes[column.type]]),
      };
    });
    schema.close();
    const header = {
      format: "dartscorator-mariadb-export", version: 1,
      source: { server: "10.11.19-MariaDB", applicationTimeZone: "Europe/Berlin", databaseTimeZone: "Europe/Berlin" },
      tables: metadata,
    };
    options.modifyHeader?.(header);
    const content = [header, ...values].map(line => JSON.stringify(line) + "\n").join("");
    const sha256 = options.sha256 ?? createHash("sha256").update(content).digest("hex");
    writeFileSync(source, content + JSON.stringify({ sha256 }) + "\n");
  }

  function run(args) {
    const result = spawnSync(process.execPath, [cli, "import", "--source", source, ...args], { encoding: "utf8" });
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, report.ok ? 0 : 1, JSON.stringify(report));
    return report;
  }

  return { write, run, source, destination };
}

test("dry run validates and a real import preserves identity, decimal values, text, clock roles and next ID", t => {
  const { write, run, destination } = fixture(t);
  write({
    players: [{ id: "97", name: "Åsa 张 🎯", allTimeAverage: "12.03", created_at: "2025-01-15 20:30:00" }],
    selected_players: [{ id: "7", player_id: "99", created_at: "2025-01-15 20:30:00" }],
  });
  const dryRun = run(["--dry-run"]);
  assert.equal(dryRun.ok, true, dryRun.error);
  assert.equal(dryRun.promoted, false);
  assert.equal(dryRun.source.layout, "legacy-profiles");
  assert.deepEqual(dryRun.unresolvedSoftReferences, { "selected_players.player_id": 1 });
  assert.throws(() => statSync(destination), { code: "ENOENT" });
  const report = run(["--destination", destination]);
  assert.equal(report.ok, true, report.error);
  assert.equal(report.backupSha256, dryRun.backupSha256);
  const db = new DatabaseSync(destination);
  try {
    assert.deepEqual(Object.values(db.prepare("SELECT name, allTimeAverage, created_at FROM players WHERE id=97").get()),
      ["Åsa 张 🎯", 1203, "2025-01-15 19:30:00"]);
    assert.equal(db.prepare("SELECT created_at FROM selected_players").get().created_at, "2025-01-15 20:30:00");
    assert.equal(db.prepare("INSERT INTO players (name, email) VALUES ('next', '')").run().lastInsertRowid, 500);
  } finally {
    db.close();
  }
});

test("an ambiguous DST timestamp needs an explicit policy, and a missing local time always fails", t => {
  const { write, run } = fixture(t);
  write({ players: [{ created_at: "2025-10-26 02:30:00" }] });
  assert.match(run(["--dry-run"]).error, /ambiguous local time/);
  assert.deepEqual(run(["--dry-run", "--ambiguous", "later"]).ambiguousDates, { policy: "later", resolved: 1 });
  write({ players: [{ created_at: "2025-03-30 02:30:00" }] });
  assert.match(run(["--dry-run", "--ambiguous", "earlier"]).error, /does not exist/);
});

test("duplicate keys, orphaned foreign keys, invalid JSON and PIN formats fail without publishing a database", t => {
  const { write, run, destination } = fixture(t);
  for (const [data, error] of [
    [{ players: [{ id: "2" }, { id: "2" }] }, /players, row 2: SQLite rejected/],
    [{ player_name_audio: [{ player_id: "999" }] }, /player_name_audio, row 1: SQLite rejected/],
    [{ active_games: [{ game_key: "main", state: "PRIVATE" }] }, /active_games, row 1: SQLite rejected/],
    [{ tournaments: [{ admin_pin_hash: "PRIVATE", settings: "{}" }] }, /reset the PIN in the legacy app/],
  ]) {
    write(data);
    const report = run(["--destination", destination]);
    assert.match(report.error, error);
    assert.ok(!JSON.stringify(report).includes("PRIVATE"));
    assert.equal(report.promoted, false);
    assert.throws(() => statSync(destination), { code: "ENOENT" });
  }
});

test("checksums, encoding, truncated files, unknown schemas, and occupied paths are checked", t => {
  const { write, run, source, destination } = fixture(t);
  write({}, { sha256: "wrong" });
  assert.match(run(["--dry-run"]).error, /checksum/);

  write({});
  const data = readFileSync(source);
  writeFileSync(source, data.subarray(0, -50));
  assert.match(run(["--dry-run"]).error, /JSON|incomplete/);
  const malformedEncoding = Buffer.from(data);
  malformedEncoding[8] = 0xff;
  writeFileSync(source, malformedEncoding);
  assert.match(run(["--dry-run"]).error, /UTF-8/);

  write({}, { modifyHeader: header => header.tables[0].columns.push(["custom_data", "text"]) });
  assert.match(run(["--dry-run"]).error, /unrecognized or duplicate source column/);
  write({});
  writeFileSync(destination, "existing user data");
  assert.match(run(["--destination", destination]).error, /destination already exists/);
  assert.equal(readFileSync(destination, "utf8"), "existing user data");
});
