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

// Tests of js/cricket.js (the rules of Cricket). No framework, no dependencies; run with node (the dev stack has none, use docker):
//   docker run --rm -v "${PWD}:/app" -w /app node:20-alpine node tests/js/cricket_test.js
"use strict";

const assert = require("assert");
const K = require("../../js/cricket.js");

let checks = 0;
const check = (condition, message) => {
  checks++;
  assert.ok(condition, message);
};
const equal = (actual, expected, message) => {
  checks++;
  assert.deepStrictEqual(actual, expected, message);
};

const cfgOf = (variant) => K.normalizeConfig({ variant });
const game = (variant = "standard", players = 2, starter = 0) => ({ leg: K.newLeg(cfgOf(variant), players, starter), cfg: cfgOf(variant), players });
const hit = (g, n, m = "S") => K.throwDart(g.leg, g.cfg, g.players, n, m);
// index of a number on the board: 20 = 0 ... 15 = 5, bull = 6
const at = (n) => K.NUMBERS.indexOf(n);
// all of the numbers of a player closed except the listed ones
const closeAll = (leg, player, except = []) => K.NUMBERS.forEach((n, i) => (leg.marks[player][i] = except.includes(n) ? 0 : 3));

// ---- configuration
{
  equal(K.normalizeConfig(), { variant: "standard", numbers: "classic", customNumbers: [20, 19, 18, 17, 16, 15], bullLast: false }, "default: standard, classic numbers");
  equal(K.normalizeConfig({ variant: "cutthroat" }).variant, "cutthroat", "cut-throat");
  equal(K.normalizeConfig({ variant: "Cut-Throat" }).variant, "cutthroat", "label of the variant");
  equal(K.normalizeConfig({ variant: "No score" }).variant, "noscore", "no score");
  equal(K.normalizeConfig({ variant: "nonsense" }).variant, "standard", "garbage falls back to the default");
  equal(K.normalizeConfig({ variant: 5 }).variant, "standard", "not a text");
  equal(K.NUMBERS, [20, 19, 18, 17, 16, 15, 25], "the targets");
  equal(K.dartText(20, "T"), "T20", "dart text");
  equal(K.dartText(25, "D"), "D25", "double bull");
  equal(K.dartText(7, "S"), "7", "single");
  equal(K.dartText(0, "T"), "0", "miss");
}

// ---- numbers: custom and random games, the bull last, the marks per round of the leg
{
  const custom = K.normalizeConfig({ numbers: "custom", customNumbers: [3, "12", 7, 20, 1, 9] });
  equal([custom.numbers, custom.customNumbers], ["custom", [20, 12, 9, 7, 3, 1]], "custom numbers are sorted, highest first");
  equal(K.normalizeConfig({ numbers: "custom", customNumbers: [1, 2, 3] }).numbers, "classic", "a custom game without six numbers is classic");
  equal(K.normalizeConfig({ numbers: "custom", customNumbers: [1, 1, 2, 3, 4, 5] }).numbers, "classic", "duplicates do not count");
  equal(K.normalizeConfig({ numbers: "custom", customNumbers: [0, 2, 3, 4, 5, 21] }).numbers, "classic", "only 1-20");
  equal(K.normalizeConfig({ numbers: "nonsense" }).numbers, "classic", "garbage numbers mode");
  equal([K.normalizeConfig({ bullLast: true }).bullLast, K.normalizeConfig({ bullLast: "1" }).bullLast, K.normalizeConfig({ bullLast: "x" }).bullLast], [true, true, false], "bull last flag");

  const leg = K.newLeg(custom, 2);
  equal(leg.numbers, [20, 12, 9, 7, 3, 1, 25], "a custom leg plays the picked numbers, the bull last");
  equal(leg.marks[0].length, 7, "marks for every target");
  const cfg = custom;
  const r = K.throwDart(leg, cfg, 2, 12, "D");
  equal([r.type, r.marks], ["marks", 2], "a picked number counts");
  equal(K.throwDart(leg, cfg, 2, 19, "T").type, "none", "a number that is not picked is a miss");

  const seeded = (seed) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  for (let seed = 1; seed <= 25; seed++) {
    const numbers = K.newLeg(K.normalizeConfig({ numbers: "random" }), 2, 0, seeded(seed)).numbers;
    check(numbers.length === 7 && numbers[6] === 25, "random: six numbers and the bull");
    const six = numbers.slice(0, 6);
    check(new Set(six).size === 6 && six.every((n, i) => n >= 1 && n <= 20 && (i === 0 || six[i - 1] > n)), "random: different numbers 1-20, highest first");
  }
  const first = K.newLeg(K.normalizeConfig({ numbers: "random" }), 2, 0, seeded(1)).numbers;
  const second = K.newLeg(K.normalizeConfig({ numbers: "random" }), 2, 0, seeded(2)).numbers;
  check(first.join() !== second.join(), "random: the numbers depend on the draw");
}

