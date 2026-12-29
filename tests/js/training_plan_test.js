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

/** Verify immutable plans, effective-log replay and correction across variable-length rounds. */
"use strict";
const assert = require("node:assert/strict");
const plans = require("../../js/trainingPlan.js");
const starter = require("../../js/trainingStarter.js");

/** Simulate a sequence of ordinary USB or phone keypad codes. */
function enter(state, keys) {
  for (const key of keys) plans.press(state, key);
  return plans.progress(state);
}

const priorities = [{drill:"ladder", rule:"Double"}, {drill:"first",rule:"Straight"}];
const plan = plans.generate(10, priorities);
assert.deepEqual(plan.blocks.map(b=>[b.drill,b.repeats]), [["starter",1],["ladder",2],["first",1],["nine",1]]);
assert.equal(plans.generate().minutes,10);
assert.equal(plans.generate(5).blocks[1].role,"challenge");
assert.equal(plans.generate(1).blocks[0].role,"combined");
assert.deepEqual(plans.generate(10, priorities), plan);
priorities[0].rule = "Straight";
assert.equal(plan.blocks[1].rule,"Double");
assert.throws(()=>{plan.blocks[0].drill="safe";},TypeError);
const swapped = plans.swap(plan,1,"minimum");
assert.equal(swapped.blocks[1].repeats,2);
assert.equal(plan.blocks[1].drill,"ladder");
assert.throws(()=>plans.swap(plan,1,"unknown"));
assert.throws(()=>plans.swap(plan,-1,"starter"));
for (const minutes of [0,-5,1.3,NaN,181,"10"]) assert.throws(()=>plans.generate(minutes));
for (const minutes of [1,5,7,10,20,30,60,180]) {
  const definition = plans.generate(minutes,priorities);
  const state = plans.begin(definition);
  const budget = Math.max(1,Math.floor(minutes/2));
  assert.equal(definition.blocks.reduce((n,b)=>n+b.repeats,0),budget);
  const before = enter(state,"M".repeat(9*budget-1));
  assert.equal(before.done,false);
  assert.equal(before.score.visit.length,2);
  assert.equal(enter(state,"M").completed.length,budget);
  assert.equal(enter(state,"J").done,true);
  assert.equal(state.cursor,9*budget);
}

const state = plans.begin(plan);
assert.equal(enter(state,"JJJIIIHHH").score.target,32);
assert.equal(enter(state,"Q").score.target,18);
assert.equal(enter(state,"R").score.target,32);
assert.equal(enter(state,"NFNGNH").repeat,1);
assert.equal(enter(state,"Q").score.target,36);
const restored = plans.restore(JSON.parse(JSON.stringify(state)));
assert.deepEqual(plans.progress(restored),plans.progress(state));
assert.equal(enter(restored,"R").score.target,32);
assert.equal(enter(restored,"F8N4OJNF").item.drill,"first");
assert.equal(enter(restored,"JMMIMMHMM").item.drill,"nine");
const summary = enter(restored,"JJJIIIHHM");
assert.deepEqual(summary.completed.map(row=>row.total),[9,3,2,57,153]);
assert.equal(enter(restored,"QHR").completed.at(-1).total,171);
assert.deepEqual(plans.progress(plans.restore(restored)),plans.progress(restored));
assert.equal(plans.restore({...restored, darts:[...restored.darts,[1,1]]}),null);
assert.equal(plans.restore({...restored, plan:{...plan,version:2}}),null);
assert.equal(plans.restore({...restored, plan:{...plan,minutes:60}}),null);
assert.equal(plans.restore({...restored, darts:[[25,3]], cursor:1}),null);
assert.equal(plans.begin(restored.plan).cursor,0);

