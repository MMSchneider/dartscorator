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

/** Connect the scorer to the hardware keypad and the phone keypad relay. */
let socket;
let usingFallbackServer = false;
let keyserverReconnectTimer = null;
let supportsKeypadAssignment = null;
let keypadAssignment = null;
let keypadDeviceConnected = false;
let lastDisplayedCards = {};

/** Use the configured bridge address, alternating with the kiosk fallback after a disconnect. */
function getWebSocketUrl() {
  // Use gameData's WebSocket URLs
  const url = usingFallbackServer
    ? gameData.websocketServerFallback
    : gameData.websocketServer;

  if (!url) {
    console.error("WebSocket URL is undefined");
    const port = window.DartScoratorConfig?.keyserverPort || 8080;
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    return `${scheme}://localhost:${port}`; // Fallback if nothing else works
  }
  console.log(
    `Using WebSocket URL: ${url} (${usingFallbackServer ? "fallback" : "main"})`
  );
  return url;
}

// One remembered choice per scoring channel. Prefix IDs to keep transports independent.
let selector, desired, usbPads, radioPads, bluetoothPads = [];
let wlanPeer, wlanRetry, wlanSelected = "", wlanOnline = false, pending = "";
let bleOutput, cancelBle, bleStatus = "";
let fallbackId = "";
/** Keep board choices stable across match IDs, reloads and side swaps. */
const preferenceKey = () => "dartscorator.keypad:" + window.DartScoratorChannel.channel;

/** Release previous ownership before routing any input or feedback to a new device. */
function chooseKeypad(value) {
  if (value === desired && !value?.startsWith("ble:")) return;
  if (socket?.readyState === WebSocket.OPEN && (desired?.startsWith("usb:") || keypadAssignment?.here || fallbackId))
    sendKeypadControl("scorer-release");
  if (wlanPeer?.readyState === WebSocket.OPEN && desired?.startsWith("wifi:"))
    wlanPeer.send(JSON.stringify({ type: "select", id: "" }));
  cancelBle?.();
  cancelBle = bleOutput = null;
  fallbackId = bleStatus = pending = wlanSelected = "";
  wlanOnline = false;
  keypadAssignment = null;
  desired = value;
  try { localStorage.setItem(preferenceKey(), value); } catch (_) { /* Current document only. */ }
  clearLastDisplayedCards();
  refreshKeypads();
}

/** Follow the paired keypad onto its own serial adapter even while WLAN remains online.
 * Keep the WLAN reservation and saved preference. Never grab a different idle USB device.
 */
function followWiredFallback() {
  const match = wlanSelected && usbPads?.find(p => p.online && p.route === "fallback" && p.hardwareId === wlanSelected);
  const next = match ? match.id : "";
  if (fallbackId === next) return;
  if (fallbackId && socket?.readyState === WebSocket.OPEN) sendKeypadControl("scorer-release");
  fallbackId = next;
  if (pending.startsWith("usb:")) pending = "";
  clearLastDisplayedCards();
}

