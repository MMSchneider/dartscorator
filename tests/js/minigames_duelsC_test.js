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

// Run with: node tests/js/minigames_duelsC_test.js
// Rules tests and fuzzing of the minigames of js/minigames/duelsC.js: 02 Sniper, 21 Blind Target, 22 Beat My Score, 23 Treasure Hunt,
// 24 Checkout Duel, 25 Bullseye Poker, 26 Battle Royale, 27 Gold Rush, 28 Trap Door.
const M = require("../../js/minigames/core.js");
const C = require("../../js/minigames/duelsC.js");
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

/** A running game: opts {n, seed, params, assist}. */
function mk(key, opts = {}) {
  const n = opts.n || 2;
  const players = Array.from({ length: n }, (_, i) => i + 10);
  const m = M.create(key, { players, names: players.map((_, i) => `P${i + 1}`), seed: opts.seed === undefined ? 3 : opts.seed, params: opts.params, assist: opts.assist });
  M.ready(m);
  return m;
}
const D = (n, mult = "S", dist) => (dist === undefined ? { n, m: mult } : { n, m: mult, dist });
const MISS = { n: 0 };
/** Throw the darts one after the other. */
const throws = (m, list) => list.forEach((d) => M.dart(m, d));
const winners = (m) => m.result && m.result.winners;
/** A number that is not the given ones. */
const otherThan = (...ns) => [20, 19, 18, 17, 16, 15].find((n) => !ns.includes(n));
/** The view must not change the state. */
function viewIsPure(m, label) {
  const before = JSON.stringify(m);
  M.view(m);
  equal(JSON.stringify(m), before, `${label}: view does not mutate`);
}
/** Any number widget item of a view. */
const items = (m) => (M.view(m).widgets.find((w) => w.type === "numbers") || { items: [] }).items;

// ---- registration
{
  const keys = ["sniper", "blindTarget", "beatMyScore", "treasureHunt", "checkoutDuel", "bullseyePoker", "battleRoyale", "goldRush", "trapDoor"];
  const ids = [2, 21, 22, 23, 24, 25, 26, 27, 28];
  equal(keys.map((k) => M.get(k).id), ids, "ids and keys");
  equal(keys.map((k) => M.get(k).category), ["duel", "duel", "duel", "duel", "duel", "duel", "multi", "multi", "multi"], "categories");
  check(keys.every((k) => { const def = M.get(k); return def.rules.length >= 2 && def.rules.length <= 4 && def.summary && Object.keys(def.params).length && def.sounds.length && def.art === k; }), "every game has summary, 2-4 rules, params, sounds, art");
  check(keys.slice(0, 6).every((k) => M.get(k).minPlayers === 2 && M.get(k).maxPlayers === 2) && keys.slice(6).every((k) => M.get(k).minPlayers === 2 && M.get(k).maxPlayers === 8), "player counts");
  equal(M.get("sniper").input.camera, true, "sniper accepts the camera");
}

// ---- 02 Sniper
{
  let m = mk("sniper");
  throws(m, [D(25, "D"), D(25)]);
  equal([winners(m), m.result.extra.precise], [[0], false], "sniper: inner bull beats outer bull");
  m = mk("sniper");
  throws(m, [MISS, D(25)]);
  equal(winners(m), [1], "sniper: outer bull beats a miss");
  m = mk("sniper");
  throws(m, [D(20), D(5, "T")]);
  equal([m.done, m.data.round, m.active], [false, 2, 0], "sniper: both off the bull is a tie, thrown again");
  throws(m, [D(25), D(25, "D")]);
  equal(winners(m), [1], "sniper: the repeat decides");
  m = mk("sniper", { params: { maxRounds: 1 } });
  throws(m, [MISS, D(3)]);
  equal([m.result.draw, m.result.cancelled], [true, false], "sniper: a tie after the last round is a draw");
  m = mk("sniper");
  throws(m, [D(25, "S", 12.5), D(25, "S", 9.1)]);
  equal([winners(m), m.result.extra.precise], [[1], true], "sniper: real distances decide when both darts have one");
  m = mk("sniper");
  throws(m, [D(25, "S", 5), D(25, "S")]);
  equal(m.done, false, "sniper: a distance on one dart only is not compared (segments tie)");
  m = mk("sniper");
  throws(m, [MISS, D(20, "S", 50)]);
  equal(winners(m), [1], "sniper: a dart with distance beats a miss");
  check(C.sniperCompare({ n: 25, m: "D", dist: 3 }, { n: 25, m: "D", dist: 3 }) === 0, "sniper: equal distances tie");
  viewIsPure(m, "sniper");
}

