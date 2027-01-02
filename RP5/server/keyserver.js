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

// Route each configured USB keypad and its feedback to one scoring screen.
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

// Profiles persist independently of open handles. Old clients use the primary port.
const scoringClients = new Map();
const profiles = new Map();
const handles = new Map();
const owners = new Map();
const lastKeys = new Map();
let automatic = true;
let selectedPort = readSelectedPort();
const primary = () => profiles.keys().next().value || "";
let legacyChannel = "main";
let lastError = "";
let connecting = false;
// A short lease lets the local Web Serial wizard open the otherwise busy port.
let setupUntil = 0;
let setupUsb = null;
let setupId = "";

/** Release only the selected profile during migration. The pairing wizard has
 * no hardware ID yet, so it must release adapters matching the Web Serial IDs. */
function heldForSetup(port, id) {
  if (Date.now() >= setupUntil) return false;
  if (setupId) return id === setupId;
  if (!setupUsb || !port?.vendorId || !port.productId) return true;
  return parseInt(port.vendorId, 16) === setupUsb.usbVendorId &&
    parseInt(port.productId, 16) === setupUsb.usbProductId;
}
let availablePorts = [];
let stopping = false;

function devicePath(portPath) {
  if (DEVICE_ROOT !== "/dev" && portPath.startsWith("/dev/")) {
    return path.join(DEVICE_ROOT, portPath.slice(5));
  }
  return portPath;
}

/** Load multi-device profiles or fall back to the original port setting. */
function readSelectedPort() {
  let savedPort = "";
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    automatic = !Array.isArray(saved.keypads);
    for (const profile of saved.keypads || []) profiles.set(profile.id, profile);
    savedPort = typeof saved.port === "string" ? saved.port : "";
  } catch (_) {
    savedPort = process.env.KEYPAD_DEVICE || "";
  }
  // Older installations stored the host path. Inside the new container the
  // same device tree is mounted below DEVICE_ROOT.
  return devicePath(savedPort);
}

