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
const { EventEmitter } = require("node:events");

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
  static CLOSING = 2;
  static CLOSED = 3;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    this.listeners = {};
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }

  emit(type, event = {}) {
    (this.listeners[type] || []).forEach((listener) => listener(event));
  }

  /** Deliver a bridge JSON message to the scorer. */
  receive(message) {
    this.emit("message", { data: JSON.stringify(message) });
  }

  /** Simulate a clean disconnect when a single checkbox is cleared. */
  close() {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit("close");
  }

  send(message) {
    this.sent.push(JSON.parse(message));
  }
}

let reconnect = null;
const throws = [];
const context = {
  console: { log() {}, error() {} },
  window: {
    location: { hostname: "dartscorator.local" },
    DartScoratorChannel: { channel: "t1-b2", board: 2, isMain: false },
    DartScoratorMatchMode: { active: true },
  },
  document: { getElementById: () => null },
  gameData: {
    websocketServer: "ws://dartscorator.local:8080",
    websocketServerFallback: "ws://localhost:8080",
    keyserverConnected: false,
    updateKeyserverDisplay() {},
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

// Between matches the same transport selects pairings and cannot record darts.
const choices = [];
context.window.boardMenuKey = key => choices.push(key);
for (const wire of ["1", "Q", "I", "J", "R"]) context.processKeypadData(wire);
equal(choices.join(","), "1,Q,19,20,R", "pairing numbers, Undo, pagination and OK use the board keypad");
equal(throws.length, 0, "menu input never reaches scoring");
delete context.window.boardMenuKey;

context.listenToKeyserver();
equal(FakeWebSocket.instances[0].url, "ws://dartscorator.local:8080", "the keypad uses the scoring page host first");

FakeWebSocket.instances[0].readyState = FakeWebSocket.CLOSED;
FakeWebSocket.instances[0].emit("close");
equal(typeof reconnect, "function", "a closed keypad connection schedules a retry");
reconnect();
equal(FakeWebSocket.instances[1].url, "ws://localhost:8080", "the retry uses the Pi kiosk fallback");

const peer = FakeWebSocket.instances[1];
peer.readyState = FakeWebSocket.OPEN;
peer.receive({ type: "keypad-status", scoringAssignment: true, connected: true });
equal(peer.sent[0].action, "scorer-join", "the scoring page subscribes to assignment updates");
equal(peer.sent[0].channel, "t1-b2", "the subscription identifies its own board");
peer.receive({ type: "keypad-assignment", channel: "t1-b1", here: false });
peer.receive({ type: "keypress", data: "J" });
equal(throws.length, 0, "Board 2 ignores input while Board 1 owns the keypad");
/** Minimal checkbox DOM for exercising actual picker events and label text. */
function element() {
  return { dataset: {}, children: [], append(...items) { this.children.push(...items); },
    replaceChildren() { this.children = []; } };
}
const selector = element();
context.document.createElement = element;
const boxes = () => selector.children.filter(row => row.children.length).map(row => row.children[0]);
/** Exercise the checkbox event, including rerenders after a claim. */
function check(name, checked = true) {
  const box = boxes().find(item => item.value === name);
  if (!box || box.disabled) throw new Error("Missing or unavailable checkbox " + name);
  box.checked = checked;
  box.onchange();
}
context.document.getElementById = name => name === "hardware-keypad" ? selector : null;

context.location = { protocol: "http:", host: "localhost:3000" };
const saved = new Map();
context.localStorage = context.sessionStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
context.initPicker();
check("USB keypad");
equal(peer.sent.at(-1).action, "scorer-use", "the picker asks the bridge to move the keypad here");
peer.receive({ type: "keypad-assignment", channel: "t1-b2", here: true });
peer.receive({ type: "keypress", data: "J\r\n" });
equal(throws[0], 20, "the tournament scorer applies a USB keypad character received from the bridge");
peer.receive({ type: "keypad-assignment", channel: "t1-b1", here: false });
peer.receive({ type: "keypress", data: "J" });
equal(throws.length, 1, "Board 2 stops scoring when the keypad moves away");

/** Run the real bridge handlers with in-memory WebSocket clients and no serial hardware. */
function verifyBridgeAssignment() {
  const bridge = new EventEmitter();
  bridge.clients = new Set();
  const serialWrites = [];
  const modules = {
    serialport: {},
    "@serialport/parser-readline": {},
    ws: { OPEN: 1, Server: function () { return bridge; } },
    fs, path: require("node:path"), os: require("node:os"),
  };
  const bridgeContext = vm.createContext({
    require: name => modules[name],
    process: { env: {}, on() {} },
    console: { log() {} },
    serialWrites,
    setInterval() {},
  });
  vm.runInContext(fs.readFileSync("RP5/server/keyserver.js", "utf8"), bridgeContext);
  vm.runInContext("sendDataToSerial = data => serialWrites.push(data)", bridgeContext);

  /** Connect a scorer and collect only the bridge's messages to that socket. */
  function connect(channel) {
    const client = new EventEmitter();
    const received = [];
    client.readyState = 1;
    client.send = message => received.push(JSON.parse(message));
    bridge.clients.add(client);
    bridge.emit("connection", client);
    const control = (action, id) => client.emit("message", JSON.stringify({ type: "keypad-control", action, channel, id }));
    control("scorer-join");
    return {
      control,
      command: cmd => client.emit("message", JSON.stringify({ cmd })),
      assigned: () => received.filter(message => message.type === "keypad-assignment").at(-1).here,
      keys: () => received.filter(message => message.type === "keypress").map(message => message.data).join(""),
      close() {
        bridge.clients.delete(client);
        client.emit("close");
      },
    };
  }

  vm.runInContext(`
    const adapter = { isOpen: true, write: line => serialWrites.push(line) };
    handles.set("test", adapter);
    probeKeypad(adapter);
    serialLine(adapter, "test", "DS:fw:DartKeyboard-Classic-USB-WLAN:1.0.0");
    serialLine(adapter, "test", "DS:link:AABBCCDD0001:fallback");
    serialLine(adapter, "test", "DS:panel:100:123456:wlan");
    serialLine(adapter, "test", "DS:panel:256:0:usb");
    handleControlMessage({}, { action: "panel", id: "test", panel: "DS:panel:0:0:usb" });
    handleControlMessage({}, { action: "panel", id: "test", panel: "DS:panel:0:16777216:usb" });
    handles.delete("test");
    serialLine(adapter, "test", "DS:link:AABBCCDD0001:wlan");
  `, bridgeContext);
  equal(vm.runInContext("adapter.firmware.version", bridgeContext), "1.0.0", "read the serial firmware version");
  equal(vm.runInContext("adapter.panel", bridgeContext), "DS:panel:100:123456:wlan", "ignore invalid LED reports");
  equal(serialWrites.pop(), "DS:panel:0:0:usb\n", "forward validated preferences only");
  equal(serialWrites.pop(), "DS?link\n", "the bridge probes a connected port");
  equal(vm.runInContext("adapter.keypadLink.route", bridgeContext), "fallback", "ignore stale route reports");
  const main = connect("main");
  const first = connect("t1-b1");
  const second = connect("t1-b2");
  equal(main.assigned(), true, "the main scorer can use the keypad before a board claims it");
  equal(first.assigned(), false, "Board 1 has no special ownership");
  first.control("scorer-use");
  vm.runInContext('routeKeypress("J")', bridgeContext);
  first.command("first-screen");
  second.control("scorer-use");
  first.control("scorer-release");
  first.command("previous-screen");
  second.command("second-screen");
  vm.runInContext('routeKeypress("A")', bridgeContext);
  equal(main.keys(), "", "the main scorer receives no hardware darts after a tournament board takes over");
  equal(first.keys(), "J", "Board 1 receives only the dart before the handoff");
  equal(second.keys(), "A", "Board 2 owns the keypad despite the previous owner's late release");
  equal(serialWrites.map(value => JSON.parse(value).cmd).join(","), "first-screen,second-screen",
    "only the current scorer can update the physical keypad's display or LEDs");
  second.close();
  const next = connect("t1-b2");
  vm.runInContext('routeKeypress("K")', bridgeContext);
  equal(next.keys(), "K", "the next match on the selected board inherits the assignment");
  next.control("scorer-release");
  vm.runInContext('routeKeypress("J")', bridgeContext);
  equal(next.keys(), "K", "releasing the keypad leaves no active scorer");
  vm.runInContext('profiles.set("left", {debounce:500}); profiles.set("right", {debounce:500})', bridgeContext);
  first.control("scorer-use", "left");
  next.control("scorer-use", "right");
  first.control("scorer-use", "right");
  vm.runInContext('routeKeypress("J","left");routeKeypress("J","left");routeKeypress("Q","left");routeKeypress("J","right")', bridgeContext);
  equal(first.keys(), "JJQ", "USB debounces only identical keys without losing the previous assignment on conflict");
  equal(next.keys(), "KJ", "another serial keypad independently accepts the same key");

  // Model a classic CP210x and an S3 UART on the same host during Web Serial setup.
  vm.runInContext(`
    availablePorts = [
      { path: "/dev/ttyUSB0", vendorId: "10c4", productId: "ea60" },
      { path: "/dev/ttyACM0", vendorId: "1a86", productId: "55d3" }
    ];
    profiles.get("left").path = availablePorts[1].path;
    profiles.get("right").path = availablePorts[0].path;
    handles.set("left", { isOpen: true, close(done) { done(); } });
    handles.set("right", adapter);
    handleControlMessage({ localSetup: true }, { action: "setup-usb", pause: true,
      usbVendorId: 0x1a86, usbProductId: 0x55d3 });
  `, bridgeContext);
  equal(vm.runInContext('handles.has("left")', bridgeContext), false, "release the requested S3 port");
  equal(vm.runInContext('handles.has("right")', bridgeContext), true, "keep the classic port open");
  equal(vm.runInContext('availablePorts.map(heldForSetup).join()', bridgeContext), "false,true", "only hold the selected adapter during rescan");
  equal(vm.runInContext('setupId = "right"; heldForSetup(availablePorts[1], "left")', bridgeContext), false,
    "a firmware upgrade does not hold a different profile with matching USB IDs");
  equal(vm.runInContext('heldForSetup(availablePorts[0], "right")', bridgeContext), true,
    "a firmware upgrade holds the identified keypad");
  equal(vm.runInContext('setupUntil = 0; heldForSetup(availablePorts[1])', bridgeContext), false, "expired setup permits reconnect");
}

verifyBridgeAssignment();

/** Simulate Nordic UART notifications, feedback fragmentation and link loss. */
async function checkBluetooth() {
  throws.length = 0;
  peer.receive({ type: "keypad-assignment", channel: "t1-b2", here: true });
  peer.receive({ type: "keypress", data: "J" });
  check("USB keypad", false);
  const input = { async startNotifications() {} };
  const writes = [];
  const output = { async writeValueWithResponse(bytes) { writes.push(bytes); } };
  let dropped;
  const device = { id: "ble1", name: "Blue",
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
  context.navigator = context.window.navigator;
  vm.runInContext(fs.readFileSync("js/bluetoothKeypads.js", "utf8"), context);
  await context.pairBluetoothKeypad();
  await new Promise(setImmediate);
  const event = { target: { value: new DataView(Uint8Array.of(74).buffer) } };
  input.oncharacteristicvaluechanged(event);
  const usb = FakeWebSocket.instances[1];
  usb.emit("message", { data: '{"type":"keypress","data":"J"}' });
  equal(throws.length, 2, "a USB copy of a BLE press is ignored");
  equal(throws[1], 20, "BLE forwards keypad characters");
  const payload = { cmd: "displayPlayer", playerName: "Jürgen" };
  context.sendToKeyserver(payload);
  await new Promise(setImmediate);
  equal(writes.every(bytes => bytes.length <= 20), true, "writes fit the minimum ATT payload");
  equal(Buffer.concat(writes).toString().endsWith(JSON.stringify(payload) + "\n"), true, "feedback retains UTF-8 and framing");
  dropped();
  input.oncharacteristicvaluechanged(event);
  usb.emit("message", { data: '{"type":"keypress","data":"1"}' });
  equal(throws.length, 2, "stale BLE notifications and unrelated serial input are ignored");
  await reconnect();
  input.oncharacteristicvaluechanged(event);
  equal(throws[2], 20, "reconnect restores notifications");
  check("Blue", false);
  equal(reconnect, null, "manual disconnect cancels retries");
  input.oncharacteristicvaluechanged(event);
  equal(throws.length, 3, "released Bluetooth devices cannot score");
  equal(context.gameData.keyserverConnected, false, "the previous board loses feedback access");
}

/** Verify exclusive scoring and feedback through a radio outage with a connected USB bridge. */
function checkWlan() {
  context.listenToKeyserver();
  const client = FakeWebSocket.instances.at(-1);
  client.readyState = FakeWebSocket.OPEN;
  client.onopen();
  equal(client.sent[0].channel, "t1-b2", "WLAN registers the scoring channel");
  const id = "AABBCCDD0001";
  const send = msg => client.receive(msg);
  const inventory = (selected, online) => send({ type: "pads", selected, pads: [{ name: "Left", id, online }] });
  inventory("", true);
  equal(client.sent.length, 1, "a tournament screen must explicitly select its keypad");
  check("Left");
  equal(client.sent.at(-1).id, id, "selection uses the stable ID");
  inventory(id, true);
  peer.receive({ type: "keypad-assignment", channel: "t1-b2", here: true });
  const before = throws.length;
  peer.receive({ type: "keypress", data: "J" });
  send({ type: "key", id, key: "J" });
  equal(throws.length, before + 1, "an unrelated USB port cannot override WLAN");
  context.sendToKeyserver({ cmd: "home" });
  equal(client.sent.at(-1).id, id, "WLAN feedback targets the selected device");
  inventory(id, false);
  peer.receive({ type: "keypress", data: "J" });
  equal(throws.length, before + 1, "USB cannot score on an offline WLAN assignment");
  inventory(id, true);
  send({ type: "key", id, key: "K" });
  equal(throws.at(-1), 25, "reconnecting restores the selected device");
  // WLAN remains authenticated throughout the serial takeover.
  const report = route => peer.receive({ type: "keypad-status", scoringAssignment: true, connected: true,
    pads: [{ id: "other", name: "Right USB", hardwareId: "AABBCCDD0002", route: "fallback", online: true },
      { id: "wired", name: "Left USB", hardwareId: id, route, online: true }] });
  report("fallback");
  equal(boxes().filter(box => box.value.startsWith("Left")).length, 1, "one checkbox for the physical device");
  equal(peer.sent.at(-1).action, "scorer-use", "request the fallback port");
  equal(peer.sent.at(-1).id, "wired", "match the paired hardware ID");
  peer.receive({ type: "keypad-assignment", id: "wired", channel: "t1-b2", here: true });
  const count = throws.length;
  inventory(id, true);
  send({ type: "key", id, key: "J" });
  peer.receive({ type: "keypress", id: "other", data: "J" });
  peer.receive({ type: "keypress", id: "wired", data: "1" });
  equal(throws.length, count + 1, "only the matching fallback port scores");
  equal(throws.at(-1), 1, "accept wired input");
  context.sendToKeyserver({ cmd: "home" });
  equal(peer.sent.at(-1).cmd, "home", "feedback follows fallback");
  report("wlan");
  equal(peer.sent.filter(msg => msg.action).at(-1).action, "scorer-release", "release USB after WLAN returns");
  peer.receive({ type: "keypad-status", scoringAssignment: true,
    pads: [{ id: "wired", name: "Left USB", online: false }] });
  equal(boxes().filter(box => box.value.startsWith("Left")).length, 1, "an unplugged adapter retains its paired name");
  peer.receive({ type: "keypad-status", scoringAssignment: true, connected: true });
  equal(JSON.parse(saved.get("dartscorator.keypad:t1-b2"))[0].ids[0], "wifi:" + id, "the saved choice is board specific");
  check("Left", false);
  check("USB keypad");
  inventory("", true);
  peer.receive({ type: "keypad-assignment", channel: "t1-b2", here: true });
  peer.receive({ type: "keypress", data: "1" });
  equal(throws.at(-1), 1, "releasing WLAN restores USB");
}

/** Drive the real X01 queue from two assigned USB sockets. Capture playback per output
 * and advance the queue without real speakers or delays. Repeated visits must remain audible.
 */
async function checkVisitAudio(first, second) {
  const clips = [];
  const timers = new Set();
  const game = vm.createContext({
    window: { location: {}, DartScoratorResult: { hide() {} } },
    document: { addEventListener() {}, getElementById() { return null; } },
    console: { log() {}, warn() {}, error: console.error },
    AbortController, clips,
    setTimeout(callback) { timers.add(callback); return callback; },
    clearTimeout(callback) { timers.delete(callback); },
    addLiveEvent() {}, pushLiveState() {}, updatePlayerCards2() {},
    blinkingOff: context.blinkingOff, blinkButton: context.blinkButton,
  });
  for (const file of ["GameData", "finishes", "audio", "game"]) {
    vm.runInContext(fs.readFileSync("js/" + file + ".js", "utf8"), game);
  }
  const previous = context.gameData;
  context.gameData = vm.runInContext(`
    window.DartFinishes = DartFinishes;
    gameData = new GameData();
    gameData.players = [{ id: 1, name: "First" }];
    gameData.updateKeyserverDisplay = gameData.calculateCheckout = gameData.updateMultiplierButtons = () => {};
    gameData.gameInit();
    gameData.speechType = "WAV";
    soundSettings = { output: "browser", caller: { id: "classic", scores: [26] },
      events: [{ id: "classical", selected: "default", playback: { path: "classic.wav" } }] };
    refreshSoundSettings = async () => {};
    playInBrowser = async file => { clips.push("browser:" + file); return "ok"; };
    playOnServer = async file => { clips.push("device:" + file); return {}; };
    gameData;
  `, game);
  try {
    for (const [socket, id, mode, outputs] of [
      [first, "p1", "browser", ["browser"]],
      [second, "p2", "auto", ["device"]],
      [first, "p1", "both", ["browser", "device"]],
    ]) {
      vm.runInContext("soundSettings", game).output = mode;
      clips.length = 0;
      for (const data of ["5", "J", "1"]) socket.receive({ type: "keypress", id, data });
      for (let i = 0; i < 10 && game.window.gameCommentaryAudioBusy(); i++) {
        await new Promise(resolve => setImmediate(resolve));
        for (const callback of [...timers]) {
          timers.delete(callback);
          callback();
        }
      }
      const expected = ["classic.wav", "audio/packs/classic/scores/26.wav"]
        .flatMap(file => outputs.map(output => output + ":" + file));
      equal(clips.join(), expected.join(), id + " plays one Classic and score per output in " + mode);
    }
  } finally {
    context.gameData = previous;
  }
}

/** Two ports and two radios may feed a game, with feedback and independent releases. */
async function checkMultiple() {
  check("USB keypad", false);
  const radio = FakeWebSocket.instances.at(-1);
  const usbStatus = { type: "keypad-status", scoringAssignment: true, pads: [
    { id: "p1", name: "One", online: true }, { id: "p2", name: "Two", online: true },
    { id: "p3", name: "Busy", channel: "t1-b1", online: true }] };
  peer.receive(usbStatus);
  const pads = [{ id: "r1", name: "Three", online: true }, { id: "r2", name: "Four", online: true }];
  radio.receive({ type: "pads", selected: "", pads });
  equal(boxes().find(item => item.value === "Busy").disabled, true, "cannot steal another board's device");
  check("One");
  peer.receive({ type: "keypad-assignment", id: "p1", here: true });
  check("Two");
  const extra = FakeWebSocket.instances.at(-1);
  extra.readyState = FakeWebSocket.OPEN;
  extra.receive(usbStatus);
  equal(extra.sent.at(-1).id, "p2", "additional subscription requests its own port");
  extra.receive({ type: "keypad-assignment", id: "p2", here: true });
  await checkVisitAudio(peer, extra);
  check("Three");
  radio.receive({ type: "pads", selected: "r1", pads });
  check("Four");
  const extraRadio = FakeWebSocket.instances.at(-1);
  extraRadio.readyState = FakeWebSocket.OPEN;
  extraRadio.onopen();
  extraRadio.receive({ type: "pads", selected: "", pads });
  extraRadio.receive({ type: "pads", selected: "r2", pads });
  const start = throws.length;
  peer.receive({ type: "keypress", id: "p1", data: "1" });
  extra.receive({ type: "keypress", id: "p2", data: "2" });
  radio.receive({ type: "key", id: "r1", key: "3" });
  extraRadio.receive({ type: "key", id: "r2", key: "4" });
  equal(throws.slice(start).join(), "1,2,3,4", "four active devices score in order");
  context.sendToKeyserver({ cmd: "test" });
  for (const link of [peer, extra, radio, extraRadio]) {
    const last = link.sent.at(-1);
    equal((last.data || last).cmd, "test", "every active device receives feedback");
  }
  check("Two", false);
  check("Three", false);
  extra.receive({ type: "keypress", id: "p2", data: "2" });
  radio.receive({ type: "key", id: "r1", key: "3" });
  extraRadio.receive({ type: "key", id: "r2", key: "4" });
  equal(throws.slice(start).join(), "1,2,3,4,4", "late input from released devices is ignored");
  context.initPicker();
  equal(boxes().filter(b => b.checked).map(b => b.value).sort().join(), "Four,One", "reload restores both choices");
  radio.close();
  extraRadio.receive({ type: "key", id: "r2", key: "5" });
  equal(throws.at(-1), 5, "a surviving subscription keeps scoring when discovery disconnects");
  saved.set("dartscorator.keypad:t1-b2", "usb:p1");
  context.initPicker();
  equal(boxes().filter(b => b.checked).map(b => b.value).join(), "One", "legacy single choices migrate by ID");
  context.stopListeningToKeyserver();
  equal(context.gameData.keyserverConnected, false, "closing a board releases all links");
}

/** Training has no GameData or game channel. It reuses the main board's
 * physical selections and releases them before home shortcuts resume. */
function checkTraining() {
  delete context.gameData;
  delete context.window.DartScoratorChannel;
  const training = context.window.DartScoratorTrainingKeypads;
  const keys = [];
  const start = () => training.start(["ws://practice/keyserver"], key => keys.push(key));
  const before = FakeWebSocket.instances.length;
  start();
  start();
  equal(FakeWebSocket.instances.length, before + 2, "one discovery pair per training tab");
  const [radio, usb] = FakeWebSocket.instances.slice(before);
  radio.readyState = usb.readyState = FakeWebSocket.OPEN;
  equal(usb.url, "ws://practice/keyserver", "practice uses the configured bridge");
  const pads = [{ id: "w", name: "Wireless", online: true }];
  radio.receive({ type: "pads", selected: "", pads });
  usb.receive({ type: "keypad-status", scoringAssignment: true, pads: [{ id: "u", name: "Wired", online: true }] });
  equal(usb.sent[0].channel, "main", "training uses the main board");
  check("Wireless");
  check("Wired");
  radio.receive({ type: "pads", selected: "w", pads });
  usb.receive({ type: "keypad-assignment", id: "u", here: true });
  const undo = { type: "key", id: "w", key: "Q" };
  const miss = { type: "keypress", id: "u", data: "M" };
  radio.receive(undo);
  usb.receive(miss);
  check("Wireless", false);
  radio.receive(undo);
  equal(keys.join(), "Q,M", "only selected devices deliver training corrections and misses");
  equal(JSON.parse(saved.get("dartscorator.keypad:main"))[0].name, "Wired", "selection persists for the main game");
  training.stop();
  usb.receive(miss);
  equal(keys.join(), "Q,M", "late input cannot score after leaving training");
  equal(usb.readyState, FakeWebSocket.CLOSED, "training releases USB");
  equal(radio.readyState, FakeWebSocket.CLOSED, "training releases WLAN");
}

checkBluetooth().then(async () => {
  checkWlan();
  await checkMultiple();
  checkTraining();
  console.log(`keyserver connection: ${checks} checks, ${failures} failures`);
  process.exitCode = failures ? 1 : 0;
});
