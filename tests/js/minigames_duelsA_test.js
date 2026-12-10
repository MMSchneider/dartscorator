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

// Run with: node tests/js/minigames_duelsA_test.js
// Rule tests and the shared fuzz run for the duel minigames of js/minigames/duelsA.js (The Ladder, High Noon, Copycat, Blackjack,
// Bomb Squad, Last Stand, Higher or Lower, Odd vs. Even, The Auction).
const M = require("../../js/minigames/core.js");
require("../../js/minigames/duelsA.js");
const { fuzz } = require("./minigames_fuzz.js");

const KEYS = ["ladder", "highNoon", "copycat", "blackjack", "bombSquad", "lastStand", "higherOrLower", "oddVsEven", "auction"];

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

/** A started game (introduction confirmed). */
function start(key, options = {}) {
  const m = M.create(key, { players: [0, 1], names: ["Ann", "Bob"], seed: 7, ...options });
  M.ready(m);
  return m;
}
/** Throw darts given as "20", "D20", "T5", "0" (miss), "25", "50" (inner bull). */
function throwAll(m, ...darts) {
  for (const text of darts) {
    const mult = /^[DT]/.test(String(text)) ? String(text)[0] : "S";
    const n = Number(String(text).replace(/^[DT]/, ""));
    if (n === 50) M.dart(m, { n: 25, m: "D" });
    else M.dart(m, { n, m: mult });
  }
}
const winners = (m) => (m.result ? m.result.winners : null);

// ---- registration
{
  const defs = KEYS.map((key) => M.get(key));
  equal(defs.map((d) => d.id), [1, 3, 4, 5, 7, 8, 9, 10, 11], "ids of the spec");
  check(defs.every((d) => d.category === "duel" && d.minPlayers === 2 && d.maxPlayers === 2 && d.rules.length >= 2 && d.rules.length <= 4 && d.sounds.length && Object.keys(d.params).length), "duel definitions are complete");
  equal(M.normalizeParams(M.get("ladder"), { top: 99, maxThrows: 1, fair: "false" }), { fair: false, top: 20, maxThrows: 6 }, "parameters are clamped");
}

// ---- 01 The Ladder
{
  const m = start("ladder", { params: { top: 3 } });
  equal([m.active, m.data.step, M.view(m).widgets.map((w) => w.type).slice(0, 2)], [0, 1, ["target", "ladder"]], "ladder: starts at 1");
  throwAll(m, "1", "1");
  equal([m.data.step, m.active], [2, 1], "fair ladder: both hit, the next number, the other player starts");
  throwAll(m, "2", "2");
  equal([m.data.step, m.active], [3, 0], "fair ladder: next number");
  throwAll(m, "T3", "3");
  equal([m.done, winners(m)], [true, [0]], "fair ladder: both reach the top, the multipliers decide");
}
{
  const m = start("ladder");
  throwAll(m, "0", "0");
  equal([m.done, m.data.step, m.data.retries, m.active], [false, 1, 1, 1], "fair ladder: two misses repeat the number");
  throwAll(m, "1", "0");
  equal(winners(m), [1], "fair ladder: one hit against one miss decides");
}
{
  const m = start("ladder");
  throwAll(m, "0", "1");
  equal(winners(m), [1], "fair ladder: the second player wins when only he hits (the first thrower's miss does not end the pair early)");
}
{
  const m = start("ladder", { params: { fair: false, top: 3 } });
  throwAll(m, "1");
  equal([m.done, m.active], [false, 1], "classic ladder: the first miss has not happened yet");
  throwAll(m, "2", "3");
  equal(winners(m), [0], "classic ladder: the player who hits the top wins");
  const n = start("ladder", { params: { fair: false } });
  throwAll(n, "1", "0");
  equal(winners(n), [0], "classic ladder: the first miss loses at once");
}
{
  const m = start("ladder", { params: { fair: false, maxThrows: 6 } });
  throwAll(m, "T1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12");
  equal([m.done, winners(m)], [true, [0]], "classic ladder: after the dart limit more hits, then the multipliers decide");
  const f = start("ladder", { params: { maxThrows: 6 } });
  for (let i = 0; i < 12; i++) throwAll(f, "0");
  equal([f.done, f.result.draw], [true, true], "fair ladder: endless double misses end in a draw at the limit");
}
{
  const m = start("ladder", { assist: [1, 0], params: { fair: false } });
  throwAll(m, "20"); // the neighbour of the 1 on the board
  equal([m.done, m.data.step], [false, 2], "ladder assist: a neighbour counts as a hit");
}

