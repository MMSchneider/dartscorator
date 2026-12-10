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

// Dart Royale on the server: the settings (game_settings.royale_config) and the statistics of a finished game (royale_player_stats).
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const { migrateDatabase } = require("../../dist/core/src/database/schema.js");
const { resultRecorder } = require("../../dist/core/src/games/record-result.js");
const { normalizedSettings, updatedSettings } = require("../../dist/core/src/games/settings.js");

// updatedSettings returns the values of the INSERT; the Royale JSON is the last one
const saved = (royaleConfig) => JSON.parse(updatedSettings({ royaleConfig }).at(-1));

test("the Royale settings have defaults and keep what is valid", () => {
  const defaults = normalizedSettings(undefined).royale_config;
  assert.deepEqual([defaults.preset, defaults.mode, defaults.rounds, defaults.attempts, defaults.cards, defaults.humor], ["classic", "rounds", 10, 1, null, false]);
  const config = saved({
    preset: "custom", mode: "survival", lives: 4, rotation: "fixed", tiebreak: "shared", humor: true, potLimit: 50, reward: { base: 2, step: 3 },
    cards: { number: 100, bull: 4, freeze: 6, unknown: 9 }, handicaps: { 7: { points: 5, attempts: 2 }, 8: { points: 0 } },
  });
  assert.deepEqual([config.preset, config.mode, config.lives, config.rotation, config.tiebreak, config.humor, config.potLimit], ["custom", "survival", 4, "fixed", "shared", true, 50]);
  assert.deepEqual(config.reward, { base: 2, step: 3 });
  assert.equal(config.cards.number, 100);
  assert.equal(config.cards.unknown, undefined);
  assert.deepEqual(config.handicaps, { 7: { points: 5, attempts: 2 } });
});

test("a Family deck defaults to three darts per target", () => {
  assert.equal(saved({ preset: "family" }).attempts, 3);
  assert.equal(saved({ preset: "family", attempts: 2 }).attempts, 2);
});

test("a wrong Royale request is refused, a wrong stored value falls back", () => {
  for (const bad of [{ preset: "wild" }, { mode: "forever" }, { rounds: 0 }, { target: 5 }, { cards: { number: -1 } }, { rotation: "x" }, { humor: "maybe" }, { handicaps: { x: { points: 1 } } }]) {
    assert.throws(() => saved(bad), { status: 400 }, JSON.stringify(bad));
  }
  const row = normalizedSettings({ royale_config: JSON.stringify({ mode: "forever", rounds: 999, cards: { number: 5000 } }) });
  assert.deepEqual([row.royale_config.mode, row.royale_config.rounds, row.royale_config.cards.number], ["rounds", 10, 0]);
});

test("a finished Royale game records the statistics of every player without touching the career", () => {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  test.after(() => db.close());
  migrateDatabase(db);
  db.exec("INSERT INTO players (id, name, email) VALUES (5, 'Gambler', '')");
  const record = resultRecorder(db);
  const info = {
    gameId: "RoyaleGame", gameType: "royale", gameFormat: "First to", checkinRule: "-", checkoutRule: "Royale Classic",
    numSets: 1, numLegs: 1, winnerId: 5, gameStartDateTime: "2026-12-10T10:00:00Z", gameEndDateTime: "2026-12-10T10:30:00Z",
  };
  const players = [{
    id: 5, name: "Gambler",
    playerStats: { currentTotalGamePoints: 42, currentNumberOfGamesWon: 1, currentNumberOfGamesPlayed: 1, currentGameAverage: 4.2 },
    royaleBanked: 42,
    royaleStats: { turns: 10, busts: 3, banks: 7, continues: 20, highestPot: 18, darts: 55, cards: { number: 30, "bad key!": 5 }, achievements: ["gambler", "hacker"], evil: 1 },
  }];
  assert.deepEqual(record(info, players), { status: "recorded", players: 1 });
  const row = db.prepare("SELECT banked, stats FROM royale_player_stats WHERE game_id = 'RoyaleGame'").get();
  assert.equal(row.banked, 42);
  const stats = JSON.parse(row.stats);
  assert.deepEqual([stats.turns, stats.busts, stats.banks, stats.continues, stats.highestPot, stats.darts], [10, 3, 7, 20, 18, 55]);
  assert.deepEqual(stats.cards, { number: 30 });
  assert.deepEqual(stats.achievements, ["gambler"]);
  assert.equal(stats.evil, undefined);
  assert.equal(db.prepare("SELECT allTimeGamesWon FROM players WHERE id = 5").get().allTimeGamesWon, 0, "not an X01 career");
  assert.deepEqual(record(info, players), { status: "duplicate", players: 0 });
  db.exec("DELETE FROM game_history WHERE game_id = 'RoyaleGame'");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM royale_player_stats").get().n, 0, "deleted with the game");
});
