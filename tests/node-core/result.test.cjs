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
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const { migrateDatabase } = require("../../dist/core/src/database/schema.js");
const { writeTransaction } = require("../../dist/core/src/database/transaction.js");
const { resultRecorder } = require("../../dist/core/src/games/record-result.js");

function fixture(t) {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec("INSERT INTO players (id, name, email) VALUES (19, 'Fixture player', '')");
  return {
    db,
    record: resultRecorder(db),
    info: {
      gameId: "FixtureGame", gameType: "501", gameFormat: "First to", checkinRule: "Straight",
      checkoutRule: "Double", numSets: 1, numLegs: 1, winnerId: 19,
      gameStartDateTime: "2025-11-24T11:23:00-03:00", gameEndDateTime: "2025-11-24T14:24:01Z",
    },
    entry: { id: 19, playerStats: {
      currentGameAverage: "60.1234565", currentCheckoutQuote: "12.345",
      currentCheckoutOpportunities: 8, currentSuccessfulCheckouts: 1, currentNumberOfGamesWon: 1,
    } },
  };
}

test("duplicate player rows roll back the entire finish and allow a safe retry", (t) => {
  const { db, record, info, entry } = fixture(t);
  assert.throws(() => record(info, [entry, entry]), /UNIQUE constraint/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM game_history").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM player_averages").get().count, 0);
  assert.equal(db.prepare("SELECT allTimeGamesPlayed FROM players").get().allTimeGamesPlayed, 0);

  assert.deepEqual(record(info, [entry, { ...entry, id: "guest1" }]), { status: "recorded", players: 1 });
  assert.deepEqual(record({ ...info, gameId: "fixturegame" }, [entry]), { status: "duplicate", players: 0 });
  assert.deepEqual(Object.values(db.prepare("SELECT checkout_quote, game_average FROM game_player_stats").get()),
    [1235, 60123457]);
  assert.deepEqual(Object.values(db.prepare("SELECT allTimeCheckoutQuote, allTimeAverage, allTimeGamesPlayed FROM players").get()),
    [1250, 6012, 1]);
  assert.deepEqual(Object.values(db.prepare("SELECT game_start_datetime, game_end_datetime, game_duration FROM game_history").get()),
    ["2025-11-24 14:23:00", "2025-11-24 14:24:01", 61]);
});

test("Cricket records aggregate hits without changing X01 careers and supports an enclosing transaction", (t) => {
  const { db, record, info, entry } = fixture(t);
  const game = { ...info, gameType: "cricket" };
  const players = [{ ...entry, cricketMarks: 21, cricketTargetHits: { 20: 2, 19: 3, 25: 4, 10: 100 } }];
  const tournament = { id: 25, matchId: 32 };
  assert.throws(() => writeTransaction(db, () => {
    record(game, players, tournament);
    throw new Error("cancel surrounding transaction");
  }), /cancel surrounding transaction/);
  assert.deepEqual(record(game, players, tournament), { status: "recorded", players: 1 });
  const row = db.prepare("SELECT marks, target_hits FROM cricket_player_stats").get();
  assert.equal(row.marks, 21);
  assert.deepEqual(JSON.parse(row.target_hits), { 15: 0, 16: 0, 17: 0, 18: 0, 19: 3, 20: 2, 25: 4 });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM player_averages").get().count, 0);
  assert.equal(db.prepare("SELECT allTimeGamesPlayed FROM players").get().allTimeGamesPlayed, 0);
  assert.deepEqual(Object.values(db.prepare("SELECT tournament_id, tournament_match_id FROM game_history").get()), [25, 32]);
});