// ---- 03 High Noon
{
  const m = start("highNoon");
  m.data.target = 12;
  throwAll(m, "T12", "D12");
  equal([winners(m), m.result.scores], [[0], { 0: 3, 1: 2 }], "high noon: a triple beats a double");
  const s = start("highNoon");
  s.data.target = 12;
  throwAll(s, "12", "5");
  equal(winners(s), [0], "high noon: a single beats a miss of the number");
}
{
  const m = start("highNoon");
  m.data.target = 12;
  throwAll(m, "12", "12");
  equal([m.done, m.data.round, m.active, m.data.target !== 12], [false, 2, 1, true], "high noon: a tie is thrown again at a new number, the other player starts");
  check(M.view(m).widgets.some((w) => w.type === "banner"), "high noon: the tie is shown");
  const t = start("highNoon", { params: { maxRounds: 1 } });
  t.data.target = 12;
  throwAll(t, "5", "D3");
  equal([winners(t), t.result.note.key], [[1], "Tied: the higher total score wins"], "high noon: at the round limit the total score decides");
  const d = start("highNoon", { params: { maxRounds: 1 } });
  throwAll(d, "0", "0");
  equal([d.result.draw, d.result.cancelled], [true, false], "high noon: equal totals are a draw");
  const a = start("highNoon", { assist: [1, 0] });
  a.data.target = 20;
  throwAll(a, "5", "0");
  equal(winners(a), [0], "high noon assist: a neighbour counts as a single");
}

// ---- 04 Copycat
{
  const m = start("copycat");
  throwAll(m, "T20");
  const v = M.view(m);
  equal([m.active, v.widgets[0].n, v.widgets[0].m, v.input.dart], [1, 20, "T", true], "copycat: the opponent has to copy the dart");
  throwAll(m, "T20");
  equal([m.active, m.data.phase, m.data.setter, m.data.oks], [1, "set", 1, [0, 1]], "copycat: the roles reverse after the copy");
  throwAll(m, "D5", "5");
  equal([m.done, winners(m)], [true, [1]], "copycat: the wrong ring fails; the pair was complete, so the second copier decides");
}
{
  const m = start("copycat");
  throwAll(m, "20", "1"); // Bob fails the first copy, but Ann has to copy as well
  equal([m.done, m.active], [false, 1], "copycat fair: a failed copy does not end the game before the pair is complete");
  throwAll(m, "7", "7");
  equal(winners(m), [0], "copycat fair: Ann copied her half, Bob did not: Ann wins");
  const n = start("copycat");
  throwAll(n, "20", "1", "7", "8");
  equal([n.done, n.data.halves], [false, 2], "copycat fair: both fail, the next pair is played");
}
{
  const m = start("copycat");
  m.fair = false;
  throwAll(m, "20", "1");
  equal(winners(m), [0], "copycat fast: the first failed copy loses at once");
}
{
  const m = start("copycat", { params: { beginner: true } });
  throwAll(m, "T20");
  equal(M.view(m).widgets[0].m, "any", "copycat beginner: the number only matters (shown as any ring)");
  throwAll(m, "1");
  equal(m.data.oks, [0, 0], "copycat beginner: another number fails");
  const n = start("copycat", { params: { beginner: true } });
  throwAll(n, "T20", "20");
  equal(n.data.oks, [0, 1], "copycat beginner: a single copies a triple");
  const a = start("copycat", { assist: [0, 1] });
  throwAll(a, "D20", "20");
  equal(a.data.oks, [0, 1], "copycat assist: the easier player only needs the number");
}
{
  const m = start("copycat");
  throwAll(m, "0", "0");
  equal([m.data.phase, m.active], ["set", 0], "copycat: a missed target dart is thrown again");
  throwAll(m, "0");
  equal([m.data.phase, m.active, m.data.auto, M.view(m).widgets.some((w) => w.type === "banner")], ["copy", 1, true, true], "copycat: after three misses the game sets the target");
}
{
  const m = start("copycat", { params: { maxRounds: 1 } });
  throwAll(m, "20", "20", "20", "20");
  equal([m.done, m.result.draw], [true, true], "copycat: equal copy scores at the limit are a draw");
  const n = start("copycat", { params: { maxRounds: 1 } });
  throwAll(n, "20", "20", "5", "5");
  equal([n.done, winners(n)], [true, [1]], "copycat: at the limit the higher copy score decides");
}

