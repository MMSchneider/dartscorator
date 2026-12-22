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

// Connect the USB Dartkeypad to WebSocket clients and route it to one scoring screen.
// Settings > Keypad uses the same service for serial discovery and configuration.

const { SerialPort } = require("serialport");
const { ReadlineParser } = require("@serialport/parser-readline");
const WebSocket = require("ws");
const fs = require("fs");
const path = require("path");
const os = require("os");

const PORT = Number(process.env.KEYSERVER_PORT || 8080);
const HOST = process.env.KEYSERVER_HOST || undefined;
const BAUD_RATE = Number(process.env.KEYPAD_BAUD_RATE || 115200);
const DEVICE_ROOT = process.env.KEYPAD_DEVICE_ROOT || "/dev";
const SETTINGS_FILE = process.env.KEYPAD_SETTINGS_FILE || "/app/data/keypad.json";
const STOP_REQUEST = process.env.KEYSERVER_STOP_REQUEST;
const CONTROL_TYPE = "keypad-control";
const STATUS_TYPE = "keypad-status";
const ASSIGNMENT_TYPE = "keypad-assignment";

// Keep the selected board when its scoring page closes between matches. A single
// socket on that board receives throws and controls the physical display.
const scoringClients = new Map();
let scoringChannel = "main";
let scoringSocket = null;

let serialPort = null;
let serialParser = null;
let selectedPort = readSelectedPort();
let lastError = "";
let connecting = false;
// A short lease lets the local Web Serial wizard open the otherwise busy port.
let setupUntil = 0;
let availablePorts = [];
let stopping = false;

function devicePath(portPath) {
  if (DEVICE_ROOT !== "/dev" && portPath.startsWith("/dev/")) {
    return path.join(DEVICE_ROOT, portPath.slice(5));
  }
  return portPath;
}

function readSelectedPort() {
  let savedPort = "";
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    savedPort = typeof saved.port === "string" ? saved.port : "";
  } catch (_) {
    savedPort = process.env.KEYPAD_DEVICE || "";
  }
  // Older installations stored the host path. Inside the new container the
  // same device tree is mounted below DEVICE_ROOT.
  return devicePath(savedPort);
}

function saveSelectedPort(portPath) {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, `${JSON.stringify({ port: portPath }, null, 2)}\n`);
  } catch (error) {
    console.error(`Could not save keypad port: ${error.message}`);
  }
}

function portLabel(port) {
  const details = [port.manufacturer, port.friendlyName, port.serialNumber]
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index);
  return details.length ? details.join(" · ") : "USB serial device";
}

function isUsbSerialPort(port) {
  if (os.platform() === "win32") {
    return /^COM\d+$/i.test(port.path) && (!port.pnpId || isWindowsUsbPort(port));
  }
  if (/tty(?:USB|ACM)\d+$/.test(port.path)) return true;
  if (/\/(?:cu|tty)\.(?:usbserial|usbmodem)/i.test(port.path)) return true;
  return Boolean(port.vendorId || port.productId);
}

function isWindowsUsbPort(port) {
  return Boolean(port.vendorId || port.productId || /^(USB|FTDIBUS)\\/i.test(port.pnpId || ""));
}

async function scanPorts() {
  let listed = [];
  try {
    listed = await SerialPort.list();
  } catch (error) {
    lastError = `Could not scan serial ports: ${error.message}`;
  }

  const ports = new Map();
  for (const port of listed) {
    if (!isUsbSerialPort(port)) continue;
    const mountedPath = devicePath(port.path);
    // Linux can report host paths via sysfs even when /dev is mounted elsewhere.
    if (mountedPath !== port.path && !fs.existsSync(mountedPath)) continue;
    ports.set(mountedPath, {
      path: mountedPath,
      label: portLabel(port),
      manufacturer: port.manufacturer || "",
      serialNumber: port.serialNumber || "",
      vendorId: port.vendorId || "",
      productId: port.productId || "",
      ...(os.platform() === "win32" ? { windowsUsb: isWindowsUsbPort(port) } : {}),
    });
  }

  // The Pi container mounts the host's /dev at /host/dev. serialport.list()
  // does not scan that non-standard directory, so add its USB/ACM devices.
  if (os.platform() !== "win32" && DEVICE_ROOT !== "/dev") {
    try {
      const stableDirectory = path.join(DEVICE_ROOT, "serial", "by-id");
      if (fs.existsSync(stableDirectory)) {
        for (const name of fs.readdirSync(stableDirectory)) {
          const devicePath = path.join(stableDirectory, name);
          ports.set(devicePath, { path: devicePath, label: name.replace(/^usb-/, "") });
        }
      }
      for (const name of fs.readdirSync(DEVICE_ROOT)) {
        if (!/^tty(?:USB|ACM)\d+$/.test(name)) continue;
        const devicePath = path.join(DEVICE_ROOT, name);
        if (!ports.has(devicePath)) {
          ports.set(devicePath, { path: devicePath, label: `USB serial device (${name})` });
        }
      }
    } catch (error) {
      lastError = `Could not read ${DEVICE_ROOT}: ${error.message}`;
    }
  }

  availablePorts = [...ports.values()].sort((a, b) => a.path.localeCompare(b.path));
  return availablePorts;
}

