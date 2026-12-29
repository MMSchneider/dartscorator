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

/** Check alternating cooperative visits, independent correction histories and profile isolation. */
"use strict";
const assert = require("node:assert/strict");
const dual = require("../../js/trainingDual.js");
const starter = require("../../js/trainingStarter.js");
const plans = require("../../js/trainingPlan.js");
const progress = require("../../js/trainingProgress.js");

/** Simulate the shared phone or hardware input and return both replayed views. */
function enter(logs,keys) {
  for (const key of keys) dual.press(logs,key);
  return dual.state(logs);
}

/** Round-trip a paired draft as the browser does on reload. */
function restore(logs,ids=["1","0"]) {
  const players = logs.map((session,i)=>({id:ids[i],session}));
  return dual.restore(JSON.parse(JSON.stringify({version:1,players})));
}

const pair = [dual.begin({drill:"safe"}),dual.begin({drill:"sprint"})];
assert.equal(enter(pair,"N").active,0);
assert.equal(enter(pair,"F").active,1);
assert.equal(pair[1].multiplier,1);
assert.equal(enter(pair,"Q").active,0);
assert.equal(pair[0].cursor,0);
assert.equal(enter(pair,"RMMM").active,0);
assert.equal(enter(pair,"OJ").active,1); // One-dart bust from 40
assert.equal(enter(pair,"QQ").active,1);
assert.ok(restore(pair));
assert.equal(restore(pair,["1","1"]),null);
assert.equal(dual.press(pair,"O"),undefined);
assert.equal(dual.press(pair,"K"),"Triple 25 is not allowed!");
assert.equal(enter(pair,"RR").active,1);
assert.equal(enter(pair,"QQJ").active,0);
assert.equal(pair[0].darts.length,1); // A correction removes the other player's redo branch too.
assert.equal(enter(pair,"R").active,0);
assert.equal(enter(pair,"NJMMMNK").sides[0].done,true);
assert.equal(enter(pair,"M".repeat(24)).active,-1);
assert.equal(enter(pair,"Q").active,1);
assert.equal(enter(pair,"Q".repeat(24)).active,0);
assert.equal(enter(pair,"R".repeat(25)).active,-1);

const solo = starter.restore({drill:"starter"});
const profile = {practice:{progress:progress.restore()},session:solo};
const saved = dual.confirm(profile,pair[0]);
assert.equal(saved.session,solo);
assert.equal(saved.practice.progress.completed[0].groups[0].item.drill,"safe");
assert.equal(saved.practice.progress.completed[0].darts,3);
assert.throws(()=>dual.confirm(profile,solo),RangeError);

// Identical frozen plans can diverge immediately on an early checkout.
const plan = plans.swap(plans.generate(5),0,"pressure");
const same = [dual.begin({plan}),dual.begin({plan})];
assert.equal(enter(same,"KNH").active,1);
assert.equal(dual.state(same).sides[0].completed.length,1);
assert.equal(dual.state(same).sides[1].completed.length,0);
assert.equal(enter(same,"MMM").active,0);
const reloaded = restore(same).players.map(p=>p.session);
assert.deepEqual(dual.state(reloaded),dual.state(same));
assert.equal(enter(reloaded,"Q".repeat(4)).active,0);
assert.equal(enter(reloaded,"R".repeat(4)).active,0);
assert.equal(enter(reloaded,"M".repeat(24)).active,-1);
assert.equal(dual.confirm(profile,reloaded[0]).previousPlan.scores.length,2);

// For every combination of exercises, undo must return to the exact owner of each physical dart.
for (const a of starter.drills) for (const b of starter.drills) {
  const logs = [a,b].map(drill=>dual.begin({drill}));
  const owners = [];
  let state = dual.state(logs);
  while (state.active >= 0) {
    owners.push(state.active);
    state = enter(logs,"M");
    assert.ok(owners.length <= 60);
  }
  assert.ok(restore(logs));
  for (const owner of owners.reverse()) assert.equal(enter(logs,"Q").active,owner);
  assert.equal(enter(logs,"R".repeat(owners.length)).active,-1);
}
console.log("Cooperative practice passed for all exercise pairs");
