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

// Run with: node tests/js/minigames_core_test.js
// The minigame framework (js/minigames/core.js) and the Tug of War / Power Pull handlers (js/minigames/tug.js).
const M = require("../../js/minigames/index.js");
const { fuzz } = require("./minigames_fuzz.js");

let checks = 0;
let failures = 0;
function equal(actual, expected, label) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  }
}
const check = (condition, label) => equal(Boolean(condition), true, label);

// ---- darts and board
equal(M.normalizeDart({ n: 20, m: "T" }).score, 60, "T20 = 60");
equal(M.normalizeDart({ n: 25, m: "D" }).score, 50, "inner bull = 50");
equal(M.normalizeDart({ n: 25, m: "S" }).score, 25, "outer bull = 25");
equal(M.normalizeDart({ n: 25, m: "T" }), null, "no triple bull");
equal(M.normalizeDart({ n: 21 }), null, "21 is not on the board");
equal(M.normalizeDart({ n: 0, m: "T" }), { n: 0, m: "S", score: 0, mult: 0, colour: null, dist: null }, "a miss is a single");
equal([M.colourOf({ n: 20, m: "D" }), M.colourOf({ n: 1, m: "T" }), M.colourOf({ n: 25, m: "D" }), M.colourOf({ n: 25, m: "S" }), M.colourOf({ n: 5, m: "S" })], ["red", "green", "red", "green", null], "ring colours");
equal([M.boardStep(20, 1), M.boardStep(20, -1), M.boardStep(5, 1), M.boardDistance(20, 3), M.boardDistance(20, 11)], [1, 5, 20, 10, 5], "clockwise order and distance");
equal(M.dartsFor(40).map((d) => `${d.m}${d.n}`), ["D20"], "40 = D20");
check(M.canCheckout(40, 1) && M.canCheckout(170, 3) && !M.canCheckout(169, 3) && !M.canCheckout(1, 3) && !M.canCheckout(41, 1), "checkout ranges");

// ---- randomness lives in the state
{
  const a = { rng: 5 };
  const b = JSON.parse(JSON.stringify(a));
  equal([M.randomInt(a, 1000), M.randomInt(a, 1000)], [M.randomInt(b, 1000), M.randomInt(b, 1000)], "a copy of the state draws the same numbers");
  equal(M.distinctNumbers({ rng: 1 }, 6).length, new Set(M.distinctNumbers({ rng: 1 }, 6)).size, "distinct numbers");
}

// ---- configuration and selection
{
  const cfg = M.normalizeConfig(null);
  equal([cfg.frequency, cfg.cooldown, cfg.opponent, cfg.duelReward, cfg.points.standard], ["balanced", 1, "manual", "standard", 5], "default configuration");
  const custom = M.normalizeConfig({ frequency: "party", enabled: { tugOfWar: false }, weights: { powerPull: 500 }, params: { tugOfWar: { winDistance: 99 } }, opponent: "leader", difficulty: { 3: 1, 4: 7 } });
  equal([custom.frequency, custom.enabled.tugOfWar, custom.weights.powerPull, custom.params.tugOfWar.winDistance, custom.opponent, custom.difficulty], ["party", false, 100, 20, "leader", { 3: 1 }], "configuration is clamped");
  const env = { category: "duel", players: 2, history: [] };
  check(M.eligible(custom, env).every((def) => def.key !== "tugOfWar"), "a disabled game is not drawn");
  const picks = new Set();
  let n = 0;
  const rand = () => ((n = (n * 1103515245 + 12345) >>> 0) % 10000) / 10000;
  for (let i = 0; i < 200; i++) picks.add(M.pickGame(cfg, env, rand).key);
  check(picks.has("tugOfWar") && picks.has("powerPull"), "both duels are drawn");
  check(M.eligible(cfg, { category: "event", players: 2, history: [] }).every((def) => def.category !== "duel"), "events never offer duels");
  check(M.pickGame(cfg, { category: "duel", players: 1 }, rand) === null, "no duel for one player");
  check(M.eligible(cfg, { category: "duel", players: 2, history: ["tugOfWar"] }).every((def) => def.key !== "tugOfWar") || M.list().filter((d) => d.category === "duel").length === 1, "repeat protection");
  equal(M.eligible(cfg, { category: "duel", players: 2, remote: true }).length > 0, true, "remote compatible games exist");
}

// ---- life cycle
{
  const m = M.create("tugOfWar", { players: [4, 7], names: ["Ann", "Bob"], seed: 3 });
  equal([m.stage, m.n, m.names, M.dart(m, { n: 1 }).reason], ["intro", 2, ["Ann", "Bob"], "not-playing"], "a game starts in the introduction");
  equal(M.ready(m).ok, true, "ready");
  equal(M.ready(m).ok, false, "ready only once");
  equal(M.dart(m, { n: 99 }).reason, "invalid-dart", "invalid dart refused");
  const v = M.view(m);
  equal([v.stage, v.active, v.input.dart, v.widgets.map((w) => w.type)], ["play", 0, true, ["target", "rope"]], "view of a running game");
  M.cancel(m);
  equal([m.done, m.result.draw, m.result.cancelled, M.dart(m, { n: 1 }).reason], [true, true, true, "not-playing"], "cancel is a draw");
  const f = M.create("tugOfWar", { players: [0, 1], seed: 1 });
  M.ready(f);
  M.forfeit(f, 0);
  equal(f.result.winners, [1], "the opponent of a leaving duel player wins");
  equal(M.finish(f, { winners: [0] }).winners, [1], "a game is decided only once");
}

