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

// Settings > Keypad: USB serial detection, port selection and live key test.
(function () {
  "use strict";
  const t = (source, values = {}) => window.DartScoratorLanguage?.text(source, values) ??
    source.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);

  const bridgeStatus = document.getElementById("keypad-bridge-status");
  if (!bridgeStatus) return;

  const usbStatus = document.getElementById("keypad-usb-status");
  const message = document.getElementById("keypad-message");
  const portSelect = document.getElementById("keypad-port");
  const portDetails = document.getElementById("keypad-port-details");
  const connectButton = document.getElementById("keypad-connect");
  const refreshButton = document.getElementById("keypad-refresh");
  const clearButton = document.getElementById("keypad-test-clear");
  const testEmpty = document.getElementById("keypad-test-empty");
  const testCurrent = document.getElementById("keypad-test-current");
  const testKey = document.getElementById("keypad-test-key");
  const testName = document.getElementById("keypad-test-name");
  const testTime = document.getElementById("keypad-test-time");
  const testHistory = document.getElementById("keypad-test-history");

  const keyNames = {
    0: "10", 1: "1", 2: "2", 3: "3", 4: "4", 5: "5", 6: "6", 7: "7", 8: "8", 9: "9",
    A: "11", B: "12", C: "13", D: "14", E: "15", F: "16", G: "17", H: "18", I: "19", J: "20",
    K: "25 / Bull", M: "Miss / 0", N: "Double", O: "Triple", P: "Next", Q: "Undo", R: "OK / Redo",
  };

  let socket = null;
  let reconnectTimer = null;
  let bridgeTimeout = null;
  let status = null;

  function websocketUrl() {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const proxy = window.DartScoratorConfig?.keyserverProxyPath;
    if (proxy) return `${scheme}//${location.host}${proxy}`;
    const port = window.DartScoratorConfig?.keyserverPort || 8080;
    return `${scheme}//${location.hostname}:${port}`;
  }

  function setIndicator(element, text, state) {
    element.replaceChildren();
    const dot = document.createElement("span");
    dot.className = `keypad-status-dot ${state || ""}`.trim();
    element.append(dot, document.createTextNode(t(text)));
  }

  function showMessage(text, kind) {
    message.textContent = text;
    message.className = `alert alert-${kind || "info"} mt-3 mb-0`;
  }

  function hideMessage() {
    message.className = "alert d-none mt-3 mb-0";
    message.textContent = "";
  }

  function sendControl(action, extra) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type: "keypad-control", action, ...(extra || {}) }));
    return true;
  }

  function renderPorts(data) {
    const priorValue = portSelect.value;
    const ports = Array.isArray(data.ports) ? data.ports : [];
    portSelect.replaceChildren();

    if (!ports.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = t("No USB serial devices found");
      portSelect.append(option);
      portSelect.disabled = true;
      connectButton.disabled = true;
      return;
    }

    for (const port of ports) {
      const option = document.createElement("option");
      option.value = port.path;
      option.textContent = `${port.path} — ${port.label || t("USB serial device")}`;
      portSelect.append(option);
    }

    const desired = data.selectedPort || priorValue;
    if (desired && ports.some((port) => port.path === desired)) portSelect.value = desired;
    portSelect.disabled = false;
    connectButton.disabled = false;
  }

  function renderStatus(data) {
    status = data;
    clearTimeout(bridgeTimeout);
    hideMessage();
    setIndicator(bridgeStatus, "Bridge reachable", "connected");
    renderPorts(data);

    if (data.connected) {
      setIndicator(usbStatus, t("Connected on {port}", { port: data.activePort }), "connected");
      portDetails.textContent = t("{port} is open at {baud} baud. The selection is remembered after restarts.",
        { port: data.activePort, baud: data.baudRate || 115200 });
    } else if (data.ports && data.ports.length) {
      setIndicator(usbStatus, "Device found, not connected", "pending");
      portDetails.textContent = t("Choose the keypad's port, then select Use this port.");
    } else {
      setIndicator(usbStatus, "No USB serial device found", "");
      portDetails.textContent = t("Plug in the keypad, wait a few seconds, then select Refresh.");
    }

    if (data.error) showMessage(data.error, data.connected ? "warning" : "danger");
  }

  function showBridgeUnavailable() {
    status = null;
    setIndicator(bridgeStatus, "Bridge unavailable", "");
    setIndicator(usbStatus, "Cannot check USB", "");
    portSelect.replaceChildren(new Option(t("Keypad bridge is not reachable"), ""));
    portSelect.disabled = true;
    connectButton.disabled = true;
    const port = window.DartScoratorConfig?.keyserverPort || 8080;
    const message = window.DartScoratorConfig?.keyserverProxyPath
      ? t("The keypad service is not running or cannot be reached. Restart the host services, then refresh this page.")
      : t("The keypad service on port {port} is not running or cannot be reached. Restart the host services, then refresh this page.", { port });
    showMessage(message, "danger");
  }

  function showKeypress(value) {
    const raw = String(value).trim().replace(/[\x00-\x1f\x7f-\x9f]/g, "");
    if (!raw) return;
    const name = t(keyNames[raw] || "Unknown key");
    testEmpty.classList.add("d-none");
    testCurrent.classList.remove("d-none");
    testKey.textContent = raw;
    testName.textContent = name;
    testTime.textContent = t("Received {time}", { time: new Date().toLocaleTimeString(window.DartScoratorLanguage?.language) });

    const item = document.createElement("span");
    item.className = "keypad-test-history-key";
    item.textContent = `${raw} · ${name}`;
    item.title = new Date().toLocaleString();
    testHistory.prepend(item);
    while (testHistory.children.length > 20) testHistory.lastElementChild.remove();
  }

  function connect() {
    clearTimeout(reconnectTimer);
    clearTimeout(bridgeTimeout);
    if (socket) {
      socket.onclose = null;
      socket.close();
    }

    setIndicator(bridgeStatus, "Checking…", "pending");
    setIndicator(usbStatus, "Checking…", "pending");
    bridgeTimeout = setTimeout(showBridgeUnavailable, 4000);
    socket = new WebSocket(websocketUrl());

    socket.addEventListener("open", () => sendControl("status"));
    socket.addEventListener("message", (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "keypad-status") renderStatus(data);
        if (data.type === "keypress" || (data.data !== undefined && !data.type)) showKeypress(data.data);
      } catch (_) {
        // Ignore non-JSON firmware/debug messages.
      }
    });
    socket.addEventListener("error", showBridgeUnavailable);
    socket.addEventListener("close", () => {
      showBridgeUnavailable();
      reconnectTimer = setTimeout(connect, 5000);
    });
  }

  refreshButton.addEventListener("click", () => {
    refreshButton.disabled = true;
    if (!sendControl("refresh")) connect();
    setTimeout(() => { refreshButton.disabled = false; }, 750);
  });

  connectButton.addEventListener("click", () => {
    if (!portSelect.value) return;
    connectButton.disabled = true;
    showMessage(t("Connecting to {port}…", { port: portSelect.value }), "info");
    sendControl("select", { port: portSelect.value });
    setTimeout(() => { connectButton.disabled = !status || !(status.ports || []).length; }, 750);
  });

  clearButton.addEventListener("click", () => {
    testHistory.replaceChildren();
    testCurrent.classList.add("d-none");
    testEmpty.classList.remove("d-none");
  });

  connect();
})();