// ---- 21 Blind Target
{
  const target = (m) => M.randomNumber({ rng: m.rng });
  let m = mk("blindTarget", { seed: 5 });
  const t = target(m);
  throws(m, [D(M.boardStep(t, 3)), D(M.boardStep(t, -1))]);
  equal([m.result.winners, m.result.extra.target, m.result.extra.distances], [[1], t, [3, 1]], "blind: the closest dart in board order wins");
  m = mk("blindTarget", { seed: 5 });
  equal(m.data.target, null, "blind: no target exists before the throws");
  M.dart(m, D(7));
  check(items(m).every((i) => i.state !== "found"), "blind: the view shows no target before the reveal");
  M.dart(m, D(7));
  equal([m.done, m.data.round], [false, 2], "blind: the same number twice is a tie");
  m = mk("blindTarget", { seed: 5 });
  throws(m, [D(25), MISS]);
  equal(winners(m), [0], "blind: the bull is closer than a miss");
  m = mk("blindTarget", { seed: 5, params: { maxRounds: 2 } });
  throws(m, [MISS, MISS]);
  equal([m.done, m.data.round, m.data.target, m.data.prev.target === t], [false, 2, null, true], "blind: a tie is replayed with a hidden target");
  throws(m, [MISS, MISS]);
  equal([m.result.draw, m.result.extra.target !== undefined], [true, true], "blind: a tie after the last round is a draw");
  m = mk("blindTarget", { seed: 5, assist: [0, 1] });
  throws(m, [D(M.boardStep(t, 2)), D(M.boardStep(t, -2))]);
  equal(winners(m), [1], "blind: assist +1 counts one step closer");
  m = mk("blindTarget", { seed: 5, params: { darts: 2 } });
  throws(m, [D(M.boardStep(t, 5)), D(t), D(M.boardStep(t, 2)), D(M.boardStep(t, 3))]);
  equal([winners(m), m.result.extra.distances], [[0], [0, 2]], "blind: with two darts the better one counts");
  viewIsPure(m, "blind");
}

// ---- 22 Beat My Score
{
  let m = mk("beatMyScore", { seed: 2 });
  const first = m.active;
  throws(m, [D(10), D(20)]);
  equal([m.data.bar, m.active], [20, first], "beat: the first dart sets the bar, the next must beat it");
  M.dart(m, D(20));
  equal(winners(m), [1 - first], "beat: an equal score fails");
  m = mk("beatMyScore", { seed: 2 });
  throws(m, [D(0), MISS]);
  equal(winners(m), [m.data.start], "beat: a miss never beats the bar (here the starter set it with a miss)");
  m = mk("beatMyScore", { seed: 2 });
  throws(m, [D(1), D(20, "T")]);
  equal([winners(m), m.result.scores !== null], [[1 - m.data.start], true], "beat: 60 wins at once");
  m = mk("beatMyScore", { seed: 2 });
  M.dart(m, D(20, "T"));
  equal(winners(m), [m.data.start], "beat: 60 as the very first dart wins");
  m = mk("beatMyScore", { seed: 2, params: { winScore: 40 } });
  throws(m, [D(1), D(20, "D")]);
  equal(winners(m), [1 - m.data.start], "beat: the winning score is a parameter");
  m = mk("beatMyScore", { seed: 2, params: { maxThrows: 2 } });
  const starter = m.data.start;
  throws(m, [D(1), D(2), D(3), D(4)]);
  equal([winners(m), m.result.scores[starter], m.result.scores[1 - starter]], [[1 - starter], 4, 6], "beat: out of darts, the higher total wins");
  m = mk("beatMyScore", { seed: 2, params: { maxThrows: 1 } });
  m.assist = m.data.start === 0 ? [0, 1] : [1, 0];
  throws(m, [D(6), D(6)]);
  equal([m.result.draw, m.result.scores[0]], [true, 6], "beat: assist +1 lets an equal score pass; equal totals are a draw");
  m = mk("beatMyScore", { seed: 2 });
  m.assist = m.data.start === 0 ? [0, 1] : [1, 0];
  throws(m, [D(20), D(16)]);
  equal([m.done, m.data.bar], [false, 16], "beat: assist +1 gives 5 points (16 + 5 > 20)");
  throws(m, [D(15)]);
  equal(winners(m), [1 - m.data.start], "beat: the player without assist fails with 15 against the bar 16");
  viewIsPure(m, "beat");
  equal(M.view(mk("beatMyScore")).widgets[0].type, "meter", "beat: the bar is a meter");
}

