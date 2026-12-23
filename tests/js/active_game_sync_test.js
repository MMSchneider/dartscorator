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

/** Check that stale X01 save versions recover without overwriting a divergent game or a new scorer. */
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

/** Create a checkpoint with an explicit undo cursor to separate the played branch from redo entries. */
function position(snapshots, cursor = snapshots.length - 1, gameId = "game-one") {
  return { state: { gameType: "301", gameId, snapshots, currentSnapshotIndex: cursor } };
}

/** Run the browser sync script against an in-memory claim and a deterministic request sequence. */
async function fixture(local, replies) {
  const values = new Map([["dartscorator.activeGame.unsent", "1"]]);
  const events = [], requests = [];
  const window = { addEventListener() {},
    DartScoratorDevice: { id: "this-device" },
    DartScoratorActiveGame: { read: () => local },
    dispatchEvent: event => events.push(event.detail.status),
  };
  const context = {
    window, AbortController, CustomEvent, console,
    localStorage: {
      getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
    setTimeout() {}, clearTimeout() {},
    async fetch(url, options) {
      requests.push(options.body ? JSON.parse(options.body) : url);
      const [status, data] = replies.shift();
      return { status, ok: status === 200, json: async () => data };
    },
  };
  vm.runInNewContext(fs.readFileSync("js/activeGameSync.js", "utf8"), context);
  const sync = window.DartScoratorActiveGameSync;
  await sync.claimMain("new-page");
  return { sync, requests, events, values };
}

const claim = [200, { claimed: true }];
const server = [200, { exists: true, client_id: "other-device", version: 11, state: position(["start", "20"]) }];
const saved = [200, { version: 12 }];

/** The stale browser has unsent darts from the same game and an older or missing version marker. */
test("resume keeps local darts and uses the matching server version on the next keypad save", async () => {
  const local = position(["start", "20", "11"]);
  const { sync, requests, events, values } = await fixture(local, [claim, server, saved]);
  assert.equal(await sync.pull(), "kept");
  sync.push(position(["start", "20", "11", "5"]));
  await sync.flushNow();
  assert.equal(requests[2].base_version, 11);
  assert.equal(requests[2].force, false);
  assert.equal(values.has("dartscorator.activeGame.unsent"), false);
  assert.deepEqual(events, []);
});

test("a late save retries against the confirmed version including newer queued throws", async () => {
  const local = position(["start", "20", "11", "3", "7", "4", "1", "8"]);
  const { sync, requests, events } = await fixture(local, [claim, [409, { status: "conflict" }], server, saved]);
  sync.push(local);
  const pending = sync.flushNow();
  sync.push(position([...local.state.snapshots, "19"]));
  await pending;
  await sync.flushNow();
  assert.match(requests[2], /page=new-page/);
  assert.equal(requests[3].base_version, 11);
  assert.equal(requests[3].force, false);
  assert.equal(requests[3].state.state.snapshots.at(-1), "19");
  assert.deepEqual(events, []);
});

test("divergent scores, other games and redo entries cannot replace a server checkpoint", async () => {
  for (const local of [position(["start", "11"]), position(["start", "20"], 1, "other-game"), position(["start", "20"], 0)]) {
    const { sync, requests, events } = await fixture(local, [claim, [409, { status: "conflict" }], server]);
    sync.push(local);
    await sync.flushNow();
    await sync.flushNow();
    assert.deepEqual(events, ["conflict"]);
    assert.equal(requests.length, 3);
  }
});

test("a newer scoring page still retires a stale page during conflict recovery", async () => {
  const local = position(["start", "20"]);
  const { sync, requests, events } = await fixture(local, [claim, [409, { status: "conflict" }], [409, { status: "replaced" }]]);
  sync.push(local);
  await sync.flushNow();
  assert.deepEqual(events, ["replaced"]);
  assert.equal(requests.length, 3);
});
