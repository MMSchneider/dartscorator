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

/** Connect games and training to selected hardware keypads. Games also own the phone relay. */
// Training shares the main board selection but has no match state or scoreboard.
let trainingKeypads = null;
/** Resolve the current subscription scope, including the home page's training tab. */
const keypadChannel = () => trainingKeypads ? { channel: "main", isMain: true } : window.DartScoratorChannel;

/** Switch ownership only while the training tab is open. The home controller
 * supplies bridge URLs and its existing focus/modal-aware input handler. */
window.DartScoratorTrainingKeypads = {
  start(urls, onKey) {
    if (trainingKeypads) return;
    trainingKeypads = { urls, onKey };
    usingFallbackServer = false;
    listenToKeyserver();
  },
  stop() {
    if (!trainingKeypads) return;
    stopListeningToKeyserver();
    trainingKeypads = null;
  },
};

let usingFallbackServer = false;
const keypadRetries = {};
let lastDisplayedCards = {};

/** Use the configured bridge address, alternating with the kiosk fallback after a disconnect. */
function getWebSocketUrl() {
  if (trainingKeypads) {
    const [main, fallback = main] = trainingKeypads.urls;
    return usingFallbackServer ? fallback : main;
  }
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

// Each subscription owns at most one device, including on older bridge versions.
// Keep the first socket for discovery and add one per extra selected device.
const keypadLinks = { usb: [], wifi: [] };
const bluetoothLinks = new Map();
let selector, desired, bluetoothPads = [], keypadOutputs = new Set();
/** Scope remembered physical devices to the board, independent of the current match. */
const preferenceKey = () => "dartscorator.keypad:" + keypadChannel().channel;
/** Localize controls while preserving user-assigned hardware names. */
const keypadText = text => window.DartScoratorLanguage?.text(text) ?? text;

/** Collect aliases across transports. Firmware IDs survive renames and opaque
 * Bluetooth grants can be associated by giving them the same configured name.
 */
function keypadGroups() {
  const groups = [];
  for (const [kind, pads] of [["wifi", keypadLinks.wifi[0]?.pads], ["usb", keypadLinks.usb[0]?.pads], ["ble", bluetoothPads]]) {
    for (const pad of pads || []) {
      const name = pad.name.trim();
      const ids = [kind + ":" + pad.id];
      if (pad.hardwareId) ids.push("wifi:" + pad.hardwareId);
      // An unplugged serial adapter no longer reports DS:link. Reuse a
      // confirmed pairing until the port reports its current hardware ID.
      const prior = kind === "usb" && !pad.hardwareId && desired?.find(d => d.ids.includes(ids[0]));
      const group = groups.find(g => ids.some(id => g.ids.includes(id))) ||
        (prior && groups.find(g => prior.ids.some(id => g.ids.includes(id)))) ||
        groups.find(g => g.name === name);
      if (group) {
        group.ids.push(...ids.filter(id => !group.ids.includes(id)));
        if (!group[kind] || (!group[kind].online && pad.online)) group[kind] = pad;
      } else groups.push({ name, ids, [kind]: pad });
    }
  }
  for (const saved of desired || []) {
    const found = groups.find(g => g.ids.some(id => saved.ids.includes(id))) ||
      groups.find(g => g.name === saved.name);
    if (found) {
      found.checked = true;
      // Remember the pairing when an unplugged adapter loses its firmware ID.
      for (const id of saved.ids) if (!found.ids.includes(id)) found.ids.push(id);
    } else groups.push({ ...saved, checked: true });
  }
  return groups;
}

/** Save a per-board selection, including an explicit empty list to disable automatic use. */
function saveKeypads(groups) {
  desired = groups.filter(g => g.checked).map(({ name, ids }) => ({ name, ids }));
  try { localStorage.setItem(preferenceKey(), JSON.stringify(desired)); } catch (_) { /* Session only. */ }
}

/** Pair on a user gesture and retain any devices already in the game. */
async function pairBluetoothKeypad() {
  try {
    const pad = await window.BluetoothKeypads.choose();
    window.BluetoothKeypads.save(pad);
    bluetoothPads = await window.BluetoothKeypads.list();
    if (!selector) return;
    const groups = keypadGroups();
    for (const group of groups) if (group.ble?.id === pad.id) group.checked = true;
    saveKeypads(groups);
    refreshKeypads();
  } catch (error) {
    if (error.name !== "NotFoundError") console.warn("Bluetooth unavailable", error);
  }
}

/** Keep focus and scroll position stable through bridge heartbeats and ownership updates. */
function renderKeypads(groups) {
  const count = document.getElementById("hardware-count");
  if (count) count.textContent = desired?.length ? "(" + desired.length + ")" : "";
  const pair = window.BluetoothKeypads?.available;
  const snapshot = JSON.stringify([pair, groups.map(g => [g.name, g.checked, g.blocked])]);
  if (selector.dataset.snapshot === snapshot) return;
  selector.dataset.snapshot = snapshot;
  const focused = document.activeElement?.value;
  selector.replaceChildren();
  if (!groups.length) selector.textContent = keypadText("No hardware keypads found");
  for (const group of groups) {
    const row = document.createElement("label");
    row.className = "d-flex align-items-center gap-3 mx-0 my-1 p-2 rounded text-break";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "form-check-input m-0 flex-shrink-0";
    box.value = group.name;
    box.checked = !!group.checked;
    box.disabled = group.blocked && !box.checked;
    box.onchange = () => {
      const current = keypadGroups();
      for (const item of current) if (item.name === box.value) item.checked = box.checked;
      saveKeypads(current);
      refreshKeypads();
    };
    const label = document.createElement("span");
    label.translate = false;
    label.textContent = group.name || keypadText("Saved keypad unavailable");
    row.append(box, label);
    selector.append(row);
    if (focused === box.value) box.focus({ preventScroll: true });
  }
  if (pair) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-outline-primary d-block mt-3";
    button.textContent = keypadText("Pair Bluetooth keypad…");
    button.onclick = pairBluetoothKeypad;
    selector.append(button);
  }
}

