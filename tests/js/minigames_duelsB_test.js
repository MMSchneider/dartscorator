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

// Run with: node tests/js/minigames_duelsB_test.js
// Rule tests and the fuzz run for the duel minigames 12-20 (js/minigames/duelsB.js): Killer Target, Memory Master, Around the Clock,
// Double Trouble, Triple Threat, Three of a Kind, Colour Battle, The Wall and Take It or Leave It.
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

/** A started game (the introduction is confirmed). options: {params, assist, fair, seed}. */
function game(key, options = {}) {
  const m = M.create(key, { players: [3, 8], names: ["Ann", "Bob"], seed: options.seed || 7, params: options.params, assist: options.assist });
  if (options.fair === false) m.fair = false;
  M.ready(m);
  return m;
}
/** One dart from a short code: "20" single, "D20", "T7", "B" outer bull, "DB" inner bull, "0" miss. */
function dartOf(code) {
  if (code === "0") return { n: 0, m: "S" };
  if (code === "B") return { n: 25, m: "S" };
  if (code === "DB") return { n: 25, m: "D" };
  const mult = /^[DT]/.test(code) ? code[0] : "S";
  return { n: Number(code.replace(/^[DT]/, "")), m: mult };
}
/** Throw darts one after the other; returns the game. */
function throwAll(m, ...codes) {
  for (const code of codes) {
    const answer = M.dart(m, dartOf(code));
    if (answer.ok === false) throw new Error(`dart ${code} refused: ${answer.reason}`);
  }
  return m;
}
const winners = (m) => (m.result ? m.result.winners : null);
const ids = (m) => M.view(m).input.buttons.map((b) => `${b.id}:${b.key}:${b.enabled}`);

// ---- registration: ids, keys, parameters
{
  const defs = M.list().filter((d) => d.id >= 12 && d.id <= 20);
  equal(defs.map((d) => `${d.id}:${d.key}:${d.name}`), [
    "12:killerTarget:Killer Target", "13:memoryMaster:Memory Master", "14:aroundTheClock:Around the Clock", "15:doubleTrouble:Double Trouble",
    "16:tripleThreat:Triple Threat", "17:threeOfAKind:Three of a Kind", "18:colourBattle:Colour Battle", "19:theWall:The Wall", "20:takeItOrLeaveIt:Take It or Leave It",
  ], "ids, keys and names");
  check(defs.every((d) => d.category === "duel" && d.minPlayers === 2 && d.maxPlayers === 2 && d.rules.length >= 2 && d.rules.length <= 4 && d.summary && d.art === d.key && d.sounds.length), "duel definitions are complete");
  check(defs.every((d) => Object.values(d.params).every((p) => p.label && p.default >= (p.min ?? 0) || p.type === "bool")), "every parameter has a label and a default");
  const clamped = M.normalizeParams(M.get("theWall"), { bricks: 99, maxThrows: 1 });
  equal([clamped.bricks, clamped.maxThrows], [12, 4], "parameters are clamped");
}