// ---- Tug of War
{
  const m = M.create("tugOfWar", { players: [0, 1], seed: 11, params: { winDistance: 3, fast: true } });
  M.ready(m);
  const target = m.data.target;
  equal(m.active, 0, "player 0 starts");
  M.dart(m, { n: target, m: "T" });
  equal([m.data.pos, m.active], [-3, null], "a triple pulls three places");
  equal(m.result && m.result.winners, [0], "fast mode: the winning distance wins at once");
}
{
  const m = M.create("tugOfWar", { players: [0, 1], seed: 11, params: { winDistance: 3 } });
  M.ready(m);
  const target = m.data.target;
  M.dart(m, { n: target, m: "T" }); // player 0: rope -3, but the pair is not finished
  equal(m.done, false, "fair mode: the pair is played to the end");
  M.dart(m, { n: 0 }); // player 1 misses: the rope goes 1 towards player 0, clamped at the end
  equal([m.done, m.result.winners, m.data.pos], [true, [0], -3], "fair mode: win after the pair");
}
{
  const m = M.create("tugOfWar", { players: [0, 1], seed: 4 });
  M.ready(m);
  const t1 = m.data.target;
  M.dart(m, { n: 0 });
  equal(m.data.pos, 1, "a miss pushes the rope towards the opponent");
  M.dart(m, { n: t1 });
  equal([m.data.pos, m.active, m.data.pair], [2, 1, 2], "pair done: the other player starts the next pair");
  const easy = M.create("tugOfWar", { players: [0, 1], seed: 4, assist: [1, 0] });
  M.ready(easy);
  M.dart(easy, { n: 0 });
  equal(easy.data.pos, 0, "assist: a miss costs nothing");
}

// ---- Power Pull
{
  const m = M.create("powerPull", { players: [0, 1], seed: 2, params: { winDistance: 100 } });
  M.ready(m);
  M.dart(m, { n: 20, m: "T" });
  M.dart(m, { n: 25, m: "D" });
  equal([m.data.pos, M.view(m).widgets[0].type], [-10, "rope"], "60 against 50: the rope is 10 on the side of player 0");
  M.dart(m, { n: 0 });
  M.dart(m, { n: 19, m: "D" });
  equal(m.data.pos, -48, "player 1 starts the second pair: a miss moves nothing, then 38 pulls towards player 0");
}
{
  const m = M.create("powerPull", { players: [0, 1], seed: 2, params: { winDistance: 100, visit: true } });
  M.ready(m);
  [{ n: 20, m: "T" }, { n: 20, m: "T" }].forEach((d) => M.dart(m, d));
  equal([m.data.pos, m.active], [0, 0], "visit mode: the rope waits for the third dart");
  M.dart(m, { n: 20, m: "T" });
  equal([m.data.pos, m.active, m.done], [-100, 1, false], "visit mode: 180 pulls the whole visit (the pair is not finished)");
  [20, 20, 20].forEach((n) => M.dart(m, { n }));
  equal([m.done, m.result.winners], [true, [0]], "the opponent's visit is subtracted from the full pull before judging a fair match");
}
{
  const m = M.create("tugOfWar", { players: [0, 1], seed: 8, params: { winDistance: 20, maxThrows: 2 } });
  M.ready(m);
  for (let i = 0; i < 40 && !m.done; i++) M.dart(m, { n: 0 }); // everybody misses: the rope swings back and forth in the middle
  equal([m.done, m.result.draw], [true, true], "a rope that stays in the middle is a draw after the extra pairs");
}

// ---- the 36 minigames of the specification are all there, complete and consistent
{
  const defs = M.list();
  equal(defs.map((d) => d.id), Array.from({ length: 36 }, (_, i) => i + 1), "the ids 1 to 36 are registered");
  equal(new Set(defs.map((d) => d.key)).size, 36, "unique keys");
  equal(defs.filter((d) => d.category === "duel").length, 26, "26 duels");
  equal(defs.filter((d) => d.category !== "duel").length, 10, "10 multiplayer and cooperative games");
  for (const d of defs) {
    check(d.name && d.summary && d.rules.length >= 1 && d.rules.length <= 5, `${d.key}: name, summary and rules`);
    check(["duel", "multi", "coop"].includes(d.category) && d.minPlayers >= 2 && d.maxPlayers >= d.minPlayers, `${d.key}: category and player counts`);
    check(d.difficulty >= 1 && d.difficulty <= 3 && d.duration > 0 && d.weight > 0, `${d.key}: difficulty, duration and weight`);
    check(["keypad", "dartpad", "camera", "remote"].every((k) => typeof d.input[k] === "boolean"), `${d.key}: device compatibility`);
    check(Object.values(d.params).every((p) => p.label && ["int", "bool", "choice"].includes(p.type)), `${d.key}: every parameter has a label and a type`);
    check(d.category !== "duel" || d.maxPlayers === 2, `${d.key}: a duel is for two`);
  }
  const cfg = M.normalizeConfig(null);
  const total = (category, players) => M.eligible(cfg, { category, players, history: [] }).reduce((s, d) => s + cfg.weights[d.key], 0);
  check(total("duel", 2) > 0 && total("event", 4) > 0 && total("event", 8) > 0, "a duel is drawn for two players, an event for any group");
  const twoPlayers = M.eligible(cfg, { category: "event", players: 2, history: [] });
  check(twoPlayers.length >= 2 && twoPlayers.every((d) => d.minPlayers <= 2), "events with two players only offer games for two");
}

// ---- all handlers that are registered
{
  const report = fuzz(M, { seeds: 30 });
  report.failures.slice(0, 20).forEach((message) => console.error(`FAIL: ${message}`));
  equal(report.failures.length, 0, "fuzz: every registered minigame keeps the invariants");
  check(report.games > 0, "fuzz played games");
  check(report.cancelled <= report.games * 0.02, `fuzz: few games are cancelled (${report.cancelled} of ${report.games})`);
}

console.log(`minigames core: ${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