{
  const cfg = K.normalizeConfig({ bullLast: true });
  const g = { leg: K.newLeg(cfg, 2, 0), cfg, players: 2 };
  let r = hit(g, 25, "D");
  equal([r.ok, r.blocked, r.type, r.marks, r.closed], [true, true, "none", 0, null], "bull before the others are closed: no marks");
  equal([g.leg.marks[0][at(25)], g.leg.totalMarks[0], g.leg.darts[0], g.leg.dart], [0, 0, 1, 1], "the dart is used up");
  equal(K.bullLocked(g.leg, cfg, 0), true, "locked");
  closeAll(g.leg, 0, [25]);
  equal(K.bullLocked(g.leg, cfg, 0), false, "open once the other numbers are closed");
  equal(K.bullLocked(g.leg, cfg, 1), true, "still locked for the opponent");
  r = hit(g, 25, "D");
  equal([r.blocked, r.marks, r.closed], [false, 2, null], "the bull counts after all other numbers");
  r = hit(g, 25);
  equal([r.marks, r.closed, r.complete, r.winner], [1, 25, "win", 0], "closing the bull wins");

  const open = K.normalizeConfig({});
  const h = { leg: K.newLeg(open, 2, 0), cfg: open, players: 2 };
  equal([hit(h, 25, "D").blocked, h.leg.marks[0][at(25)]], [false, 2], "without the option the bull counts from the start");
}

{
  const g = game("standard", 2);
  equal(K.legMpr(g.leg), [null, null], "no MPR before the first dart");
  hit(g, 20, "T");
  hit(g, 19, "D");
  hit(g, 0);
  equal(K.legMpr(g.leg), [5, null], "5 marks in 3 darts = 5.0 per round");
  hit(g, 20);
  equal(K.legMpr(g.leg)[1], 3, "one mark in one dart is 3.0 marks per round");
}

// ---- a new leg
{
  const { leg } = game("standard", 3, 1);
  equal([leg.current, leg.starter, leg.dart, leg.round, leg.mode, leg.winner], [1, 1, 0, 1, "THROW_ENTRY", null], "start of a leg");
  equal(leg.marks, [Array(7).fill(0), Array(7).fill(0), Array(7).fill(0)], "no marks");
  equal(leg.points, [0, 0, 0], "no points");
}

// ---- marks, closing, darts
{
  const g = game();
  let r = hit(g, 20);
  equal(r.number, 20, "target number is available for aggregate statistics");
  equal([r.ok, r.type, r.marks, r.applied, r.surplus, r.points, r.closed], [true, "marks", 1, 1, 0, 0, null], "a single is one mark");
  equal(g.leg.marks[0][at(20)], 1, "marked");
  r = hit(g, 20, "D");
  equal([r.marks, r.applied, r.closed], [2, 2, 20], "a double adds two marks and closes the number");
  equal(g.leg.marks[0][at(20)], 3, "closed");
  equal([g.leg.dart, g.leg.darts[0], g.leg.current], [2, 2, 0], "two darts used up, the same player goes on");
  // triple on a fresh number closes it at once
  r = hit(g, 19, "T");
  equal([r.marks, r.applied, r.closed, r.points], [3, 3, 19, 0], "a triple closes a number");
  equal(g.leg.current, 1, "three darts: the next player");
  equal(g.leg.lastVisit.player, 0, "the last visit is remembered");
  equal(g.leg.lastVisit.darts.map((d) => d.text), ["20", "D20", "T19"], "texts of the darts");
  equal(g.leg.visit, [], "the new visit is empty");
  equal(g.leg.darts, [3, 0], "darts per player");
  equal(g.leg.totalMarks, [6, 0], "marks per player");
}