// ---- 12 Killer Target
{
  const m = game("killerTarget", { seed: 3 });
  const [a, b] = m.data.t;
  equal([a.length, b.length, new Set([...a, ...b]).size], [3, 3, 6], "three distinct numbers each");
  const again = game("killerTarget", { seed: 3 });
  equal(again.data.t, m.data.t, "same seed, same numbers");
  const v = M.view(m);
  equal(v.widgets[0].items.filter((i) => i.state === "hot").map((i) => i.n).sort((x, y) => x - y), b.slice().sort((x, y) => x - y), "the opponent's numbers are hot");
  equal([v.slots[0].lives, v.slots[0].maxLives], [3, 3], "numbers left are shown as lives");

  const k = game("killerTarget", { params: { targets: 1 } });
  k.data.t = [[1], [2]];
  throwAll(k, "1", "0"); // own number: nothing happens
  equal([k.data.kills, k.done], [[0, 0], false], "own numbers do nothing");
  throwAll(k, "D2");
  equal([k.data.kills, k.data.down[1]], [[1, 0], [true]], "hitting the opponent's number eliminates it (any ring)");
  equal(k.done, false, "equal attempts: the opponent still has his dart");
  throwAll(k, "5");
  equal(winners(k), [0], "the one who eliminated everything wins");
  const ties = game("killerTarget", { params: { targets: 1 } });
  ties.data.t = [[1], [2]];
  throwAll(ties, "2", "D1");
  equal(winners(ties), [1], "both done in the same round: the stronger hit (multiplier) wins");
  const dead = game("killerTarget", { params: { targets: 1 } });
  dead.data.t = [[1], [2]];
  throwAll(dead, "2", "1");
  equal([dead.result.draw, dead.result.note.key], [true, "Dead heat: nobody wins"], "an equal tie is a draw");
  const fast = game("killerTarget", { params: { targets: 1 }, fair: false });
  fast.data.t = [[1], [2]];
  throwAll(fast, "2");
  equal(winners(fast), [0], "without the equal-attempt rule the first finisher wins at once");
  const limit = game("killerTarget", { params: { targets: 2, maxThrows: 4 } });
  limit.data.t = [[1, 2], [3, 4]];
  throwAll(limit, "3", "0", "0", "0", "0", "0", "0", "0");
  equal([winners(limit), limit.result.note.key], [[0], "Out of darts: the better position decides"], "the throw limit: most eliminated wins");
  const none = game("killerTarget", { params: { maxThrows: 4 } });
  throwAll(none, "0", "0", "0", "0", "0", "0", "0", "0");
  equal(none.result.draw, true, "the throw limit with nothing eliminated is a draw");
  const helped = game("killerTarget", { assist: [1, -1] });
  equal(helped.data.t.map((l) => l.length), [4, 2], "assist: the helped player has one number fewer to eliminate");
}

// ---- 13 Memory Master
{
  const m = game("memoryMaster", { seed: 5 });
  m.data.seq = [5, 9, 12];
  let v = M.view(m);
  equal([v.widgets[0].type, v.widgets[0].visible, v.widgets[0].items, v.widgets[0].seconds, v.input.dart], ["sequence", true, [5, 9, 12], 5, false], "the reveal shows the numbers for five seconds");
  equal(ids(m), ["hide:R:true"], "reveal: the Hide button is on the OK key");
  equal([M.dart(m, { n: 5 }).ok, m.throws], [false, 0], "no darts while the sequence is shown");
  equal(M.action(m, "hide").ok, true, "hide");
  v = M.view(m);
  equal([v.widgets[0].visible, v.widgets[0].items, v.input.dart, v.input.buttons.length], [false, [null, null, null], true, 0], "hidden: no number leaks into the view");
  equal(M.action(m, "hide").ok, false, "hide only works in the reveal step");
  throwAll(m, "5", "D9");
  equal(M.view(m).widgets[0].entered, [5, 9], "entered numbers are shown");
  throwAll(m, "3");
  equal([m.data.results[0], m.active, m.data.phase], [2, 1, "reveal"], "the second player gets his own reveal of the same sequence");
  equal(M.view(m).widgets[0].items, [5, 9, 12], "the second reveal shows the same numbers");
  M.action(m, "hide");
  throwAll(m, "5", "9", "12");
  equal([winners(m), m.result.scores], [[1], { 0: 2, 1: 3 }], "the most correct positions wins");

  const t = game("memoryMaster");
  t.data.seq = [1, 2, 3];
  M.action(t, "hide");
  throwAll(t, "1", "0", "0");
  M.action(t, "hide");
  throwAll(t, "1", "0", "0");
  equal([t.done, t.data.round, t.data.first, t.active, t.data.seq.length, t.data.results], [false, 1, 1, 1, 3, [null, null]], "a tie: a new sequence, the other player starts");
  equal(M.view(t).hint.key, "A tie! A new sequence is shown.", "the tie is announced");
  for (let r = 0; r < 2; r++) {
    M.action(t, "hide");
    throwAll(t, "0", "0", "0");
    M.action(t, "hide");
    throwAll(t, "0", "0", "0");
  }
  equal([t.done, t.result.draw], [true, true], "ties through the round limit are a draw");
  const wrong = game("memoryMaster", { params: { length: 2, seconds: 8, maxRounds: 1 }, assist: [1, -1] });
  equal([wrong.data.seq.length, M.view(wrong).widgets[0].seconds], [2, 10], "parameters: length and seconds (assist +1 adds two seconds)");
  M.action(wrong, "hide");
  throwAll(wrong, "0", "0");
  equal(M.view(wrong).widgets[0].seconds, 6, "assist -1 shortens the reveal");
}

