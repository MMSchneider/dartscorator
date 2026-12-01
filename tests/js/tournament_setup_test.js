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

let checks = 0;
let failures = 0;

function equal(actual, expected, label) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  }
}

// Deliberately pretend the normal Match tab contains completely different
// values. A new tournament must not read any of them.
global.window = {
  TournamentView: { esc: String, FORMAT: {} },
};
global.document = {
  readyState: "complete",
  getElementById(id) {
    const matchTab = {
      "game-type": { value: "301" },
      "game-format": { value: "Best of" },
      sets: { value: "9" },
      legs: { value: "11" },
      "checkin-rule": { value: "Bulls" },
      "checkout-rule": { value: "Straight" },
    };
    return matchTab[id] || null;
  },
};

const { defaultMatchSettings, freshState } = require("../../js/tournamentSetup.js");
const expected = {
  gameType: "501",
  gameFormat: "First to",
  numSets: 1,
  numLegs: 3,
  checkinRule: "Straight",
  checkoutRule: "Double",
};

equal(defaultMatchSettings(), expected, "tournament defaults do not come from the Match tab");
equal(freshState().ms.default, expected, "a new wizard starts with tournament defaults");
equal(freshState().reset, "0", "double elimination defaults to one grand final");

const first = defaultMatchSettings();
first.numLegs = 9;
equal(defaultMatchSettings().numLegs, 3, "each tournament receives an independent settings object");

delete global.window;
delete global.document;

console.log(`tournament setup: ${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
