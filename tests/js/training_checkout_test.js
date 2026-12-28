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

/** Verify evidence boundaries and every visit-sized checkout against the existing scoring rules. */
"use strict";
const assert = require("node:assert/strict");
const finishes = require("../../js/finishes.js");
const engine = require("../../js/trainingStarter.js");
const history = require("../../js/trainingProgress.js");
const {suggest} = require("../../js/trainingCheckout.js");

/** Confirm a drill with misses on the first double and hits on the second. */
function drill(fields = [16,8,4]) {
  const state = engine.restore({drill:"adaptive", fields, cursor:9,
    darts:fields.flatMap((n,i)=>Array(3).fill(i === 1 ? [n,2] : [0,1]))});
  return history.summarise(state,[engine.progress(state)]);
}

const book = history.restore();
const route = () => suggest(35,2,"Double",book).route;
const standard = ["3","D16"];
assert.deepEqual(route(),standard);
for (let i=0;i<3;i++) history.record(book,drill());
assert.deepEqual(route(),standard);
history.record(book,drill([20,8,4]));
assert.deepEqual(route(),standard);
history.record(book,drill());
assert.deepEqual(route(),["19","D8"]);
assert.deepEqual(suggest(35,2,"Double",book).evidence,{hits:12,baseline:0,tries:12,gap:1});
assert.deepEqual(finishes.route(35,2,"Double"),standard);
assert.deepEqual(suggest(35,2,"Double").route,standard);
assert.deepEqual(suggest(35,1,"Double",book).route,[]);
assert.deepEqual(suggest(32,3,"Double",book).route,["D16"]);
assert.deepEqual(suggest(50,1,"Double",book).route,["Bull"]);
assert.deepEqual(suggest(25,1,"Bulls",book).route,["25"]);
assert.deepEqual(suggest(170,3,"Double",book).route,["T20","T20","Bull"]);
for (const args of [[35,0,"Double"],[35,4,"Double"],[1,3,"Double"],[169,3,"Double"],[32,3,"unknown"]])
  assert.deepEqual(suggest(...args,book).route,[]);

// T13 leaves Bull on a single. Switching to T9 would strand the player on 54.
const strong = {completed:Array.from({length:4},()=>drill([12,18,4]))};
assert.deepEqual(suggest(63,2,"Double",strong).route,["T13","D12"]);
assert.deepEqual(suggest(63,3,"Double",strong).route,["T9","D18"]);

// Unconfirmed, incompatible and marginal evidence cannot replace the default.
for (const change of [
  row=>row.version++,
  row=>row.groups[0].item.drill="weak",
  row=>row.groups[0].item.drill="triple",
  row=>row.groups[0].samples[8].hits=0,
  row=>delete row.groups[0].samples[16]
]) {
  const copy = structuredClone(book);
  copy.completed.forEach(change);
  assert.deepEqual(suggest(35,2,"Double",copy).route,standard);
}
assert.deepEqual(suggest(35,2,"Double",{completed:[],abandoned:book.completed}).route,standard);
// At 60 paired attempts an eight-hit lead is below 15 percentage points. Nine qualifies.
const boundary = {completed:Array.from({length:20},()=>drill())};
for (const [i,row] of boundary.completed.entries()) {
  row.groups[0].samples[8].hits = i < 8 ? 1 : 0;
}
assert.deepEqual(suggest(35,2,"Double",boundary).route,standard);
boundary.completed[8].groups[0].samples[8].hits++;
assert.deepEqual(suggest(35,2,"Double",boundary).route,["19","D8"]);
const single = {completed:[{version:1,groups:book.completed.flatMap(row=>row.groups)}]};
assert.deepEqual(suggest(35,2,"Double",single).route,standard);
for (const rule of ["Straight","Double","Bulls"]) {
  for (let score=1;score<=181;score++) for (let left=1;left<=3;left++) {
    const ordinary = finishes.route(score,left,rule);
    const hint = suggest(score,left,rule,book);
    assert.deepEqual(suggest(score,left,rule).route,ordinary);
    if (rule !== "Double") assert.deepEqual(hint.route,ordinary);
    assert.equal(hint.route.length,ordinary.length);
    assert.ok(hint.route.length <= left);
    if (hint.route.length) assert.ok(finishes.isValidRoute(hint.route,score,rule));
  }
}