// ---- 14 Around the Clock
{
  const m = game("aroundTheClock", { seed: 11 });
  const seq = m.data.seq;
  equal(seq, [seq[0], M.boardStep(seq[0], 1), M.boardStep(seq[0], 2)], "three consecutive numbers in clockwise board order");
  equal(M.view(m).widgets[0].n, seq[0], "the first number is shown");
  const q = (i) => String(seq[i]);
  throwAll(m, `D${q(0)}`, "0", q(1), "0");
  equal(m.data.pos, [2, 0], "any ring advances, a wrong number does not");
  throwAll(m, q(2));
  equal([m.done, m.active], [false, 1], "equal attempts: the opponent answers the finishing dart");
  throwAll(m, q(0));
  equal([winners(m), m.result.draw], [[0], false], "the first to finish wins if the other has not finished");

  const tie = game("aroundTheClock", { seed: 11 });
  throwAll(tie, q(0), q(0), q(1), q(1), q(2), `D${q(2)}`);
  equal([winners(tie), tie.result.note.key], [[1], "Both finished in the same round: the stronger hits decide"], "both finish in the same round: the stronger hits (multipliers) win");
  const equalTie = game("aroundTheClock", { seed: 11 });
  throwAll(equalTie, q(0), q(0), q(1), q(1), q(2), q(2));
  equal(equalTie.result.draw, true, "an equal tie is a draw");
  const fast = game("aroundTheClock", { seed: 11, fair: false, params: { length: 2 } });
  throwAll(fast, q(0), "0", q(1));
  equal([fast.done, winners(fast)], [true, [0]], "without equal attempts the first finisher wins at once");
  const limit = game("aroundTheClock", { seed: 11, params: { maxThrows: 4 } });
  throwAll(limit, q(0), "0", "0", "0", "0", "0", "0", "0");
  equal([winners(limit), limit.result.note.key], [[0], "Out of darts: the better position decides"], "the throw limit: more numbers wins");
  const dead = game("aroundTheClock", { params: { maxThrows: 4 } });
  throwAll(dead, "0", "0", "0", "0", "0", "0", "0", "0");
  equal(dead.result.draw, true, "the throw limit without progress is a draw");
  const helped = game("aroundTheClock", { seed: 11, assist: [1, -1] });
  equal([helped.data.need, helped.data.seq.length], [[2, 4], 4], "assist: one number fewer (or more)");
  equal(M.view(helped).widgets[1].items.length, 2, "the clock shows the numbers of the player on turn");
}

// ---- 15 Double Trouble
{
  const m = game("doubleTrouble");
  throwAll(m, "20", "T20");
  equal(m.done, false, "singles and triples are no doubles");
  throwAll(m, "D20");
  equal([m.done, m.active], [false, 1], "the first double: the opponent still gets his dart");
  equal(M.view(m).widgets.some((w) => w.type === "banner"), true, "the answer dart is announced");
  throwAll(m, "5");
  equal(winners(m), [0], "a double wins when the opponent fails to answer");
  const second = game("doubleTrouble");
  throwAll(second, "0", "D5");
  equal(winners(second), [1], "the second player can win");
  const bull = game("doubleTrouble");
  throwAll(bull, "B", "DB");
  equal(winners(bull), [1], "the inner bull is a double, the outer bull is not");
  const both = game("doubleTrouble");
  throwAll(both, "D1", "D2");
  equal([both.done, both.data.round, both.active, both.data.hit, both.data.tied], [false, 1, 0, [false, false], true], "both hit: the round is repeated");
  throwAll(both, "0", "D3");
  equal([winners(both), both.done], [[1], true], "the repeated round decides");
  const fast = game("doubleTrouble", { fair: false });
  throwAll(fast, "D1");
  equal(winners(fast), [0], "without equal attempts the first double wins at once");
  const limit = game("doubleTrouble", { params: { maxThrows: 2 } });
  throwAll(limit, "20", "5", "1", "1");
  equal([winners(limit), limit.result.note.key], [[0], "Out of darts: the better position decides"], "the throw limit: the best single dart wins");
  const draw = game("doubleTrouble", { params: { maxThrows: 2 } });
  throwAll(draw, "20", "20", "1", "1");
  equal(draw.result.draw, true, "the throw limit with equal best darts is a draw");
  const lastTie = game("doubleTrouble", { params: { maxThrows: 2 } });
  throwAll(lastTie, "5", "5", "D3", "D10");
  equal(winners(lastTie), [1], "both hit in the last round: the better dart decides");
}