// ---- 05 Blackjack
{
  const m = start("blackjack");
  throwAll(m, "20");
  let v = M.view(m);
  equal([v.input.dart, v.input.buttons.map((b) => [b.id, b.key]), m.active], [false, [["bank", "M"], ["throw", "R"]], 0], "blackjack: after a dart the player decides (0 key = bank, OK = throw again)");
  equal(M.dart(m, { n: 1 }).reason, "decision-pending", "blackjack: no dart while a decision is open");
  equal(M.action(m, "bank").ok, true, "blackjack: bank");
  equal([m.active, M.view(m).input.dart, M.view(m).widgets[0].type], [1, true, "meter"], "blackjack: the opponent throws, the meter is shown");
  throwAll(m, "19");
  M.action(m, "throw");
  throwAll(m, "5");
  equal([winners(m), m.result.note.key], [[0], "{name} is bust"], "blackjack: a bust loses at once (19 + 5 = 24)");
}
{
  const m = start("blackjack");
  throwAll(m, "10");
  M.action(m, "bank");
  throwAll(m, "10");
  M.action(m, "bank");
  equal([m.done, m.result.draw], [true, true], "blackjack: equal total with equal darts is a draw");
  const n = start("blackjack");
  throwAll(n, "10");
  M.action(n, "bank");
  throwAll(n, "5");
  M.action(n, "throw");
  throwAll(n, "5");
  M.action(n, "bank");
  equal(winners(n), [0], "blackjack: the same total is won with fewer darts");
  const o = start("blackjack");
  throwAll(o, "18");
  M.action(o, "bank");
  throwAll(o, "17");
  M.action(o, "bank");
  equal([winners(o), o.result.scores], [[0], { 0: 18, 1: 17 }], "blackjack: the closer total wins");
}
{
  const m = start("blackjack", { params: { maxDarts: 2 } });
  throwAll(m, "5");
  M.action(m, "throw");
  throwAll(m, "5");
  M.action(m, "throw");
  throwAll(m, "5");
  equal([m.data.out, m.active, M.view(m).input.dart], [["darts", null], 1, true], "blackjack: the last dart needs no decision");
  throwAll(m, "7");
  equal([m.done, winners(m)], [true, [1]], "blackjack: after the dart limit the totals are compared");
  const g = start("blackjack", { params: { goal: 15 } });
  throwAll(g, "16");
  equal(winners(g), [1], "blackjack: the goal is a parameter (16 > 15 is bust)");
}
{
  const m = start("blackjack", { assist: [1, 0] });
  throwAll(m, "T20");
  equal([m.done, m.data.total[0], m.data.shield[0], m.data.deciding], [false, 0, false, true], "blackjack assist: a busting dart is ignored once");
  M.action(m, "throw");
  equal([m.active, M.action(m, "bank").reason], [1, "no-decision"], "blackjack: no bank without a decision");
}

// ---- 07 Bomb Squad
{
  const m = start("bombSquad");
  const holder = m.data.holder;
  equal([m.active, M.view(m).widgets.map((w) => w.type).slice(0, 2)], [holder, ["target", "bomb"]], "bomb squad: the holder throws");
  M.dart(m, { n: m.data.target, m: "S" });
  equal([m.data.holder, m.active, m.data.count], [1 - holder, 1 - holder, 6], "bomb squad: a hit passes the bomb");
  M.dart(m, { n: 0 });
  equal([m.data.holder, m.data.count], [1 - holder, 5], "bomb squad: a miss keeps the bomb and shortens the fuse");
}
{
  const m = start("bombSquad", { params: { fuse: 2 } });
  const holder = m.data.holder;
  throwAll(m, "0", "0");
  equal([winners(m), m.result.note.key], [[1 - holder], "The bomb exploded at {name}"], "bomb squad: at zero the holder loses");
  const n = start("bombSquad", { params: { maxThrows: 10 } });
  const h = n.data.holder;
  for (let i = 0; i < 10; i++) M.dart(n, { n: n.data.target, m: "S" });
  equal([n.done, winners(n)], [true, [1 - h]], "bomb squad: at the dart limit the bomb explodes at the holder");
  const a = start("bombSquad", { assist: [1, 1] });
  const t = a.data.target;
  M.dart(a, { n: M.boardStep(t, 1), m: "S" });
  equal(a.data.count, 6, "bomb squad assist: a neighbour passes the bomb");
}

