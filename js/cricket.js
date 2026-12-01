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

// Cricket: the rules as pure functions on a plain (JSON) state, without any DOM, so they can be tested in node
// (tests/js/cricket_test.js) and the state can be saved, undone and restored like the rest of the game.
//
// The targets are 20, 19, 18, 17, 16, 15 and the bull (25). A dart is {n: 0..25, m: "S" | "D" | "T"} (0 = miss, 25 = bull, no T25).
// Every other number is a miss: the dart is used up and nothing happens.
//
// Marks: a single is 1 mark, a double 2, a triple 3 (the single bull 1, the double bull 2). Three marks close a number for a player.
//
// Points: marks beyond the third score the value of the number (25 for the bull) as long as at least one opponent has not closed it.
//   standard    the points go to the player who threw, the highest score wins
//   cutthroat   the points go to every opponent who has not closed the number, the lowest score wins
//   noscore     there are no points, the first player who closes everything wins
// A number that every player has closed is dead: it scores nothing any more.
//
// A player wins as soon as he has closed all seven numbers and (standard) has at least as many points as every opponent,
// (cutthroat) at most as many points as every opponent. Otherwise the game goes on.
(function (root) {
  "use strict";

  const MODE = { THROW: "THROW_ENTRY", COMPLETE: "LEG_COMPLETE" };
  const DARTS_PER_VISIT = 3;
  const NUMBERS = [20, 19, 18, 17, 16, 15, 25];
  const BULL = 25;
  const MARKS_TO_CLOSE = 3;
  const VARIANTS = {
    standard: { label: "Standard", short: "Standard", text: "points for yourself" },
    cutthroat: { label: "Cut-Throat", short: "Cut-Throat", text: "points for your opponents" },
    noscore: { label: "No score", short: "No score", text: "no points" },
  };
  const DEFAULT_CONFIG = { variant: "standard" };
  const MARKS_OF = { S: 1, D: 2, T: 3 };

  // A usable configuration from anything (settings of the server, an old save)
  function normalizeConfig(input) {
    const c = input && typeof input === "object" ? input : {};
    const variant = typeof c.variant === "string" && VARIANTS[c.variant.toLowerCase().replace(/[^a-z]/g, "")] ? c.variant.toLowerCase().replace(/[^a-z]/g, "") : DEFAULT_CONFIG.variant;
    return { variant };
  }

  const labelOf = (n) => (n === BULL ? "Bull" : String(n));
  const dartText = (n, m) => (n === 0 ? "0" : m === "D" ? `D${n}` : m === "T" ? `T${n}` : String(n));

  // ---------------------------------------------------------------- a leg
  function newLeg(config, playerCount, starter = 0) {
    normalizeConfig(config);
    const count = Math.max(1, playerCount);
    return {
      numbers: [...NUMBERS],
      marks: Array.from({ length: count }, () => NUMBERS.map(() => 0)), // 0-3 per player and number
      points: Array(count).fill(0),
      totalMarks: Array(count).fill(0), // every mark of every dart, including the ones beyond the third
      darts: Array(count).fill(0),
      mode: MODE.THROW,
      starter: starter % count,
      current: starter % count,
      dart: 0, // darts of the visit that are used up (0-2)
      round: 1, // everybody had his turn: +1 when the starter is on turn again
      visit: [], // the darts of the visit of the player on turn: {text, marks, points}
      lastVisit: null, // the visit of the player who threw before: {player, darts}
      winner: null,
    };
  }

  const closed = (leg, player, index) => leg.marks[player][index] >= MARKS_TO_CLOSE;
  const allClosed = (leg, player) => leg.marks[player].every((m) => m >= MARKS_TO_CLOSE);
  // nobody can score on a number that every player has closed
  const isDead = (leg, index) => leg.marks.every((row) => row[index] >= MARKS_TO_CLOSE);
  const openFor = (leg, player) => leg.numbers.filter((_, index) => !closed(leg, player, index));

  // The leader of a game with points: the highest (standard) or lowest (cut-throat) score; null without points
  function leaders(leg, config) {
    const variant = normalizeConfig(config).variant;
    if (variant === "noscore") return [];
    const best = variant === "cutthroat" ? Math.min(...leg.points) : Math.max(...leg.points);
    return leg.points.map((p, i) => (p === best ? i : -1)).filter((i) => i >= 0);
  }

  // The winner after a dart, or null. The player on turn is looked at first.
  function findWinner(leg, config) {
    const variant = normalizeConfig(config).variant;
    const count = leg.marks.length;
    const order = [leg.current, ...Array.from({ length: count }, (_, i) => i).filter((i) => i !== leg.current)];
    for (const p of order) {
      if (!allClosed(leg, p)) continue;
      const others = leg.points.filter((_, i) => i !== p);
      if (variant === "noscore" || others.length === 0) return p;
      if (variant === "standard" && leg.points[p] >= Math.max(...others)) return p;
      if (variant === "cutthroat" && leg.points[p] <= Math.min(...others)) return p;
    }
    return null;
  }

  // One dart is used up: next dart, next player after the third, or nothing when the leg is over
  function consumeDart(leg, playerCount, entry) {
    leg.darts[leg.current] += 1;
    leg.visit.push(entry);
    if (leg.mode === MODE.COMPLETE) return;
    leg.dart += 1;
    if (leg.dart >= DARTS_PER_VISIT) {
      leg.lastVisit = { player: leg.current, darts: leg.visit };
      leg.visit = [];
      leg.dart = 0;
      leg.current = (leg.current + 1) % playerCount;
      if (leg.current === leg.starter) leg.round += 1;
    }
  }

  const reject = (reason) => ({ ok: false, reason });

  // A dart from the keypad. Returns {ok: false, reason} when it is not accepted (nothing changes), otherwise what happened:
  //   type "marks" (the dart hit a target) or "none" (a miss or a number that is not a target: the dart is used up)
  //   marks    marks of the dart, applied  marks that counted towards closing, surplus  marks beyond the third,
  //   points   the points that the dart scored (for the thrower, or the total for the opponents in cut-throat),
  //   closed   the number that this dart closed for the thrower (or null), dead  the number that is now closed by everybody (or null)
  function throwDart(leg, config, playerCount, n, m) {
    const variant = normalizeConfig(config).variant;
    if (leg.mode === MODE.COMPLETE) return reject("leg-complete");
    const validNumber = Number.isInteger(n) && ((n >= 0 && n <= 20) || n === BULL);
    if (!validNumber || !MARKS_OF[m] || (n === BULL && m === "T")) return reject("invalid-dart");
    const multiplier = n === 0 ? "S" : m;
    const text = dartText(n, multiplier);
    const player = leg.current;
    const index = leg.numbers.indexOf(n);
    const result = { ok: true, type: "none", player, number: n, text, marks: 0, applied: 0, surplus: 0, points: 0, closed: null, dead: null, complete: null, winner: null };

    if (index >= 0) {
      const hit = MARKS_OF[multiplier];
      const applied = Math.min(hit, MARKS_TO_CLOSE - leg.marks[player][index]);
      const surplus = hit - applied;
      leg.marks[player][index] += applied;
      leg.totalMarks[player] += hit;
      result.type = "marks";
      result.marks = hit;
      result.applied = applied;
      result.surplus = surplus;
      if (applied > 0 && leg.marks[player][index] >= MARKS_TO_CLOSE) result.closed = n;

      if (surplus > 0 && variant !== "noscore") {
        const opponents = leg.marks.map((_, i) => i).filter((i) => i !== player && !closed(leg, i, index));
        if (opponents.length) {
          const value = surplus * n;
          if (variant === "standard") {
            leg.points[player] += value;
            result.points = value;
          } else {
            opponents.forEach((i) => (leg.points[i] += value));
            result.points = value * opponents.length;
          }
        }
      }
      if (isDead(leg, index) && applied > 0) result.dead = n;
    }

    const winner = findWinner(leg, config);
    if (winner !== null) {
      leg.winner = winner;
      leg.mode = MODE.COMPLETE;
      result.winner = winner;
      result.complete = "win";
    }
    consumeDart(leg, playerCount, { text, marks: result.marks, points: result.points, closed: result.closed });
    return result;
  }

  // ---------------------------------------------------------------- match
  // Legs (or sets) that have to be won: "First to N" = N, "Best of N" = more than half of N
  const winsNeeded = (format, count) => (format === "Best of" ? Math.ceil(Number(count) / 2) : Number(count));
  const nextStarter = (starter, playerCount) => (starter + 1) % playerCount;

  // Marks per round: every mark of the darts divided by the rounds (3 darts); null before the first dart
  function marksPerRound(totalMarks, darts) {
    return darts > 0 ? (totalMarks / darts) * DARTS_PER_VISIT : null;
  }

  // The symbol of the marks of a number for the board: "", "/", "X" (two), "O" (closed)
  const markSymbol = (marks) => (marks >= 3 ? "closed" : marks === 2 ? "two" : marks === 1 ? "one" : "none");

  const api = {
    MODE,
    DARTS_PER_VISIT,
    NUMBERS,
    BULL,
    MARKS_TO_CLOSE,
    VARIANTS,
    DEFAULT_CONFIG,
    normalizeConfig,
    labelOf,
    dartText,
    newLeg,
    throwDart,
    findWinner,
    leaders,
    isDead,
    openFor,
    allClosed,
    winsNeeded,
    nextStarter,
    marksPerRound,
    markSymbol,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Cricket = api;
})(typeof window !== "undefined" ? window : globalThis);