/** Read the old single transport choice as well as today's list of physical keypads. */
function initPicker() {
  selector = document.getElementById("hardware-keypad");
  if (!selector) return;
  desired = null;
  try {
    const previous = sessionStorage.getItem("wlanKeypad:" + keypadChannel().channel);
    const raw = localStorage.getItem(preferenceKey()) ?? (previous ? "wifi:" + previous : previous);
    if (raw?.startsWith("[")) desired = JSON.parse(raw).filter(item =>
      typeof item?.name === "string" && Array.isArray(item.ids) && item.ids.every(id => typeof id === "string"));
    else if (raw != null) desired = raw ? [{ name: "", ids: [raw] }] : [];
  } catch (_) { /* Storage is optional. */ }
  window.BluetoothKeypads?.list().then(pads => { bluetoothPads = pads; refreshKeypads(); });
  refreshKeypads();
}

/** Use the existing exclusive assignment protocol for each selected port or paired radio. */
function requestKeypad(link, id) {
  link.contested = false;
  link.id = id;
  link.owned = "";
  if (!link.ready || link.legacy) return;
  const message = link.kind === "wifi" ? { type: "select", id } :
    { type: "keypad-control", action: id ? "scorer-use" : "scorer-release", id: id === "legacy" ? undefined : id };
  link.peer.send(JSON.stringify(message));
}

/** Drop subscriptions synchronously so late keys and close events cannot affect a new board. */
function dropKeypadLink(link) {
  const links = keypadLinks[link.kind];
  links.splice(links.indexOf(link), 1);
  if (link.peer.readyState < WebSocket.CLOSING) link.peer.close();
}

/** Retain existing owners while adding or releasing individual devices. */
function assignKeypads(kind, wanted) {
  const links = keypadLinks[kind];
  if (!links[0]?.ready) return;
  for (const link of [...links]) {
    if (!link.id || wanted.has(link.id)) continue;
    if (link === links[0]) requestKeypad(link, "");
    else dropKeypadLink(link);
  }
  for (const id of wanted) {
    if (links.some(link => link.id === id)) continue;
    const idle = links.find(item => !item.id);
    if (!idle && keypadRetries[kind]) continue;
    requestKeypad(idle || openKeypadLink(kind), id);
  }
}