/** Combine public inventories. A busy saved device waits for release instead of stealing a board. */
function refreshKeypads() {
  if (!selector) return;
  followWiredFallback();
  const items = [];
  for (const [prefix, kind, pads] of [["usb:", "USB", usbPads], ["wifi:", "WLAN", radioPads], ["ble:", "Bluetooth", bluetoothPads]]) {
    for (const pad of pads || []) {
      const value = prefix + pad.id;
      const wired = prefix === "usb:";
      const fallback = prefix === "wifi:" && fallbackId && value === desired;
      const route = wired && ({ wlan: "Using WLAN", ble: "Using Bluetooth", waiting: "Connecting to WLAN" })[pad.route];
      const reserved = wired && pad.route === "fallback" && radioPads?.some(p => p.id === pad.hardwareId && p.channel);
      const here = prefix === "usb:" ? keypadAssignment?.here && (keypadAssignment.id ?? "legacy") === pad.id :
        prefix === "wifi:" ? wlanSelected === pad.id : Boolean(cancelBle && desired === value);
      const busy = pad.channel && !here;
      const suffix = pads.filter(p => p.name === pad.name).length > 1 ? " · " + (pad.path || pad.id.slice(-6)) : "";
      const state = route || (reserved ? "Reserved by paired keypad" : "") || (pad.updating ? "Updating" : busy ? "In use · " + pad.channel.replace(/^t\d+-b(\d+)$/, "Board $1") :
        pad.online === false ? "Offline" : prefix === "ble:" && here ? bleStatus : "");
      items.push({ ...pad, value, here, blocked: Boolean(busy || pad.updating || reserved || route),
        label: pad.name + suffix + " · " + (fallback ? "USB preferred" : kind + (state ? " · " + state : "")) });
    }
  }
  if (desired == null && window.DartScoratorChannel.isMain && items.length === 1 &&
      items[0].online && !items[0].blocked && (usbPads && radioPads || !wlanPeer || !socket || supportsKeypadAssignment === false)) {
    return chooseKeypad(items[0].value);
  }
  const selected = items.find(item => item.value === desired);
  const pad = fallbackId ? items.find(item => item.value === "usb:" + fallbackId) : selected;
  // The WLAN owner itself can claim the matching adapter, unless another scorer owns its port.
  if (fallbackId && pad) {
    pad.blocked = Boolean(pad.updating || (pad.channel && !pad.here));
    if (pad.blocked && selected) selected.label += " · In use";
  }
  // A concurrent claim can win between listing and selecting. Retry only after it becomes free.
  if (pending && (!pad || pad.blocked)) pending = "";
  const option = new Option("No hardware keypad", "");
  selector.replaceChildren(option);
  for (const item of items) {
    const entry = new Option(item.label, item.value);
    entry.disabled = item.blocked;
    selector.add(entry);
  }
  if (desired && !selected) selector.add(new Option("Saved keypad · unavailable", desired));
  if (window.BluetoothKeypads?.available) selector.add(new Option("Pair Bluetooth keypad…", "pair"));
  selector.value = desired || "";
  selector.title = selected?.label || "Hardware keypad";
  if (pad && !pad.here && !pad.blocked && !pending) {
    if (pad.value.startsWith("usb:") && supportsKeypadAssignment && socket?.readyState === WebSocket.OPEN) {
      pending = pad.value;
      sendKeypadControl("scorer-use", pad.id === "legacy" ? {} : { id: pad.id });
    } else if (desired.startsWith("wifi:") && wlanPeer?.readyState === WebSocket.OPEN) {
      pending = desired;
      wlanPeer.send(JSON.stringify({ type: "select", id: pad.id }));
    } else if (desired.startsWith("ble:")) {
      bleStatus = "Connecting";
      // Mark the choice before a Bluetooth adapter can report status synchronously.
      cancelBle = () => {};
      cancelBle = window.BluetoothKeypads.open(pad.id, processKeypadData, (writer, status) => {
        bleOutput = writer;
        bleStatus = status;
        refreshKeypads();
      });
    }
  }
  keypadDeviceConnected = Boolean(pad?.online && !pad.blocked && pad.value.startsWith("usb:") &&
    (pad.here || (supportsKeypadAssignment === false && window.DartScoratorChannel.isMain)));
  syncHardwareKeypad();
}

/** Restore the previous board choice, including the former session-only WLAN ID. */
function initPicker() {
  selector = document.getElementById("hardware-keypad");
  if (!selector) return;
  try {
    desired = localStorage.getItem(preferenceKey());
    const previous = sessionStorage.getItem("wlanKeypad:" + window.DartScoratorChannel.channel);
    if (desired == null && previous != null) desired = previous ? "wifi:" + previous : "";
  } catch (_) { /* Storage is optional. */ }
  selector.onchange = async () => {
    if (selector.value !== "pair") return chooseKeypad(selector.value);
    try {
      const pad = await window.BluetoothKeypads.choose();
      window.BluetoothKeypads.save(pad);
      bluetoothPads = await window.BluetoothKeypads.list();
      if (selector) chooseKeypad("ble:" + pad.id);
    } catch (error) {
      if (error.name !== "NotFoundError") console.warn("Bluetooth unavailable", error);
    }
    refreshKeypads();
  };
  window.BluetoothKeypads?.list().then(pads => { bluetoothPads = pads; refreshKeypads(); });
  refreshKeypads();
}

