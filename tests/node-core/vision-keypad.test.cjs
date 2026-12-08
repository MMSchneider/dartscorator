// Dart Scorator - Your darts night, on the big screen.
// Copyright (C) 2026 Mike Schneider
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

// Behavior of the Vision test-turn keypad controller (js/visionKeypad.js) without a browser or a keypad.
"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const window = {};
vm.runInNewContext(readFileSync(join(__dirname, "../../js/visionKeypad.js"), "utf8"), { window, setTimeout, clearTimeout, JSON });
const { create, helpers } = window.VisionKeypad;

const dart = (id, code, extra = {}) => ({ id, code, score: 0, manual: false, decision: "pending", doubtful: false, ...extra });

/** A controller over a mutable turn that records what it sends to the keypad and which actions it runs. */
function setup(darts, running = true) {
  const turn = { running, turnId: "turn", darts };
  const sent = [], calls = [];
  const actions = {
    add: async (code) => { calls.push(["add", code]); },
    correct: async (id, code) => { calls.push(["correct", id, code]); },
    remove: async (id) => { calls.push(["remove", id]); },
    confirmAll: async () => { calls.push(["confirm"]); },
    recheck: async () => { calls.push(["recheck"]); return false; },
  };
  const keypad = create({ getTurn: () => turn, actions, send: (payload) => sent.push(payload) });
  const lastDisplay = () => [...sent].reverse().find((payload) => payload.cmd === "displayPlayer");
  const blinking = () => {
    const start = sent.map((payload) => payload.cmd).lastIndexOf("blinkingOff");
    return sent.slice(start).filter((payload) => payload.cmd === "blink").map((payload) => [Number(payload.ledNumber), payload.r + "," + payload.g + "," + payload.b]);
  };
  return { keypad, turn, sent, calls, lastDisplay, blinking };
}

test("fields, keys and display texts follow the keypad layout", () => {
  assert.equal(helpers.codeFor("J", 3), "T20");
  assert.equal(helpers.codeFor("0", 2), "D10");
  assert.equal(helpers.codeFor("K", 1), "Outer Bull");
  assert.equal(helpers.codeFor("K", 2), "Bull");
  assert.equal(helpers.codeFor("M"), "Miss");
  assert.equal(helpers.codeFor("Q"), null);
  assert.deepEqual([...helpers.ledsFor("T20")], [20, 25]);
  assert.deepEqual([...helpers.ledsFor("Bull")], [21, 24]);
  assert.deepEqual([...helpers.ledsFor("S5")], [5]);
  assert.deepEqual([helpers.boxText("S5"), helpers.boxText("D16"), helpers.boxText("Outer Bull"), helpers.boxText("Miss")], ["5", "D16", "25", "MISS"]);
});

test("darts that still need a look flash, doubtful ones in red, and the display lists them", () => {
  const { keypad, lastDisplay, blinking } = setup([dart("a", "T20"), dart("b", "S5", { doubtful: true }), dart("c", "D1", { decision: "accept" })]);
  keypad.render(true);
  assert.deepEqual(blinking(), [[20, "0,200,60"], [25, "0,200,60"], [5, "255,40,40"]]);
  const display = lastDisplay();
  assert.deepEqual([display.box1, display.box2, display.box3], ["T20", "5", "D1"]);
  assert.deepEqual([display.color1, display.color2, display.color3], ["green", "red", "black"]);
});

test("pressing a flashing key selects the dart and the next dart typed replaces it", async () => {
  const { keypad, calls, lastDisplay, blinking } = setup([dart("a", "T20"), dart("b", "S5")]);
  await keypad.press("J");
  assert.equal(keypad.selected, "a");
  assert.equal(lastDisplay().playerName, "FIX DART 1");
  assert.deepEqual(blinking().filter(([, color]) => color === "255,255,255").map(([led]) => led), [20, 25]);
  await keypad.press("O");
  await keypad.press("I");
  assert.deepEqual(calls, [["correct", "a", "T19"]]);
  assert.equal(keypad.selected, null);
  assert.equal(keypad.multiplier, 1);
});

test("two darts on one number are told apart with Next", async () => {
  const { keypad, calls } = setup([dart("a", "S20"), dart("b", "S20")]);
  await keypad.press("J");
  assert.equal(keypad.selected, "a");
  await keypad.press("P");
  assert.equal(keypad.selected, "b");
  await keypad.press("J");
  assert.deepEqual(calls, [["correct", "b", "S20"]]);
});

test("a key without a dart adds one, and Double or Triple first always adds", async () => {
  const { keypad, calls, lastDisplay } = setup([dart("a", "S20")]);
  await keypad.press("3");
  await keypad.press("N");
  assert.equal(lastDisplay().playerName, "DOUBLE");
  await keypad.press("J");
  await keypad.press("K");
  assert.deepEqual(calls, [["add", "S3"], ["add", "D20"], ["add", "Outer Bull"]]);
});

test("Next walks through the darts and then the empty slot, which adds a dart", async () => {
  const { keypad, calls, lastDisplay } = setup([dart("a", "S20")]);
  await keypad.press("P");
  assert.equal(keypad.selected, "a");
  await keypad.press("P");
  assert.equal(keypad.selected, "+");
  assert.equal(lastDisplay().playerName, "ADD DART");
  await keypad.press("J");
  assert.deepEqual(calls, [["add", "S20"]]);
  await keypad.press("P");
  await keypad.press("P");
  await keypad.press("P");
  assert.equal(keypad.selected, null);
});

test("a full turn refuses another dart", async () => {
  const { keypad, calls, lastDisplay } = setup([dart("a", "S1"), dart("b", "S2"), dart("c", "S3")]);
  await keypad.press("N");
  await keypad.press("J");
  assert.deepEqual(calls, []);
  assert.equal(lastDisplay().playerName, "FULL");
  keypad.reset();
});

test("Undo removes the chosen or the last dart, OK confirms all, L checks the board", async () => {
  const { keypad, calls, lastDisplay } = setup([dart("a", "S1"), dart("b", "S2")]);
  await keypad.press("Q");
  await keypad.press("P");
  await keypad.press("Q");
  await keypad.press("R");
  await keypad.press("L");
  assert.deepEqual(calls, [["remove", "b"], ["remove", "a"], ["confirm"], ["recheck"]]);
  assert.equal(lastDisplay().playerName, "NO NEW DART");
  keypad.reset();
});

test("nothing happens while no test turn runs, and the keypad shows its home screen", async () => {
  const { keypad, calls, sent } = setup([dart("a", "S1")], false);
  assert.equal(await keypad.press("J"), false);
  keypad.render(true);
  assert.deepEqual(calls, []);
  assert.deepEqual(sent.map((payload) => payload.cmd), ["blinkingOff", "home"]);
});

test("a failing action is reported and leaves no selection behind", async () => {
  const messages = [];
  const turn = { running: true, turnId: "t", darts: [dart("a", "S1")] };
  const keypad = create({ getTurn: () => turn, send: () => {}, notify: (text, kind) => messages.push([text, kind]),
    actions: { add: async () => { throw new Error("The test turn changed."); }, correct: async () => {}, remove: async () => {}, confirmAll: async () => {}, recheck: async () => false } });
  await keypad.press("3");
  assert.deepEqual(messages, [["The test turn changed.", "error"]]);
  assert.equal(keypad.selected, null);
});