// ---- 08 Last Stand
{
  const m = start("lastStand");
  m.data.target = 14;
  equal([m.data.lives, M.view(m).slots[0].lives, M.view(m).slots[0].maxLives], [[3, 3], 3, 3], "last stand: three lives");
  throwAll(m, "0");
  equal(m.data.lives, [2, 3], "last stand: a miss costs a life");
  throwAll(m, "T14");
  equal([m.data.lives, m.data.round], [[2, 3], 2], "last stand: a triple does not exceed the start lives; the pair is over");
  equal(m.active, 1, "last stand: the other player starts the next pair");
  m.data.target = 14;
  throwAll(m, "0", "T14");
  equal(m.data.lives, [3, 2], "last stand: a miss costs a life, a triple of the number restores one");
}
{
  const m = start("lastStand", { params: { triplesHeal: false } });
  m.data.target = 14;
  throwAll(m, "0", "0");
  m.data.target = 14;
  throwAll(m, "0", "T14");
  equal(m.data.lives, [2, 1], "last stand: without the option a triple heals nothing");
}
{
  const m = start("lastStand", { params: { lives: 1 } });
  m.data.target = 14;
  throwAll(m, "0");
  equal([m.done, m.active, m.data.lives], [false, 1, [0, 1]], "last stand fair: the pair is played to the end");
  throwAll(m, "14");
  equal([winners(m), m.result.note.key], [[1], "The last life is gone"], "last stand: the player with a life left wins");
  const b = start("lastStand", { params: { lives: 1 } });
  b.data.hits = [2, 1];
  throwAll(b, "0", "0");
  equal(winners(b), [0], "last stand: both out in the same pair, more hits win");
  const c = start("lastStand", { params: { lives: 1 } });
  throwAll(c, "0", "0");
  equal(c.result.draw, true, "last stand: both out with the same hits is a draw");
  const f = start("lastStand", { params: { lives: 1 } });
  f.fair = false;
  throwAll(f, "0");
  equal(winners(f), [1], "last stand fast: the last life counts at once");
}
{
  const m = start("lastStand", { params: { lives: 9, maxThrows: 6 } });
  m.data.target = 14;
  throwAll(m, "14");
  for (let i = 0; i < 11; i++) throwAll(m, "0");
  equal([m.done, winners(m), m.data.lives], [true, [0], [4, 3]], "last stand: at the dart limit more lives win");
  const a = start("lastStand", { assist: [1, -1] });
  equal([m.data.maxLives, a.data.maxLives], [[9, 9], [4, 2]], "last stand assist: one life more / less");
  a.data.target = 14;
  throwAll(a, "T13");
  equal(a.data.lives, [3, 2], "last stand assist: a neighbour does not count as a hit");
}