// ---- misses and numbers that are no target
{
  const g = game();
  for (const n of [0, 1, 7, 14]) {
    const r = hit(g, n);
    equal([r.ok, r.type, r.marks], [true, "none", 0], `${n} is no target`);
  }
  equal(g.leg.marks[1].every((m) => m === 0), true, "nothing marked");
  equal([g.leg.darts[0], g.leg.current, g.leg.darts[1]], [3, 1, 1], "but the darts are used up");
  equal(hit(g, 0, "T").text, "0", "a miss is always 0");
  equal(hit(g, 14, "D").type, "none", "D14 hits nothing");
  equal(hit(g, 14, "T").text, "T14", "T14 is a dart");
  // refused darts change nothing
  const before = JSON.stringify(g.leg);
  for (const [n, m] of [[25, "T"], [21, "S"], [-1, "S"], [1.5, "S"], [20, "X"], [NaN, "S"], ["20", "S"]]) {
    check(!hit(g, n, m).ok, `${String(n)}${m} is refused`);
  }
  equal(JSON.stringify(g.leg), before, "refused darts change nothing");
}

// ---- the bull
{
  const g = game();
  let r = hit(g, 25);
  equal([r.marks, g.leg.marks[0][at(25)]], [1, 1], "single bull = 1 mark");
  r = hit(g, 25, "D");
  equal([r.marks, r.closed, g.leg.marks[0][at(25)]], [2, 25, 3], "double bull = 2 marks, the bull is closed");
  check(!hit(g, 25, "T").ok, "no triple bull");
  equal(K.labelOf(25), "Bull", "label");
  equal(K.labelOf(20), "20", "label of a number");
}

// ---- standard: points beyond the third mark
{
  const g = game();
  hit(g, 20, "T"); // closed
  let r = hit(g, 20);
  equal([r.applied, r.surplus, r.points, r.type], [0, 1, 20, "marks"], "a closed number scores while the opponent has it open");
  equal(g.leg.points, [20, 0], "points for the thrower");
  r = hit(g, 20, "T");
  equal([r.applied, r.surplus, r.points], [0, 3, 60], "T20 on a closed number: 60");
  equal(g.leg.points, [80, 0], "added up");
  // a part of the marks closes, the rest scores
  const h = game();
  hit(h, 19);
  hit(h, 19);
  r = hit(h, 19, "T");
  equal([r.applied, r.surplus, r.points, r.closed], [1, 2, 38, 19], "one mark closes, two score");
  equal(h.leg.points, [38, 0], "points of the surplus");
  // the bull scores 25 per mark
  const b = game();
  hit(b, 25, "D");
  r = hit(b, 25, "D");
  equal([r.applied, r.surplus, r.points], [1, 1, 25], "double bull: one mark closes, one scores 25");
  // numbers beyond the closing are not scored when the opponent has closed them too
  const d = game();
  d.leg.marks[1][at(18)] = 3;
  hit(d, 18, "T");
  r = hit(d, 18, "T");
  equal([r.points, d.leg.points], [0, [0, 0]], "no points when every opponent has closed the number");
  equal(r.dead, null, "no new dead number (nothing was applied)");
  // three players: it is enough that ONE opponent has it open
  const e = game("standard", 3);
  e.leg.marks[1][at(17)] = 3;
  hit(e, 17, "T");
  r = hit(e, 17);
  equal(r.points, 17, "one open opponent is enough");
  e.leg.marks[2][at(17)] = 3;
  r = hit(e, 17);
  equal(r.points, 0, "all opponents closed: dead for the thrower");
}

// ---- dead numbers
{
  const g = game();
  g.leg.marks[1][at(16)] = 3;
  const r = hit(g, 16, "T");
  equal([r.closed, r.dead], [16, 16], "the last player closes a number: it is dead");
  check(K.isDead(g.leg, at(16)), "dead");
  check(!K.isDead(g.leg, at(15)), "an open number is not dead");
  equal(K.openFor(g.leg, 0).includes(16), false, "not open for the thrower");
  equal(K.openFor(g.leg, 1).includes(16), false, "not open for the opponent");
  equal(K.openFor(g.leg, 0).length, 6, "six numbers are open");
}

// ---- cut-throat
{
  const g = game("cutthroat", 3);
  hit(g, 20, "T");
  let r = hit(g, 20);
  equal([r.points, g.leg.points], [40, [0, 20, 20]], "the points go to every opponent who has the number open (40 in total)");
  g.leg.marks[1][at(20)] = 3;
  r = hit(g, 20, "D");
  equal([r.points, g.leg.points], [40, [0, 20, 60]], "only the opponent who is still open gets them");
  g.leg.marks[2][at(20)] = 3;
  r = hit(g, 20);
  equal([r.points, g.leg.points], [0, [0, 20, 60]], "nobody open: no points");
  equal(K.leaders(g.leg, g.cfg), [0], "the lowest score leads");
  equal(K.leaders(game("standard").leg, cfgOf("standard")), [0, 1], "a tie leads together");
  equal(K.leaders(game("noscore").leg, cfgOf("noscore")), [], "no leader without points");
}