/** Subscribe to radio inventory independently of the USB bridge's reconnect cycle. */
function listenWlan() {
  if (!selector || wlanPeer) return;
  const channel = window.DartScoratorChannel.channel;
  const peer = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/wlan-keypads");
  wlanPeer = peer;
  peer.onopen = () => peer.send(JSON.stringify({ type: "join", channel }));
  peer.onmessage = ({ data }) => {
    if (peer !== wlanPeer) return;
    const msg = JSON.parse(data);
    if (msg.type === "key" && !fallbackId && wlanOnline && msg.id === wlanSelected) processKeypadData(msg.key);
    if (msg.type !== "pads") return;
    radioPads = msg.pads;
    wlanSelected = msg.selected && desired === "wifi:" + msg.selected ? msg.selected : "";
    wlanOnline = radioPads.some(p => p.id === wlanSelected && p.online);
    if (pending.startsWith("wifi:") && (msg.selected || radioPads.some(p => "wifi:" + p.id === pending && p.channel))) pending = "";
    refreshKeypads();
  };
  peer.onclose = () => {
    if (peer !== wlanPeer) return;
    wlanPeer = null;
    radioPads = [];
    if (pending.startsWith("wifi:")) pending = "";
    wlanOnline = false;
    wlanSelected = "";
    refreshKeypads();
    wlanRetry = setTimeout(listenWlan, 3000);
  };
}

/** Retry the same scoring subscription after the bridge comes back. */
function reconnectToKeyserver() {
  clearTimeout(keyserverReconnectTimer);
  keyserverReconnectTimer = setTimeout(() => {
    usingFallbackServer = !usingFallbackServer;
    listenToKeyserver();
  }, 1500);
}