// ---- 23 Treasure Hunt
{
  const hunt = (opts) => {
    const m = mk("treasureHunt", { seed: 4, ...opts });
    m.data.treasures = [20];
    return m;
  };
  let m = hunt();
  const a = m.active;
  const x = 7;
  M.dart(m, D(x));
  equal([m.data.searched, m.active], [[{ n: x, slot: a }], 1 - a], "hunt: the number is searched and marked");
  const marked = items(m).find((i) => i.n === x);
  equal([marked.state, marked.owner, items(m).filter((i) => i.state === "treasure").length], ["done", a, 0], "hunt: searched numbers are revealed, treasures stay hidden");
  throws(m, [D(x, "T"), MISS]);
  equal([m.data.searched.length, m.done], [1, false], "hunt: a repeated number and a miss search nothing");
  M.dart(m, D(25));
  equal(m.data.searched.length, 1, "hunt: the bull is no number");
  M.dart(m, D(20, "D"));
  const hitter = m.result.winners[0];
  equal([m.result.extra.treasure, items(m).find((i) => i.n === 20).state], [20, "treasure"], "hunt: a treasure wins and is shown afterwards");
  equal(m.data.thrown[hitter] > 0, true, "hunt: the winner threw");
  m = hunt({ params: { maxThrows: 1 } });
  const starter = m.active;
  throws(m, [D(1), D(18)]);
  equal(winners(m), [starter], "hunt: out of darts, the closer search (on the board ring) wins");
  m = hunt({ params: { maxThrows: 1 } });
  throws(m, [D(1), D(5)]);
  equal(m.result.draw, true, "hunt: equally close is a draw");
  m = hunt({ params: { maxThrows: 1 } });
  throws(m, [MISS, MISS]);
  equal(m.result.draw, true, "hunt: nothing searched is a draw");
  m = hunt();
  m.assist = m.active === 0 ? [1, 0] : [0, 1];
  const winner = m.active;
  M.dart(m, D(1));
  equal(winners(m), [winner], "hunt: assist +1 finds a treasure next to the hit number");
  m = hunt();
  M.dart(m, D(1));
  equal(m.done, false, "hunt: without assist a neighbour is only a search");
  const real = mk("treasureHunt", { seed: 9 });
  equal([real.data.treasures.length, new Set(real.data.treasures).size, real.data.treasures.every((n) => n >= 1 && n <= 20)], [3, 3, true], "hunt: three different hidden numbers");
  check(items(real).length === 20 && items(real).every((i) => i.state === "hidden"), "hunt: the view hides every treasure");
  viewIsPure(m, "hunt");
}

