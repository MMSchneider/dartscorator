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
let lastDisplayedCard = null;
let lastDisplayedCards = {};

// Direct BLE is scoped to the owning game tab. Keep the USB socket alive for
// fallback, but accept only one hardware source while notifications are active.
let bleOutput = null;
const bleButton = window.document?.getElementById("bleKeypad");
if (bleButton && window.navigator?.bluetooth) {
  window.addEventListener("load", () => {
    if (!window.DartScoratorChannel || window.DartScoratorChannel.hardwareKeypad)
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
    gameData.keyserverConnected = socket?.readyState === WebSocket.OPEN;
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
        if (current !== generation) return;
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
      gameData.keyserverConnected = true;
      welcomeKeyserver();
    } catch (error) {
      if (current !== generation) return;
      console.error("BLE keypad connection failed", error);
      if (target.gatt.connected) target.gatt.disconnect();
      else disconnected();
    }
  }

  button.onclick = async () => {
    if (device) {
      const previous = device;
      device = null;
      previous.removeEventListener("gattserverdisconnected", disconnected);
      previous.gatt.disconnect();
      disconnected();
      return;
    }
    button.disabled = true;
    try {
      device = await window.navigator.bluetooth.requestDevice({ filters: [{ services: [serviceId] }] });
      device.addEventListener("gattserverdisconnected", disconnected);
      button.textContent = "Connecting BLE · Cancel";
      connect();
    } catch (error) {
      if (error.name !== "NotFoundError") console.error("BLE keypad unavailable", error);
    } finally {
      button.disabled = false;
    }
  };
}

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

function reconnectToKeyserver(connect) {
  clearTimeout(keyserverReconnectTimer);
  keyserverReconnectTimer = setTimeout(() => {
    socket = null;
    // Alternate between the page host and localhost. This covers a remote
    // scoring browser as well as the Chromium kiosk on the Pi, and keeps
    // trying when the USB bridge is restarted after the page has loaded.
    usingFallbackServer = !usingFallbackServer;
    connect(getWebSocketUrl());
  }, 1500);
}

function sendToKeyserver(message) {
  // only the scoring page that owns the hardware keypad talks to it
  if (window.DartScoratorChannel && !window.DartScoratorChannel.hardwareKeypad) return;
  if (bleOutput) return bleOutput(message);
  if (!socket || socket.readyState === WebSocket.CLOSED) {
    const serverUrl = getWebSocketUrl();
    console.log(`Attempting to connect to ${serverUrl}`);
    socket = new WebSocket(serverUrl);

    socket.addEventListener("open", () => {
      console.log(
        `Connected to ${usingFallbackServer ? "fallback" : "main"} server`
      );
      socket.send(JSON.stringify(message));
    });

    socket.addEventListener("error", (error) => {
      console.error("WebSocket error:", error);
      if (!usingFallbackServer) {
        console.log("Attempting to connect to fallback server...");
        usingFallbackServer = true;
        socket = null;
        sendToKeyserver(message); // Retry with fallback
      }
    });

    socket.addEventListener("close", () => {
      console.log("WebSocket connection closed.");
    });
  } else if (socket.readyState === WebSocket.OPEN) {
    //console.log("Socket is open, sending message:", message);
    socket.send(JSON.stringify(message));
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

function processKeypadData(value) {
  if (!gameData) return;
  const dataString = String(value)
    .trim()
    .replace(/[\x00-\x1F\x7F-\x9F]/g, "");

  // a match that another device took over is not scored here any more, a finished match is final (js/matchMode.js)
  const matchMode = window.DartScoratorMatchMode;
  if (matchMode && (matchMode.blocked || (matchMode.finished && dataString !== "R"))) return;

  if (dataString.length === 1 && KEYPAD_NUMBERS[dataString]) {
    blinkingOff();
    gameData.handleThrow(parseInt(KEYPAD_NUMBERS[dataString]));
  }

  if (dataString === "N") {
    handleMultiplier(2);
    console.log(
      `2x button clicked, multiplier set to ${gameData.currentMultiplier}`
    );
  } else if (dataString === "O") {
    handleMultiplier(3);
    console.log(
      `3x button clicked, multiplier set to ${gameData.currentMultiplier}`
    );
  } else if (dataString === "P") {
    console.log(`P Button`);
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
  while (true) {
    try {
      const result = await window.DartScoratorApi.pollKeys(remoteKeysLast, DartScoratorChannel.param("&"));
      remoteKeysLast = result.last;
      result.keys.forEach((entry) => processKeypadData(entry.key));
    } catch (error) {
      await window.DartScoratorApi.waitForReconnect(2000);
    }
  }
}

function listenToKeyserver() {
  console.log("Server name: ", window.location.hostname);
  gameData.serverIP = window.location.hostname;

  const connectToServer = (url) => {
    if (!url) {
      console.error("Invalid WebSocket URL:", url);
      url = getWebSocketUrl();
    }
    console.log(`Attempting to connect to ${url}`);
    socket = new WebSocket(url);

    socket.addEventListener("message", (event) => {
      try {
        const data = JSON.parse(event.data);
        if (!bleOutput && data !== undefined) processKeypadData(data.data);
      } catch (error) {
        console.error("Invalid message from keypad server:", error);
      }
    });

    socket.addEventListener("open", () => {
      console.log(
        `Connected to ${usingFallbackServer ? "fallback" : "main"} server`
      );
      gameData.keyserverConnected = true;
      if (!bleOutput) welcomeKeyserver();
    });

    socket.addEventListener("error", (error) => {
      console.error("WebSocket error:", error);
    });

    socket.addEventListener("close", () => {
      console.log("WebSocket connection closed.");
      gameData.keyserverConnected = Boolean(bleOutput);
      reconnectToKeyserver(connectToServer);
    });
  };

  connectToServer(getWebSocketUrl());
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
}
