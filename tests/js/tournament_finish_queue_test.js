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

/** Verify that retiring a scorer cannot remove the replacement page's queued tournament result. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const { runInNewContext } = require("node:vm");

const source = readFileSync(join(__dirname, "../../js/gameFinish.js"), "utf8");

/** Run one browser page with shared local storage and manually settled HTTP replies. */
function scoringPage(localStorage) {
  const requests = [];
  const window = { addEventListener() {} };
  runInNewContext(source, {
    window,
    localStorage,
    console: { error() {}, warn() {} },
    setTimeout() {},
    clearTimeout() {},
    fetch(_url, options) {
      const { display_claim: claim } = JSON.parse(options.body);
      return new Promise(resolve => requests.push({
        claim,
        reply(status, body) {
          resolve({ status, ok: status === 200, json: async () => body });
        },
      }));
    },
  });
  return { finish: window.DartScoratorFinish, requests };
}

/** Build the same game's result as retained by two separate pages. */
function result(claim) {
  return {
    endpoint: "./php/tournament.php",
    extra: { action: "finish_match", display_claim: claim },
    gameInfo: { gameId: "T1M2" },
  };
}

test("a stale finish response preserves the replacement claim's queued result", async () => {
  const storage = new Map();
  const sharedStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  const retired = scoringPage(sharedStorage);
  const current = scoringPage(sharedStorage);
  const oldResult = retired.finish.send(result("old"));
  const nextResult = current.finish.send(result("new"));

  assert.equal(retired.requests[0].claim, "old");
  assert.equal(current.requests[0].claim, "old");
  retired.requests[0].reply(409, { error: "This scoring claim has been replaced" });
  assert.equal(await oldResult, false);
  const [pending] = storage.values();
  assert.deepEqual(JSON.parse(pending), [result("new")]);

  current.requests[0].reply(409, { error: "This scoring claim has been replaced" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(current.requests[1].claim, "new");
  current.requests[1].reply(200, { success: true });
  assert.equal(await nextResult, true);
  assert.equal(current.finish.hasPending(), false);
});