/** Send firmware display and LED commands only while this game owns the keypad. */
function sendToKeyserver(message) {
  if (wlanSelected && !fallbackId) {
    if (wlanOnline && wlanPeer?.readyState === WebSocket.OPEN)
      wlanPeer.send(JSON.stringify({ type: "feedback", id: wlanSelected, data: message }));
    return;
  }
  if (bleOutput) return bleOutput(message);
  if (gameData?.keyserverConnected && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

/** Send a scorer subscription or assignment request to the bridge, separate from firmware commands. */
function sendKeypadControl(action, fields = {}) {
  socket.send(JSON.stringify({ type: "keypad-control", action, ...fields }));
}

/** Start or stop the scoring input and restore the device output when the assignment becomes usable. */
function syncHardwareKeypad(transportChanged = false) {
  const wasConnected = gameData.keyserverConnected;
  const legacyMain = supportsKeypadAssignment === false && window.DartScoratorChannel.isMain;
  gameData.keyserverConnected = Boolean((wlanOnline && !fallbackId) || bleOutput || (keypadDeviceConnected && (keypadAssignment?.here || legacyMain)));
  if ((transportChanged || !wasConnected) && gameData.keyserverConnected) {
    welcomeKeyserver();
    if (window.boardMenuKey) return;
    const bullOff = window.DartScoratorBullOff;
    if (bullOff?.open(gameData)) bullOff.blinkKeys(gameData);
    else if (!gameData.isAroundWorld && !gameData.isRoyale) {
      gameData.updateKeyserverDisplay();
      const multiplier = gameData.currentMultiplier;
      if (multiplier === 2 || multiplier === 3) blinkButton(multiplier + 22, 200, 255, 255, 255, true);
    }
  }
}

// Key characters of the Dartkeypad and what they mean. The hardware keypad (through the keyserver) and the
// phone keypad (keypad.html, through php/remote_keys.php) send the same characters.
const KEYPAD_NUMBERS = {
  1: "1",
  2: "2",
  3: "3",
  4: "4",
  5: "5",
  6: "6",
  7: "7",
  8: "8",
  9: "9",
  0: "10",
  A: "11",
  B: "12",
  C: "13",
  D: "14",
  E: "15",
  F: "16",
  G: "17",
  H: "18",
  I: "19",
  J: "20",
  K: "25",
  M: "0",
};

/** Decode a hardware or phone key for the pairing list or the game, never both. */
function processKeypadData(value, hardware = true) {
  if (!gameData || window.DartScoratorGameEnded) return;
  const dataString = String(value)
    .trim()
    .replace(/[\x00-\x1F\x7F-\x9F]/g, "");

  if (window.boardMenuKey) return window.boardMenuKey(dataString === "Q" || dataString === "R" ? dataString : Number(KEYPAD_NUMBERS[dataString]));

  // a match that another device took over is not scored here any more, a finished match is final (js/matchMode.js)
  const matchMode = window.DartScoratorMatchMode;
  if (matchMode && (matchMode.blocked || (matchMode.finished && dataString !== "R"))) return;
  // Reserve the result keys before Royale decisions or normal dart decoding.
  if (gameData.pendingWin === "game") {
    if (dataString === "Q") gameData.undo();
    else if (dataString === "R") DartScoratorResult.ok();
    else if (dataString === "1" || dataString === "2") gameData.chooseFinish(dataString);
    return;
  }
  if (gameData.isRoyale && gameData.handleKeypadDecision(dataString, hardware)) return;
  const canMultiply = !gameData.isRoyale || !gameData.royale || window.Royale.actions(gameData.royale).canThrow;

  if (dataString.length === 1 && KEYPAD_NUMBERS[dataString]) {
    if (!gameData.isRoyale) blinkingOff(); // Royale keeps its decision LEDs on until an action is accepted.
    gameData.handleThrow(parseInt(KEYPAD_NUMBERS[dataString]));
  }

  if (dataString === "N") {
    if (canMultiply) handleMultiplier(2);
    console.log(
      `2x button clicked, multiplier set to ${gameData.currentMultiplier}`
    );
  } else if (dataString === "O") {
    if (canMultiply) handleMultiplier(3);
    console.log(
      `3x button clicked, multiplier set to ${gameData.currentMultiplier}`
    );
  } else if (dataString === "Z" && gameData.isRoyale) {
    gameData.redo();
  } else if (dataString === "Q") {
    console.log(`Q Button`);
    gameData.undo();
  } else if (dataString === "R") {
    console.log("Received R, OK");
    // OK of the result of a leg / set / game, otherwise redo
    if (gameData.pendingWin) DartScoratorResult.ok();
    else gameData.redo();
  }
}

// Keys pressed on a phone or tablet (keypad.html). The relay answers as soon as a key arrives (long polling).
let remoteKeysLast = null;
let remoteKeysRunning = false;

/** Run one phone keypad poll at a time and retain the cursor when a response is lost. */
async function listenToRemoteKeys() {
  if (remoteKeysRunning) return;
  remoteKeysRunning = true;
  while (!window.DartScoratorGameEnded) {
    try {
      const result = await window.DartScoratorApi.pollKeys(remoteKeysLast, DartScoratorChannel.param("&"));
      remoteKeysLast = result.last;
      result.keys.forEach((entry) => processKeypadData(entry.key, false));
    } catch (error) {
      await window.DartScoratorApi.waitForReconnect(2000);
    }
  }
}

/** Subscribe a scoring page to assignment updates. The bridge sends USB keys only to the owner. */
function listenToKeyserver() {
  if (socket || window.DartScoratorMatchMode?.blocked || window.DartScoratorGameEnded) return;
  if (!selector) initPicker();
  listenWlan();
  gameData.serverIP = window.location.hostname;
  const peer = new WebSocket(getWebSocketUrl());
  socket = peer;

  peer.addEventListener("message", (event) => {
    if (socket !== peer) return;
    try {
      const data = JSON.parse(event.data);
      if (data.type === "keypad-status") {
        const joined = supportsKeypadAssignment === true;
        supportsKeypadAssignment = data.scoringAssignment === true;
        usbPads = data.pads || [{ id: "legacy", name: data.activePort || "USB keypad", online: data.connected }];
        if (supportsKeypadAssignment && !joined) sendKeypadControl("scorer-join", { channel: window.DartScoratorChannel.channel, multi: true });
        if (selector) refreshKeypads();
        else { keypadDeviceConnected = data.connected; syncHardwareKeypad(); }
      } else if (data.type === "keypad-assignment") {
        keypadAssignment = data;
        if (pending.startsWith("usb:") && data.here) pending = "";
        if (selector) refreshKeypads();
        else syncHardwareKeypad();
      } else if (data.type === "keypress" && gameData.keyserverConnected &&
          (!selector || (keypadDeviceConnected && (fallbackId ? data.id === fallbackId : !data.id || desired === "usb:" + data.id)))) {
        processKeypadData(data.data);
      }
    } catch (error) {
      console.error("Invalid message from keypad server:", error);
    }
  });

  peer.addEventListener("close", () => {
    if (socket !== peer) return;
    stopListeningToKeyserver(true);
    reconnectToKeyserver();
  });
}

/** Drop this scoring subscription and cancel its retry when the page leaves or loses its match. */
function stopListeningToKeyserver(bridgeLost = false) {
  clearTimeout(keyserverReconnectTimer);
  const peer = socket;
  socket = null;
  if (peer && peer.readyState < WebSocket.CLOSING) peer.close();
  supportsKeypadAssignment = null;
  keypadAssignment = null;
  keypadDeviceConnected = false;
  // A transient USB bridge outage must leave independent BLE scoring active.
  if (!bridgeLost) {
    clearTimeout(wlanRetry);
    const active = wlanPeer;
    wlanPeer = null;
    active?.close();
    wlanSelected = "";
    wlanOnline = false;
    cancelBle?.();
  }
  usbPads = bridgeLost ? [] : undefined;
  if (pending.startsWith("usb:")) pending = "";
  if (!bridgeLost) {
    fallbackId = "";
    selector = radioPads = undefined;
    cancelBle = bleOutput = null;
    pending = "";
  } else refreshKeypads();
  if (gameData) syncHardwareKeypad();
}

function debounce(func, wait) {
  let timeout;
  return function (...args) {
    clearTimeout(timeout);
    timeout = setTimeout(() => func.apply(this, args), wait);
  };
}

const debouncedDisplayGameDataOnKeyserver = debounce(
  displayGameDataOnKeyserver,
  100
);

// Add helper function for consistent throw display
function displayThrow(throwText) {
  return throwText === 0 || throwText === "0" ? "0" : throwText || "";
}

function displayGameDataOnKeyserver() {
  // Connect Four shows the fields and the field selection on the keypad display (js/connectFourGame.js)
  if (gameData && typeof gameData.keyserverPayload === "function") {
    const payload = gameData.keyserverPayload();
    if (payload) sendToKeyserver(payload);
    return;
  }
  const currentPlayer = gameData.players[gameData.currentPlayerIndex];
  if (!currentPlayer) return;

  // a player who has not thrown in this leg yet (start of a leg, undo to the start) has no card: show an empty round
  const emptyCard = { roundSum: 0, throws: {} };
  const currentCard =
    currentPlayer.playerCard[currentPlayer.playerCard.length - 1] || emptyCard;

  // console.log("Current Card: ", currentCard);
  // console.log("Current Player: ", currentPlayer.name);
  // console.log("Current Player number of throws: ", currentPlayer.throws);
  const previousPlayerIndex =
    (gameData.currentPlayerIndex - 1 + gameData.players.length) %
    gameData.players.length;
  const previousPlayer = gameData.players[previousPlayerIndex];
  const previousCard =
    previousPlayer.playerCard[previousPlayer.playerCard.length - 1] || emptyCard;

  let jsonString = "";

  //console.log("Previous Card: ", previousCard);

  if (currentPlayer.throws === 0) {
    console.log(
      "Current Player throws are 0, show previous player's complete round if available"
    );
    jsonString = `{
        "cmd": "displayPlayer",
        "playerName": "${previousPlayer.name}",
        "remainingScore": "${previousPlayer.score}",
        "roundSums": "${previousCard.roundSum || 0}",
        "box1": "${displayThrow(previousCard.throws.throw1Text)}",
        "color1": "${previousCard.throws.throw1busted ? "red" : "black"}",
        "box2": "${displayThrow(previousCard.throws.throw2Text)}",
        "color2": "${previousCard.throws.throw2busted ? "red" : "black"}",
        "box3": "${displayThrow(previousCard.throws.throw3Text)}",
        "color3": "${previousCard.throws.throw3busted ? "red" : "black"}"
      }`;
  } else {
    //console.log("Show Current Player's complete round if available");
    jsonString = `{
        "cmd": "displayPlayer",
        "playerName": "${currentPlayer.name}",
        "remainingScore": "${currentPlayer.score}",
        "roundSums": "${currentCard.roundSum || 0}",
        "box1": "${displayThrow(currentCard.throws.throw1Text)}",
        "color1": "${currentCard.throws.throw1busted ? "red" : "black"}",
        "box2": "${displayThrow(currentCard.throws.throw2Text)}",
        "color2": "${currentCard.throws.throw2busted ? "red" : "black"}",
        "box3": "${displayThrow(currentCard.throws.throw3Text)}",
        "color3": "${currentCard.throws.throw3busted ? "red" : "black"}"
      }`;
  }

  // // If current player has no throws yet, or only starting their round
  // if (!currentCard || !currentCard.throws || !currentCard.throws.throw1Text) {
  //   // Show previous player's complete round if available
  //   if (previousCard && previousCard.throws) {
  //     const jsonString = `{
  //       "cmd": "displayPlayer",
  //       "playerName": "${currentPlayer.name}",
  //       "remainingScore": "${currentPlayer.score}",
  //       "roundSums": "${previousCard.roundSum || 0}",
  //       "box1": "${displayThrow(previousCard.throws.throw1Text)}",
  //       "color1": "${previousCard.throws.throw1busted ? "red" : "black"}",
  //       "box2": "${displayThrow(previousCard.throws.throw2Text)}",
  //       "color2": "${previousCard.throws.throw2busted ? "red" : "black"}",
  //       "box3": "${displayThrow(previousCard.throws.throw3Text)}",
  //       "color3": "${previousCard.throws.throw3busted ? "red" : "black"}"
  //     }`;

  //     sendToKeyserver(JSON.parse(jsonString));
  //     return;
  //   }
  // }

  // // Show current player's throws as they happen
  // const jsonString = `{
  //   "cmd": "displayPlayer",
  //   "playerName": "${currentPlayer.name}",
  //   "remainingScore": "${
  //     currentCard ? currentCard.score : currentPlayer.score
  //   }",
  //   "roundSums": "${currentCard ? currentCard.roundSum || 0 : 0}",
  //   "box1": "${currentCard ? displayThrow(currentCard.throws.throw1Text) : ""}",
  //   "color1": "${
  //     currentCard && currentCard.throws.throw1busted ? "red" : "black"
  //   }",
  //   "box2": "${currentCard ? displayThrow(currentCard.throws.throw2Text) : ""}",
  //   "color2": "${
  //     currentCard && currentCard.throws.throw2busted ? "red" : "black"
  //   }",
  //   "box3": "${currentCard ? displayThrow(currentCard.throws.throw3Text) : ""}",
  //   "color3": "${
  //     currentCard && currentCard.throws.throw3busted ? "red" : "black"
  //   }"
  // }`;

  sendToKeyserver(JSON.parse(jsonString));
}

function clearLastDisplayedCards() {
  lastDisplayedCards = {};
}

function blinkButton(ledNumber, speed, r, g, b, active) {
  const jsonString = `{
    "cmd": "blink",
    "ledNumber": "${ledNumber}",
    "speed": "${speed}",
    "r": "${r}",
    "g": "${g}",
    "b": "${b}",
    "active": "${active}"
  }`;
  const jsonObject = JSON.parse(jsonString);
  console.log("Blink Button: ", jsonObject, jsonString);
  sendToKeyserver(jsonObject);
}

function blinkingOff() {
  const jsonString = `{
    "cmd": "blinkingOff"
  }`;
  const jsonObject = JSON.parse(jsonString);
  console.log("Blinking Off!: ");
  sendToKeyserver(jsonObject);
}

function welcomeKeyserver() {
  const jsonString = `{
    "cmd": "home"
  }`;
  const jsonObject = JSON.parse(jsonString);
  console.log("Keyserver show Homescreen");
  sendToKeyserver(jsonObject);
  blinkingOff();
  if (gameData?.isAroundWorld && gameData.keyserverConnected) gameData.updateKeyserverDisplay();
  if (gameData?.isRoyale && gameData.keyserverConnected) {
    gameData.updateKeyserverDisplay();
    gameData.blinkKeypad();
  }
}
