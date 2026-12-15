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

test("the minigame and arcade settings keep their shape and drop anything unknown", () => {
  const config = saved({
    minigames: {
      frequency: "party", cooldown: 3, opponent: "leader", duelReward: "steal", eventReward: "jackpot", fair: false, points: { standard: 7, evil: 9 },
      enabled: { tugOfWar: false, "bad key!": true }, weights: { powerPull: 40, tugOfWar: 500 }, rewardOf: { powerPull: "shield", ladder: "free" },
      params: { tugOfWar: { winDistance: 7, fast: true, style: "calm", odd: { x: 1 } } }, difficulty: { 3: 1, 4: 7 },
    },
    arcade: { mode: "tournament", game: "sniper", rounds: 8, games: ["sniper", "ladder", "bad key!"] },
  });
  const mini = config.minigames;
  assert.deepEqual([mini.frequency, mini.cooldown, mini.opponent, mini.duelReward, mini.eventReward, mini.fair], ["party", 3, "leader", "steal", "jackpot", false]);
  assert.deepEqual(mini.points, { standard: 7 });
  assert.deepEqual(mini.enabled, { tugOfWar: false });
  assert.deepEqual(mini.weights, { powerPull: 40 });
  assert.deepEqual(mini.rewardOf, { powerPull: "shield" });
  assert.deepEqual(mini.params, { tugOfWar: { winDistance: 7, fast: true, style: "calm" } });
  assert.deepEqual(mini.difficulty, { 3: 1 });
  assert.deepEqual(config.arcade, { mode: "tournament", game: "sniper", rounds: 8, games: ["sniper", "ladder"] });
  assert.deepEqual(saved({}).arcade, { mode: "single", game: "", rounds: 5, games: [] });
  assert.equal(saved({ cards: { number: 10, miniDuel: 12 } }).cards.miniDuel, 12, "the minigame cards can be part of a custom deck");
  for (const bad of [{ minigames: { frequency: "always" } }, { minigames: { cooldown: 99 } }, { minigames: { opponent: "x" } }, { arcade: { mode: "x" } }, { arcade: { rounds: 0 } }]) {
    assert.throws(() => saved(bad), { status: 400 }, JSON.stringify(bad));
  }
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
    minigameRecords: [{ round: 1, turn: 1, game: { id: 36, done: true, players: [0, 1], inputs: [["ready"], ["dart", 0, 20, "T"]] }, outcome: { winners: [0], changes: [{ player: 0, kind: "points", amount: 5 }] } }],
  };
  const players = [{
    id: 5, name: "Gambler",
    playerStats: { currentTotalGamePoints: 42, currentNumberOfGamesWon: 1, currentNumberOfGamesPlayed: 1, currentGameAverage: 4.2 },
    royaleBanked: 42,
    royaleStats: { turns: 10, busts: 3, banks: 7, continues: 20, highestPot: 18, darts: 55, cards: { number: 30, "bad key!": 5 }, achievements: ["gambler", "hacker", "arcade"], evil: 1,
      minigames: 3, minigamesWon: 2, minigamePoints: 10, minigameKinds: { tugOfWar: { played: 2, won: 1 }, "bad key!": { played: 1, won: 1 } } },
  }];
  assert.deepEqual(record(info, players), { status: "recorded", players: 1 });
  const row = db.prepare("SELECT banked, stats FROM royale_player_stats WHERE game_id = 'RoyaleGame'").get();
  assert.equal(row.banked, 42);
  const stats = JSON.parse(row.stats);
  assert.deepEqual([stats.turns, stats.busts, stats.banks, stats.continues, stats.highestPot, stats.darts], [10, 3, 7, 20, 18, 55]);
  assert.deepEqual(stats.cards, { number: 30 });
  assert.deepEqual(stats.achievements, ["gambler", "arcade"]);
  assert.deepEqual([stats.minigames, stats.minigamesWon, stats.minigamePoints, stats.minigameKinds], [3, 2, 10, { tugOfWar: { played: 2, won: 1 } }], "minigame statistics");
  assert.equal(stats.evil, undefined);
  assert.equal(db.prepare("SELECT allTimeGamesWon FROM players WHERE id = 5").get().allTimeGamesWon, 0, "not an X01 career");
  assert.deepEqual(record(info, players), { status: "duplicate", players: 0 });
  assert.deepEqual(JSON.parse(db.prepare("SELECT records FROM royale_minigame_records WHERE game_id = 'RoyaleGame'").get().records), info.minigameRecords);
  db.exec("DELETE FROM game_history WHERE game_id = 'RoyaleGame'");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM royale_player_stats").get().n, 0, "deleted with the game");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM royale_minigame_records").get().n, 0, "minigame journals also follow result deletion");
});
