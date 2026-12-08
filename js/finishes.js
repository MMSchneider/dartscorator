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

// Checkout helpers of the scorer: the finish proposals and the "darts at a double" of the checkout statistics.
// No dependencies: the browser gets it as window.DartFinishes, node (tests/js/finishes_test.js) with require().
//
// Rules (checkoutRule of the game): "Double" out, "Straight" out, "Bulls" out.
// Notation of a dart: 20 (single), D16, T19, 25 (outer bull), Bull (inner bull = D25).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DartFinishes = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DARTS = [];
  for (let n = 1; n <= 20; n++) DARTS.push({ label: String(n), value: n, kind: "S", number: n });
  DARTS.push({ label: "25", value: 25, kind: "S", number: 25 });
  for (let n = 1; n <= 20; n++) DARTS.push({ label: `D${n}`, value: 2 * n, kind: "D", number: n });
  DARTS.push({ label: "Bull", value: 50, kind: "D", number: 25 });
  for (let n = 1; n <= 20; n++) DARTS.push({ label: `T${n}`, value: 3 * n, kind: "T", number: n });
  const BY_LABEL = Object.fromEntries(DARTS.map((d) => [d.label, d]));

  // The usual route for double out (with at most 3 darts, the fewest darts, a good double to finish): the proposal of the scorer
  // as long as enough darts are left. Scores that have no route with 3 darts (159, 162, 163, 165, 166, 168, 169 and everything above 170) are not in it.
  const PREFERRED_DOUBLE_OUT = {
    2: "D1", 3: "1 D1", 4: "D2", 5: "1 D2", 6: "D3",
    7: "3 D2", 8: "D4", 9: "1 D4", 10: "D5", 11: "3 D4",
    12: "D6", 13: "5 D4", 14: "D7", 15: "7 D4", 16: "D8",
    17: "1 D8", 18: "D9", 19: "3 D8", 20: "D10", 21: "5 D8",
    22: "D11", 23: "7 D8", 24: "D12", 25: "1 D12", 26: "D13",
    27: "11 D8", 28: "D14", 29: "13 D8", 30: "D15", 31: "15 D8",
    32: "D16", 33: "1 D16", 34: "D17", 35: "3 D16", 36: "D18",
    37: "5 D16", 38: "D19", 39: "7 D16", 40: "D20", 41: "9 D16",
    42: "10 D16", 43: "11 D16", 44: "12 D16", 45: "13 D16", 46: "14 D16",
    47: "15 D16", 48: "16 D16", 49: "17 D16", 50: "Bull", 51: "19 D16",
    52: "20 D16", 53: "13 D20", 54: "14 D20", 55: "15 D20", 56: "16 D20",
    57: "17 D20", 58: "18 D20", 59: "19 D20", 60: "20 D20", 61: "25 D18",
    62: "T10 D16", 63: "T13 D12", 64: "T16 D8", 65: "25 D20", 66: "T10 D18",
    67: "T17 D8", 68: "T20 D4", 69: "T13 D15", 70: "T10 D20", 71: "T17 D10",
    72: "T12 D18", 73: "T19 D8", 74: "T18 D10", 75: "T17 D12", 76: "T20 D8",
    77: "T19 D10", 78: "T18 D12", 79: "T13 D20", 80: "T20 D10", 81: "T15 D18",
    82: "T14 D20", 83: "T17 D16", 84: "T20 D12", 85: "T15 D20", 86: "T18 D16",
    87: "T17 D18", 88: "T16 D20", 89: "T19 D16", 90: "T18 D18", 91: "T17 D20",
    92: "T20 D16", 93: "T19 D18", 94: "T18 D20", 95: "T19 D19", 96: "T20 D18",
    97: "T19 D20", 98: "T20 D19", 99: "T20 7 D16", 100: "T20 D20", 101: "T17 Bull",
    102: "T20 10 D16", 103: "T20 3 D20", 104: "T18 Bull", 105: "T20 13 D16", 106: "T20 10 D18",
    107: "T19 Bull", 108: "T20 16 D16", 109: "T20 17 D16", 110: "T20 Bull", 111: "T20 19 D16",
    112: "T20 20 D16", 113: "T20 13 D20", 114: "T20 14 D20", 115: "T20 15 D20", 116: "T20 16 D20",
    117: "T20 17 D20", 118: "T20 18 D20", 119: "T20 19 D20", 120: "T20 20 D20", 121: "T20 T7 D20",
    122: "T18 T12 D16", 123: "T19 T10 D18", 124: "T20 14 Bull", 125: "25 T20 D20", 126: "T19 19 Bull",
    127: "T20 T17 D8", 128: "T18 T14 D16", 129: "T19 T12 D18", 130: "T20 20 Bull", 131: "T20 T17 D10",
    132: "T20 T12 D18", 133: "T20 T11 D20", 134: "T20 T14 D16", 135: "T17 T20 D12", 136: "T20 T20 D8",
    137: "T19 T20 D10", 138: "T20 T18 D12", 139: "T19 T14 D20", 140: "T20 T20 D10", 141: "T17 T18 D18",
    142: "T20 T14 D20", 143: "T20 T17 D16", 144: "T18 T18 D18", 145: "T20 T15 D20", 146: "T20 T18 D16",
    147: "T19 T18 D18", 148: "T20 T16 D20", 149: "T20 T19 D16", 150: "T20 T18 D18", 151: "T20 T17 D20",
    152: "T20 T20 D16", 153: "T20 T19 D18", 154: "T20 T18 D20", 155: "T20 T19 D19", 156: "T20 T20 D18",
    157: "T20 T19 D20", 158: "T20 T20 D19", 160: "T20 T20 D20", 161: "T20 T17 Bull", 164: "T20 T18 Bull",
    167: "T20 T19 Bull", 170: "T20 T20 Bull",
  };

  // Which double to aim at, best first (the favourite doubles; Bull comes after D16)
  const DOUBLE_ORDER = ["D20", "D16", "Bull", "D8", "D10", "D12", "D18", "D4", "D6", "D14", "D2", "D13", "D15", "D19", "D17", "D11", "D9", "D7", "D5", "D3", "D1"];

  function normalizeRule(rule) {
    return rule === "Double" || rule === "Bulls" ? rule : "Straight";
  }

  const isFinishDart = (dart, rule) => (rule === "Double" ? dart.kind === "D" : rule === "Bulls" ? dart.number === 25 : true);

  // Lowest score a dart may leave without a bust (a score the player can still finish from)
  const lowestLeave = (rule) => (rule === "Double" ? 2 : rule === "Bulls" ? 25 : 1);

  // Can a single dart finish the leg from this score? Those darts are the "darts at a double" of the checkout statistics (PDC:
  // checkout % = checkouts / darts thrown at a double). For straight out: a dart that can bring the score to zero.
  function isDartAtFinish(score, rule) {
    rule = normalizeRule(rule);
    return DARTS.some((dart) => dart.value === score && isFinishDart(dart, rule));
  }

  // Lower is better; the cost of a route only has to order routes with the same number of darts
  function setupCost(dart) {
    if (dart.kind === "T") return 20 - dart.number; // T20 first
    if (dart.number === 25) return dart.kind === "D" ? 22 : 28;
    if (dart.kind === "S") return 40 + (20 - dart.number);
    return 70 + (20 - dart.number);
  }

  function finishCost(dart, rule) {
    if (rule === "Double") {
      const index = DOUBLE_ORDER.indexOf(dart.label);
      return index < 0 ? 99 : index;
    }
    if (rule === "Bulls") return dart.kind === "D" ? 0 : 1;
    // straight out: a single is the easiest finish, then a triple, then a double
    return dart.kind === "S" ? 0 : dart.kind === "T" ? 10 + (20 - dart.number) : 40 + (20 - dart.number);
  }

  const cache = new Map();

  // The best route (array of dart labels) that finishes `score` with at most `dartsLeft` darts, or [] when there is none
  function route(score, dartsLeft = 3, rule = "Straight") {
    rule = normalizeRule(rule);
    score = Math.floor(Number(score));
    dartsLeft = Math.min(3, Math.floor(Number(dartsLeft)));
    if (!(score >= 1) || !(dartsLeft >= 1) || score > 180) return [];
    const key = `${rule}|${score}|${dartsLeft}`;
    if (cache.has(key)) return cache.get(key).slice();

    let best = null;
    const low = lowestLeave(rule);
    const walk = (remaining, taken) => {
      for (const dart of DARTS) {
        const left = remaining - dart.value;
        if (left === 0) {
          if (!isFinishDart(dart, rule)) continue;
          const darts = [...taken, dart];
          const candidate = { darts, cost: [darts.length, finishCost(dart, rule), ...taken.map(setupCost)] };
          if (!best || compare(candidate.cost, best.cost) < 0) best = candidate;
        } else if (left >= low && taken.length + 1 < dartsLeft) {
          walk(left, [...taken, dart]);
        }
      }
    };
    walk(score, []);

    let result = best ? best.darts.map((d) => d.label) : [];
    if (rule === "Double") {
      // the usual route, when it is not longer than the shortest one and fits into the darts that are left
      const usual = (PREFERRED_DOUBLE_OUT[score] || "").split(" ").filter(Boolean);
      if (usual.length > 0 && usual.length <= dartsLeft && result.length > 0 && usual.length === result.length) result = usual;
    }
    cache.set(key, result);
    return result.slice();
  }

  function compare(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i] === undefined ? -1 : a[i];
      const y = b[i] === undefined ? -1 : b[i];
      if (x !== y) return x - y;
    }
    return 0;
  }

  // Check whether the score can reach a checkout before the remaining dart budget runs out.
  function canFinish(score, dartsLeft, rule) {
    rule = normalizeRule(rule);
    const maxFinishValue = rule === "Straight" ? 60 : 50;
    const canReach = (remaining, darts) => {
      if (remaining < lowestLeave(rule) || remaining > (darts - 1) * 60 + maxFinishValue) return false;
      if (darts <= 3) return route(remaining, darts, rule).length > 0;
      return isDartAtFinish(remaining, rule) ||
        DARTS.some(({ value }) => canReach(remaining - value, darts - 1));
    };
    return canReach(score, dartsLeft);
  }

  // Does a route finish the score under the rule (used by the tests and for checking tables)
  function isValidRoute(labels, score, rule = "Straight") {
    rule = normalizeRule(rule);
    const darts = labels.map((label) => BY_LABEL[label]);
    if (darts.length < 1 || darts.length > 3 || darts.some((d) => !d)) return false;
    let remaining = score;
    for (let i = 0; i < darts.length; i++) {
      remaining -= darts[i].value;
      if (i < darts.length - 1 && remaining < lowestLeave(rule)) return false;
    }
    return remaining === 0 && isFinishDart(darts[darts.length - 1], rule);
  }

  return { route, canFinish, isDartAtFinish, isValidRoute, normalizeRule, PREFERRED_DOUBLE_OUT, DARTS };
});