// ---- 09 Higher or Lower
{
  const m = start("higherOrLower");
  m.data.score = 30;
  m.data.dir = "higher";
  throwAll(m, "T20");
  equal([m.data.score, m.data.dir, m.active, m.data.met], [60, "lower", 1, [1, 0]], "higher or lower: 60 can only be followed by a lower challenge");
  throwAll(m, "0");
  equal([winners(m), m.result.note.key], [[0], "{name} could not score lower than {score}"], "higher or lower: a miss never fulfils a lower challenge");
  const h = start("higherOrLower");
  h.data.score = 30;
  h.data.dir = "higher";
  throwAll(h, "10");
  equal(winners(h), [1], "higher or lower: a lower score fails a higher challenge");
  const e = start("higherOrLower");
  e.data.score = 30;
  e.data.dir = "higher";
  throwAll(e, "D15");
  equal(winners(e), [1], "higher or lower: an equal score fails");
  const l = start("higherOrLower");
  l.data.score = 30;
  l.data.dir = "lower";
  throwAll(l, "D10");
  equal([l.done, l.data.score], [false, 20], "higher or lower: a lower scoring dart passes");
  const a = start("higherOrLower", { assist: [1, 0] });
  a.data.score = 30;
  a.data.dir = "higher";
  throwAll(a, "D15");
  equal([a.done, a.data.met], [false, [1, 0]], "higher or lower assist: an equal score is accepted");
}
{
  // feasibility: the start and every following challenge can be fulfilled by at least 6 segments, whatever is thrown
  const segments = [];
  for (let n = 1; n <= 20; n++) ["S", "D", "T"].forEach((r) => segments.push({ n, m: r, score: n * { S: 1, D: 2, T: 3 }[r] }));
  segments.push({ n: 25, m: "S", score: 25 }, { n: 25, m: "D", score: 50 });
  let impossible = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const m = start("higherOrLower", { seed, params: { maxThrows: 60 } });
    for (let i = 0; i < 40 && !m.done; i++) {
      const s = m.data;
      const ways = segments.filter((d) => (s.dir === "higher" ? d.score > s.score : d.score > 0 && d.score < s.score)).length;
      if (ways < 6) impossible++;
      const fulfilling = segments.filter((d) => (s.dir === "higher" ? d.score > s.score : d.score > 0 && d.score < s.score));
      M.dart(m, fulfilling[(seed + i) % fulfilling.length]);
    }
  }
  equal(impossible, 0, "higher or lower: no challenge has fewer than 6 ways to fulfil it");
  const m = start("higherOrLower", { params: { maxThrows: 4 } });
  for (let i = 0; i < 8; i++) {
    m.data.score = 30;
    m.data.dir = i % 2 ? "lower" : "higher";
    throwAll(m, i % 2 ? "10" : "T20");
  }
  equal([m.done, m.result.draw, m.data.met], [true, true, [4, 4]], "higher or lower: all challenges met at the limit is a draw");
}

// ---- 10 Odd vs. Even
{
  const m = start("oddVsEven");
  m.data.odd = 0;
  const v = M.view(m);
  equal([v.widgets[0].type, v.widgets[0].items.filter((i) => i.state === "hot").map((i) => i.n)], ["numbers", [1, 3, 5, 7, 9, 11, 13, 15, 17, 19]], "odd vs even: the own numbers are highlighted");
  throwAll(m, "T7");
  equal([m.data.taken, m.data.cleared, m.active], [[7], [1, 0], 1], "odd vs even: a hit number is taken");
  throwAll(m, "8");
  equal([m.done, m.data.taken], [false, [7, 8]], "odd vs even: the opponent takes his own number");
  throwAll(m, "4", "7");
  equal([winners(m), m.result.note.key], [[1], "{name} hit {n}: not allowed"], "odd vs even: an already taken number loses");
  const w = start("oddVsEven");
  w.data.odd = 0;
  throwAll(w, "7");
  equal(w.active, 1, "odd vs even: the game is not over yet");
  throwAll(w, "9");
  equal(winners(w), [0], "odd vs even: a number of the opponent loses at once");
  const z = start("oddVsEven");
  z.data.odd = 0;
  throwAll(z, "0", "25");
  equal([z.done, z.data.taken, z.data.thrown], [false, [], [1, 1]], "odd vs even: a miss and a bull do nothing");
}
{
  const m = start("oddVsEven");
  m.data.odd = 0;
  m.data.taken = Array.from({ length: 18 }, (_, i) => i + 1);
  m.data.cleared = [9, 9];
  throwAll(m, "19", "0");
  equal([winners(m), m.result.note.key], [[0], "{name} took all numbers"], "odd vs even fair: the second player gets his last dart of the pair");
  const n = start("oddVsEven");
  n.data.odd = 0;
  n.data.taken = Array.from({ length: 18 }, (_, i) => i + 1);
  n.data.cleared = [9, 9];
  throwAll(n, "19", "20");
  equal([n.done, n.result.draw], [true, true], "odd vs even fair: both take their last number in the same pair: draw");
  const f = start("oddVsEven");
  f.fair = false;
  f.data.odd = 0;
  f.data.taken = Array.from({ length: 18 }, (_, i) => i + 1);
  f.data.cleared = [9, 9];
  throwAll(f, "19");
  equal(winners(f), [0], "odd vs even fast: the player who is first wins at once");
}
{
  const m = start("oddVsEven", { params: { maxThrows: 10 } });
  m.data.odd = 0;
  throwAll(m, "1");
  for (let i = 0; i < 19; i++) throwAll(m, "0");
  equal([m.done, winners(m), m.data.thrown], [true, [0], [10, 10]], "odd vs even: at the dart limit more taken numbers win");
  const d = start("oddVsEven", { params: { maxThrows: 10 } });
  for (let i = 0; i < 20; i++) throwAll(d, "0");
  equal(d.result.draw, true, "odd vs even: nothing taken is a draw");
  const a = start("oddVsEven", { assist: [1, 0] });
  a.data.odd = 0;
  throwAll(a, "8");
  equal([a.done, a.data.shield[0]], [false, false], "odd vs even assist: one wrong hit is forgiven");
  throwAll(a, "0", "0", "8");
  equal(winners(a), [1], "odd vs even assist: only once");
}

