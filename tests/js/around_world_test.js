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

const assert = require("node:assert/strict");
const rules = require("../../js/aroundWorld.js");

const ascending = rules.normalizeConfig();
const descending = rules.normalizeConfig({ direction: "descending", bull: false, announcements: "turn" });
assert.deepEqual(ascending, { direction: "ascending", bull: true, announcements: "off" });
assert.deepEqual(descending, { direction: "descending", bull: false, announcements: "turn" });

const leg = rules.newLeg(ascending, 2, 1);
assert.equal(rules.targetFor(leg), 1);
assert.equal(rules.throwDart(leg, 2, 1).hit, false);
assert.equal(rules.throwDart(leg, 1, 3).hit, true);
assert.equal(leg.progress[1], 1);
assert.equal(rules.throwDart(leg, 25, 3), null);
assert.equal(leg.dart, 2);
assert.equal(rules.throwDart(leg, 0, 1).turnComplete, true);
assert.equal(leg.current, 0);
assert.equal(leg.round, 1);
assert.equal(rules.targetFor(leg), 1);
assert.deepEqual(rules.visitFor(leg, 1), [
  { text: "2", hit: false }, { text: "T1", hit: true }, { text: "Miss", hit: false },
]);
assert.equal(rules.throwDart(leg, 1, 2).hit, true);
rules.throwDart(leg, 1, 1);
rules.throwDart(leg, 0, 1);
assert.equal(leg.current, 1);
assert.equal(leg.round, 2);
assert.equal(rules.targetFor(leg), 2);
assert.deepEqual(rules.visitFor(leg, 1), []);

for (const config of [ascending, descending]) {
  const finish = rules.newLeg(config, 1);
  const expected = Array.from({ length: 20 }, (_, index) => config.bull ? index + 1 : 20 - index);
  if (config.bull) expected.push(25);
  assert.deepEqual(finish.numbers, expected);
  for (const number of expected) {
    assert.equal(rules.targetFor(finish), number);
    assert.equal(rules.throwDart(finish, number, 2).hit, true);
    assert.equal(finish.winner, number === expected.at(-1) ? 0 : null);
  }
  assert.equal(rules.targetFor(finish), undefined);
  assert.equal(rules.throwDart(finish, 0, 1), null);
}

console.log("Around the World rules passed");
