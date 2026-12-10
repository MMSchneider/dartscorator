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
// The targets are six numbers and the bull (25), by default 20, 19, 18, 17, 16, 15 and the bull (see "Numbers" below).
// A dart is {n: 0..25, m: "S" | "D" | "T"} (0 = miss, 25 = bull, no T25).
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
// Numbers (config.numbers): "classic" = 20-15 and the bull, "custom" = the six numbers of config.customNumbers and the bull,
// "random" = six random numbers for every leg and the bull. The bull is always the last target.
// Bull last (config.bullLast, optional): marks on the bull do not count for a player until he has closed all the other numbers
// (the dart is used up, result.blocked is set).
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
  const NUMBER_MODES = ["classic", "custom", "random"];
  const CLASSIC_NUMBERS = NUMBERS.filter((n) => n !== BULL);
  const NUMBERS_PER_LEG = CLASSIC_NUMBERS.length; // the numbers besides the bull
  const DEFAULT_CONFIG = { variant: "standard", numbers: "classic", customNumbers: [...CLASSIC_NUMBERS], bullLast: false };
  const MARKS_OF = { S: 1, D: 2, T: 3 };

  // Six different numbers 1-20, highest first, from a list of anything; null when the list is not usable
  function cleanNumbers(input) {
    if (!Array.isArray(input)) return null;
    const numbers = [...new Set(input.map(Number))];
    if (numbers.length !== NUMBERS_PER_LEG || !numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= 20)) return null;
    return numbers.sort((a, b) => b - a);
  }

  const asFlag = (value) => value === true || value === 1 || value === "1" || value === "true";

  // A usable configuration from anything (settings of the server, an old save): {variant, numbers, customNumbers, bullLast}
  function normalizeConfig(input) {
    const c = input && typeof input === "object" ? input : {};
    const variant = typeof c.variant === "string" && VARIANTS[c.variant.toLowerCase().replace(/[^a-z]/g, "")] ? c.variant.toLowerCase().replace(/[^a-z]/g, "") : DEFAULT_CONFIG.variant;
    const mode = typeof c.numbers === "string" ? c.numbers.toLowerCase() : "";
    const customNumbers = cleanNumbers(c.customNumbers);
    // a custom game without a usable selection is a classic one
    const numbers = mode === "custom" && !customNumbers ? "classic" : NUMBER_MODES.includes(mode) ? mode : DEFAULT_CONFIG.numbers;
    return { variant, numbers, customNumbers: customNumbers || [...CLASSIC_NUMBERS], bullLast: asFlag(c.bullLast) };
  }

  const labelOf = (n) => (n === BULL ? "Bull" : String(n));
  const dartText = (n, m) => (n === 0 ? "0" : m === "D" ? `D${n}` : m === "T" ? `T${n}` : String(n));

  // Six different random numbers 1-20, highest first. rng() returns [0, 1) like Math.random.
  function randomNumbers(rng = Math.random) {
    const pool = Array.from({ length: 20 }, (_, i) => i + 1);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, NUMBERS_PER_LEG).sort((a, b) => b - a);
  }

  // The targets of a leg of the configuration, the bull last
  function legNumbers(config, rng = Math.random) {
    const c = normalizeConfig(config);
    if (c.numbers === "custom") return [...c.customNumbers, BULL];
    if (c.numbers === "random") return [...randomNumbers(rng), BULL];
    return [...NUMBERS];
  }

  // ---------------------------------------------------------------- a leg
  // rng is only used for random numbers (tests pass a seeded one)
  function newLeg(config, playerCount, starter = 0, rng = Math.random) {
    const count = Math.max(1, playerCount);
    return {
      numbers: legNumbers(config, rng),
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
  // "bull last": the bull does not count for a player while one of the other numbers is open for him
  const bullLocked = (leg, config, player) =>
    normalizeConfig(config).bullLast && leg.numbers.some((n, index) => n !== BULL && !closed(leg, player, index));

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
  //   closed   the number that this dart closed for the thrower (or null), dead  the number that is now closed by everybody (or null),
  //   blocked  true when the dart hit the bull before the other numbers were closed ("bull last"): it is used up without marks
  function throwDart(leg, config, playerCount, n, m) {
    const variant = normalizeConfig(config).variant;
    if (leg.mode === MODE.COMPLETE) return reject("leg-complete");
    const validNumber = Number.isInteger(n) && ((n >= 0 && n <= 20) || n === BULL);
    if (!validNumber || !MARKS_OF[m] || (n === BULL && m === "T")) return reject("invalid-dart");
    const multiplier = n === 0 ? "S" : m;
    const text = dartText(n, multiplier);
    const player = leg.current;
    const index = leg.numbers.indexOf(n);
    const result = { ok: true, type: "none", player, number: n, text, marks: 0, applied: 0, surplus: 0, points: 0, closed: null, dead: null, complete: null, winner: null, blocked: false };

    if (index >= 0 && n === BULL && bullLocked(leg, config, player)) {
      result.blocked = true;
    } else if (index >= 0) {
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

  // Marks per round: every mark of the darts divided by the rounds (3 darts); null before the first dart.
  // Used for the game (all legs, from the player counters) and for the leg (leg.totalMarks / leg.darts of one player).
  function marksPerRound(totalMarks, darts) {
    return darts > 0 ? (totalMarks / darts) * DARTS_PER_VISIT : null;
  }

  // The marks per round of every player in the current leg
  const legMpr = (leg) => leg.totalMarks.map((marks, player) => marksPerRound(marks, leg.darts[player]));

  // The symbol of the marks of a number for the board: "", "/", "X" (two), "O" (closed)
  const markSymbol = (marks) => (marks >= 3 ? "closed" : marks === 2 ? "two" : marks === 1 ? "one" : "none");

  const api = {
    MODE,
    DARTS_PER_VISIT,
    NUMBERS,
    CLASSIC_NUMBERS,
    NUMBERS_PER_LEG,
    NUMBER_MODES,
    BULL,
    MARKS_TO_CLOSE,
    VARIANTS,
    DEFAULT_CONFIG,
    normalizeConfig,
    randomNumbers,
    legNumbers,
    bullLocked,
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
    legMpr,
    markSymbol,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Cricket = api;
})(typeof window !== "undefined" ? window : globalThis);