// ---- 24 Checkout Duel
{
  const duel = (opts = {}) => mk("checkoutDuel", { ...opts, params: { minCheckout: 40, maxCheckout: 40, ...(opts.params || {}) } });
  const real = mk("checkoutDuel", { seed: 6 });
  check(real.data.start >= 21 && real.data.start <= 60 && M.canCheckout(real.data.start, 3) && real.data.left[0] === real.data.left[1], "checkout: one achievable checkout 21-60 for both");
  let m = duel();
  equal(m.data.start, 40, "checkout: the range is a parameter");
  m.fair = false;
  M.dart(m, D(20, "D"));
  equal([winners(m), m.result.extra.checkout], [[0], 40], "checkout: a double-out wins at once (fast mode)");
  m = duel();
  M.dart(m, D(20, "D"));
  equal([m.done, m.active], [false, 1], "checkout: fair mode: the other player still gets his visit");
  throws(m, [MISS, MISS, MISS]);
  equal(winners(m), [0], "checkout: fair mode: the finisher wins after the round");
  m = duel();
  throws(m, [D(20), D(10, "D")]);
  equal([m.done, m.active, m.data.finished[0]], [false, 1, 2], "checkout: 20 then double 10 checks out 40 with two darts");
  M.dart(m, D(20, "D"));
  equal([winners(m), m.result.extra.darts], [[1], [2, 1]], "checkout: fair mode: both finish, fewer darts win");
  m = duel();
  throws(m, [D(20, "D"), D(20, "D")]);
  equal([m.result.draw, m.result.extra.darts], [true, [1, 1]], "checkout: fair mode: the same number of darts is a draw");
  m = duel();
  throws(m, [D(20), D(20)]);
  equal([m.data.left[0], m.active, m.data.finished[0]], [40, 1, null], "checkout: no double on 0 is a bust: the score resets and the visit ends");
  m = duel();
  throws(m, [D(13, "T")]);
  equal([m.data.left[0], m.active], [40, 1], "checkout: 1 left is a bust");
  m = duel();
  throws(m, [D(20, "T")]);
  equal([m.data.left[0], m.active], [40, 1], "checkout: below zero is a bust");
  m = duel();
  throws(m, [D(10), MISS, MISS]);
  equal([m.data.left[0], m.active], [30, 1], "checkout: three darts per visit, the score stays after a normal visit");
  throws(m, [MISS, MISS, MISS]);
  equal([m.data.round, m.data.left[0], m.data.visitStart, m.active], [2, 30, 30, 0], "checkout: next round, the visit starts from the remaining score");
  throws(m, [D(10, "T")]);
  equal([m.done, m.data.left[0], m.active], [false, 30, 1], "checkout: a bust in a later visit resets to the start of that visit");
  m = duel({ params: { maxVisits: 1 } });
  throws(m, [D(20), MISS, MISS, MISS, MISS, MISS]);
  equal([winners(m), m.result.scores], [[0], { 0: 20, 1: 40 }], "checkout: out of visits, the lower remaining score wins");
  m = duel({ params: { maxVisits: 1 } });
  throws(m, [MISS, MISS, MISS, MISS, MISS, MISS]);
  equal(m.result.draw, true, "checkout: equal remaining scores are a draw");
  m = duel({ assist: [1, -1] });
  throws(m, [MISS, MISS, MISS]);
  equal(m.active, 0, "checkout: assist +1 gives a fourth dart");
  M.dart(m, MISS);
  equal(m.active, 1, "checkout: after four darts the visit ends");
  throws(m, [MISS, MISS]);
  equal(m.active, 0, "checkout: assist -1 gives two darts");
  viewIsPure(m, "checkout");
  equal(M.view(m).widgets.filter((w) => w.type === "meter").length, 2, "checkout: a meter per player");
}

// ---- 25 Bullseye Poker
{
  const hand = (...ds) => C.evaluateHand(ds);
  equal(hand(D(20, "T"), D(20), D(20, "D")).rank, 4, "poker: three of a kind (any ring)");
  equal(hand(D(7), D(5), D(6, "T")).rank, 3, "poker: three consecutive numbers in any order");
  equal(hand(D(19), D(20), D(25)).rank, 1, "poker: the bull is no part of a straight");
  equal(hand(D(25), D(25, "D"), D(3)).rank, 2, "poker: a pair of bulls");
  equal(hand(MISS, MISS, D(3)).rank, 1, "poker: two misses are no pair");
  equal(hand(D(10), D(10, "T"), D(3)).keys, [10, 3], "poker: pair keys are the number and the third dart");
  check(C.compareHands(hand(D(1), D(1), D(1)), hand(D(5), D(6), D(7))) > 0, "poker: three of a kind beats a straight");
  check(C.compareHands(hand(D(5), D(6), D(7)), hand(D(20), D(20), D(19))) > 0, "poker: a straight beats a pair");
  check(C.compareHands(hand(D(2), D(2), D(1)), hand(D(20, "T"), D(19, "T"), D(17, "T"))) > 0, "poker: a pair beats a high total");
  check(C.compareHands(hand(D(3), D(3), D(20)), hand(D(3), D(3), D(1))) > 0, "poker: equal pairs: the third dart decides");
  check(C.compareHands(hand(D(4), D(4), D(1)), hand(D(3, "T"), D(3), D(20))) > 0, "poker: the higher pair number decides before the third dart");
  check(C.compareHands(hand(D(20, "T"), MISS, MISS), hand(D(20), D(7, "T"), D(19))) > 0, "poker: equal totals: the highest single dart decides");
  equal(C.compareHands(hand(D(20), D(1), D(5)), hand(D(5), D(20), D(1))), 0, "poker: really equal hands tie");

  let m = mk("bullseyePoker");
  throws(m, [D(20), D(20), D(20), D(1), D(2), D(3)]);
  equal([winners(m), m.result.extra.hands.map((h) => h.rank)], [[0], [4, 3]], "poker: three of a kind beats a straight in a game");
  m = mk("bullseyePoker");
  throws(m, [D(1), D(2), D(3)]);
  equal([m.active, M.view(m).slots[0].text.key], [1, "Straight"], "poker: the second player throws after the first hand");
  throws(m, [D(20), D(20), D(1)]);
  equal([winners(m), M.view(m).slots[1].text.key], [[0], "Pair"], "poker: a straight beats a pair");
  m = mk("bullseyePoker", { params: { maxRounds: 2 } });
  throws(m, [D(20), D(1), D(5), D(5), D(20), D(1)]);
  equal([m.done, m.data.round, m.active], [false, 2, 0], "poker: equal hands are thrown again");
  throws(m, [MISS, MISS, MISS, MISS, MISS, MISS]);
  equal([m.result.draw, m.result.cancelled], [true, false], "poker: equal hands after the last round are a draw");
  viewIsPure(m, "poker");
}

