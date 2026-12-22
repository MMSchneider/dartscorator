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
let keypadSelectionPending = false;
let lastDisplayedCards = {};

// Direct BLE is scoped to the owning game tab. Keep the USB socket alive for
// fallback, but accept only one hardware source while notifications are active.
let bleOutput = null;
let cancelBle = null;
const bleButton = window.document?.getElementById("bleKeypad");
if (bleButton && window.navigator?.bluetooth) {
  window.addEventListener("load", () => {
    if (!window.DartScoratorChannel || window.DartScoratorChannel.isMain)
      enableBleKeypad(bleButton);
  });
}

/** Pair on a user gesture and retry the selected Nordic UART device until cancelled. */
function enableBleKeypad(button) {
  const serviceId = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
  let device = null;
  let retry = null;
  let generation = 0;
  button.hidden = false;

  /** Invalidate pending GATT operations and immediately restore USB status. */
  function disconnected() {
    generation++;
    bleOutput = null;
    syncHardwareKeypad(true);
    clearTimeout(retry);
    button.textContent = device ? "Retrying BLE · Cancel" : "Connect BLE keypad";
    if (device) retry = setTimeout(connect, 3000);
  }

  /** Subscribe before routing feedback, discarding stale connection attempts. */
  async function connect() {
    const current = ++generation;
    const target = device;
    try {
      const server = await target.gatt.connect();
      if (current !== generation) return;
      const service = await server.getPrimaryService(serviceId);
      const output = await service.getCharacteristic(serviceId.replace("0001-", "0002-"));
      const input = await service.getCharacteristic(serviceId.replace("0001-", "0003-"));
      await input.startNotifications();
      if (current !== generation) return;
      input.oncharacteristicvaluechanged = (event) => {
        if (current !== generation || wlanSelected) return;
        const value = event.target.value;
        if (value.byteLength === 1) processKeypadData(String.fromCharCode(value.getUint8(0)));
      };
      // Serialize writes at the minimum ATT payload size. A failed fragment
      // requires a fresh connection so the next JSON line cannot be appended.
      let writes = Promise.resolve();
      bleOutput = (message) => {
        const bytes = new TextEncoder().encode(JSON.stringify(message) + "\n");
        writes = writes.then(async () => {
          for (let i = 0; i < bytes.length && current === generation; i += 20)
            await output.writeValueWithResponse(bytes.slice(i, i + 20));
        }).catch(() => {
          if (current === generation) target.gatt.disconnect();
        });
      };
      button.textContent = "Disconnect BLE keypad";
      syncHardwareKeypad(true);
    } catch (error) {
      if (current !== generation) return;
      console.error("BLE keypad connection failed", error);
      if (target.gatt.connected) target.gatt.disconnect();
      else disconnected();
    }
  }

  // Cancel pending device selection as well as active or retrying connections.
  cancelBle = () => {
    generation++;
    if (!device) return;
    const previous = device;
    device = null;
    previous.removeEventListener("gattserverdisconnected", disconnected);
    previous.gatt.disconnect();
    disconnected();
  };

  button.onclick = async () => {
    if (device) return cancelBle();
    if (wlanSelected || window.DartScoratorMatchMode?.blocked || window.DartScoratorGameEnded) return;
    const selection = ++generation;
    button.disabled = true;
    try {
      const selected = await window.navigator.bluetooth.requestDevice({ filters: [{ services: [serviceId] }] });
      if (selection !== generation) return;
      device = selected;
      device.addEventListener("gattserverdisconnected", disconnected);
      button.textContent = "Connecting BLE · Cancel";
      connect();
    } catch (error) {
      if (error.name !== "NotFoundError") console.error("BLE keypad unavailable", error);
    } finally {
      button.disabled = Boolean(wlanSelected || (keypadAssignment?.channel && !keypadAssignment.here));
    }
  };
}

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

/** Reserve one named WLAN keypad per scoring tab, independently of the USB bridge. */
let wlanPeer = null;
let wlanRetry;
let wlanSelected = "";
let wlanOnline = false;

