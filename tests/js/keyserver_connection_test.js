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

const fs = require("fs");
const vm = require("vm");

let checks = 0;
let failures = 0;

function equal(actual, expected, label) {
  checks++;
  if (actual !== expected) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${expected}\n  actual:   ${actual}`);
  }
}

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
    DartScoratorChannel: { hardwareKeypad: true },
    DartScoratorMatchMode: null,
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

context.processKeypadData("J\r\n");
equal(throws[0], 20, "a USB keypad character is still mapped to its dart value");

console.log(`keyserver connection: ${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