// Replacing an early checkout must remove the entire redo tail, even across many blocks.
const branch = plans.begin(plans.swap(plans.generate(20),0,"safe"));
enter(branch,"NFNJNK"+"J".repeat(35));
enter(branch,"Q".repeat(36)+"M");
assert.equal(branch.darts.length,3);
assert.equal(enter(branch,"R").score.target,50);
assert.equal(starter.restore({darts:[[20,1]],cursor:1}).drill,"starter");
// Preview rotation is stable. Only confirmed sessions advance the player's recommendations.
const history = require("../../js/trainingProgress.js");
const practice = {progress:history.restore()};
const initial = plans.recommend(10,null,practice);
assert.deepEqual(initial,plans.recommend(10,null,practice));
assert.deepEqual(initial.plan.blocks.map(b=>b.drill),["starter","switch","safe","nine"]);
const finished = plans.begin(initial.plan);
const replay = enter(finished,"M".repeat(45));
history.record(practice.progress,history.summarise(finished,replay.completed));
const rotated = plans.recommend(10,null,practice).plan;
assert.notEqual(rotated.blocks[0].drill,"starter");
assert.notEqual(rotated.blocks[1].drill,"switch");
assert.notEqual(rotated.blocks.at(-1).drill,"nine");

const profile = {type:"501",rule:"Straight",median:54,low:12,lowGames:3,visits:30,under40:12,
  recurring:[{start:62},{start:151}]};
const stats = {thresholds:{games:3},profiles:[profile],priorities:[]};
const measured = plans.recommend(10,stats,practice);
const overlap = plans.recommend(10,{...stats,profiles:[{...profile,under40:20,under40Games:3}]},practice);
assert.deepEqual(overlap.reasons.map(r=>r.drill),["consistency","rescue"]);
const [,scoring,checkout] = measured.plan.blocks;
assert.equal(scoring.drill,"consistency");
assert.equal(scoring.floor,55);
assert.equal(practice.progress.levels.consistency.floor,40);
assert.deepEqual(checkout.fields,[62,151,62]);
assert.equal(checkout.rule,"Straight");
const saved = plans.restorePlan(JSON.parse(JSON.stringify(measured.plan)));
assert.deepEqual(saved,measured.plan);
const drill = starter.restore(checkout);
assert.equal(starter.progress(drill).target,62);
for (const k of "MMM") starter.press(drill,k);
assert.equal(starter.progress(drill).target,151);
assert.deepEqual(starter.rotation(starter.restore({drill:"rescue",fields:[0,1,190]})),[61,79,99]);
const done = plans.begin(saved);
history.record(practice.progress,history.summarise(done,enter(done,"M".repeat(45)).completed));
assert.equal(practice.progress.levels.consistency.floor,55);
const reloaded = history.restore(JSON.parse(JSON.stringify(practice.progress)));
assert.equal(reloaded.completed[0].groups[2].samples[151].tries,1);
assert.deepEqual(reloaded.completed[0].groups[2].item.fields,[62,151,62]);
assert.equal(plans.recommend(10,stats,practice).plan.blocks[1].drill,"rescue");

// Accuracy uses known practice targets. A sustained improvement releases the recommendation.
const book = history.restore();
for (const keys of ["MMM","MMM","MMM","N8MM","N8MM","N8MM"]) {
  const s = starter.restore({drill:"double"});
  for (const key of "NFNFNF"+keys+"N4N4N4") starter.press(s,key);
  history.record(book,history.summarise(s,[starter.progress(s)]));
  const suggested = plans.recommend(5,null,{progress:book});
  if (book.completed.length === 3) {
    assert.equal(suggested.plan.blocks[1].drill,"adaptive");
    assert.equal(suggested.plan.blocks[1].fields[0],8);
  }
  if (book.completed.length === 6) assert.notEqual(suggested.plan.blocks[1].drill,"adaptive");
}

// Shuffle without replacement, even with a deterministic random source. Duration and replay survive.
for (const minutes of [1,5,7,10,60,180]) {
  const pick = plans.randomPlan(minutes,practice,"minimum",()=>0);
  assert.equal(pick.blocks.reduce((n,b)=>n+b.repeats,0),plans.budget(minutes));
  assert.equal(new Set(pick.blocks.map(b=>b.drill)).size,pick.blocks.length);
  assert.ok(pick.blocks.every(b=>b.drill !== "minimum" && starter.short.includes(b.drill)));
  assert.deepEqual(plans.restorePlan(JSON.parse(JSON.stringify(pick))),pick);
}
console.log("Training plan checks passed");
