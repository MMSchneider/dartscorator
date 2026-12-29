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

/** Replay the complete exercise library, including target evidence and changes across terminal darts. */
"use strict";
const assert = require("node:assert/strict");
const engine = require("../../js/trainingStarter.js");
const plans = require("../../js/trainingPlan.js");

/** Simulate the shared phone/USB decoder, returning the actual effective state. */
function enter(state, keys) {
  for (const key of keys) engine.press(state,key);
  return engine.progress(state);
}

/** Set up a standalone exercise with the same frozen inputs as the browser. */
function play(drill, keys, options = {}) {
  return enter(engine.restore({drill,...options}),keys);
}

// Only darts from the last closed visit belong in the recap, including short checkouts and busts.
assert.deepEqual(play("ladder","NFM").previousVisit.darts, [[16,2]]);
assert.deepEqual(play("ladder","OJM").previousVisit.darts, [[20,3]]);
assert.equal(play("starter","JJJQ").previousVisit, null);
assert.equal(play("starter","JJJQRI").previousVisit.round.score, 3);

assert.equal(engine.drills.length,21); // Includes the original starter.
for (const drill of engine.drills) {
  const state = engine.restore({drill});
  const result = enter(state,"M".repeat(31));
  assert.ok(result.done,drill);
  assert.equal(result.darts.length,drill === "sudden" ? 3 : engine.maxDarts(drill));
  assert.equal(enter(state,"Q").done,false);
  const resumed = engine.restore(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(enter(resumed,"R"),result,drill);
  assert.equal(enter(resumed,"QJ").done,true,drill);
  assert.equal(resumed.darts.at(-1)[0],20);
  if (engine.short.includes(drill)) {
    const plan = plans.swap(plans.generate(5),0,drill);
    const run = plans.begin(plans.restorePlan(JSON.parse(JSON.stringify(plan))));
    for (const key of "M".repeat(result.darts.length)) plans.press(run,key);
    assert.equal(plans.progress(run).index,1,drill);
    plans.press(run,"Q");
    assert.equal(plans.progress(run).index,0,drill);
  } else assert.throws(()=>plans.swap(plans.generate(10),0,drill));
}

const double = engine.restore({drill:"double"});
assert.equal(engine.progress(double).target,"D16");
assert.deepEqual(enter(double,"FMNF").samples[16],{hits:1,tries:3});
assert.equal(enter(double,"Q").target,"D16");
const copy = engine.restore(JSON.parse(JSON.stringify(double)));
assert.equal(enter(copy,"R").target,"D8");
assert.equal(enter(copy,"QF").total,0);
assert.deepEqual(play("weak","FNF0",{fields:[16,8,4]}).samples[16],{tries:3,hits:2});
assert.equal(play("triple","JNJOJOIIMOHMM").total,3);
assert.equal(play("first","JMMIMMHMM").total,57);
assert.equal(play("minimum","JJMJMMJJM",{floor:45}).total,0);
assert.equal(play("minimum","JJMJMMJJM",{floor:40}).total,2);
assert.equal(play("consistency","JJMJJMJMM").longest,2);
assert.equal(play("sudden","JJMJMM").rounds.length,2);
assert.equal(play("sudden","JJMJJMJJJ").total,3);
assert.equal(play("nine","JJJIIIHHH").total,171);
assert.equal(play("sprint","OJ".repeat(30)).total,1800);
assert.equal(play("neighbour","15J").total,-1);
assert.equal(play("neighbour","KMM").total,0);
assert.equal(play("switch","JIHJIHJIH").total,9);
assert.equal(play("switch","J").target,19);
assert.equal(play("bull","KNKM").total,3);
const clock = engine.restore({drill:"clock"});
assert.equal(enter(clock,"M1N2O34567890ABCDEFGHIJ").total,20);
assert.equal(engine.progress(clock).darts.length,21);
assert.equal(enter(clock,"Q").target,20);
assert.equal(enter(clock,"M").done,false);
assert.equal(play("clock",engine.numbers).done,true);
assert.equal(play("safe","NFNJNK").clean,3);
assert.equal(play("ladder","F8N4OJNF").total,2);
assert.equal(play("rescue","OANDOCNJOI0NF").total,3);
assert.equal(play("pressure","OJ").target,61); // Leaving one busts under Double Out.
assert.equal(play("pressure","JMM").target,41);
assert.equal(play("pressure","JMMOAOJ").target,41);
assert.equal(play("pressure","JMMOJO9N7").total,1);
assert.equal(play("pressure","OAND").darts.length,2);
assert.equal(play("pressure","OJ1",{rule:"Straight"}).total,1);

const profile = {};
for (const drill of ["beat","best"]) {
  const first = engine.personalise({drill},profile);
  assert.equal(first.baseline,null);
  for (const keys of ["JJJIIIHHH","MMMMMMMMM"]) engine.confirm(profile,drill,play(drill,keys));
  const next = engine.personalise({drill},profile);
  assert.equal(next.baseline,drill === "best" ? 171 : 85.5);
  engine.confirm(profile,drill,play(drill,"JJJJJJJJJ"));
  assert.equal(engine.restore(next).baseline,next.baseline);
}
engine.confirm(profile,"nine",play("nine","JJJJJJJJJ"));
assert.equal(engine.personalise({drill:"minimum"},profile).floor,60);
assert.deepEqual(engine.personalise({drill:"weak"},profile).fields,[20,19,18]);
engine.confirm(profile,"starter",play("starter","JJJMMMHHM"));
assert.deepEqual(engine.personalise({drill:"weak"},profile).fields.slice(0,2),[19,18]);
assert.deepEqual(engine.personalise({drill:"adaptive"},profile).fields,[16,8,4]);
engine.confirm(profile,"double",play("double","NFNFNFMMM4N4M"));
const adaptive = engine.personalise({drill:"adaptive"},profile);
assert.deepEqual(adaptive.fields,[8,4,20]);
assert.equal(play("adaptive","N8M",adaptive).target,"D8");
assert.equal(play("adaptive","N8MM",adaptive).target,"D4");
assert.notEqual(engine.identity(adaptive),engine.identity({drill:"adaptive",fields:[16,8,4]}));
console.log("All 20 exercises and the legacy starter passed");

// Physical adjacency is identical in Neighbour Trouble and Insights, including both wrap directions.
assert.deepEqual(engine.neighbours(20),[5,1]);
assert.deepEqual(engine.neighbours(5),[12,20]);
assert.deepEqual(engine.neighbours(19),[3,7]);
for (const n of [0,25]) assert.deepEqual(engine.neighbours(n),[]);
for (const n of engine.board) {
  const [before,after] = engine.neighbours(n);
  assert.equal(engine.neighbours(before)[1],n);
  assert.equal(engine.neighbours(after)[0],n);
}
