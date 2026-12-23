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

/** Exercise independent tournament identities and board-specific keypad menus without a browser. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

/** Load a board or scorer with the same physical browser ID and an isolated window. */
function lane(board, match = "", embedded = true, sessionStorage) {
  const box = {};
  const root = { querySelector: () => ({ open: false }) };
  const location = {
    search: `?t=5&board=${board}&lane=1${match}`,
    replace(url) { this.destination = url; },
  };
  const window = {
    location, frameElement: embedded ? { dataset: { splitBoard: String(board) } } : null,
    TournamentView: { esc: String },
  };
  const document = {
    body: { classList: { contains: () => true } },
    getElementById: id => id === "b-root" ? root : box,
  };
  const context = vm.createContext({
    window, location, document, URLSearchParams, sessionStorage, localStorage: { getItem: () => "a".repeat(40) },
  });
  for (const name of ["channel", "device", "splitBoard"]) {
    vm.runInContext(fs.readFileSync(`js/${name}.js`, "utf8"), context);
  }
  return { window, box, location };
}

test("scoring IDs are distinct, bounded and stable from list to game", () => {
  const first = lane(1).window.DartScoratorDevice.id;
  assert.equal(first.length, 40);
  assert.equal(first, lane(1, "&m=23").window.DartScoratorDevice.id);
  assert.notEqual(first, lane(2).window.DartScoratorDevice.id);
  assert.equal(lane(1, "", false).window.DartScoratorDevice.id, "a".repeat(40));
  assert.equal(lane(2, "&m=24").window.DartScoratorMatch.channel, "t5-b2");
});

test("Undo cancels, assigned matches stay local and renumbering preserves the preview", () => {
  const { window, box, location } = lane(2);
  const data = {
    tournament: { id: 5, status: "running" },
    players: ["Ana", "Ben", "Cal", "Dee"].map((name, id) => ({ id, name })),
    matches: [
      { id: 10, board: 1, status: "ready", p1_id: 0, p2_id: 2 },
      { id: 11, board: null, status: "ready", p1_id: 0, p2_id: 1 },
      { id: 12, board: 2, status: "ready", p1_id: 2, p2_id: 3 },
    ],
  };
  const render = () => window.SplitBoard.queue(data, 2, () => {}, () => {});
  render();
  window.boardMenuKey(1);
  assert.match(box.innerHTML, /Ana.*Ben/);
  window.boardMenuKey("Q");
  assert.doesNotMatch(box.innerHTML, /preview/);
  window.boardMenuKey(2);
  data.matches[1].board = 1;
  render();
  assert.match(box.innerHTML, /Cal.*Dee/);
  window.boardMenuKey("R");
  assert.equal(location.destination, "game.html?t=5&m=12&board=2&lane=1");
});

test("split host and embedded boards use 100% without changing the saved scale", () => {
  for (const embedded of [false, true]) {
    let saved = "180";
    const style = { setProperty(key, value) { this[key] = value; } };
    const window = {
      frameElement: embedded ? { dataset: { splitBoard: "2" } } : null,
      addEventListener() {}, dispatchEvent() {},
    };
    const document = {
      documentElement: { style, toggleAttribute() {} },
      querySelectorAll: () => [], getElementById: () => null, addEventListener() {},
    };
    vm.runInNewContext(fs.readFileSync("js/uiScale.js", "utf8"), {
      window, document, Event, CustomEvent, localStorage: { getItem: () => saved, setItem(key, value) { saved = value; } },
    });
    const scale = window.DartScoratorUIScale;
    assert.equal(style.zoom, embedded ? "100%" : "180%");
    if (!embedded) scale.enterSplitView();
    scale.set(80);
    assert.equal(saved, "180");
    assert.equal(scale.get(), 100);
    assert.equal(style.zoom, "100%");
    assert.equal(style["--ui-scale"], "1");
  }
});

test("the scoring keypad follows only the selected board across queue and match navigation", () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const board = lane(1, "", true, storage).window.DartScoratorChannel;
  assert.equal(board.screenKeypad, false);
  board.screenKeypad = true;
  assert.equal(lane(1, "&m=23", true, storage).window.DartScoratorChannel.screenKeypad, true);
  assert.equal(lane(2, "&m=24", true, storage).window.DartScoratorChannel.screenKeypad, false);
  assert.equal(lane(1, "&m=23", false, storage).window.DartScoratorChannel.screenKeypad, false);
  board.screenKeypad = false;
  assert.equal(lane(1, "", true, storage).window.DartScoratorChannel.screenKeypad, false);
  const offline = lane(2).window.DartScoratorChannel;
  offline.screenKeypad = true;
  assert.equal(offline.screenKeypad, true);
});