/** Keep the primary path for older installations alongside all device preferences. */
function saveSelectedPort(portPath) {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE + ".tmp", `${JSON.stringify({ port: portPath, keypads: [...profiles.values()] }, null, 2)}\n`);
    fs.renameSync(SETTINGS_FILE + ".tmp", SETTINGS_FILE);
  } catch (error) {
    lastError = "Could not save keypad settings: " + error.message;
    console.error(lastError);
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

/** List available serial devices, including mounted device paths on a container host. */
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

/** Expose public device metadata and connection state, including unplugged profiles. */
function statusPayload() {
  const pads = [...profiles.values()].map(profile => {
    const port = handles.get(profile.id);
    return {
      ...profile, panel: port?.panel, ...port?.keypadLink, ...port?.firmware,
      online: Boolean(port?.isOpen), channel: scoringClients.get(owners.get(profile.id))
    };
  });
  const active = pads.find(p => p.online);
  return {
    type: STATUS_TYPE, bridge: true, scoringAssignment: true, pads,
    connected: Boolean(active), selectedPort, activePort: active?.path || "",
    baudRate: BAUD_RATE, ports: availablePorts, error: lastError,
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

/** Announce ownership separately to each scorer so a delayed release cannot steal a device. */
function broadcastAssignment() {
  for (const client of scoringClients.keys()) {
    const id = [...owners].find(([, socket]) => socket === client)?.[0];
    sendJson(client, { type: ASSIGNMENT_TYPE, id, here: id !== undefined,
      channel: scoringClients.get(owners.get(id ?? primary())) || null });
  }
  broadcastStatus();
}

/** Filter repeated presses of the same key only. Idle devices go to Settings, never another board. */
function routeKeypress(data, id = primary()) {
  if (!/^[0-9A-SZ]$/.test(data)) return;
  const profile = profiles.get(id);
  const stamp = id + ":" + data;
  const now = Date.now();
  if (now - (lastKeys.get(stamp) || 0) < (profile?.debounce || 0)) return;
  lastKeys.set(stamp, now);
  const message = { type: "keypress", id, name: profile?.name, data };
  const owner = owners.get(id);
  if (owner) sendJson(owner, message);
  else for (const client of wss.clients) if (!scoringClients.has(client)) sendJson(client, message);
}

/** Close one handle or all handles before shutdown and Web Serial setup. */
async function closeSerialPort(id) {
  if (id === undefined) return Promise.all([...handles.keys()].map(closeSerialPort));
  const port = handles.get(id);
  handles.delete(id);
  if (port?.isOpen) await new Promise(resolve => port.close(resolve));
}

/** A periodic, credential-free probe distinguishes a scoring host from USB power.
 * Metadata belongs to the open handle so replugging cannot inherit another pad's identity.
 */
function probeKeypad(port) {
  if (!port?.isOpen) return;
  port.write("DS?link\n", error => {
    if (error) lastError = "USB connection check failed: " + error.message;
  });
}

/** Consume route reports without treating them as scoring keys. Older firmware only sends keys. */
function serialLine(port, id, line) {
  if (handles.get(id) !== port) return;
  if (line.startsWith("DS:panel:")) {
    if (validPanel(line) && port.panel !== line) {
      port.panel = line;
      broadcastStatus();
    }
    return;
  }
  const firmware = /^DS:fw:(DartKeyboard-[A-Za-z0-9-]{1,24}):(\d{1,5}\.\d{1,5}\.\d{1,5})$/.exec(line);
  if (firmware) {
    const [, target, version] = firmware;
    if (port.firmware?.target !== target || port.firmware.version !== version) {
      port.firmware = { target, version };
      broadcastStatus();
    }
    return;
  }
  const report = /^DS:link:([A-F0-9]{12}):(usb|wlan|ble|waiting|fallback)$/.exec(line);
  if (!report) return routeKeypress(line, id);
  const [, hardwareId, route] = report;
  if (port.keypadLink?.hardwareId === hardwareId && port.keypadLink.route === route) return;
  port.keypadLink = { hardwareId, route };
  broadcastStatus();
}

/** Open only configured ports. Ignore late events from a replaced handle. */
function connectToPort(profile) {
  const { id, path: portPath } = profile;
  if (handles.has(id) || stopping || Date.now() < setupUntil) return;
  const port = new SerialPort({ path: portPath, baudRate: BAUD_RATE, autoOpen: false });
  handles.set(id, port);
  const drop = error => {
    if (handles.get(id) !== port) return;
    if (error) lastError = portPath + ": " + error.message;
    closeSerialPort(id);
    broadcastStatus();
  };
  port.on("error", drop);
  port.on("close", () => drop());
  port.open(error => {
    if (error) return drop(error);
    if (handles.get(id) !== port) return port.close(() => {});
    port.pipe(new ReadlineParser({ delimiter: "\n" })).on("data", line => {
      serialLine(port, id, String(line).trim());
    });
    probeKeypad(port);
    broadcastStatus();
  });
}

/** Prefer a unique adapter serial. Identical or anonymous adapters need their physical paths. */
function identity(port) {
  const serial = [port.vendorId, port.productId, port.serialNumber].join(":");
  // Once a path is needed for duplicate adapter serials, keep that binding after a sibling disconnects.
  if (profiles.has(port.path)) return port.path;
  return port.serialNumber && availablePorts.filter(p =>
    [p.vendorId, p.productId, p.serialNumber].join(":") === serial).length === 1 ? serial : port.path;
}

/** Add a discovered port without disconnecting other boards. Migrate the original single port once. */
function addPort(port) {
  if ([...profiles.values()].some(p => p.path === port.path && handles.has(p.id))) return;
  const id = identity(port);
  automatic = false;
  if (!profiles.has(id)) profiles.set(id, { id, path: port.path, name: (port.label || port.path).slice(0, 40), debounce: 0 });
  selectedPort = profiles.get(primary()).path;
  saveSelectedPort(selectedPort);
}

/** Reconcile each saved adapter independently after unplug, port renumbering or restart. */
async function maintainConnection() {
  if (connecting || stopping) return;
  connecting = true;
  try {
    lastError = "";
    await scanPorts();
    if (!profiles.size && automatic) {
      const first = availablePorts[0];
      const port = selectedPort ? availablePorts.find(p => p.path === selectedPort) :
        first && (os.platform() !== "win32" || (availablePorts.length === 1 && first.windowsUsb)) && first;
      if (port) addPort(port);
    }
    const used = new Set();
    for (const profile of profiles.values()) {
      const port = availablePorts.find(p => identity(p) === profile.id) ||
        availablePorts.find(p => p.path === profile.path && !profiles.has(p.path) &&
          p.serialNumber && [p.vendorId, p.productId, p.serialNumber].join(":") === profile.id);
      if (port && heldForSetup(port, profile.id)) {
        await closeSerialPort(profile.id);
        continue;
      }
      if (!port || port.path !== profile.path) await closeSerialPort(profile.id);
      if (!port || used.has(port.path)) continue;
      used.add(port.path);
      if (profile.path !== port.path) {
        profile.path = port.path;
        selectedPort = profiles.get(primary()).path;
        saveSelectedPort(selectedPort);
      }
      if (handles.has(profile.id)) probeKeypad(handles.get(profile.id));
      else connectToPort(profile);
    }
    broadcastStatus();
  } finally { connecting = false; }
}

/** Forward one newline-delimited payload to the open device and report write failures to clients. */
function sendDataToSerial(data, id = primary()) {
  // Reserve setup lines for direct USB access, including embedded newlines.
  if (/(?:^|[\r\n])DS(?:[?!]|:panel:)/.test(data)) return;
  const port = handles.get(id);
  if (!port?.isOpen) return;
  port.write(`${data}\n`, (error) => {
    if (!error) return;
    lastError = `Error writing to ${port.path}: ${error.message}`;
    console.error(lastError);
    broadcastStatus();
  });
}

/** Bound the intensity byte, packed RGB and preferred link before forwarding to hardware. */
function validPanel(line) {
  const match = typeof line === "string" && /^DS:panel:(\d{1,3}):(\d{1,8}):(usb|wlan)$/.exec(line);
  return Boolean(match && +match[1] <= 255 && +match[2] <= 0xffffff);
}

/** Handle serial configuration and atomic scorer handoffs on the bridge's event loop. */
async function handleControlMessage(ws, message) {
  if (message.action === "setup-usb" && ws.localSetup) {
    if (message.pause && message.id && (!profiles.has(message.id) || owners.has(message.id))) return;
    setupId = message.pause && message.id ? message.id : "";
    setupUntil = message.pause ? Date.now() + 120000 : 0;
    setupUsb = message.pause && Number.isInteger(message.usbVendorId) && Number.isInteger(message.usbProductId)
      ? { usbVendorId: message.usbVendorId, usbProductId: message.usbProductId } : null;
    if (message.pause) {
      const held = [...handles.keys()].filter(id =>
        heldForSetup(availablePorts.find(port => port.path === profiles.get(id)?.path), id));
      await Promise.all(held.map(closeSerialPort));
    } else await maintainConnection();
    broadcastStatus();
    return;
  }
  if (message.action === "scorer-join" && typeof message.channel === "string" &&
      /^[A-Za-z0-9_-]{1,40}$/.test(message.channel) && !scoringClients.has(ws)) {
    scoringClients.set(ws, message.channel);
    // New clients explicitly restore their own choice. Older screens inherit the primary device.
    if (!message.multi && message.channel === legacyChannel && !owners.has(primary())) owners.set(primary(), ws);
    broadcastAssignment();
    return;
  }
  if (message.action === "scorer-use" && scoringClients.has(ws)) {
    const id = message.id ?? primary();
    if (message.id === undefined || (profiles.has(id) && (!owners.has(id) || owners.get(id) === ws))) {
      for (const [key, owner] of owners) if (owner === ws) owners.delete(key);
      owners.set(id, ws);
      if (id === primary()) legacyChannel = scoringClients.get(ws);
    }
    broadcastAssignment();
    return;
  }
  if (message.action === "scorer-release" && scoringClients.has(ws)) {
    for (const [key, owner] of owners) if (owner === ws) {
      owners.delete(key);
      if (key === primary()) legacyChannel = null;
    }
    broadcastAssignment();
    return;
  }
  if (message.action === "remove" && profiles.has(message.id) && !owners.has(message.id)) {
    profiles.delete(message.id);
    selectedPort = profiles.get(primary())?.path || "";
    saveSelectedPort(selectedPort);
    await closeSerialPort(message.id);
    broadcastStatus();
    return;
  }
  if (message.action === "panel") {
    const port = handles.get(message.id);
    if (!port?.isOpen || owners.has(message.id) || !validPanel(message.panel)) return;
    if (port.panel) port.write(message.panel + "\n", error => {
      if (!error) return;
      lastError = "Could not apply keypad settings: " + error.message;
      broadcastStatus();
    });
    else if (port.firmware) {
      // Older boards understand temporary LED commands but have no saved route preference.
      const [, , value, rgb] = message.panel.split(":").map(Number);
      sendDataToSerial(JSON.stringify({ cmd: "b", value }), message.id);
      sendDataToSerial(JSON.stringify({ cmd: "bg", r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255 }), message.id);
    }
    return;
  }
  if (message.action === "configure" && profiles.has(message.id) &&
      typeof message.name === "string" && message.name.trim() && message.name.length <= 40 &&
      Number.isInteger(message.debounce) && message.debounce >= 0 && message.debounce <= 500) {
    Object.assign(profiles.get(message.id), { name: message.name.trim(), debounce: message.debounce });
    saveSelectedPort(selectedPort);
    broadcastStatus();
    return;
  }
  if (message.action === "status" || message.action === "refresh") {
    await scanPorts();
    sendJson(ws, statusPayload());
    return;
  }
  if (message.action === "select" && typeof message.port === "string") {
    await scanPorts();
    const port = availablePorts.find(p => p.path === devicePath(message.port));
    if (port) {
      addPort(port);
      await maintainConnection();
    } else lastError = "Serial port unavailable.";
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
    for (const [id, owner] of owners) if (owner === ws) owners.delete(id);
    broadcastAssignment();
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
    const owned = [...owners].find(([, owner]) => owner === ws);
    if (owned || !scoringClients.size) sendDataToSerial(messageString, owned?.[0]);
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