// ---- 26 Battle Royale
{
  let m = mk("battleRoyale", { n: 3 });
  const t1 = m.data.target;
  throws(m, [D(t1, "D"), D(otherThan(t1)), D(t1)]);
  equal([m.data.alive, m.data.out[1], m.data.round, m.data.target !== t1, m.active], [[0, 2], true, 2, true, 0], "royale: a player who misses is out after the round, a new target follows");
  const view = M.view(m);
  equal([view.slots[1].out, view.slots[0].out, view.widgets[0].type, view.widgets[0].n], [true, false, "target", m.data.target], "royale: the view shows the eliminated player and the target");
  const t2 = m.data.target;
  throws(m, [D(t2), MISS]);
  equal([winners(m), m.result.scores], [[0], { 0: 2, 1: 0, 2: 1 }], "royale: the last player wins");
  m = mk("battleRoyale", { n: 4 });
  const t = m.data.target;
  throws(m, [MISS, D(otherThan(t)), MISS, D(0)]);
  equal([m.data.alive, m.data.round, m.data.target !== t, m.done], [[0, 1, 2, 3], 2, true, false], "royale: everybody misses: the round is replayed, nobody is out");
  const t3 = m.data.target;
  throws(m, [D(t3), D(t3, "T"), D(t3, "D"), D(t3)]);
  equal([m.data.alive.length, m.data.round], [4, 3], "royale: everybody hits: nobody is out");
  m = mk("battleRoyale", { n: 5 });
  const t4 = m.data.target;
  throws(m, [D(t4), MISS, D(t4), MISS, MISS]);
  equal(m.data.alive, [0, 2], "royale: several players can be eliminated in a round");
  m = mk("battleRoyale", { params: { maxRounds: 2 } });
  const t5 = m.data.target;
  throws(m, [D(t5, "T"), D(t5)]);
  const t6 = m.data.target;
  throws(m, [D(t6, "T"), D(t6)]);
  equal([winners(m), m.result.scores], [[0], { 0: 2, 1: 2 }], "royale: out of rounds: the higher dart total wins when the hits are level");
  m = mk("battleRoyale", { params: { maxRounds: 2 } });
  const t7 = m.data.target;
  throws(m, [D(t7), D(t7)]);
  const t8 = m.data.target;
  throws(m, [D(t8), D(t8)]);
  equal([m.result.draw, m.result.extra.tied], [true, [0, 1]], "royale: out of rounds and level in everything is a draw");
  m = mk("battleRoyale", { params: { minMultiplier: 2 } });
  const t9 = m.data.target;
  equal(M.view(m).widgets[0].m, "D", "royale: the target shows the required ring");
  throws(m, [D(t9, "S"), D(t9, "D")]);
  equal(winners(m), [1], "royale: a single does not hit when a double is required");
  m = mk("battleRoyale", { assist: [1, 0] });
  const t10 = m.data.target;
  throws(m, [D(M.boardStep(t10, 1)), D(M.boardStep(t10, 1))]);
  equal(winners(m), [0], "royale: assist +1 accepts a neighbouring number");
  m = mk("battleRoyale", { n: 4 });
  M.dart(m, D(m.data.target));
  M.get("battleRoyale").forfeit(m, 2);
  equal([m.data.alive, m.data.queue, m.active, m.done], [[0, 1, 3], [1, 3], 1, false], "royale: a leaving player is eliminated and skipped");
  M.get("battleRoyale").forfeit(m, 1);
  M.get("battleRoyale").forfeit(m, 3);
  equal([winners(m)], [[0]], "royale: the last remaining player wins");
  m = mk("battleRoyale");
  M.forfeit(m, 0);
  equal(winners(m), [1], "royale: the opponent of a leaving player of two wins");
  m = mk("battleRoyale", { n: 3 });
  throws(m, [D(m.data.target), D(m.data.target)]);
  M.get("battleRoyale").forfeit(m, 2);
  equal([m.done, m.data.round, m.data.alive], [false, 2, [0, 1]], "royale: the last thrower leaves: the round closes");
  viewIsPure(m, "royale");
}