/** Reclaim the tab's selection on reconnect without stealing another scorer's keypad. */
function listenWlan() {
  const selector = document.getElementById("wlanKeypad");
  if (!selector || wlanPeer) return;
  const channel = window.DartScoratorChannel.channel;
  const storage = "wlanKeypad:" + channel;
  const peer = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/wlan-keypads");
  wlanPeer = peer;
  let initial = true;
  selector.onchange = () => {
    selector.disabled = true;
    peer.send(JSON.stringify({ type: "select", id: selector.value }));
  };
  peer.onopen = () => peer.send(JSON.stringify({ type: "join", channel }));
  peer.onmessage = ({ data }) => {
    if (peer !== wlanPeer) return;
    const msg = JSON.parse(data);
    if (msg.type === "key" && wlanOnline && msg.id === wlanSelected) processKeypadData(msg.key);
    if (msg.type !== "pads") return;
    // A single main-board keypad works immediately. Tournament screens always choose explicitly.
    const single = channel === "main" && msg.pads.length === 1 && msg.pads[0].online;
    const preferred = sessionStorage.getItem(storage) ?? (single ? msg.pads[0].id : "");
    if (initial && preferred && msg.pads.some(p => p.id === preferred && !p.channel && !p.updating)) {
      initial = false;
      peer.send(JSON.stringify({ type: "select", id: preferred }));
      return;
    }
    initial = false;
    selector.replaceChildren(new Option("WLAN off · USB / BLE", ""));
    for (const pad of msg.pads) {
      const busy = pad.channel && pad.id !== msg.selected;
      const status = pad.updating ? "updating" : busy ? pad.channel : pad.online ? "online" : "offline";
      const item = new Option(pad.name + " · " + pad.id.slice(-6) + " · " + status, pad.id);
      item.disabled = Boolean(busy || pad.updating);
      selector.add(item);
    }
    selector.hidden = !msg.pads.length;
    selector.disabled = false;
    selector.value = msg.selected;
    const online = msg.pads.some(p => p.id === msg.selected && p.online);
    const changed = wlanSelected !== msg.selected || online !== wlanOnline;
    wlanSelected = msg.selected;
    wlanOnline = online;
    if (wlanSelected || changed) sessionStorage.setItem(storage, wlanSelected);
    if (changed) {
      if (wlanSelected) cancelBle?.();
      clearLastDisplayedCards();
      syncHardwareKeypad(true);
    }
  };
  peer.onclose = () => {
    if (peer !== wlanPeer) return;
    wlanPeer = null;
    selector.disabled = true;
    if (wlanSelected) {
      selector.replaceChildren(new Option("WLAN reconnecting…", ""));
      wlanOnline = false;
      syncHardwareKeypad();
    }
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
  if (wlanSelected) {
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

/** Reflect the bridge's current assignment in the game menu and name the board receiving input. */
function renderHardwareKeypad() {
  const button = document.getElementById("hardwareKeypadButton");
  if (!button) return;
  const text = window.DartScoratorLanguage.text;
  const here = Boolean(keypadAssignment?.here);
  const channel = keypadAssignment?.channel;
  const board = /^t\d+-b([1-4])$/.exec(channel)?.[1];
  const otherBoard = channel && channel !== window.DartScoratorChannel.channel;
  const useHere = text("Use hardware keypad here");
  let label = useHere;
  let title = useHere;
  if (here) {
    label = text(keypadDeviceConnected ? "Hardware keypad here" : "Keypad here · disconnected");
    title = text("Release the hardware keypad");
  } else if (channel) {
    if (otherBoard && board) label = text("Keypad on Board {board}", { board });
    else if (otherBoard && channel === "main") label = text("Keypad on main board");
    else label = text("Keypad on another screen");
    title = text("Move the hardware keypad to this board");
  }
  if (!keypadAssignment) {
    label = text(supportsKeypadAssignment === false ? "Update keypad bridge" : "Hardware keypad offline");
    title = label;
  }
  button.hidden = Boolean(wlanSelected);
  button.querySelector("span").textContent = keypadSelectionPending ? text("Moving keypad…") : label;
  button.disabled = Boolean(wlanSelected) || !keypadAssignment || keypadSelectionPending;
  button.title = title;
  button.setAttribute("aria-pressed", String(here));
  button.dataset.assignment = here ? (keypadDeviceConnected ? "here" : "disconnected") : channel ? "elsewhere" : "";
}

/** Start or stop the scoring input and restore the device output when the assignment becomes usable. */
function syncHardwareKeypad(transportChanged = false) {
  const wasConnected = gameData.keyserverConnected;
  const legacyMain = supportsKeypadAssignment === false && window.DartScoratorChannel.isMain;
  if (bleButton) bleButton.disabled = Boolean(wlanSelected || (keypadAssignment?.channel && !keypadAssignment.here));
  gameData.keyserverConnected = wlanSelected ? wlanOnline : Boolean(bleOutput || (keypadDeviceConnected && (keypadAssignment?.here || legacyMain)));
  renderHardwareKeypad();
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

/** Ask the bridge to move the keypad to this screen or release it if it is already here. */
function toggleHardwareKeypad() {
  if (!keypadAssignment || keypadSelectionPending || socket?.readyState !== WebSocket.OPEN) return;
  keypadSelectionPending = true;
  renderHardwareKeypad();
  sendKeypadControl(keypadAssignment.here ? "scorer-release" : "scorer-use");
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
  listenWlan();
  document.getElementById("hardwareKeypadButton")?.addEventListener("click", toggleHardwareKeypad);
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
        keypadDeviceConnected = data.connected === true;
        if (supportsKeypadAssignment && !joined) sendKeypadControl("scorer-join", { channel: window.DartScoratorChannel.channel });
        syncHardwareKeypad();
      } else if (data.type === "keypad-assignment") {
        keypadAssignment = data;
        // A USB-connected BLE keypad can otherwise score on two boards.
        if (bleButton) bleButton.disabled = Boolean(wlanSelected || (data.channel && !data.here));
        if (data.channel && !data.here) cancelBle?.();
        keypadSelectionPending = false;
        syncHardwareKeypad();
      } else if (data.type === "keypress" && !wlanSelected && !bleOutput && gameData.keyserverConnected) {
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
  if (bleButton) bleButton.disabled = false;
  keypadSelectionPending = false;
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