/** Determine the only route allowed to score for each device. Reserve a paired
 * radio during USB fallback so another board cannot take it on reconnection.
 */
function refreshKeypads() {
  if (!selector) return;
  const groups = keypadGroups();
  // Migrate old single-device choices and keep names and newly discovered aliases current.
  if (desired && groups.some(g => g.checked && !desired.some(d =>
    d.name === g.name && g.ids.every(id => d.ids.includes(id))))) saveKeypads(groups);
  const usb = keypadLinks.usb[0], wifi = keypadLinks.wifi[0];
  const wanted = { usb: new Set(), wifi: new Set(), ble: new Set() };
  const outputs = new Set();
  for (const group of groups) {
    const { usb: port, wifi: radio, ble } = group;
    const wired = port?.online && !["wlan", "waiting", "ble"].includes(port.route);
    const busy = (kind, pad) => pad?.channel && !keypadLinks[kind].some(link =>
      link.id === pad.id && (link.owned === pad.id || pad.channel === keypadChannel().channel));
    group.blocked = !!(radio?.updating || busy("wifi", radio) || busy("usb", port));
    if (desired == null && keypadChannel().isMain && groups.length === 1 &&
        !group.blocked && (wired || radio?.online) && (usb?.pads || keypadRetries.usb) && (wifi?.pads || keypadRetries.wifi)) {
      group.checked = true;
      saveKeypads(groups);
    }
    if (!group.checked || group.blocked) continue;
    if (radio) {
      wanted.wifi.add(radio.id);
      if (!keypadLinks.wifi.some(link => link.owned === radio.id)) continue;
    }
    if (wired) {
      wanted.usb.add(port.id);
      const link = keypadLinks.usb.find(item => item.owned === port.id);
      if (link) outputs.add(link);
      else if (usb.legacy && keypadChannel().isMain) outputs.add(usb);
    } else if (radio?.online && port?.route !== "ble") {
      outputs.add(keypadLinks.wifi.find(link => link.owned === radio.id));
    } else if (ble) {
      wanted.ble.add(ble.id);
      const link = bluetoothLinks.get(ble.id);
      if (link?.write) outputs.add(link);
    }
  }
  assignKeypads("wifi", wanted.wifi);
  assignKeypads("usb", wanted.usb);
  for (const [id, link] of bluetoothLinks) if (!wanted.ble.has(id)) {
    bluetoothLinks.delete(id);
    link.cancel?.();
  }
  for (const id of wanted.ble) if (!bluetoothLinks.has(id)) {
    const link = {};
    bluetoothLinks.set(id, link);
    link.cancel = window.BluetoothKeypads.open(id, key => {
      if (keypadOutputs.has(link)) processKeypadData(key);
    }, writer => {
      if (bluetoothLinks.get(id) !== link) return;
      link.write = writer;
      refreshKeypads();
    });
  }
  renderKeypads(groups);
  syncHardwareKeypad(outputs);
}

/** Send each firmware command once to every active physical keypad. */
function sendToKeyserver(message) {
  for (const link of keypadOutputs) {
    if (link.write) link.write(message);
    else if (link.peer.readyState === WebSocket.OPEN) link.peer.send(JSON.stringify(
      link.kind === "wifi" ? { type: "feedback", id: link.id, data: message } : message));
  }
}