// ---- 27 Gold Rush
{
  let m = mk("goldRush", { seed: 8 });
  const it = m.data.items;
  equal([it.length, [...it.map((x) => x.value)].sort(), new Set(it.map((x) => x.n)).size], [5, [1, 2, 3, 4, 5], 5], "gold: five treasures with the values 1-5");
  const [a, b] = it;
  throws(m, [D(a.n), D(a.n)]);
  equal([m.data.bank, m.data.items[0].by], [[a.value, 0], 0], "gold: a hit banks the value; the treasure is gone for the other player");
  const view = M.view(m);
  equal([view.slots[0].score, items(m).find((i) => i.n === a.n).state, items(m).find((i) => i.n === b.n).state], [a.value, "done", "treasure"], "gold: the view shows banked and open treasures");
  throws(m, [MISS, D(b.n, "T")]);
  equal([m.data.bank, m.data.thrown], [[a.value, b.value], [2, 2]], "gold: a second treasure, the darts are counted");
  m = mk("goldRush", { seed: 8 });
  throws(m, [MISS, MISS, MISS, MISS, MISS, MISS]);
  equal([m.result.draw, m.result.scores, m.result.extra.collected], [true, { 0: 0, 1: 0 }, { 0: 0, 1: 0 }], "gold: nobody collects anything: a draw");
  m = mk("goldRush", { seed: 8 });
  const q = m.data.items[1];
  throws(m, [MISS, D(q.n), MISS, MISS, MISS, MISS]);
  equal([winners(m), m.result.scores, m.result.extra.collected[1]], [[1], { 0: 0, 1: q.value }, q.value], "gold: the highest bank wins");
  m = mk("goldRush", { seed: 8, n: 4 });
  const order = [];
  for (let i = 0; i < 5; i++) {
    order.push(m.active);
    M.dart(m, MISS);
  }
  equal(order, [0, 1, 2, 3, 0], "gold: four players alternate single throws");
  m = mk("goldRush", { seed: 8, n: 4 });
  const [h0, h1] = m.data.items;
  throws(m, [D(h0.n), D(h1.n), ...Array(10).fill(MISS)]);
  equal([m.done, m.data.thrown], [true, [3, 3, 3, 3]], "gold: three darts each, then it is over");
  const top = h0.value > h1.value ? 0 : 1;
  equal([winners(m), m.result.extra.collected[top]], [[top], Math.max(h0.value, h1.value)], "gold: four players: the best bank wins");
  m = mk("goldRush", { seed: 8, n: 3 });
  const hv = m.data.items;
  throws(m, [D(hv[0].n), D(hv[1].n), D(hv[2].n), D(hv[3].n), D(hv[4].n)]);
  equal([m.done, m.result.draw || m.result.winners.length === 1], [true, true], "gold: all treasures gone: the game ends early");
  m = mk("goldRush", { seed: 8, params: { multiply: true } });
  M.dart(m, D(m.data.items[0].n, "T"));
  equal(m.data.bank[0], m.data.items[0].value * 3, "gold: with multiply a triple triples the treasure");
  m = mk("goldRush", { seed: 8 });
  M.dart(m, D(m.data.items[0].n, "T"));
  equal(m.data.bank[0], m.data.items[0].value, "gold: by default the ring does not matter");
  m = mk("goldRush", { seed: 8, params: { maxThrows: 1 } });
  m.data.items.forEach((x, i) => { x.value = [3, 3, 1, 1, 1][i]; });
  throws(m, [D(m.data.items[0].n), D(m.data.items[1].n)]);
  equal([m.result.draw, m.result.extra.tied], [true, [0, 1]], "gold: equal top banks are a draw (the tied slots are in extra)");
  m = mk("goldRush", { seed: 8 });
  m.assist = [1, 0];
  const neighbourOf = (n) => M.boardStep(n, 1);
  const isItem = (n) => m.data.items.some((y) => y.n === n);
  const free = m.data.items.find((x) => !isItem(neighbourOf(x.n)) && !isItem(M.boardStep(x.n, 2)));
  M.dart(m, D(neighbourOf(free.n)));
  equal(m.data.bank[0], free.value, "gold: assist +1 collects a neighbouring treasure");
  m = mk("goldRush", { seed: 8, n: 3 });
  M.get("goldRush").forfeit(m, 0);
  equal([m.data.out[0], m.active, m.done], [true, 1, false], "gold: a leaving player is eliminated, the next one throws");
  M.dart(m, D(m.data.items[0].n));
  M.get("goldRush").forfeit(m, 1);
  equal([winners(m), m.result.draw], [[2], false], "gold: the last remaining player wins");
  m = mk("goldRush", { seed: 8 });
  M.forfeit(m, 1);
  equal(winners(m), [0], "gold: the opponent of a leaving player of two wins");
  viewIsPure(m, "gold");
}