// ---- no score
{
  const g = game("noscore");
  hit(g, 20, "T");
  const r = hit(g, 20, "T");
  equal([r.surplus, r.points, g.leg.points], [3, 0, [0, 0]], "there are no points");
  equal(r.type, "marks", "but the marks count");
}

// ---- turns and rounds
{
  const g = game("standard", 3);
  const order = [];
  for (let i = 0; i < 9; i++) {
    order.push(g.leg.current);
    hit(g, 0);
  }
  equal(order, [0, 0, 0, 1, 1, 1, 2, 2, 2], "three darts each");
  equal([g.leg.current, g.leg.round], [0, 2], "round 2 begins with the starter");
  const h = game("standard", 2, 1);
  for (let i = 0; i < 3; i++) hit(h, 0);
  equal([h.leg.current, h.leg.round], [0, 1], "the round changes when the starter is on turn again");
  for (let i = 0; i < 3; i++) hit(h, 0);
  equal([h.leg.current, h.leg.round], [1, 2], "round 2");
}

// ---- winning (standard)
{
  // closed everything, more points: wins
  let g = game();
  closeAll(g.leg, 0, [15]);
  g.leg.points = [30, 0];
  let r = hit(g, 15, "T");
  equal([r.complete, r.winner, g.leg.winner, g.leg.mode], ["win", 0, 0, "LEG_COMPLETE"], "everything closed and ahead: the leg is won");
  equal([g.leg.dart, g.leg.current, g.leg.darts[0]], [0, 0, 1], "the turn is not advanced, the dart counts");
  check(!hit(g, 20).ok && hit(g, 20).reason === "leg-complete", "no dart after the end");

  // closed everything but behind: the game goes on
  g = game();
  closeAll(g.leg, 0, [15]);
  g.leg.points = [0, 40];
  r = hit(g, 15, "T");
  equal([r.complete, g.leg.winner, g.leg.mode], [null, null, "THROW_ENTRY"], "closed but behind: no win");
  // the points that are scored afterwards decide: 25 on numbers the opponent has open
  g.leg.marks[1][at(20)] = 1;
  r = hit(g, 20, "T");
  equal([r.points, g.leg.points[0]], [60, 60], "scoring on an open number");
  equal([r.complete, g.leg.winner], ["win", 0], "now ahead: the win");

  // equal points are enough
  g = game();
  closeAll(g.leg, 0, [15]);
  g.leg.points = [40, 40];
  r = hit(g, 15, "T");
  equal(r.complete, "win", "a tie of the points wins for the one who closed everything");

  // the opponent leads in points but did not close everything: nobody wins
  g = game();
  closeAll(g.leg, 0, [15]);
  g.leg.points = [0, 100];
  g.leg.marks[1][at(20)] = 1;
  r = hit(g, 15, "T");
  equal(r.complete, null, "ahead with points is not enough");
  // the opponent closed everything too and is ahead: he wins with his dart
  g = game();
  closeAll(g.leg, 0);
  closeAll(g.leg, 1, [15]);
  g.leg.points = [10, 50];
  g.leg.current = 1;
  r = hit(g, 15, "T");
  equal([r.complete, r.winner], ["win", 1], "the last closing dart of the leader wins");

  // a single player (practice): everything closed wins
  g = game("standard", 1);
  closeAll(g.leg, 0, [15]);
  r = hit(g, 15, "T");
  equal(r.complete, "win", "alone: all closed");
}

// ---- winning (cut-throat)
{
  let g = game("cutthroat");
  closeAll(g.leg, 0, [15]);
  g.leg.points = [10, 50];
  let r = hit(g, 15, "T");
  equal([r.complete, r.winner], ["win", 0], "everything closed with the lowest score wins");
  g = game("cutthroat");
  closeAll(g.leg, 0, [15]);
  g.leg.points = [60, 50];
  r = hit(g, 15, "T");
  equal(r.complete, null, "closed but a higher score: no win");
  // equal is enough here too
  g = game("cutthroat");
  closeAll(g.leg, 0, [15]);
  g.leg.points = [50, 50];
  equal(hit(g, 15, "T").complete, "win", "a tie wins");
  // a player who closed everything earlier wins when the points of the others rise above his (the thrower gives them away)
  g = game("cutthroat", 3);
  closeAll(g.leg, 1);
  g.leg.points = [50, 30, 20];
  g.leg.marks[0][at(20)] = 3;
  g.leg.marks[1][at(20)] = 3;
  g.leg.marks[2][at(20)] = 0;
  // player 0 on turn: not all closed himself, so only player 1 could win
  r = hit(g, 20);
  equal([r.points, g.leg.points], [20, [50, 30, 40]], "the points go to the open opponent");
  equal([r.complete, r.winner], ["win", 1], "the player with everything closed and the lowest score wins at once");
}