/** Restore the current display and LEDs whenever a keypad connects or changes transport. */
function syncHardwareKeypad(outputs) {
  const added = [...outputs].some(link => !keypadOutputs.has(link));
  keypadOutputs = outputs;
  if (trainingKeypads) return;
  gameData.keyserverConnected = !!outputs.size;
  if (added) {
    clearLastDisplayedCards();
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
  if (trainingKeypads) return trainingKeypads.onKey(value);
  // S is a dedicated two-key hold event, never a scoring or menu key.
  if (String(value).trim() === "S") return window.DartScoratorResetBoard?.();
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
  // Reserve result and game decisions above. One shared draft handles both
  // physical devices and the phone without posting a second manual score.
  if (window.DartScoratorDraftKey?.(dataString)) return;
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

/** Open an inventory or additional ownership socket. Only the first socket
 * supplies inventory, so slower copies cannot roll back a newer route change.
 */
function openKeypadLink(kind) {
  const links = keypadLinks[kind];
  const wifi = kind === "wifi";
  const peer = new WebSocket(wifi ?
    (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/wlan-keypads" : getWebSocketUrl());
  const link = { kind, peer, id: "", owned: "", ready: false };
  links.push(link);
  const channel = keypadChannel().channel;
  if (wifi) peer.onopen = () => peer.send(JSON.stringify({ type: "join", channel }));
  peer.addEventListener("message", event => {
    if (!links.includes(link)) return;
    try {
      const data = JSON.parse(event.data);
      if (data.type === (wifi ? "key" : "keypress")) {
        if (keypadOutputs.has(link) && (link.legacy || !selector || (data.id ?? "legacy") === link.id))
          processKeypadData(wifi ? data.key : data.data);
        return;
      }
      if (data.type === (wifi ? "pads" : "keypad-status")) {
        link.pads = data.pads || [{ id: "legacy", name: data.activePort || "USB keypad", online: data.connected }];
        if (wifi) link.owned = data.selected === link.id ? link.id : "";
        // A second tab on the same board may have won a simultaneous claim.
        // Retry only when the contested device actually becomes free.
        const reserved = link.pads.find(pad => pad.id === link.id)?.channel;
        if (link.contested && !reserved && link.id && !link.owned) requestKeypad(link, link.id);
        link.contested = !!reserved && !link.owned;
        if (!link.ready) {
          link.ready = true;
          link.legacy = !wifi && !data.scoringAssignment;
          if (!wifi && !link.legacy) peer.send(JSON.stringify({ type: "keypad-control", action: "scorer-join", channel, multi: true }));
          if (link.id) requestKeypad(link, link.id);
        }
      } else if (!wifi && data.type === "keypad-assignment") {
        link.owned = data.here ? data.id ?? "legacy" : "";
        if (link.owned !== link.id && selector) link.owned = "";
      } else return;
      if (selector) refreshKeypads();
      else syncHardwareKeypad(new Set(link.pads?.some(p => p.online) &&
        (link.owned || (link.legacy && keypadChannel().isMain)) ? [link] : []));
    } catch (error) {
      console.error("Invalid message from keypad server:", error);
    }
  });
  peer.addEventListener("close", () => {
    if (!links.includes(link)) return;
    dropKeypadLink(link);
    // Each surviving subscription also has an inventory. Keep it scoring
    // while backing off before replacing the lost socket.
    clearTimeout(keypadRetries[kind]);
    keypadRetries[kind] = setTimeout(() => {
      keypadRetries[kind] = null;
      if (!wifi && !links.length) usingFallbackServer = !usingFallbackServer;
      if (window.DartScoratorMatchMode?.blocked || window.DartScoratorGameEnded) return;
      if (!links.length) openKeypadLink(kind);
      else refreshKeypads();
    }, wifi ? 3000 : 1500);
    if (selector) refreshKeypads();
    else syncHardwareKeypad(new Set());
  });
  return link;
}

/** Start the independent discovery subscriptions without duplicating live ones. */
function listenToKeyserver() {
  if (window.DartScoratorMatchMode?.blocked || window.DartScoratorGameEnded) return;
  if (!selector) initPicker();
  if (!trainingKeypads) gameData.serverIP = window.location.hostname;
  if (selector && !keypadLinks.wifi.length) openKeypadLink("wifi");
  if (!keypadLinks.usb.length) openKeypadLink("usb");
}

/** Release every subscription and cancel retries on navigation or match takeover. */
function stopListeningToKeyserver() {
  for (const kind of ["wifi", "usb"]) {
    clearTimeout(keypadRetries[kind]);
    keypadRetries[kind] = null;
    for (const link of [...keypadLinks[kind]]) dropKeypadLink(link);
  }
  selector = undefined;
  for (const link of bluetoothLinks.values()) link.cancel?.();
  bluetoothLinks.clear();
  if (trainingKeypads || gameData) syncHardwareKeypad(new Set());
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