// ---- 16 Triple Threat
{
  const m = game("tripleThreat");
  throwAll(m, "D20", "DB", "20");
  equal([m.done, m.active], [false, 1], "doubles and bulls are no triples");
  throwAll(m, "T1");
  equal(winners(m), [1], "a triple by the second player wins");
  const w = game("tripleThreat");
  throwAll(w, "T1", "T2");
  equal([w.done, w.data.tied], [false, true], "both hit a triple: repeat");
  throwAll(w, "0", "0", "T19", "0");
  equal(winners(w), [0], "the player who hits alone in a later round wins");
  equal(M.view(game("tripleThreat")).widgets[0].m, "T", "the target widget asks for triples");
  const limit = game("tripleThreat", { params: { maxThrows: 2 } });
  throwAll(limit, "5", "7", "1", "1");
  equal(winners(limit), [1], "the throw limit: the best single dart wins");
}

// ---- 17 Three of a Kind
{
  const m = game("threeOfAKind", { seed: 4, params: { free: false } });
  check(m.data.target >= 1 && m.data.target <= 20, "a random target is shown");
  m.data.target = 10;
  const n = 10;
  const other = n === 5 ? 6 : 5;
  equal(M.view(m).widgets[0].n, n, "the target widget shows it");
  throwAll(m, `T${n}`, `${n}`, "0");
  equal([m.active, m.data.ranks[0]], [1, [2, 4, 3 * n + n]], "hits, multiplier sum and total of the visit");
  throwAll(m, `${n}`, `${n}`, `D${other}`);
  equal([winners(m), m.result.note.key], [[0], "Equal hits: multipliers and total decide"], "equal hits: the multipliers break the tie");
  const more = game("threeOfAKind", { seed: 4 });
  more.data.target = 10;
  const t = 10;
  throwAll(more, `T${t}`, `T${t}`, "0", `${t}`, `${t}`, `${t}`);
  equal([winners(more), more.result.note.key], [[1], "Most matching hits wins"], "the most matching hits wins");
  const total = game("threeOfAKind", { seed: 4 });
  total.data.target = 10;
  const u = 10;
  const hi = "20";
  throwAll(total, `${u}`, hi, "0", `${u}`, "1", "0");
  equal([winners(total), total.result.draw], [[0], false], "equal hits and multipliers: the higher total wins");
  const repeat = game("threeOfAKind", { seed: 4, params: { maxRounds: 2 } });
  repeat.data.target = 10;
  const r = 10;
  throwAll(repeat, `${r}`, "0", "0", `${r}`, "0", "0");
  equal([repeat.done, repeat.data.round, repeat.data.first, repeat.active, repeat.data.cur, repeat.data.tied], [false, 1, 1, 1, [[], []], true], "a full tie: a new round, the other player starts");
  throwAll(repeat, "0", "0", "0", "0", "0", "0");
  equal(repeat.result.draw, true, "a tie after the last round is a draw");
  const free = game("threeOfAKind");
  equal([free.data.target, M.view(free).widgets.map((x) => x.type)], [null, ["darts"]], "free mode: no fixed target");
  throwAll(free, "7", "7", "7", "3", "3", "4");
  equal([winners(free), free.result.scores], [[0], { 0: 3, 1: 2 }], "free mode: the biggest group of one number counts");
  const helped = game("threeOfAKind", { assist: [1, -1], params: { free: true } });
  throwAll(helped, "1", "1", "1");
  equal(helped.active, 0, "assist: the helped player has one more dart");
  throwAll(helped, "1");
  equal(helped.active, 1, "(four darts)");
  throwAll(helped, "1");
  equal(helped.active, 1, "assist -1: the other player has two darts");
  throwAll(helped, "1");
  equal(helped.done, true, "(two darts)");
}

