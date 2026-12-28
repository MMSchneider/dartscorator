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

/** Check that the home keypad routes input to visible shortcuts or active practice. */
const fs = require("fs");
const vm = require("vm");

let checks = 0;
let failures = 0;

function equal(actual, expected, label) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  }
}

function page(modalOpen = false) {
  const badges = [];
  const action = (name) => ({
    name,
    hidden: false,
    disabled: false,
    dataset: {},
    attributes: {},
    clicks: 0,
    closest(selector) {
      return selector === ".d-none" ? null : null;
    },
    getClientRects() {
      return [{}];
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    prepend(badge) {
      badge.owner = this;
      badges.push(badge);
    },
    click() {
      this.clicks++;
    },
  });
  const score = action("Score a match");
  const resume = action("Resume Game");
  const actions = [score, resume];
  const root = {
    querySelectorAll(selector) {
      if (selector === ".home-quick-key") return [...badges];
      if (selector === "[data-home-quick-action]") return actions;
      return [];
    },
  };
  const document = {
    visibilityState: "visible",
    getElementById(id) {
      return id === "settings-output" ? root : null;
    },
    querySelector(selector) {
      return selector === ".modal.show" && modalOpen ? {} : null;
    },
    createElement() {
      return {
        className: "",
        dataset: {},
        attributes: {},
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
        remove() {
          const at = badges.indexOf(this);
          if (at >= 0) badges.splice(at, 1);
        },
      };
    },
  };
  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {}
    disconnect() {}
  }
  class WebSocket {
    addEventListener() {}
  }
  const context = {
    document,
    window: {
      location: { hostname: "dartscorator.local" },
      DartScoratorApi: { pollKeys: () => new Promise(() => {}) },
    },
    MutationObserver,
    WebSocket,
    console,
    setTimeout: () => 1,
    clearTimeout() {},
    Map,
    Set,
    Promise,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync("js/homeQuickActions.js", "utf8"), context);
  return { context, badges, score, resume };
}

let test = page();
equal(test.badges.map((badge) => badge.textContent), ["1", "2"], "visible actions show sequential keypad numbers");
equal(test.context.window.DartScoratorHomeQuickActions.handleKey("1\r\n"), true, "USB keypad input activates the first action");
equal(test.score.clicks, 1, "key 1 opens Score a match");

test = page();
equal(test.context.window.DartScoratorHomeQuickActions.handleKey("2"), true, "phone keypad input activates the second action");
equal(test.resume.clicks, 1, "key 2 resumes the game");

test = page(true);
equal(test.context.window.DartScoratorHomeQuickActions.handleKey("1"), false, "a modal blocks home shortcuts");
equal(test.score.clicks, 0, "blocked shortcuts do not navigate");

test = page();
const trainingKeys = [];
test.context.window.DartTraining = { active: () => true, key: key => trainingKeys.push(key) };
["1\r\n", "O", "J", "M", "Q", "R"].some(test.context.window.DartScoratorHomeQuickActions.handleKey);
equal(trainingKeys, ["1", "O", "J", "M", "Q", "R"], "training consumes the entire keypad batch");
equal(test.score.clicks, 0, "training input never starts a match");

console.log(`home quick actions: ${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