// ---- 28 Trap Door
{
  const door = (opts = {}) => {
    const m = mk("trapDoor", { seed: 12, ...opts });
    m.data.traps = [7];
    return m;
  };
  let m = door({ n: 3 });
  check(!JSON.stringify(M.view(m)).includes('"trap"'), "trap: no trap in the view while playing");
  equal([m.data.traps.length, m.data.cand.length], [1, 20], "trap: one trap, every number is a candidate at the start");
  throws(m, [D(1), D(7), D(20)]);
  equal([m.data.alive, m.data.out[1], m.data.traps.length, m.data.cand.length, m.active, m.data.round], [[0, 2], true, 1, 20, 0, 2], "trap: the player who hit the trap is out after the round, new trap, candidates reset");
  m.data.traps = [7];
  throws(m, [D(7), D(20)]);
  equal([winners(m), m.result.extra.traps.length], [[2], 1], "trap: the last survivor wins");
  equal(items(m).filter((i) => i.state === "trap").length, 1, "trap: the trap is shown after the end");
  m = door({ n: 3 });
  throws(m, [D(7), D(7), D(7, "T")]);
  equal([m.data.alive, m.data.round], [[0, 1, 2], 2], "trap: everybody hits: nobody is eliminated, the round is void");
  m = door({ n: 3, params: { maxTraps: 1 } });
  throws(m, [D(1), D(25), MISS]);
  equal([m.data.alive.length, m.data.round, m.data.traps, m.data.cand.length < 20, m.data.cand.includes(7)], [3, 2, [7], true, true], "trap: the bull and a miss are safe; a safe round rules out numbers but never the trap");
  const ruled = items(m).filter((i) => i.state === "done").length;
  check(ruled > 0 && ruled === 20 - m.data.cand.length, "trap: ruled-out numbers are shown as safe");
  m = door({ n: 3 });
  m.data.traps = [7];
  throws(m, [D(1), D(2), D(3)]);
  equal([m.data.traps.length, m.data.traps.includes(7), m.data.traps.every((x) => m.data.cand.includes(x))], [2, true, true], "trap: a safe round adds another trap among the candidates");
  let rounds = 0;
  m = door({ params: { maxTraps: 1, maxRounds: 3 } });
  for (; rounds < 3; rounds++) {
    m.data.traps = [7];
    throws(m, [D(20), D(1)]);
  }
  equal([winners(m), m.result.scores, m.result.draw], [[0], { 0: 60, 1: 3 }, false], "trap: out of rounds: the higher safe total wins");
  m = door({ params: { maxTraps: 1, maxRounds: 2 } });
  for (let i = 0; i < 2; i++) {
    m.data.traps = [7];
    throws(m, [D(5), D(5)]);
  }
  equal([m.result.draw, m.result.extra.tied], [true, [0, 1]], "trap: out of rounds and level is a draw");
  m = door({ n: 5 });
  m.data.traps = [7];
  throws(m, [D(7), D(7), D(1), D(7), D(1)]);
  equal([m.data.alive, m.done], [[2, 4], false], "trap: several players can fall in one round");
  m = door({ n: 4 });
  M.get("trapDoor").forfeit(m, 0);
  equal([m.data.alive, m.active, m.data.out[0]], [[1, 2, 3], 1, true], "trap: a leaving player is eliminated (even the active one)");
  m.data.traps = [7];
  throws(m, [D(1), D(1)]);
  equal(m.active, 3, "trap: the next player throws");
  M.get("trapDoor").forfeit(m, 3);
  equal([m.done, m.data.alive.length, m.data.round], [false, 2, 2], "trap: the last thrower leaves: the round closes");
  m = door();
  M.forfeit(m, 1);
  equal(winners(m), [0], "trap: the opponent of a leaving player of two wins");
  m = mk("trapDoor", { params: { traps: 3, maxTraps: 2 } });
  equal([m.data.traps.length, new Set(m.data.traps).size], [3, 3], "trap: several traps at the start");
  m = door({ params: { maxTraps: 2, maxRounds: 10 } });
  for (let i = 0; i < 4; i++) throws(m, [D(25), D(25)]);
  equal([m.done, m.data.traps.length], [false, 2], "trap: the number of traps is capped (maxTraps)");
  viewIsPure(m, "trap");
}

