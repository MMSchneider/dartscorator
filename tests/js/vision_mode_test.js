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

// Run with: node tests/js/vision_mode_test.js
// js/visionMode.js: Vision 1 and Vision 2 never run together, and the scoring page knows whether a camera is in use.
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

/** The module in a page with two fake services; `calls` records every request in order. */
function load(services) {
  const calls = [];
  const events = [];
  const fetch = async (url, options = {}) => {
    const which = String(url).includes("/vision2/") ? "vision2" : "vision1";
    const service = services[which];
    const method = options.method || "GET";
    calls.push(`${method} ${which}${method === "PUT" ? " " + JSON.parse(options.body).enabled : ""}`);
    if (!service) throw new TypeError("fetch failed");
    if (service.fail && method === "PUT") return { ok: false, statusText: "Error", json: async () => ({ detail: "camera busy" }) };
    if (method === "PUT") service.enabled = JSON.parse(options.body).enabled;
    return { ok: true, json: async () => ({ enabled: service.enabled }) };
  };
  const window = {
    DartScoratorConfig: { visionProxyPath: "/vision-api/" },
    addEventListener() {},
    dispatchEvent(event) { events.push(event.detail); },
  };
  const context = {
    window, fetch, location: { href: "http://scorer.local/settings.html" }, document: { hidden: true, addEventListener() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    AbortSignal: { timeout: () => undefined }, URL, setInterval() {}, Promise, JSON,
  };
  vm.runInNewContext(fs.readFileSync("js/visionMode.js", "utf8"), context);
  return { mode: window.DartScoratorVisionMode, calls, events };
}

(async () => {
  {
    const { mode } = load({ vision1: { enabled: false }, vision2: { enabled: false } });
    equal(await mode.refresh(), { vision1: false, vision2: false }, "both off");
    equal(mode.active(), false, "nothing active while both are off");
  }
  {
    const { mode, calls } = load({ vision1: { enabled: true }, vision2: { enabled: false } });
    await mode.refresh();
    equal(mode.active(), true, "Vision 1 on means a camera is in use");
    calls.length = 0;
    const result = await mode.set("vision2", true);
    equal(result, { vision1: false, vision2: true }, "Vision 2 on switches Vision 1 off");
    const puts = calls.filter((call) => call.startsWith("PUT"));
    equal(puts, ["PUT vision1 false", "PUT vision2 true"], "the other version is stopped first");
  }
  {
    const { mode, calls } = load({ vision1: { enabled: false }, vision2: { enabled: true } });
    const result = await mode.set("vision1", true);
    equal(result, { vision1: true, vision2: false }, "Vision 1 on switches Vision 2 off");
    equal(calls.filter((call) => call.startsWith("PUT")), ["PUT vision2 false", "PUT vision1 true"], "Vision 2 is stopped first");
  }
  {
    const { mode, calls } = load({ vision1: { enabled: false }, vision2: null });
    equal(await mode.refresh(), { vision1: false, vision2: null }, "a service that does not answer is null");
    equal(mode.active(), false, "an unreachable service is not in use");
    const result = await mode.set("vision1", true);
    equal([result.vision1, calls.filter((call) => call.startsWith("PUT"))], [true, ["PUT vision1 true"]], "no request to a missing service");
  }
  {
    const { mode } = load({ vision1: { enabled: true }, vision2: { enabled: false, fail: true } });
    let message = "";
    try { await mode.set("vision2", true); } catch (error) { message = error.message; }
    equal(message, "camera busy", "a refusal is passed on as a readable error");
  }
  {
    const { mode, events } = load({ vision1: { enabled: false }, vision2: { enabled: false } });
    await mode.refresh();
    await mode.set("vision1", true);
    equal(events.length > 0 && events[events.length - 1], { vision1: true, vision2: false }, "a change is announced");
    equal(mode.active(), true, "Vision 1 on after the switch");
    await mode.set("vision1", false);
    equal(mode.active(), false, "both off after the switch");
  }
  console.log(`vision mode: ${checks} checks, ${failures} failures`);
  process.exit(failures ? 1 : 0);
})();
