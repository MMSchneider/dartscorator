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

/** Check fresh SQLite files, migration paths, integrity and backup recovery. */
const assert = require("node:assert/strict");
const { mkdtemp, readdir, rm, stat, writeFile } = require("node:fs/promises");
const { homedir, tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const { databasePath } = require("../../dist/core/src/configuration/core-config.js");
const { openDatabase } = require("../../dist/core/src/database/database.js");
const { backupDatabase, checkDatabase, restoreDatabase } = require("../../dist/core/src/database/maintenance.js");
const { initialSchema } = require("../../dist/core/src/database/migrations/001-initial.js");
const { APPLICATION_ID, SCHEMA_VERSION } = require("../../dist/core/src/database/schema.js");
const { writeTransaction } = require("../../dist/core/src/database/transaction.js");

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "dartscorator-db-"));
  const connections = [];
  t.after(async () => {
    for (const db of connections) {
      if (db.isOpen) db.close();
    }
    await rm(dir, { recursive: true, force: true });
  });
  const open = (file, connect = openDatabase) => {
    const db = connect(file);
    connections.push(db);
    return db;
  };
  return { dir, file: join(dir, "dartscorator.db"), open };
}

function firstVersion(open, file) {
  const db = open(file, (path) => new DatabaseSync(path));
  db.exec(initialSchema);
  db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = 1`);
  db.prepare("INSERT INTO players (id, name, email) VALUES (?, ?, ?)").run(42, "Søren", "");
  return db;
}

function addGame(db, id = "FixtureGame") {
  db.prepare(`
      INSERT INTO game_history (
          game_id, game_type, game_format, checkin_rule, checkout_rule, num_sets, num_legs,
          game_start_datetime, game_end_datetime, game_duration, winner_id
      ) VALUES (?, '501', 'First to', 'Straight', 'Double', 1, 1, ?, ?, 60, 999)
  `).run(id, "2025-11-02 00:01:00", "2025-11-02 00:02:00");
}

test("the configured database path defaults to a private per-user directory", () => {
  assert.equal(databasePath({}), join(homedir(), ".dartscorator", "dartscorator.db"));
  assert.equal(databasePath({ DARTSCORATOR_DB_PATH: "other/fixture.db" }), resolve("other/fixture.db"));
});

test("a fresh file installs the complete schema and opens every connection with WAL and foreign keys", async (t) => {
  const { file, open } = await fixture(t);
  const db = open(file);
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all().map(({ name }) => name);
  assert.deepEqual(tables, [
    "active_games", "cricket_player_stats", "game_history", "game_player_stats", "game_settings", "game_throws",
    "player_averages", "player_name_audio", "players", "practice_throws", "remote_key_queues", "remote_key_receipts", "royale_minigame_records", "royale_player_stats", "selected_players", "signature_visits",
    "tournament_board_clients", "tournament_board_publishers", "tournament_matches", "tournament_players",
    "tournament_token_key", "tournaments",
  ]);
  for (const connection of [db, open(file)]) {
    assert.equal(connection.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
    assert.equal(connection.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.equal(connection.prepare("PRAGMA synchronous").get().synchronous, 2);
    assert.equal(connection.prepare("PRAGMA busy_timeout").get().timeout, 1000);
    assert.equal(connection.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
  }
  if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test("schema upgrades preserve IDs and roll back DDL on failure", async (t) => {
  const { file, open } = await fixture(t);
  const old = firstVersion(open, file);
  addGame(old);
  addGame(old, "DeletedGame");
  old.exec(`
    INSERT INTO game_player_stats VALUES
      (17, 'FixtureGame', 42, 501, 180, 1, 10000, 1, 100000000, 15, 1, 1, 0, 0, 1, 1, 1, 0, 1, 0, 0, 0),
      (31, 'DeletedGame', 42, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0);
    DELETE FROM game_player_stats WHERE id = 31;
  `);
  old.exec("CREATE INDEX idx_game_history_tournament_end ON game_history (tournament_id)");
  assert.throws(() => open(file), /already exists/);
  assert.equal(old.prepare("PRAGMA user_version").get().user_version, 1);
  assert.equal(old.prepare("SELECT name FROM sqlite_schema WHERE name = 'idx_game_history_end'").get(), undefined);
  old.exec("DROP INDEX idx_game_history_tournament_end");
  old.close();

  const upgraded = open(file);
  assert.equal(checkDatabase(file), SCHEMA_VERSION);
  assert.equal(upgraded.prepare("SELECT name FROM players WHERE id = 42").get().name, "Søren");
  assert.equal(upgraded.prepare("INSERT INTO players (name, email) VALUES ('New', '')").run().lastInsertRowid, 43);
  assert.equal(upgraded.prepare("SELECT name FROM sqlite_schema WHERE name = 'idx_game_history_end'").get().name,
    "idx_game_history_end");
  assert.equal(upgraded.prepare("SELECT game_won FROM game_player_stats WHERE id = 17").get().game_won, 1);
  assert.equal(upgraded.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'game_player_stats'").get().seq, 31);
  assert.throws(() => upgraded.exec("UPDATE game_player_stats SET game_lost = 128"), /CHECK constraint/);
  upgraded.exec("DELETE FROM game_history WHERE game_id = 'FixtureGame'");
  assert.equal(upgraded.prepare("SELECT id FROM game_player_stats WHERE id = 17").get(), undefined);
});

test("the receipt migration preserves the version 4 keypad queue and cursor", async (t) => {
  const { file, open } = await fixture(t);
  const old = open(file);
  old.exec(`
    DROP TRIGGER touch_game_settings;
    DROP TABLE practice_throws;
    DROP TABLE game_throws;
    DROP TABLE signature_visits;
    DROP TABLE royale_minigame_records;
    DROP TABLE royale_player_stats;
    ALTER TABLE game_settings DROP COLUMN royale_config;
    ALTER TABLE game_settings DROP COLUMN bull_off;
    ALTER TABLE tournament_matches DROP COLUMN scoring_claim;
    DROP TABLE tournament_board_publishers;
    DROP TABLE remote_key_receipts;
    PRAGMA user_version = 4;
  `);
  const keys = JSON.stringify([{ id: 8, key: "J", t: 1 }]);
  old.prepare("INSERT INTO remote_key_queues VALUES ('main', 8, ?)").run(keys);
  old.close();

  const upgraded = open(file);
  assert.equal(checkDatabase(file), SCHEMA_VERSION);
  const existing = upgraded.prepare("SELECT last, keys FROM remote_key_queues WHERE channel = 'main'").get();
  assert.equal(existing.last, 8);
  assert.equal(existing.keys, keys);
  assert.equal(upgraded.prepare("SELECT COUNT(*) AS count FROM remote_key_receipts").get().count, 0);
});

test("the display migration preserves the newest running claim on each already assigned board", async (t) => {
  const { file, open } = await fixture(t);
  const old = open(file);
  old.exec(`
    DROP TRIGGER touch_game_settings;
    DROP TABLE practice_throws;
    DROP TABLE game_throws;
    DROP TABLE signature_visits;
    DROP TABLE royale_minigame_records;
    DROP TABLE royale_player_stats;
    ALTER TABLE game_settings DROP COLUMN royale_config;
    ALTER TABLE game_settings DROP COLUMN bull_off;
    ALTER TABLE tournament_matches DROP COLUMN scoring_claim;
    DROP TABLE tournament_board_publishers;
    PRAGMA user_version = 5;
    INSERT INTO tournaments (id, name, format, status, admin_pin_hash, settings)
      VALUES (1, 'Display cup', 'single_elim', 'running', 'fixture', '{}');
    INSERT INTO tournament_matches (id, tournament_id, stage, round, slot, status, board, settings, claimed_by, claim_expires)
      VALUES (11, 1, 'KO', 1, 1, 'running', 1, '{}', 'old-scorer', '2026-01-01 10:00:00'),
             (12, 1, 'KO', 1, 2, 'running', 1, '{}', 'new-scorer', '2026-01-01 10:01:00');
  `);
  old.close();

  const upgraded = open(file);
  const publishers = upgraded.prepare("SELECT match_id, client_id, display_claim FROM tournament_board_publishers").all();
  assert.deepEqual(publishers.map(row => [row.match_id, row.client_id, row.display_claim]), [[12, "new-scorer", null]]);
});

test("foreign and newer databases are refused before changing their journal mode", async (t) => {
  const { dir, file, open } = await fixture(t);
  const other = open(join(dir, "other.db"), (path) => new DatabaseSync(path));
  other.exec("CREATE TABLE other(data TEXT)");
  assert.throws(() => open(join(dir, "other.db")), /not a DartScorator database/);
  assert.equal(other.prepare("PRAGMA journal_mode").get().journal_mode, "delete");

  const db = firstVersion(open, file);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
  assert.throws(() => open(file), /newer than supported/);
  assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "delete");
});

test("legacy values preserve Unicode, fixed precision, blobs, timestamps and relationship semantics", async (t) => {
  const { file, open } = await fixture(t);
  const db = open(file);
  const name = "Élodie 张 🎯";
  db.prepare(`
      INSERT INTO players (id, name, email, allTimeCheckoutQuote, allTimeAverage, allTimeGamesPlayed)
      VALUES (41, ?, '', 3333, 10001, NULL)
  `).run(name);
  const player = db.prepare(`
      SELECT name, email, allTimeCheckoutQuote, allTimeAverage, allTimeGamesPlayed, updated_at FROM players WHERE id = ?
  `).get(41);
  assert.deepEqual({ ...player }, {
    name, email: "", allTimeCheckoutQuote: 3333, allTimeAverage: 10001, allTimeGamesPlayed: null, updated_at: null,
  });
  assert.throws(() => db.exec("UPDATE players SET allTimeAverage = 100000 WHERE id = 41"), /CHECK constraint/);
  assert.throws(() => db.exec("UPDATE players SET is_guest = 2 WHERE id = 41"), /CHECK constraint/);
  db.exec("UPDATE players SET email = '' WHERE id = 41");
  assert.equal(db.prepare("SELECT updated_at FROM players WHERE id = 41").get().updated_at, null);
  db.prepare("UPDATE players SET email = ? WHERE id = 41").run("fixture@example.test");
  assert.match(db.prepare("SELECT updated_at FROM players WHERE id = 41").get().updated_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);

  const wav = Buffer.from([82, 73, 70, 70, 0, 255]);
  db.prepare("INSERT INTO player_name_audio VALUES (?, ?, ?, ?, ?)").run(41, name, "fixtureVoice", "fixture", wav);
  assert.deepEqual(Buffer.from(db.prepare("SELECT wav FROM player_name_audio").get().wav), wav);
  assert.throws(() => db.exec("INSERT INTO player_name_audio VALUES (NULL, '', '', '', NULL)"), /NOT NULL/);
  addGame(db);
  assert.throws(() => addGame(db, "fixturegame"), /UNIQUE constraint/);
  assert.equal(db.prepare("SELECT winner_id FROM game_history WHERE game_id = ?").get("fixturegame").winner_id, 999);
  db.prepare("INSERT INTO cricket_player_stats VALUES (?, ?, ?, ?)").run("fixturegame", 41, 5, '{"20":2}');
  assert.throws(() => db.prepare("INSERT INTO cricket_player_stats VALUES (?, ?, ?, ?)").run("FixtureGame", 99, 5, "{}"),
    /FOREIGN KEY constraint/);
  db.prepare("INSERT INTO player_averages (player_id, player_name, game_id, date_time, game_average) VALUES (?, ?, ?, ?, ?)")
    .run(41, name, "olderGame", "2024-12-01 12:00:00", Math.fround(30.333333));
  assert.throws(() => db.exec("DELETE FROM players WHERE id = 41"), /FOREIGN KEY constraint/);
  db.prepare("DELETE FROM game_history WHERE game_id = ?").run("FIXTUREGAME");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM cricket_player_stats").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM player_averages").get().count, 1);
  assert.equal(checkDatabase(file), SCHEMA_VERSION);
});

test("WAL readers see committed state and competing writes honor the bounded timeout", async (t) => {
  const { file, open } = await fixture(t);
  const writer = open(file);
  const other = open(file);
  other.exec("PRAGMA busy_timeout = 60");
  const view = other.prepare("SELECT version FROM active_games ORDER BY game_key");
  writer.prepare("INSERT INTO active_games (game_key, state) VALUES (?, ?)").run("main", "{}");
  const change = writer.prepare("UPDATE active_games SET version = ? WHERE game_key = ?");
  writeTransaction(writer, () => {
    change.run(2, "main");
    assert.equal(view.get().version, 1);
    const started = performance.now();
    assert.throws(() => writeTransaction(other, () => assert.fail("lock should prevent writing")), /database is locked/);
    assert.ok(performance.now() - started >= 45);
  });
  assert.equal(view.get().version, 2);

  assert.throws(() => writeTransaction(writer, () => {
    change.run(3, "main");
    writer.exec("INSERT INTO active_games (game_key, state) VALUES ('bad', 'not json')");
  }), /CHECK constraint/);
  assert.deepEqual(view.all().map(({ version }) => version), [2]);
  writeTransaction(other, () => other.prepare("INSERT INTO active_games (game_key, state) VALUES (?, ?)").run("t1-m2", "{}"));
  assert.deepEqual(view.all().map(({ version }) => version), [2, 1]);
});

test("online backups include uncheckpointed data and restore to a new independent file", async (t) => {
  const { dir, file, open } = await fixture(t);
  const source = open(file);
  const backup = join(dir, "backups", "test.db");
  const restored = join(dir, "restored.db");
  source.prepare("INSERT INTO players (id, name, email) VALUES (?, ?, ?)").run(91, "Fixture 🎯", "");
  assert.ok((await stat(file + "-wal")).size > 0);
  assert.equal(await backupDatabase(file, backup), SCHEMA_VERSION);
  assert.deepEqual(await readdir(join(dir, "backups")), ["test.db"]);
  source.exec("UPDATE players SET name = 'Changed after backup'");
  assert.equal(await restoreDatabase(backup, restored), SCHEMA_VERSION);
  const copy = open(restored);
  assert.equal(copy.prepare("SELECT name FROM players WHERE id = 91").get().name, "Fixture 🎯");
  assert.equal(source.prepare("SELECT name FROM players WHERE id = 91").get().name, "Changed after backup");
  await assert.rejects(restoreDatabase(backup, file), /destination.*exists/);
  await assert.rejects(backupDatabase(file, backup), /destination.*exists/);

  const collision = join(dir, "competing.db");
  const results = await Promise.allSettled([backupDatabase(file, collision), backupDatabase(file, collision)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  assert.equal(checkDatabase(collision), SCHEMA_VERSION);
});

test("restore upgrades older snapshots and refuses corrupt, orphaned or occupied targets", async (t) => {
  const { dir, file, open } = await fixture(t);
  const old = firstVersion(open, file);
  const target = join(dir, "restored.db");
  assert.equal(await restoreDatabase(file, target), SCHEMA_VERSION);
  assert.equal(checkDatabase(file), 1);
  assert.equal(open(target).prepare("SELECT name FROM players WHERE id = 42").get().name, "Søren");

  const unused = join(dir, "unused.db");
  await writeFile(unused + "-wal", "stale sidecar");
  await assert.rejects(restoreDatabase(file, unused), /sidecar/);
  await rm(unused + "-wal");

  const invalid = join(dir, "invalid.db");
  await writeFile(invalid, "not SQLite");
  await assert.rejects(restoreDatabase(invalid, unused), /not a database/);
  old.exec("PRAGMA foreign_keys = OFF; INSERT INTO tournament_players VALUES (99, 99, 1, NULL, NULL)");
  assert.throws(() => checkDatabase(file), /foreign key check failed/);
  await assert.rejects(restoreDatabase(file, unused), /foreign key check failed/);
  await assert.rejects(stat(unused), { code: "ENOENT" });
  assert.ok(!(await readdir(dir)).some((name) => name.startsWith(".dartscorator-snapshot-")));
});
