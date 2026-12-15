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

/** Check X01 visit identity and ordering independently of camera availability and network timing. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

/** Exercise a slow worker, duplicate score values, correction and channel isolation. */
async function checkVisits() {
  const calls = [];
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const window = {
    DartScoratorChannel: { isMain: true },
    DartScoratorVisionMode: { current: () => ({ vision3: true }) },
  };
  const fetch = async (url, options) => {
    assert.equal(url, "/vision3/api/learning/visit");
    calls.push(JSON.parse(options.body));
    await blocked;
    return { ok: true };
  };
  vm.runInNewContext(fs.readFileSync("js/vision3Visits.js", "utf8"), {
    window, fetch, performance, AbortSignal, console,
  });
  const game = {
    gameId: "game1", currentSet: 1, currentLeg: 2, currentRound: 3, currentPlayerIndex: 0,
    players: [{ id: 8 }, { id: 9 }], throwListText: [20, 20, "T4"],
  };
  const visits = window.DartScoratorVisits;
  const start = performance.now();
  const first = visits.record(game, "confirm");
  game.throwListText[2] = "D25";
  visits.restore(JSON.stringify({learningVisit: first}), true);
  visits.record(game, "confirm");
  game.currentPlayerIndex = 1;
  visits.record(game, "dart");
  window.DartScoratorChannel.isMain = false;
  visits.record(game, "dart");
  const elapsed = performance.now() - start;
  assert.equal(calls.length, 0, "no network work in the synchronous scoring handler");
  await new Promise(setImmediate);
  assert.equal(calls.length, 1, "the scorer returned before the first response");
  release();
  await new Promise(setImmediate);
  assert.deepEqual(calls.map(e => e.action), ["confirm", "cancel", "confirm", "dart"]);
  assert.deepEqual(calls[0].scores, [20, 20, "T4"]);
  assert.deepEqual(calls[2].scores, [20, 20, "D25"]);
  assert.equal(calls[0].turn, calls[2].turn);
  assert.notEqual(calls[0].turn, calls[3].turn);
  console.log("Vision 3 visit enqueue and undo in " + elapsed.toFixed(2) + " ms");
}

checkVisits().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
