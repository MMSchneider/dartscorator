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
const { historyReader } = require("../../dist/core/src/games/history.js");
const { resultRecorder } = require("../../dist/core/src/games/record-result.js");

test("history preserves empty summaries and keeps target games out of the X01 totals", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const read = historyReader(db);
  const { server_time, ...empty } = read();
  assert.ok(Number.isInteger(server_time));
  assert.deepEqual(empty, {
    games: [], tournaments: [], standings: [],
    totals: { games: 0, players: 0, seconds: 0, darts: 0, average: 0, n180: 0, highest: 0, first_ts: null, last_ts: null },
    records: { best_average: null, highest_round: null },
  });

  db.exec("INSERT INTO players (id, name, email) VALUES (19, 'Alpha', ''), (20, 'Bravo', '')");
  const record = resultRecorder(db);
  const info = {
    gameFormat: "First to", checkinRule: "Straight", checkoutRule: "Double", numSets: 1, numLegs: 1,
    winnerId: 20, gameStartDateTime: "2025-11-24T11:23:00-03:00", gameEndDateTime: "2025-11-24T14:24:01Z",
  };
  const short = { id: 19, playerStats: {
    currentGameAverage: 90.125, currentGameThrows: 3, currentTotalGamePoints: 90, currentHighestTotal: 180,
    currentNumberOf180s: 1, currentNumberOfGamesWon: 1,
  } };
  const long = { id: 20, playerStats: { currentGameAverage: 60.05, currentGameThrows: 12, currentTotalGamePoints: 240 } };
  record({ ...info, gameId: "a-match", gameType: "501" }, [short, long]);
  record({ ...info, gameId: "b-around", gameType: "around" }, [short]);
  record({ ...info, gameId: "c-connect", gameType: "connect4" }, [short]);
  record({ ...info, gameId: "d-empty", gameType: "501" }, []);

  const { games, standings, totals, records } = read();
  assert.deepEqual(games.map(game => game.id), ["b-around", "a-match"]);
  assert.deepEqual(games[1].players.map(({ id, won, average }) => [id, won, average]),
    [[20, true, 60.05], [19, false, 90.13]]);
  assert.deepEqual(games[1].start_ts, Date.parse(info.gameStartDateTime) / 1000);
  assert.deepEqual(standings.map(({ id, best_avg, form }) => [id, best_avg, form]),
    [[20, 60.1, ["W"]], [19, 0, ["L"]]]);
  const end = Date.parse(info.gameEndDateTime) / 1000;
  assert.deepEqual(totals, {
    games: 1, players: 2, seconds: 61, darts: 15, average: 66, n180: 1, highest: 180, first_ts: end, last_ts: end,
  });
  assert.deepEqual(records, { best_average: { name: "Bravo", value: 60.1 }, highest_round: { name: "Alpha", value: 180 } });
});
