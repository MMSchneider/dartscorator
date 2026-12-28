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

/** Verify physical input, draft recovery and score isolation in the Training starter. */
const assert = require("node:assert/strict");
const { restore, press, progress } = require("../../js/trainingStarter.js");

/** Apply the same one-character sequence as a batch from the phone keypad. */
function enter(state, keys) {
  for (const key of keys) press(state, key);
}

const draft = restore(null);
enter(draft, "JNJOJ");
assert.deepEqual(progress(draft).hits, [3,0,0]);
assert.equal(progress(draft).target, 19);
enter(draft, "Q");
assert.equal(progress(draft).target, 20);
const resumed = restore(JSON.parse(JSON.stringify(draft)));
enter(resumed, "RKKNM");
assert.deepEqual(progress(resumed).darts.slice(3), [[25,1],[25,1],[0,1]]);
enter(resumed, "NKO");
assert.equal(press(resumed, "K"), "Triple 25 is not allowed!");
assert.equal(resumed.cursor, 7);
enter(resumed, "HHJ");
assert.equal(progress(resumed).total, 5);
assert.equal(progress(resumed).target, undefined);
const final = restore(resumed);
enter(final, "QMR");
assert.equal(progress(final).total, 4);
assert.deepEqual(progress(final).darts.slice(-3), [[25,2],[18,1],[0,1]]);
for (const dart of [[25,3],[0,2],[21,1],[-1,1],[1,0]]) {
  assert.equal(restore({cursor:1,darts:[dart]}).cursor, 0);
}
assert.equal(restore({cursor:2,darts:[]}).cursor, 0);

/** Recreate each recommended exercise through the production keypad path. */
function drillResult(drill, keys, rule = "Double") {
  const state = restore({ drill, rule });
  enter(state, keys);
  const result = progress(state);
  assert.equal(result.done, true);
  assert.deepEqual(progress(restore(JSON.parse(JSON.stringify(state)))), result);
  enter(state, "QR");
  assert.deepEqual(progress(state), result);
  return result;
}

assert.equal(drillResult("first","JMMIMMHMM").total,57);
assert.equal(drillResult("first","MJJMJJMJJ").total,0);
assert.equal(drillResult("nine","JJJIIIHHH").total,171);
const minimum = drillResult("minimum","JJMJMMJJM");
assert.equal(minimum.total,2);
assert.equal(minimum.longest,1);
assert.equal(drillResult("minimum","JJMJJMJJM").longest,3);
const ladder = drillResult("ladder","F8N4OJNF");
assert.deepEqual(ladder.rounds.map(r=>r.start),[32,34,32]);
assert.equal(ladder.total,2);
assert.equal(ladder.clean,2);
assert.equal(drillResult("ladder","FFMMMMMM").rounds[0].bust,true);
assert.equal(drillResult("ladder","FFMMMMMM","Straight").rounds[0].won,true);
const safe = drillResult("safe","NFNJNKM");
assert.equal(safe.total,3);
assert.equal(safe.darts.length,3);
assert.equal(drillResult("safe","OJMMMNK").clean,2);
const corrected = restore({drill:"ladder"});
enter(corrected,"NFNGNHQ");
assert.equal(progress(corrected).target,36);
enter(corrected,"MMM");
assert.equal(progress(corrected).total,2);
assert.equal(progress(corrected).done,true);
console.log("Training starter and focus drills passed");