// ---- 11 The Auction
{
  const m = start("auction");
  const opener = m.active;
  let v = M.view(m);
  equal([v.input.dart, v.input.choices.map((c) => c.key), v.input.buttons.length], [false, [1, 2, 3], 0], "auction: the opener has to bid (number keys), no pass");
  equal(M.action(m, "pass").reason, "opener-must-bid", "auction: the opener cannot pass");
  equal(M.dart(m, { n: 1 }).reason, "bidding", "auction: no dart while bidding");
  M.action(m, "bid", 2);
  v = M.view(m);
  equal([m.active, v.input.choices.map((c) => c.key), v.input.buttons.map((b) => [b.id, b.key])], [1 - opener, [3], [["pass", "M"]]], "auction: the other player may only raise (Pass = 0 key)");
  equal(M.action(m, "bid", 2).reason, "invalid-bid", "auction: a bid has to be higher");
  M.action(m, "pass");
  equal([m.data.phase, m.active, M.view(m).input.dart], ["throw", opener, true], "auction: the highest bidder throws");
  const t = m.data.target;
  M.dart(m, { n: t, m: "D" });
  equal(m.done, false, "auction: one hit of two");
  M.dart(m, { n: 0 });
  M.dart(m, { n: t, m: "S" });
  equal([winners(m), m.result.note.key], [[opener], "{name} kept the bid"], "auction: the bid was kept");
}
{
  const m = start("auction");
  const opener = m.active;
  M.action(m, "bid", 1);
  M.action(m, "bid", 2);
  M.action(m, "pass");
  equal([m.data.bidder, m.active], [1 - opener, 1 - opener], "auction: a raise makes the other player the bidder");
  M.dart(m, { n: 0 });
  equal(m.done, false, "auction: the bid can still be reached");
  M.dart(m, { n: 0 });
  equal([winners(m), m.result.note.key], [[opener], "{name} missed the bid"], "auction: the bid cannot be reached any more: the bidder loses at once");
  const n = start("auction");
  M.action(n, "bid", 3);
  equal([n.data.phase, M.view(n).input.dart], ["throw", true], "auction: the highest possible bid ends the bidding");
  const a = start("auction", { assist: [1, 1] });
  M.action(a, "bid", 2);
  M.action(a, "pass");
  M.dart(a, { n: a.data.target, m: "S" });
  equal(winners(a), [a.data.bidder], "auction assist: one hit less than the bid is enough");
  const p = start("auction", { params: { darts: 5 } });
  equal(M.view(p).input.choices.map((c) => c.key), [1, 2, 3, 4, 5], "auction: the number of darts is a parameter");
}

// ---- all handlers: random and aimed play
{
  // aimed bots: they fulfil the challenge / take their own numbers almost always, so the games reach their limits and completions
  const aim = {
    higherOrLower: (view, m, rand) => {
      if (rand() < 0.03) return null;
      const s = m.data;
      const scores = M.DART_SCORES.filter((x) => (s.dir === "higher" ? x > s.score : x > 0 && x < s.score));
      return M.dartsFor(scores[Math.floor(rand() * scores.length)])[0];
    },
    oddVsEven: (view, m, rand) => {
      const hot = view.widgets[0].items.filter((i) => i.state === "hot").map((i) => i.n);
      return rand() < 0.97 && hot.length ? { n: hot[Math.floor(rand() * hot.length)], m: "S" } : null;
    },
  };
  const report = fuzz(M, { keys: KEYS, seeds: 40, aim });
  report.failures.slice(0, 20).forEach((message) => console.error(`FAIL: ${message}`));
  equal(report.failures.length, 0, "fuzz: the invariants hold");
  check(report.games > 0, "fuzz played games");
  check(report.cancelled <= report.games * 0.02, `fuzz: few games are cancelled (${report.cancelled} of ${report.games})`);
}

console.log(`minigames duels A: ${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