// ---- 18 Colour Battle
{
  const colours = new Set();
  for (let seed = 1; seed <= 12; seed++) colours.add(game("colourBattle", { seed }).data.colour[0]);
  equal([...colours].sort(), ["green", "red"], "the colours are assigned from the state: both outcomes occur");
  equal(game("colourBattle", { seed: 9 }).data.colour, game("colourBattle", { seed: 9 }).data.colour, "the same seed gives the same colours");
  const m = game("colourBattle");
  m.data.colour = ["red", "green"];
  const v = M.view(m);
  equal(v.widgets[0].items.filter((i) => i.state === "hot").map((i) => i.n).sort((a, b) => a - b), [...M.RED_NUMBERS, 25].sort((a, b) => a - b), "the red player sees the red numbers and the inner bull");
  equal(v.slots.map((s) => s.tag.key), ["Red", "Green"], "the colours are shown");
  throwAll(m, "20", "T20", "D1", "D1");
  equal(m.data.hits, [0, 1], "singles never count; the other colour does not count; green D1 counts for green");
  throwAll(m, "T20", "DB");
  equal([m.data.hits, m.done], [[1, 1], false], "red T20 counts for red; the inner bull is red, not green");
  throwAll(m, "D18", "B");
  equal([winners(m), m.result.note.key], [[0], "Both finished in the same round: the stronger hits decide"], "the outer bull is green; both finish in the same round: the multipliers decide");
  const first = game("colourBattle", { params: { hits: 1 } });
  first.data.colour = ["red", "green"];
  throwAll(first, "D20");
  equal([first.done, first.active], [false, 1], "equal attempts: the opponent still has a dart");
  throwAll(first, "0");
  equal(winners(first), [0], "the first to reach the hits wins");
  const fast = game("colourBattle", { params: { hits: 1 }, fair: false });
  fast.data.colour = ["red", "green"];
  throwAll(fast, "D20");
  equal(winners(fast), [0], "without equal attempts the first valid hit wins at once");
  const limit = game("colourBattle", { params: { maxThrows: 4 } });
  limit.data.colour = ["red", "green"];
  throwAll(limit, "0", "D1", "0", "0", "0", "0", "0", "0");
  equal([winners(limit), limit.result.note.key], [[1], "Out of darts: the better position decides"], "the throw limit: more hits win");
  const dead = game("colourBattle", { params: { maxThrows: 4 } });
  throwAll(dead, "0", "0", "0", "0", "0", "0", "0", "0");
  equal(dead.result.draw, true, "the throw limit without hits is a draw");
  const helped = game("colourBattle", { assist: [1, -1] });
  equal(helped.data.goal, [1, 3], "assist: one hit fewer needed");
}

// ---- 19 The Wall
{
  const m = game("theWall", { seed: 2 });
  equal([m.data.bricks, M.view(m).widgets.map((w) => w.type), M.view(m).widgets[1].walls], [[5, 5], ["target", "bricks"], [{ slot: 0, bricks: 5, max: 5 }, { slot: 1, bricks: 5, max: 5 }]], "five bricks each, target and wall are shown");
  m.data.target = 20;
  throwAll(m, "T20", "20");
  equal([m.data.bricks, m.data.dealt], [[4, 2], [3, 1]], "triple breaks 3 bricks, single 1; the hit wall is the opponent's");
  const first = m.data.target;
  let changed = false;
  for (let i = 0; i < 6 && !changed; i++) {
    throwAll(m, "0", "0");
    changed = m.data.target !== first;
  }
  check(changed, "a new target is drawn for every pair");
  const w = game("theWall", { params: { bricks: 2 } });
  w.data.target = 5;
  throwAll(w, "D5");
  equal([w.data.bricks, w.done, w.active], [[2, 0], false, 1], "a double breaks two bricks; equal attempts: the opponent answers");
  throwAll(w, "0");
  equal(winners(w), [0], "whoever breaks the whole wall first wins");
  const both = game("theWall", { params: { bricks: 2 } });
  both.data.target = 5;
  throwAll(both, "D5", "T5");
  equal([winners(both), both.result.note.key], [[1], "Both finished in the same round: the stronger hits decide"], "both walls fall in the same round: the bigger damage wins");
  const fast = game("theWall", { params: { bricks: 2 }, fair: false });
  fast.data.target = 5;
  throwAll(fast, "D5");
  equal(winners(fast), [0], "without equal attempts the first broken wall wins at once");
  const limit = game("theWall", { params: { maxThrows: 4 } });
  limit.data.target = 7;
  throwAll(limit, "0", "7");
  limit.data.target = 7;
  throwAll(limit, "0", "0");
  limit.data.target = 7;
  throwAll(limit, "0", "0", "0", "0");
  equal([winners(limit), limit.result.note.key], [[1], "Out of darts: the better position decides"], "the throw limit: the sturdier wall wins");
  const dead = game("theWall", { params: { maxThrows: 4 } });
  throwAll(dead, "0", "0", "0", "0", "0", "0", "0", "0");
  equal(dead.result.draw, true, "the throw limit with intact walls is a draw");
  const helped = game("theWall", { assist: [1, -1] });
  equal([helped.data.bricks, helped.data.max], [[6, 4], [6, 4]], "assist: one more brick (one fewer)");
}