// ---- state is JSON, every game is deterministic
for (const key of ["sniper", "blindTarget", "beatMyScore", "treasureHunt", "checkoutDuel", "bullseyePoker", "battleRoyale", "goldRush", "trapDoor"]) {
  const a = mk(key, { seed: 31, n: key === "trapDoor" ? 3 : 2 });
  const b = mk(key, { seed: 31, n: key === "trapDoor" ? 3 : 2 });
  equal(JSON.stringify(a), JSON.stringify(b), `${key}: the same seed gives the same game`);
  equal(JSON.parse(JSON.stringify(a)), a, `${key}: the state is plain JSON`);
}

// ---- fuzzing with aimed bots for the games where a random bot hardly ever finishes
{
  /** Aim at the open treasures (Gold Rush). */
  const aimTreasure = (view, m, rand) => {
    const open = (view.widgets.find((w) => w.type === "numbers") || { items: [] }).items.filter((i) => i.state === "treasure");
    return open.length && rand() < 0.6 ? { n: open[Math.floor(rand() * open.length)].n, m: "S" } : null;
  };
  /** Aim at the ruled-out (safe) numbers (Trap Door). */
  const aimSafe = (view, m, rand) => {
    const safe = (view.widgets.find((w) => w.type === "numbers") || { items: [] }).items.filter((i) => i.state === "done");
    return safe.length && rand() < 0.7 ? { n: safe[Math.floor(rand() * safe.length)].n, m: "S" } : null;
  };
  /** A reasonable checkout player: doubles when the score is even and at most 40, else single 20 / 1. */
  const aimCheckout = (view, m, rand) => {
    const left = m.data.left[m.active];
    if (rand() > 0.7) return null;
    if (left === 50) return { n: 25, m: "D" };
    if (left <= 40 && left % 2 === 0) return { n: left / 2, m: "D" };
    if (left <= 40) return { n: 1, m: "S" };
    return { n: 20, m: "S" };
  };
  /** Search a number that has not been searched yet (Treasure Hunt). */
  const aimSearch = (view, m, rand) => {
    const open = (view.widgets.find((w) => w.type === "numbers") || { items: [] }).items.filter((i) => i.state === "hidden");
    return open.length ? { n: open[Math.floor(rand() * open.length)].n, m: "S" } : null;
  };
  const report = fuzz(M, {
    keys: ["sniper", "blindTarget", "beatMyScore", "treasureHunt", "checkoutDuel", "bullseyePoker", "battleRoyale", "goldRush", "trapDoor"],
    seeds: 40,
    aim: { goldRush: aimTreasure, trapDoor: aimSafe, checkoutDuel: aimCheckout, treasureHunt: aimSearch },
  });
  report.failures.slice(0, 20).forEach((message) => console.error(`FAIL: ${message}`));
  equal(report.failures.length, 0, "fuzz: every game keeps the invariants");
  check(report.games >= 9 * 40, `fuzz played games (${report.games})`);
  check(report.cancelled <= report.games * 0.02, `fuzz: few games are cancelled (${report.cancelled} of ${report.games})`);
  equal(Object.keys(report.darts).length, 9, "fuzz covered every game");
}

console.log(`minigames duelsC: ${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
