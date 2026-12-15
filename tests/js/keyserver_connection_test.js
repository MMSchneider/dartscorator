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

/** Exercise the scorer’s hardware transports without a browser or physical radio. */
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

/** Simulate Nordic UART notifications, feedback fragmentation and link loss. */
async function checkBluetooth() {
  const button = {};
  const input = { async startNotifications() {} };
  const writes = [];
  const output = { async writeValueWithResponse(bytes) { writes.push(bytes); } };
  let dropped;
  const device = {
    addEventListener(type, handler) { dropped = handler; },
    removeEventListener() { dropped = null; },
    gatt: {
      async connect() { return this; },
      async getPrimaryService() { return this; },
      async getCharacteristic(id) { return id.startsWith("6e400002") ? output : input; },
      disconnect() {},
    },
  };
  context.TextEncoder = TextEncoder;
  context.window.navigator = { bluetooth: { async requestDevice() { return device; } } };
  context.enableBleKeypad(button);
  await button.onclick();
  await new Promise(setImmediate);
  const event = { target: { value: new DataView(Uint8Array.of(74).buffer) } };
  input.oncharacteristicvaluechanged(event);
  const usb = FakeWebSocket.instances[1];
  usb.emit("message", { data: '{"data":"J"}' });
  equal(throws.length, 2, "a USB copy of a BLE press is ignored");
  equal(throws[1], 20, "BLE forwards keypad characters");
  const payload = { cmd: "displayPlayer", playerName: "Jürgen" };
  context.sendToKeyserver(payload);
  await new Promise(setImmediate);
  equal(writes.every(bytes => bytes.length <= 20), true, "writes fit the minimum ATT payload");
  equal(Buffer.concat(writes).toString().endsWith(JSON.stringify(payload) + "\n"), true, "feedback retains UTF-8 and framing");
  dropped();
  input.oncharacteristicvaluechanged(event);
  usb.emit("message", { data: '{"data":"1"}' });
  equal(throws.length, 3, "stale notifications are ignored");
  equal(throws[2], 1, "USB resumes on loss");
  await reconnect();
  input.oncharacteristicvaluechanged(event);
  equal(throws[3], 20, "reconnect restores notifications");
  await button.onclick();
  equal(reconnect, null, "manual disconnect cancels retries");
}

checkBluetooth().then(() => {
  console.log(`keyserver connection: ${checks} checks, ${failures} failures`);
  process.exitCode = failures ? 1 : 0;
});