// ---- 20 Take It or Leave It
{
  const m = game("takeItOrLeaveIt", { seed: 6 });
  m.active = 0;
  m.data.ch = { kind: "number", n: 20 };
  let v = M.view(m);
  equal([v.input.dart, ids(m), v.widgets[0].n], [false, ["pass:M:true", "accept:R:true"], 20], "the decision step: Pass on the 0 key, Accept on OK, no dart");
  equal([M.dart(m, { n: 20 }).ok, m.throws], [false, 0], "no dart before the decision");
  M.action(m, "pass");
  equal([m.active, m.data.passes, m.data.ch], [1, [1, 2], { kind: "number", n: 20 }], "pass: the same challenge goes to the opponent");
  M.action(m, "pass");
  M.action(m, "pass");
  M.action(m, "pass");
  equal([m.active, m.data.passes], [0, [0, 0]], "each player can pass twice");
  equal([ids(m), M.action(m, "pass").ok], [["pass:M:false", "accept:R:true"], false], "then Pass is disabled and refused: forced to throw");
  M.action(m, "accept");
  v = M.view(m);
  equal([v.input.dart, v.input.buttons.length, M.action(m, "accept").ok], [true, 0, false], "after Accept the dart is expected, and no decision button is offered");
  throwAll(m, "T20");
  equal([m.done, m.active, m.data.fulfilled, m.data.phase, m.data.idx], [false, 1, [1, 0], "decide", 1], "a fulfilled challenge: a new one goes to the opponent");
  m.data.ch = { kind: "double", n: 20 };
  M.action(m, "accept");
  throwAll(m, "T20");
  equal([winners(m), m.result.note.key], [[0], "{name} failed the challenge"], "a failed challenge loses");

  /** A dart that fulfils the challenge. */
  const solve = (ch) => (ch.kind === "min" ? "T20" : ch.kind === "number" ? String(ch.n) : `${ch.kind === "double" ? "D" : "T"}${ch.n || 20}`);
  const kinds = (ch, codes) => {
    const g = game("takeItOrLeaveIt");
    g.active = 0;
    g.data.ch = ch;
    M.action(g, "accept");
    return codes.map((code) => {
      const copy = JSON.parse(JSON.stringify(g));
      M.dart(copy, dartOf(code));
      return !copy.done;
    });
  };
  equal(kinds({ kind: "number", n: 5 }, ["5", "D5", "T5", "6", "0"]), [true, true, true, false, false], "number: any ring");
  equal(kinds({ kind: "double" }, ["D1", "DB", "T1", "B", "1"]), [true, true, false, false, false], "any double (inner bull included)");
  equal(kinds({ kind: "triple" }, ["T1", "D1", "DB"]), [true, false, false], "any triple");
  equal(kinds({ kind: "triple", n: 7 }, ["T7", "T8", "D7"]), [true, false, false], "triple of one number");
  equal(kinds({ kind: "min", score: 30 }, ["T10", "D15", "20", "DB", "T9"]), [true, true, false, true, false], "minimum score");

  const limit = game("takeItOrLeaveIt", { params: { maxChallenges: 3 } });
  limit.active = 0;
  for (let i = 0; i < 3; i++) {
    M.action(limit, "accept");
    throwAll(limit, solve(limit.data.ch));
  }
  equal([limit.done, limit.data.fulfilled, winners(limit)], [true, [2, 1], [0]], "after the last challenge the player with more fulfilled wins");
  const draw = game("takeItOrLeaveIt", { params: { maxChallenges: 2 } });
  draw.active = 0;
  draw.data.ch = { kind: "min", score: 1 };
  M.action(draw, "accept");
  throwAll(draw, "T20");
  draw.data.ch = { kind: "min", score: 1 };
  M.action(draw, "accept");
  throwAll(draw, "T20");
  equal([draw.result.draw, draw.data.fulfilled], [true, [1, 1]], "equal fulfilled challenges: a draw");

  const hard = game("takeItOrLeaveIt", { seed: 21 });
  hard.active = 0;
  hard.data.ch = { kind: "min", score: 1 };
  const seen = [];
  for (let i = 0; i < 6; i++) {
    M.action(hard, "accept");
    M.dart(hard, dartOf(solve(hard.data.ch)));
    if (hard.done) break;
    seen.push(hard.data.ch.kind);
  }
  check(seen.length >= 4 && ["double", "triple"].includes(seen[3]) , "the challenges escalate to doubles and triples");
  const flat = game("takeItOrLeaveIt", { seed: 21, params: { escalate: false } });
  flat.active = 0;
  const flatKinds = new Set();
  for (let i = 0; i < 6; i++) {
    flat.data.ch = { kind: "min", score: 1 };
    M.action(flat, "accept");
    M.dart(flat, dartOf(solve(flat.data.ch)));
    if (flat.done) break;
    flatKinds.add(flat.data.ch.kind);
  }
  check([...flatKinds].every((k) => ["min", "double"].includes(k)), "without escalation the level stays constant");
  const helped = game("takeItOrLeaveIt", { assist: [1, -1], params: { passes: 2 } });
  equal(helped.data.passes, [3, 1], "assist: one more pass (one fewer)");
  const none = game("takeItOrLeaveIt", { params: { passes: 0 } });
  equal(ids(none), ["pass:M:false", "accept:R:true"], "with no passes the player has to accept");
}

