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

/** Check deterministic practice summaries, comparable records and between-session level adjustments. */
"use strict";
const assert = require("node:assert/strict");
const engine = require("../../js/trainingStarter.js");
const plans = require("../../js/trainingPlan.js");
const history = require("../../js/trainingProgress.js");

/** Simulate a confirmed standalone round, including the original physical keypad codes. */
function round(drill, keys, settings = {}) {
  const state = engine.restore({drill,...settings});
  for (const key of keys) engine.press(state,key);
  const score = engine.progress(state);
  assert.equal(score.done,true,drill);
  return history.summarise(state,[score]);
}

/** Exercise the same JSON boundary as a page refresh between sessions. */
function reload(book) {
  return history.restore(JSON.parse(JSON.stringify(book)));
}

let book = history.restore();
assert.deepEqual(history.groups(book),[]);
const d16 = round("double","FMNFMMMMMM");
history.record(book,d16);
const first = history.report(history.groups(book)[0]);
assert.equal(first.kind,"exact");
assert.equal(first.size,0);
assert.equal(first.recent,null);
assert.deepEqual(first.samples[16],{tries:3,hits:1});
assert.equal(first.best,1);
history.abandon(book,{drill:"double",cursor:8});
assert.equal(book.abandoned.length,1);
assert.deepEqual(history.report(history.groups(book)[0]),first);
history.record(book,round("double","NFNFNFMMMMMM"));
const report = history.report(history.groups(reload(book))[0]);
assert.equal(report.best,3);
assert.equal(report.earlier.average,1);
assert.equal(report.recent.average,3);
assert.deepEqual(report.samples[16],{tries:6,hits:4});
history.record(book,round("weak","FMNFMMMMMM",{fields:[16,8,4]}));
const number = history.report(history.groups(book)[0]);
assert.equal(number.kind,"number");
assert.deepEqual(number.samples[16],{tries:3,hits:2});
history.record(book,round("weak","MMMMMMMMM",{fields:[8,16,4]}));
assert.equal(history.groups(book).length,3);
history.record(book,round("ladder","F8N4OJNF"));
const checkouts = history.report(history.groups(book)[0]);
assert.equal(checkouts.kind,"checkout");
assert.deepEqual(checkouts.samples,{32:{tries:2,hits:2},34:{tries:1,hits:0}});
assert.equal(checkouts.samples[16],undefined);
history.record(book,round("ladder","F8N4OJNF",{rule:"Straight"}));
assert.equal(history.groups(book).length,5);
history.record(book,round("bull","KNKMMMMMMM"));
assert.deepEqual(history.report(history.groups(book)[0]).samples[25],{tries:9,hits:2});
history.record(book,round("clock","M1N2O34567890ABCDEFGHIJ"));
assert.deepEqual(history.report(history.groups(book)[0]).samples[1],{tries:2,hits:1});
assert.notEqual(history.key({drill:"beat",baseline:0}),history.key({drill:"beat",baseline:null}));
assert.notEqual(history.key({drill:"minimum",floor:40}),history.key({drill:"minimum",floor:45}));
assert.deepEqual(history.restore({completed:[{...d16,version:99},null,{version:1,groups:[{}]}]}).completed,[]);

const strong = "JJMJJMJJM", weak = "MMMMMMMMM";
for (const drill of ["minimum","consistency"]) {
  book = history.restore();
  const next = () => engine.personalise({drill},{progress:book}).floor;
  const play = keys => history.record(book,round(drill,keys,{floor:next()}));
  assert.equal(next(),40);
  play(strong);
  play(weak);
  play(strong);
  play(strong);
  book = reload(book);
  assert.equal(next(),40);
  history.abandon(book,{drill,cursor:8});
  assert.equal(next(),40);
  play(strong);
  assert.equal(next(),45);
  const old = history.groups(book)[0].item;
  assert.equal(old.floor,40);
  for (let i=0;i<3;i++) history.record(book,round(drill,strong,old));
  assert.equal(next(),45);
  play(weak);
  play(weak);
  assert.equal(next(),45);
  play(weak);
  assert.equal(next(),40);
  assert.equal(history.groups(book).length,2);
  assert.equal(history.report(history.groups(book)[0]).best,0);
  book.levels[drill].floor = 5;
  for (let i=0;i<3;i++) play(weak);
  assert.equal(next(),5);
  book.levels[drill].floor = 180;
  for (let i=0;i<3;i++) play("OJ".repeat(9));
  assert.equal(next(),180);
}

// Several identical rounds inside one plan supply a single piece of evidence for adaptation.
const plan = plans.generate(10,[{drill:"minimum"}]);
const state = plans.begin(plan);
for (const key of "JJJIIIHHH"+strong.repeat(3)+"JJJJJJJJJ") plans.press(state,key);
book = history.restore();
history.record(book,history.summarise(state,plans.progress(state).completed));
assert.equal(book.levels.minimum.floor,40);
assert.deepEqual(book.levels.minimum.streak,[1]);
const group = history.groups(book).find(g=>g.item.drill==="minimum");
assert.equal(group.rows.length,1);
assert.equal(group.rows[0].rounds,3);
assert.equal(history.report(group).best,3);
assert.equal(history.report(group).size,0);
assert.deepEqual(history.groups(reload(book)),history.groups(book));

// No single Nine Darts result changes the initial target. Three comparable sessions allow one step.
book = history.restore();
for (let i=0;i<3;i++) {
  assert.equal(book.levels.minimum.floor,40);
  history.record(book,round("nine","JJJJJJJJJ"));
}
assert.equal(book.levels.minimum.floor,45);
assert.equal(book.levels.consistency.floor,40);
for (let i=0;i<120;i++) {
  history.record(book,round("neighbour","15M15M15M"));
  history.abandon(book,{plan,cursor:7});
}
assert.equal(book.completed.length,history.limit);
assert.equal(book.abandoned.length,history.limit);
assert.equal(history.report(history.groups(book)[0]).size,3);
assert.equal(history.report(history.groups(book)[0]).best,-3); // Both neighbours of 20 and the 1 next to 18.
console.log("Practice history, target denominators and adaptive levels passed");