function statusPayload() {
  return {
    type: STATUS_TYPE,
    bridge: true,
    scoringAssignment: true,
    connected: Boolean(serialPort && serialPort.isOpen),
    selectedPort,
    activePort: serialPort && serialPort.isOpen ? serialPort.path : "",
    baudRate: BAUD_RATE,
    ports: availablePorts,
    error: lastError,
  };
}

function sendJson(client, value) {
  if (client && client.readyState === WebSocket.OPEN) client.send(JSON.stringify(value));
}

function broadcast(value) {
  for (const client of wss.clients) sendJson(client, value);
}

function broadcastStatus() {
  broadcast(statusPayload());
}

/** Tell each scoring page where the shared keypad is routed and whether it owns the connection. */
function broadcastAssignment() {
  for (const client of scoringClients.keys()) {
    sendJson(client, { type: ASSIGNMENT_TYPE, channel: scoringSocket ? scoringChannel : null, here: client === scoringSocket });
  }
}

/** Route a firmware key to the selected scorer, or to legacy tools when no scorer owns the device. */
function routeKeypress(data) {
  const message = { type: "keypress", data };
  if (scoringSocket) {
    sendJson(scoringSocket, message);
  } else if (!scoringClients.size) broadcast(message);
}

function closeSerialPort() {
  return new Promise((resolve) => {
    const oldPort = serialPort;
    serialPort = null;
    serialParser = null;
    if (!oldPort || !oldPort.isOpen) return resolve();
    oldPort.close(() => resolve());
  });
}

/** Open a selected serial device and relay firmware lines while this process owns it. */
async function connectToPort(portPath) {
  if (Date.now() < setupUntil || connecting || stopping) return false;
  if (serialPort && serialPort.isOpen && serialPort.path === portPath) return true;
  connecting = true;
  await closeSerialPort();

  const success = await new Promise((resolve) => {
    const candidate = new SerialPort({ path: portPath, baudRate: BAUD_RATE, autoOpen: false });
    candidate.open((error) => {
      if (error) {
        lastError = `Could not open ${portPath}: ${error.message}`;
        console.error(lastError);
        return resolve(false);
      }
      if (stopping || Date.now() < setupUntil) return candidate.close(() => resolve(false));

      serialPort = candidate;
      serialParser = candidate.pipe(new ReadlineParser({ delimiter: "\n" }));
      lastError = "";
      console.log(`Connected to Dartkeypad on ${portPath} at ${BAUD_RATE} baud`);

      serialParser.on("data", (data) => {
        const key = String(data).trim();
        if (!key) return;
        console.log(`SERIAL: ${key}`);
        routeKeypress(key);
      });

      candidate.on("error", (serialError) => {
        lastError = `Serial port error on ${portPath}: ${serialError.message}`;
        console.error(lastError);
        serialPort = null;
        serialParser = null;
        broadcastStatus();
      });

      candidate.on("close", () => {
        if (serialPort === candidate) {
          serialPort = null;
          serialParser = null;
        }
        broadcastStatus();
      });

      resolve(true);
    });
  });

  connecting = false;
  broadcastStatus();
  return success;
}

async function choosePort(portPath) {
  portPath = devicePath(portPath);
  await scanPorts();
  if (!availablePorts.some((port) => port.path === portPath)) {
    lastError = `Serial port ${portPath} is not available.`;
    broadcastStatus();
    return false;
  }
  selectedPort = portPath;
  saveSelectedPort(selectedPort);
  return connectToPort(selectedPort);
}