// ---- fuzz: random and aimed darts, invariants of the framework
{
  /** Aimed darts for the games where a random bot rarely makes progress: coloured doubles, the remembered numbers. */
  const aim = {
    colourBattle: (view, m, rand) => {
      if (rand() < 0.4) return null;
      const hot = view.widgets[0].items.filter((i) => i.state === "hot");
      const pick = hot[Math.floor(rand() * hot.length)];
      return pick.n === 25 ? { n: 25, m: m.data.colour[m.active] === "red" ? "D" : "S" } : { n: pick.n, m: rand() < 0.5 ? "D" : "T" };
    },
    memoryMaster: (view, m, rand) => (m.data.phase === "throw" && rand() < 0.5 ? { n: m.data.seq[m.data.entered.length], m: "S" } : null),
    takeItOrLeaveIt: null,
  };
  const keys = ["killerTarget", "memoryMaster", "aroundTheClock", "doubleTrouble", "tripleThreat", "threeOfAKind", "colourBattle", "theWall", "takeItOrLeaveIt"];
  const report = fuzz(M, { keys, seeds: 40, aim });
  for (const failure of report.failures.slice(0, 10)) console.error(`FUZZ FAIL: ${failure}`);
  equal(report.failures.length, 0, "fuzz: no failures");
  console.log(`fuzz: ${report.games} games, ${report.cancelled} cancelled, darts ${JSON.stringify(report.darts)}`);
  check(report.games >= keys.length * 40, "fuzz: all games were played");
  check(report.cancelled / report.games <= 0.02, `fuzz: at most 2% cancelled games (${report.cancelled} of ${report.games})`);
  for (const key of keys) check(report.darts[key].max < 200, `${key}: ends well within the hard limit (max ${report.darts[key].max} darts)`);
}

console.log(`minigames_duelsB_test: ${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
