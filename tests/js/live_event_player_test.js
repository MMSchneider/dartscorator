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

const GameData = require("../../js/GameData.js");

let checks = 0;
let failures = 0;

function equal(actual, expected, label) {
  checks++;
  if (actual !== expected) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${expected}\n  actual:   ${actual}`);
  }
}

function bustMessage({ score, checkout = "Straight", multiplier = 1 }) {
  const game = Object.create(GameData.prototype);
  game.checkoutRule = checkout;
  game.currentMultiplier = multiplier;
  game.currentPlayer = { name: "Player A" };
  game.handleBust = function () {
    // The real handler advances the turn before checkBust publishes its status.
    this.currentPlayer = { name: "Player B" };
  };

  let status = "";
  global.showStatus = (message) => {
    status = message;
  };

  equal(game.checkBust(score), true, "the throw is a bust");
  return status;
}

equal(bustMessage({ score: -1 }), "Player A busted!", "a normal bust belongs to the thrower");
equal(
  bustMessage({ score: 1, checkout: "Double" }),
  "Player A must check out with a double! Can't finish with 1!",
  "a remaining score of one belongs to the thrower"
);
equal(
  bustMessage({ score: 0, checkout: "Double" }),
  "Player A must check out with a double!",
  "an invalid checkout belongs to the thrower"
);

delete global.showStatus;

console.log(`live event player: ${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
