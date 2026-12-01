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

// Tests of js/finishes.js. No framework, no dependencies; run with node (the dev stack has none, use docker):
//   docker run --rm -v "${PWD}:/app" -w /app node:20-alpine node tests/js/finishes_test.js
"use strict";

const assert = require("assert");
const F = require("../../js/finishes.js");

let checks = 0;
const check = (condition, message) => {
  checks++;
  assert.ok(condition, message);
};
const equal = (actual, expected, message) => {
  checks++;
  assert.deepStrictEqual(actual, expected, message);
};

const BOGEY = new Set([159, 162, 163, 165, 166, 168, 169]);

// the fewest darts (1-3) that finish `score` by brute force, independent of the module; null when none
function fewestDarts(score, rule) {
  const last = (d) => (rule === "Double" ? d.kind === "D" : rule === "Bulls" ? d.number === 25 : true);
  const low = rule === "Double" ? 2 : rule === "Bulls" ? 25 : 1;
  const D = F.DARTS;
  for (let n = 1; n <= 3; n++) {
    const walk = (remaining, left) => {
      for (const d of D) {
        const rest = remaining - d.value;
        if (left === 1) {
          if (rest === 0 && last(d)) return true;
        } else if (rest >= low && walk(rest, left - 1)) return true;
      }
      return false;
    };
    if (walk(score, n)) return n;
  }
  return null;
}

// ---- double out
for (let score = 2; score <= 170; score++) {
  const minimum = fewestDarts(score, "Double");
  const r = F.route(score, 3, "Double");
  if (BOGEY.has(score)) {
    equal(r, [], `${score} has no finish`);
    equal(minimum, null, `${score} is a bogey number`);
    continue;
  }
  check(r.length > 0, `${score} has a route`);
  check(F.isValidRoute(r, score, "Double"), `${score}: ${r.join(" ")} is a valid double out`);
  equal(r.length, minimum, `${score}: ${r.join(" ")} uses the fewest darts`);
}
equal(F.route(171, 3, "Double"), [], "171 has no double out");
equal(F.route(0, 3, "Double"), [], "0 has no route");
equal(F.route(1, 3, "Double"), [], "1 has no double out");

// the table of usual routes: every entry valid, with the fewest darts
for (const [score, text] of Object.entries(F.PREFERRED_DOUBLE_OUT)) {
  const labels = text.split(" ");
  check(F.isValidRoute(labels, Number(score), "Double"), `table ${score}: ${text}`);
  equal(labels.length, fewestDarts(Number(score), "Double"), `table ${score}: ${text} uses the fewest darts`);
}
equal(Object.keys(F.PREFERRED_DOUBLE_OUT).length, 169 - BOGEY.size, "the table covers every score from 2 to 170 except the bogey numbers");

// known routes
equal(F.route(170, 3, "Double"), ["T20", "T20", "Bull"], "170");
equal(F.route(110, 3, "Double"), ["T20", "Bull"], "110");
equal(F.route(50, 3, "Double"), ["Bull"], "50");
equal(F.route(100, 3, "Double"), ["T20", "D20"], "100");
equal(F.route(25, 3, "Double"), ["1", "D12"], "25");
equal(F.route(40, 3, "Double"), ["D20"], "40");

// not enough darts left: no proposal that needs more darts than there are
for (let score = 2; score <= 170; score++) {
  for (let darts = 1; darts <= 3; darts++) {
    const minimum = fewestDarts(score, "Double");
    const r = F.route(score, darts, "Double");
    if (minimum === null || minimum > darts) {
      equal(r, [], `${score} cannot be finished with ${darts} dart(s)`);
    } else {
      check(r.length > 0 && r.length <= darts, `${score} with ${darts} dart(s): ${r.join(" ")}`);
      check(F.isValidRoute(r, score, "Double"), `${score} with ${darts} dart(s) is valid`);
    }
  }
}
equal(F.route(130, 2, "Double"), [], "130 needs 3 darts, nothing with 2");
equal(F.route(41, 1, "Double"), [], "41 needs 2 darts");
equal(F.route(98, 1, "Double"), [], "98 needs 2 darts");
equal(F.route(98, 2, "Double"), ["T20", "D19"], "98 with 2 darts");
equal(F.route(40, 0, "Double"), [], "no dart left");

// ---- straight out
equal(F.route(60, 3, "Straight"), ["T20"], "straight 60");
equal(F.route(20, 3, "Straight"), ["20"], "straight 20: the single, not D10");
equal(F.route(40, 3, "Straight"), ["D20"], "straight 40");
equal(F.route(25, 3, "Straight"), ["25"], "straight 25");
equal(F.route(50, 3, "Straight"), ["Bull"], "straight 50");
equal(F.route(180, 3, "Straight"), ["T20", "T20", "T20"], "straight 180");
equal(F.route(181, 3, "Straight"), [], "straight 181");
equal(F.route(120, 1, "Straight"), [], "120 does not fit one dart");
equal(F.route(100, 2, "Straight").length, 2, "straight 100 with two darts");
for (let score = 1; score <= 180; score++) {
  const minimum = fewestDarts(score, "Straight");
  const r = F.route(score, 3, "Straight");
  equal(r.length, minimum === null ? 0 : minimum, `straight ${score}: ${r.join(" ")}`);
  if (r.length) check(F.isValidRoute(r, score, "Straight"), `straight ${score} is valid`);
}

// ---- bulls out
equal(F.route(50, 3, "Bulls"), ["Bull"], "bulls 50");
equal(F.route(25, 3, "Bulls"), ["25"], "bulls 25");
for (let score = 1; score <= 180; score++) {
  const minimum = fewestDarts(score, "Bulls");
  const r = F.route(score, 3, "Bulls");
  equal(r.length, minimum === null ? 0 : minimum, `bulls ${score}: ${r.join(" ")}`);
  if (r.length) check(F.isValidRoute(r, score, "Bulls"), `bulls ${score} is valid`);
}

// an unknown rule is straight out
equal(F.route(60, 3, "whatever"), ["T20"], "unknown rule");

// ---- darts at a double (checkout statistics)
const atDouble = [];
for (let score = 0; score <= 200; score++) if (F.isDartAtFinish(score, "Double")) atDouble.push(score);
equal(atDouble, [...Array.from({ length: 20 }, (_, i) => 2 * (i + 1)), 50], "double out: 2, 4 ... 40 and 50 are darts at a double");
for (const score of [1, 3, 39, 41, 43, 48, 49, 51, 60, 100, 170]) check(!F.isDartAtFinish(score, "Double"), `${score} is no dart at a double`);
check(F.isDartAtFinish(60, "Straight"), "straight out: 60 can be finished with a dart (T20)");
check(F.isDartAtFinish(19, "Straight"), "straight out: 19");
check(!F.isDartAtFinish(59, "Straight"), "straight out: 59 cannot");
check(F.isDartAtFinish(25, "Bulls") && F.isDartAtFinish(50, "Bulls") && !F.isDartAtFinish(40, "Bulls"), "bulls out");

console.log(`${checks} checks, 0 failures`);