/** Refresh device status and reconnect the remembered port when Windows or Linux sees it again. */
async function maintainConnection() {
  if (stopping || Date.now() < setupUntil) return;
  await scanPorts();
  const paths = availablePorts.map((port) => port.path);

  if (serialPort && serialPort.isOpen && !paths.includes(serialPort.path)) {
    lastError = `The selected keypad ${serialPort.path} was disconnected.`;
    await closeSerialPort();
  }

  const [firstPort] = availablePorts;
  const canSelect = firstPort && (os.platform() !== "win32" || (availablePorts.length === 1 && firstPort.windowsUsb));
  if (!selectedPort && canSelect) {
    selectedPort = firstPort.path;
    saveSelectedPort(selectedPort);
  }

  if (selectedPort && paths.includes(selectedPort) && (!serialPort || !serialPort.isOpen)) {
    await connectToPort(selectedPort);
  } else {
    broadcastStatus();
  }
}

/** Forward one newline-delimited payload to the open device and report write failures to clients. */
function sendDataToSerial(data) {
  // Reserve setup lines for direct USB access, including embedded newlines.
  if (/(?:^|[\r\n])DS[?!]/.test(data)) return;
  const port = serialPort;
  if (!port?.isOpen) return;
  port.write(`${data}\n`, (error) => {
    if (!error) return;
    lastError = `Error writing to ${port.path}: ${error.message}`;
    console.error(lastError);
    broadcastStatus();
  });
}

/** Handle serial configuration and atomic scorer handoffs on the bridge's event loop. */
async function handleControlMessage(ws, message) {
  if (message.action === "setup-usb" && ws.localSetup) {
    setupUntil = message.pause ? Date.now() + 120000 : 0;
    if (message.pause) await closeSerialPort();
    else await maintainConnection();
    broadcastStatus();
    return;
  }
  if (message.action === "scorer-join" && typeof message.channel === "string" &&
      /^[A-Za-z0-9_-]{1,40}$/.test(message.channel) && !scoringClients.has(ws)) {
    scoringClients.set(ws, message.channel);
    // The next scoring page for the selected board inherits the assignment.
    if (message.channel === scoringChannel) scoringSocket = ws;
    broadcastAssignment();
    return;
  }
  if (message.action === "scorer-use" && scoringClients.has(ws)) {
    scoringChannel = scoringClients.get(ws);
    scoringSocket = ws;
    broadcastAssignment();
    return;
  }
  if (message.action === "scorer-release" && scoringClients.has(ws)) {
    // A delayed release from the previous screen must never clear the new owner.
    if (scoringSocket === ws) {
      scoringChannel = null;
      scoringSocket = null;
    }
    broadcastAssignment();
    return;
  }
  if (message.action === "status" || message.action === "refresh") {
    await scanPorts();
    sendJson(ws, statusPayload());
    return;
  }
  if (message.action === "select" && typeof message.port === "string") {
    await choosePort(message.port);
    sendJson(ws, statusPayload());
  }
}

const wss = new WebSocket.Server({ port: PORT, host: HOST }, () => {
  console.log(`Dartkeypad WebSocket bridge is running on port ${PORT}`);
  maintainConnection();
});

wss.on("connection", (ws, request) => {
  ws.localSetup = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(request?.headers?.origin || "") &&
    ["::1", "127.0.0.1", "::ffff:127.0.0.1"].includes(request.headers["x-forwarded-for"] || request.socket.remoteAddress);
  console.log("WebSocket client connected");
  sendJson(ws, statusPayload());

  ws.on("error", error => {
    console.error(`Keypad WebSocket error: ${error.message}`);
    ws.terminate();
  });

  ws.on("close", () => {
    scoringClients.delete(ws);
    if (scoringSocket === ws) {
      scoringSocket = null;
      broadcastAssignment();
    }
  });

  ws.on("message", async (rawMessage) => {
    const messageString = rawMessage.toString();
    try {
      const message = JSON.parse(messageString);
      if (message && message.type === CONTROL_TYPE) {
        await handleControlMessage(ws, message);
        return;
      }
    } catch (_) {
      // The keypad firmware accepts both JSON display commands and plain text.
    }
    if (scoringSocket === ws || !scoringClients.size) sendDataToSerial(messageString);
  });
});

const connectionTimer = setInterval(maintainConnection, 5000);
const stopTimer = STOP_REQUEST && setInterval(() => {
  // The headless Windows launcher requests shutdown through its own runtime directory.
  fs.readFile(STOP_REQUEST, "utf8", (error, value) => {
    if (!error && value.trim() === String(process.pid)) shutdown();
  });
}, 250);

/** Release the serial handle and WebSocket listener when the host stops the bridge. */
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(connectionTimer);
  clearInterval(stopTimer);
  for (const client of wss.clients) client.terminate();
  await closeSerialPort();
  wss.close();
}

process.on("SIGTERM", shutdown);
