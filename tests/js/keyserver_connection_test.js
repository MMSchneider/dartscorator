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

/** Verify hardware keypad channel selection, WebSocket routing and wire key handling. */
const fs = require("fs");
const vm = require("vm");

let checks = 0;
let failures = 0;

/** Record an assertion while allowing the other connection checks to run. */
function equal(actual, expected, label) {
  checks++;
  if (actual !== expected) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${expected}\n  actual:   ${actual}`);
  }
}

const channelSource = fs.readFileSync("js/channel.js", "utf8");
const preferences = new Map();
/** Resolve a page's channel while retaining the same browser preference across page loads. */
function channelFrom(search) {
  const window = {
    location: { hostname: "dartscorator.local", search },
    localStorage: { getItem: key => preferences.get(key), setItem: (key, value) => preferences.set(key, value) },
  };
  vm.runInNewContext(channelSource, { window, URLSearchParams });
  return window.DartScoratorChannel;
}

const board1 = channelFrom("?t=1&board=1");
equal(board1.hardwareKeypad, true, "Board 1 enables the keypad by default on a LAN address");
equal(channelFrom("?t=1&m=3&board=1").hardwareKeypad, true, "a direct Board 1 scoring link also enables it");
equal(channelFrom("?t=1&m=4&board=2&hw=1").hardwareKeypad, false, "Board 2 never subscribes to hardware keys");
board1.setHardwareKeypad(false);
equal(channelFrom("?t=1&m=3&board=1").hardwareKeypad, false, "Board 1 scoring respects the saved opt-out");
equal(channelFrom("?t=1&m=3&board=1&hw=1").hardwareKeypad, true, "previously issued opt-in links still work");
equal(channelFrom("").hardwareKeypad, true, "the main scoring page still uses the hardware keypad");
board1.setHardwareKeypad(true);
equal(channelFrom("?t=1&m=3&board=1").hardwareKeypad, true, "Board 1 hardware input can be enabled again");

global.window = { location: { hostname: "dartscorator.local" } };
const GameData = require("../../js/GameData.js");
const connectionConfig = new GameData();
equal(connectionConfig.websocketServer, "ws://dartscorator.local:8080", "the game config uses the web server host");
equal(connectionConfig.websocketServerFallback, "ws://localhost:8080", "the game config keeps a kiosk fallback");
global.window.DartScoratorConfig = { keyserverPort: 8181 };
const customConnectionConfig = new GameData();
equal(customConnectionConfig.websocketServer, "ws://dartscorator.local:8181", "the configured keypad port reaches remote scoring browsers");
equal(customConnectionConfig.websocketServerFallback, "ws://localhost:8181", "the configured keypad port reaches the local kiosk");
global.window.location = { hostname: "dartscorator.local", host: "dartscorator.local:8443", protocol: "https:" };
global.window.DartScoratorConfig.keyserverProxyPath = "/keyserver-ws";
const proxiedConnection = new GameData();
equal(proxiedConnection.websocketServer, "wss://dartscorator.local:8443/keyserver-ws", "the proxy uses the scoring page origin");
equal(proxiedConnection.websocketServerFallback, proxiedConnection.websocketServer, "proxy reconnects stay on the page origin");
delete global.window;

/** Track socket creation and let the test deliver bridge events without a serial device. */
class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    this.listeners = {};
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }

  emit(type, event = {}) {
    (this.listeners[type] || []).forEach((listener) => listener(event));
  }

  send() {}
}

let reconnect = null;
const throws = [];
const context = {
  console: { log() {}, error() {} },
  window: {
    location: { hostname: "dartscorator.local" },
    DartScoratorChannel: channelFrom("?t=1&m=3&board=1"),
    DartScoratorMatchMode: { active: true },
  },
  gameData: {
    websocketServer: "ws://dartscorator.local:8080",
    websocketServerFallback: "ws://localhost:8080",
    keyserverConnected: false,
    handleThrow(value) {
      throws.push(value);
    },
    undo() {},
    redo() {},
  },
  WebSocket: FakeWebSocket,
  handleMultiplier() {},
  DartScoratorResult: { ok() {} },
  setTimeout(callback) {
    reconnect = callback;
    return 1;
  },
  clearTimeout() {
    reconnect = null;
  },
};

vm.createContext(context);
vm.runInContext(fs.readFileSync("js/keyserverConnect.js", "utf8"), context);

context.listenToKeyserver();
equal(FakeWebSocket.instances[0].url, "ws://dartscorator.local:8080", "the keypad uses the scoring page host first");

FakeWebSocket.instances[0].readyState = FakeWebSocket.CLOSED;
FakeWebSocket.instances[0].emit("close");
equal(typeof reconnect, "function", "a closed keypad connection schedules a retry");
reconnect();
equal(FakeWebSocket.instances[1].url, "ws://localhost:8080", "the retry uses the Pi kiosk fallback");

FakeWebSocket.instances[1].readyState = FakeWebSocket.OPEN;
FakeWebSocket.instances[1].emit("open");
FakeWebSocket.instances[1].emit("message", { data: JSON.stringify({ type: "keypress", data: "J\r\n" }) });
equal(throws[0], 20, "the tournament scorer applies a USB keypad character received from the bridge");

console.log(`keyserver connection: ${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