// ---- winning (no score)
{
  const g = game("noscore");
  closeAll(g.leg, 1, [15]);
  g.leg.current = 1;
  const r = hit(g, 15, "T");
  equal([r.complete, r.winner], ["win", 1], "the first to close everything wins");
}

// ---- marks per round, symbols, match helpers
{
  equal(K.marksPerRound(6, 3), 6, "6 marks in one visit");
  equal(K.marksPerRound(9, 6), 4.5, "9 marks in two visits");
  equal(K.marksPerRound(0, 0), null, "no darts yet");
  equal([0, 1, 2, 3, 4].map(K.markSymbol), ["none", "one", "two", "closed", "closed"], "symbols");
  equal(K.winsNeeded("First to", 3), 3, "first to 3");
  equal(K.winsNeeded("Best of", 5), 3, "best of 5");
  equal(K.winsNeeded("Best of", 1), 1, "best of 1");
  equal([K.nextStarter(0, 2), K.nextStarter(1, 2), K.nextStarter(2, 3)], [1, 0, 0], "the starter alternates");
}

// ---- state can be saved and restored as JSON at any time
{
  const g = game("cutthroat", 3);
  hit(g, 20, "T");
  hit(g, 19, "D");
  const restored = JSON.parse(JSON.stringify(g.leg));
  equal(restored, g.leg, "JSON round trip");
  const a = K.throwDart(restored, g.cfg, 3, 20, "S");
  const b = K.throwDart(g.leg, g.cfg, 3, 20, "S");
  equal([a, restored], [b, g.leg], "the same dart on the restored state gives the same result");
}

// ---- random games: invariants
{
  let seed = 12345;
  const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let games = 0;
  let wins = 0;
  for (let run = 0; run < 400; run++) {
    const variant = ["standard", "cutthroat", "noscore"][run % 3];
    const players = 1 + Math.floor(rng() * 4);
    const g = game(variant, players, Math.floor(rng() * players));
    games++;
    for (let i = 0; i < 600 && g.leg.mode !== "LEG_COMPLETE"; i++) {
      const lucky = rng() < 0.85;
      const n = lucky ? K.NUMBERS[Math.floor(rng() * 7)] : Math.floor(rng() * 21);
      const m = ["S", "D", "T"][Math.floor(rng() * 3)];
      const before = JSON.parse(JSON.stringify(g.leg));
      const r = K.throwDart(g.leg, g.cfg, players, n, n === 25 && m === "T" ? "S" : m);
      check(r.ok, "valid dart");
      g.leg.marks.forEach((row, p) => {
        check(row.every((x) => x >= 0 && x <= 3), "marks stay between 0 and 3");
        row.forEach((x, k) => check(x >= before.marks[p][k], "marks never go down"));
      });
      g.leg.points.forEach((x, p) => check(x >= before.points[p], "points never go down"));
      check(g.leg.points.every((x) => x >= 0), "points are not negative");
      if (variant === "noscore") check(g.leg.points.every((x) => x === 0), "no points in no score");
      if (variant === "standard") check(g.leg.points.every((x, p) => p === before.current || x === before.points[p]), "standard: only the thrower scores");
      check(g.leg.darts.reduce((a, b) => a + b, 0) === before.darts.reduce((a, b) => a + b, 0) + 1, "one dart used up");
      check(g.leg.dart >= 0 && g.leg.dart < 3 || g.leg.mode === "LEG_COMPLETE", "dart counter");
      if (r.complete) {
        wins++;
        check(K.allClosed(g.leg, g.leg.winner), "the winner closed everything");
        if (variant === "standard") check(g.leg.points[g.leg.winner] >= Math.max(...g.leg.points), "standard: the winner has the most points");
        if (variant === "cutthroat") check(g.leg.points[g.leg.winner] <= Math.min(...g.leg.points), "cut-throat: the winner has the fewest points");
      } else {
        check(g.leg.winner === null, "no winner without a win");
      }
    }
  }
  check(wins > 300, "most random games end");
  equal(games, 400, "games played");
}

console.log(`cricket: ${checks} checks, 0 failures`);
