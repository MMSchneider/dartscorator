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

// Settings > Keypad: WLAN pairing, USB serial detection, port selection and live key test.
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

  /** Use the public proxy when the bridge is behind the same origin. */
  function websocketUrl() {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const proxy = window.DartScoratorConfig?.keyserverProxyPath;
    if (proxy) return `${scheme}//${location.host}${proxy}`;
    const port = window.DartScoratorConfig?.keyserverPort || 8080;
    return `${scheme}//${location.hostname}:${port}`;
  }

  /** Show a text label alongside the connection dot for non-colour cues. */
  function setIndicator(element, text, state) {
    element.replaceChildren();
    const dot = document.createElement("span");
    dot.className = `keypad-status-dot ${state || ""}`.trim();
    element.append(dot, document.createTextNode(t(text)));
  }

  /** Publish a USB connection notice in the diagnostics region. */
  function showMessage(text, kind) {
    message.textContent = text;
    message.className = `alert alert-${kind || "info"} mt-3 mb-0`;
  }

  /** Clear stale USB errors once the next inventory arrives. */
  function hideMessage() {
    message.className = "alert d-none mt-3 mb-0";
    message.textContent = "";
  }

  /** Return false while the serial bridge is offline, without queueing stale changes. */
  function sendControl(action, extra) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type: "keypad-control", action, ...(extra || {}) }));
    return true;
  }

  /** Keep edits scoped to the hardware across live route and assignment changes. */
  function editor(type, pad, save) {
    const key = type + ":" + pad.id;
    const form = document.createElement("form");
    form.className = "keypad-editor";
    form.innerHTML = `<label>Keypad name<input name="title" class="form-control" maxlength="40" required></label>
      <label>Debounce <output></output><input name="delay" class="form-range" type="range" min="0" max="500" step="10"></label>
      <button class="btn btn-primary" type="submit" disabled>Save changes</button>`;
    const button = form.querySelector("button");
    const lighting = pad.online && window.KeypadFirmware.supports(pad.target) && !pad.channel && pad.route !== "ble";
    if (lighting) {
      button.insertAdjacentHTML("beforebegin", `<label>LED brightness <output></output>
        <input name="level" type="range" class="form-range" min="0" max="255"></label>
        <label>Idle colour<input name="shade" type="color" class="form-control form-control-color"></label>`);
      if (pad.switchable) button.insertAdjacentHTML("beforebegin", `<fieldset class="pad-route">
        <legend>Preferred connection</legend>
        <label><input type="radio" name="route" value="usb"><span>USB serial</span></label>
        <label><input type="radio" name="route" value="wlan"><span>WLAN</span></label></fieldset>`);
    }
    const fields = form.elements;
    // Older builds do not echo LED state. Start with the firmware defaults (50, #64a0a0).
    let initial = pad.panel || temporary.get(key) || "DS:panel:50:6594720:usb";
    const draft = drafts.get(key) || pad;
    fields.title.value = draft.name;
    fields.delay.value = draft.debounce || 0;
    const [, , level, color, route] = (draft.panel || initial).split(":");
    if (lighting) {
      fields.level.value = level;
      fields.shade.value = "#" + Number(color).toString(16).padStart(6, "0");
      if (fields.route) fields.route.value = route;
    }
    /** Serialize the same complete profile for either bridge. */
    const values = () => ({
      name: fields.title.value, debounce: Number(fields.delay.value),
      panel: lighting ? ["DS", "panel", fields.level.value, parseInt(fields.shade.value.slice(1), 16),
        fields.route?.value || initial.split(":")[4]].join(":") : initial
    });
    /** Display slider values in user units and avoid redundant writes to the keypad. */
    const update = () => {
      const current = values();
      const outputs = form.querySelectorAll("output");
      outputs[0].textContent = current.debounce + " ms";
      if (lighting) {
        outputs[1].textContent = Math.round(fields.level.value * 100 / 255) + "%";
        fields.level.setAttribute("aria-valuetext", outputs[1].textContent);
      }
      fields.delay.setAttribute("aria-valuetext", outputs[0].textContent);
      button.disabled = !current.name.trim() || (current.name.trim() === pad.name &&
        current.debounce === (pad.debounce || 0) && current.panel === initial);
    };
    update();
    form.oninput = () => {
      drafts.set(key, values());
      update();
    };
    form.onsubmit = event => {
      event.preventDefault();
      if (button.disabled) return;
      const { name, debounce, panel } = values();
      drafts.delete(key);
      const changed = panel !== initial;
      if (!pad.panel && lighting) {
        temporary.set(key, panel);
        initial = panel;
      }
      save({ id: pad.id, name: name.trim(), debounce }, changed ? panel : null);
      button.disabled = true;
    };
    return form;
  }
  const drafts = new Map();
  const temporary = new Map();
  let usbPads = [];
  let renderDevices = () => {};

  /** Keep completed checks across inventory refreshes without persisting stale versions between visits. */
  const releases = new Map();

  /** Offer verified installers only for an identified keypad and a strictly newer release. */
  function firmwareControls(row, pad, installers = {}) {
    const api = window.KeypadFirmware;
    const line = document.createElement("div");
    line.className = "d-flex flex-wrap gap-2 align-items-center small";
    row.append(line);
    if (!pad.online) return;
    if (!api.supports(pad.target)) {
      line.textContent = "Firmware unknown · Waiting for the keypad model. Older firmware may need a USB update first.";
      return;
    }
    const installed = api.valid(pad.version) ? pad.version : "";
    const info = document.createElement("span");
    info.textContent = pad.target + " · " + (installed ? t("Installed") + " v" + installed : t("Version unknown"));
    const result = document.createElement("span");
    result.setAttribute("role", "status");
    /** Create a non-submitting control with a single in-flight action. */
    function action(label, run) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-sm btn-outline-primary";
      button.textContent = label;
      button.onclick = async () => {
        button.disabled = true;
        try { await run(); }
        catch (error) { result.textContent = error.message + " Try again."; }
        finally { button.disabled = false; }
      };
      return button;
    }
    /** Never offer to downgrade a newer local build. */
    function display(entry) {
      line.replaceChildren(info, check, result);
      if (!entry) return;
      const order = api.compare(entry.version, installed);
      result.textContent = order === 0 ? t("Up to date") : order < 0 ? t("Installed version is newer") :
        (order === null ? t("Latest") : t("Update available")) + " · v" + entry.version;
      if (order !== null && order <= 0) return;
      const methods = order === null ? [] : Object.entries(installers);
      if (!methods.length) methods.push(["Download for USB", null]);
      for (const [label, install] of methods) line.append(action(t(label), async () => {
        result.textContent = t("Verifying download…");
        const file = await api.download(entry);
        if (!line.isConnected) return;
        result.textContent = "Verified v" + entry.version;
        if (install) return install(file, entry.version);
        const link = document.createElement("a");
        link.href = URL.createObjectURL(file);
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        result.textContent = "Application image · Use USB with the matching partition layout.";
      }));
    }
    const check = action(t("Check for updates"), async () => {
      releases.delete(pad.target);
      display();
      result.textContent = t("Checking GitHub…");
      const entry = await api.check(pad.target);
      releases.set(pad.target, entry);
      display(entry);
    });
    display(releases.get(pad.target));
  }

  /** Bluetooth permissions and simultaneous test connections are scoped to this browser. */
  function bluetoothSettings() {
    const api = window.BluetoothKeypads;
    const add = document.getElementById("ble-add");
    const notice = document.getElementById("ble-status");
    const list = document.getElementById("ble-list");
    if (!api?.available) {
      add.disabled = true;
      notice.textContent = "Bluetooth requires a supported browser with Web Bluetooth on localhost or HTTPS.";
      return;
    }
    const tests = new Map();
    const versions = new Map();
    /** Rebuild the local Bluetooth inventory, keeping independent test subscriptions. */
    const draw = async () => {
      const pads = await api.list();
      list.replaceChildren();
      for (const pad of pads) {
        const row = document.createElement("div");
        row.className = "py-2";
        row.textContent = "Bluetooth · " + pad.id.slice(-6);
        if (versions.has(pad.id)) firmwareControls(row, { online: true, ...versions.get(pad.id) });
        else row.append(" · Start test to read firmware");
        const ble = versions.get(pad.id);
        row.append(editor("ble", { ...pad, ...ble, online: !!ble }, (changes, panel) => {
          if (panel && ble?.send) {
            const [, , value, rgb] = panel.split(":").map(Number);
            ble.send({ cmd: "b", value });
            ble.send({ cmd: "bg", r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255 });
            notice.textContent = pad.name + " · Bluetooth LED changes last until restart.";
          }
          Object.assign(pad, changes);
          api.save(pad);
          draw();
        }));
        const test = document.createElement("button");
        test.className = "btn btn-sm btn-outline-secondary mt-2";
        test.textContent = tests.has(pad.id) ? "Stop test" : "Start test";
        test.onclick = () => {
          if (tests.has(pad.id)) {
            tests.get(pad.id)();
            tests.delete(pad.id);
            versions.delete(pad.id);
            draw();
            test.textContent = "Start test";
          } else {
            test.textContent = "Stop test";
            tests.set(pad.id, api.open(pad.id, code => showKeypress(code, pad.name + " · Bluetooth"),
              (send, state, firmware) => {
                notice.textContent = pad.name + " · " + state;
                if (state === "Connected") versions.set(pad.id, { ...firmware, send });
                else versions.delete(pad.id);
                draw();
              }));
          }
        };
        row.append(test);
        list.append(row);
      }
    };
    add.onclick = async () => {
      try { api.save(await api.choose()); await draw(); }
      catch (error) { if (error.name !== "NotFoundError") notice.textContent = error.message; }
    };
    /** Release all test connections when the user leaves keypad settings. */
    const stop = () => {
      for (const release of tests.values()) release();
      tests.clear();
      versions.clear();
      draw();
    };
    window.addEventListener("pagehide", stop);
    document.getElementById("tab-keypad").addEventListener("hidden.bs.tab", stop);
    draw();
  }

  /** Offer only serial ports not already in use by configured keypads. */
  function renderPorts(data) {
    const priorValue = portSelect.value;
    const ports = (data.ports || []).filter(port => !data.pads?.some(pad => pad.online && pad.path === port.path));
    portSelect.replaceChildren();

    if (!ports.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = data.ports?.length ? "All detected ports added" : t("No USB serial devices found");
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

    const desired = priorValue || data.selectedPort;
    if (desired && ports.some((port) => port.path === desired)) portSelect.value = desired;
    portSelect.disabled = false;
    connectButton.disabled = false;
  }

  /** Refresh bridge diagnostics and named devices without losing an edited profile. */
  function renderStatus(data) {
    status = data;
    clearTimeout(bridgeTimeout);
    hideMessage();
    setIndicator(bridgeStatus, "Bridge reachable", "connected");
    renderPorts(data);

    usbPads = data.pads || [];
    renderDevices();
    if (data.pads?.length) {
      const count = data.pads.filter(pad => pad.online).length;
      setIndicator(usbStatus, count + " of " + data.pads.length + " connected", count ? "connected" : "pending");
      portDetails.textContent = "Only add serial ports connected to a dart keypad. Added ports are remembered after restart.";
    } else if (data.connected) {
      setIndicator(usbStatus, t("Connected on {port}", { port: data.activePort }), "connected");
      portDetails.textContent = t("{port} is open at {baud} baud. The selection is remembered after restarts.",
        { port: data.activePort, baud: data.baudRate || 115200 });
    } else if (data.ports && data.ports.length) {
      setIndicator(usbStatus, "Device found, not connected", "pending");
      portDetails.textContent = t("Choose the keypad's port, then select Add USB keypad.");
    } else {
      setIndicator(usbStatus, "No USB serial device found", "");
      portDetails.textContent = t("Plug in the keypad, wait a few seconds, then select Refresh.");
    }

    if (data.error) showMessage(data.error, data.connected ? "warning" : "danger");
  }

  function showBridgeUnavailable() {
    status = null;
    usbPads = [];
    renderDevices();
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

  /** Display the last accepted input and up to 20 recent device-labelled presses. */
  function showKeypress(value, source = "USB") {
    const raw = String(value).trim().replace(/[\x00-\x1f\x7f-\x9f]/g, "");
    if (!raw) return;
    const name = t(keyNames[raw] || "Unknown key");
    testEmpty.classList.add("d-none");
    testCurrent.classList.remove("d-none");
    testKey.textContent = raw;
    testName.textContent = source + " · " + name;
    testTime.textContent = t("Received {time}", { time: new Date().toLocaleTimeString(window.DartScoratorLanguage?.language) });

    const item = document.createElement("span");
    item.className = "keypad-test-history-key";
    item.textContent = `${source} · ${raw} · ${name}`;
    item.title = new Date().toLocaleString();
    testHistory.prepend(item);
    while (testHistory.children.length > 20) testHistory.lastElementChild.remove();
  }

  /** Reconnect to the host serial bridge independently of the radio inventory. */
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
        if (data.type === "keypress" || (data.data !== undefined && !data.type)) showKeypress(data.data, data.name ? data.name + " · USB" : "USB");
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
    setTimeout(() => { connectButton.disabled = !status || !portSelect.value; }, 750);
  });

  clearButton.addEventListener("click", () => {
    testHistory.replaceChildren();
    testCurrent.classList.add("d-none");
    testEmpty.classList.remove("d-none");
  });

  /** Pair through a local USB data cable, keeping Wi-Fi credentials out of HTTP and WebSocket traffic. */
  function wlanSettings() {
    const field = name => document.getElementById("wlan-" + name);
    const status = field("status");
    // Keep progress near the active task, including on narrow screens with several saved devices.
    const home = status.parentElement;
    const start = field("start");
    const wizard = field("wizard");
    const form = field("form");
    let peer, port, id, timeout, lease;
    let admin = false;
    let pads = [];

    /** Release the browser's exclusive serial handle and resume the bridge. */
    async function finish(message) {
      clearTimeout(timeout);
      clearInterval(lease);
      id = "";
      form.reset();
      form.hidden = wizard.hidden = true;
      home.insertBefore(status, field("list"));
      status.textContent = message;
      const previous = port;
      port = null;
      await previous?.close().catch(() => {});
      sendControl("setup-usb", { pause: false });
      render();
      start.hidden = false;
      start.disabled = !admin || flashing;
    }

    /** Exchange one newline-delimited command with a bounded wait for the firmware acknowledgement. */
    async function exchange(line, expected) {
      const reader = port.readable.getReader();
      const writer = port.writable.getWriter();
      const limit = setTimeout(() => reader.cancel().catch(() => {}), 8000);
      const decoder = new TextDecoder();
      let reply = "";
      try {
        await writer.write(new TextEncoder().encode(line + "\n"));
        while (reply.length < 8192) {
          const { value, done } = await reader.read();
          if (done) break;
          reply += decoder.decode(value, { stream: true });
          const match = reply.match(expected);
          if (match) return match[1];
        }
        throw new Error("No keypad response");
      } finally {
        clearTimeout(limit);
        reader.releaseLock();
        writer.releaseLock();
      }
    }

    /** Save one profile directly on the identified board, then wait for server-side authentication. */
    async function provision(token, updateKey) {
      try {
        const profile = token ? {
          id, token, updateKey, host: field("host").value, port: Number(location.port || 80),
          ssid: field("ssid").value, password: field("password").value
        } : { id, reset: true };
        field("password").value = "";
        field("cancel").disabled = true;
        await exchange("DS!" + JSON.stringify(profile), /DS:(OK)\r?\n/);
        if (!token) return finish("USB / BLE restored. Use Manage connections to forget the WLAN entry.");
        if (!id) return;
        form.hidden = true;
        status.textContent = "Waiting for " + id + " to join Wi-Fi and sign in…";
        timeout = setTimeout(() => finish("No WLAN confirmation. Check Wi-Fi, host address and firewall, then retry over USB."), 45000);
      } catch {
        if (id) finish("USB confirmation failed. Check the keypad list before trying again.");
      } finally {
        field("cancel").disabled = false;
      }
    }

    let transfer = null;
    const progress = field("progress");

    /** Restore setup controls after an error or confirmed restart. */
    function endUpload(message) {
      if (!transfer) return;
      clearTimeout(transfer.timer);
      transfer = null;
      progress.hidden = true;
      status.textContent = message;
      start.disabled = !admin || flashing;
      render();
    }

    /** Inspect the ESP image and the build's display variant before authorizing a transfer. */
    async function upload(pad, file, version) {
      if (!file || transfer || flashing || !wizard.hidden) return;
      home.scrollIntoView({ block: "start" });
      if (file.size < 1024 || file.size > pad.capacity || !/\.bin$/i.test(file.name)) {
        status.textContent = "Choose a firmware.bin that fits the keypad’s inactive app slot.";
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      // ESP image header, chip ID, then the app descriptor after the first segment header.
      if (!pad.capacity || !window.KeypadFirmware.matches(bytes, pad.target, version)) {
        status.textContent = "Wrong image. Select the " + pad.target + " application firmware.bin for this keypad.";
        return;
      }
      const hash = await window.KeypadFirmware.sha(bytes);
      if (!confirm("Install " + file.name + " on " + pad.name + " (" + pad.id + ")? Keep power connected until it restarts.")) return;
      transfer = { id: pad.id, bytes, version, restart: false };
      start.disabled = true;
      progress.hidden = false;
      progress.value = 0;
      progress.max = file.size;
      status.textContent = "Preparing " + pad.name + " for update…";
      peer.send(JSON.stringify({ type: "upload", id: pad.id, size: file.size, hash, target: pad.target }));
      render();
    }

    /** Send only the block requested by the device. Confirm a fresh login after reboot. */
    function updateProgress(msg) {
      if (!transfer || msg.id !== transfer.id) return;
      if (msg.type === "failed") endUpload("Upload interrupted or refused. Check power and WLAN, then retry when the keypad is free.");
      if (msg.type === "next") {
        const offset = transfer.bytes.length - msg.left;
        progress.value = offset;
        status.textContent = "Uploading firmware · " + Math.floor(100 * offset / progress.max) + "%";
        peer.send(transfer.bytes.slice(offset, offset + 4096));
      }
      if (msg.type === "installed") {
        progress.value = progress.max;
        status.textContent = "Firmware accepted. Waiting for the keypad to restart…";
        transfer.restart = true;
        transfer.timer = setTimeout(() => endUpload("Firmware accepted, but no restart confirmed. Check the keypad before retrying."), 60000);
      }
    }

    let flashing = false;
    /** Validate before pausing scoring. The second click grants Web Serial a fresh user gesture. */
    async function prepareUsb(usb, file, version) {
      const api = window.KeypadFirmware;
      if (file.size > 0x640000 || !/\.bin$/i.test(file.name)) throw Error("Select the matching application firmware.bin.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const embedded = await api.usbVersion(bytes, usb.target);
      const classic = usb.target.startsWith("DartKeyboard-Classic-");
      const migrate = classic && api.compare(usb.version, "1.1.0") < 0;
      if (!embedded || (version && (embedded !== version || !api.valid(usb.version) || api.compare(version, usb.version) <= 0)) ||
          (classic && api.compare(embedded, "1.1.0") < 0))
        throw Error("Choose a matching application image. Classic keypads require v1.1.0 or newer.");
      const button = document.createElement("button");
      button.className = "btn btn-primary ms-2";
      button.textContent = t("Choose USB port");
      status.textContent = file.name + " · " + (migrate ? "Back up flash before changing partitions." :
        "Keep power connected while installing.");
      status.append(button);
      status.scrollIntoView({ block: "center" });
      button.onclick = async () => {
        // The user may have changed ports or started a match while the file was downloading.
        const available = () => admin && usbPads.some(p => p.online && !p.channel && p.route !== "ble" &&
          p.hardwareId === usb.hardwareId && p.target === usb.target && p.version === usb.version && p.id === usb.id) &&
          !pads.some(p => p.id === usb.hardwareId && (p.channel || p.updating));
        if (flashing || transfer || !wizard.hidden || !available())
          return status.textContent = "Keypad unavailable. Release it and try again.";

        flashing = start.disabled = true;
        render();
        let renewal;
        try {
          const device = await navigator.serial.requestPort();
          if (!available()) throw Error("Keypad changed while selecting the port.");
          const warning = migrate ? "Replace the single application slot with two slots? The previous filesystem will be lost. " : "";
          if (!confirm(warning + "Install " + file.name + " on " + usb.path + " (" + usb.hardwareId +
              ")? Keep power connected.")) return;
          const { usbVendorId, usbProductId } = device.getInfo();
          if (!Number.isInteger(usbVendorId) || !Number.isInteger(usbProductId)) throw Error("Select the USB serial adapter.");
          const hold = { pause: true, usbVendorId, usbProductId, id: usb.id };
          if (!sendControl("setup-usb", hold)) throw Error("USB bridge unavailable.");
          renewal = setInterval(() => sendControl("setup-usb", hold), 60000);
          status.textContent = "Checking the USB keypad and partition layout…";
          await new Promise(resolve => setTimeout(resolve, 750));
          await api.installUsb(device, usb, bytes, migrate, text => status.textContent = text);
          status.textContent = "USB write verified. Waiting for v" + embedded + " after restart…";
          sendControl("setup-usb", { pause: false });
          clearInterval(renewal);
          renewal = null;
          // Require a new bridge handshake, not a cached version from before the write.
          for (let attempt = 0; attempt < 30; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (usbPads.some(p => p.online && p.hardwareId === usb.hardwareId && p.target === usb.target &&
                p.version === embedded)) {
              status.textContent = "Firmware installed · v" + embedded + " confirmed over USB.";
              return;
            }
          }
          status.textContent = "Write verified, but the new version is unconfirmed. Reconnect USB and check the version.";
        } catch (error) {
          status.textContent = "USB upgrade stopped. " + error.message;
        } finally {
          clearInterval(renewal);
          if (renewal) sendControl("setup-usb", { pause: false });
          flashing = false;
          start.disabled = !admin || flashing;
          render();
        }
      };
    }

    /** Pair radio and wired profiles only when firmware reports the same physical ID. */
    function render() {
      const list = field("list");
      const snapshot = JSON.stringify([pads, usbPads, admin, wizard.hidden, !!transfer, flashing]);
      if (list.dataset.snapshot === snapshot) return;
      list.dataset.snapshot = snapshot;
      const devices = pads.map(wifi => ({ wifi, usb: usbPads.find(u => u.hardwareId === wifi.id) }));
      for (const usb of usbPads) if (!devices.some(d => d.usb === usb)) devices.push({ usb });
      devices.sort((a, b) => Number(!!(b.usb?.online || b.wifi?.online)) - Number(!!(a.usb?.online || a.wifi?.online)));
      field("count").textContent = devices.filter(d => d.usb?.online || d.wifi?.online).length + " online";
      list.replaceChildren();
      for (const { wifi, usb } of devices) {
        const wired = usb?.online && !["wlan", "waiting", "ble"].includes(usb.route);
        const live = wired ? usb : wifi?.online ? wifi : usb || wifi;
        const pad = { ...live, name: wifi?.name || usb.name, id: wifi?.id || usb.id,
          channel: usb?.channel || wifi?.channel, switchable: !!(usb?.online && wifi?.online && live.panel) };
        const row = document.createElement("article");
        row.className = "pad-card";
        row.innerHTML = `<header><i class="fas fa-keyboard" aria-hidden="true"></i><div>
          <h3></h3><small></small></div><strong></strong></header>`;
        row.querySelector("h3").textContent = pad.name;
        row.querySelector("small").textContent = [usb?.path, wifi && "WLAN " + (wifi.online ? "online" : "offline"),
          wifi?.id || usb.hardwareId, pad.channel && "In use · " + pad.channel].filter(Boolean).join("  ·  ");
        const badge = row.querySelector("strong");
        badge.textContent = wifi?.updating ? "Updating" : !pad.online ? "Offline" : wired ? "USB serial" :
          wifi?.online ? "WLAN" : usb.route === "ble" ? "Bluetooth" : "Waiting for WLAN";
        badge.classList.toggle("online", !!pad.online);
        if (!wifi?.updating) row.append(editor("device", pad, (changes, panel) => {
          if (panel) {
            if (wired || usb?.panel) sendControl("panel", { id: usb.id, panel });
            else if (wifi?.online) peer.send(JSON.stringify({ type: "panel", id: wifi.id, panel }));
          }
          // Keep the scorer's independent USB and WLAN profiles in sync after a handoff.
          if (changes.name !== pad.name || changes.debounce !== (pad.debounce || 0)) {
            if (usb) sendControl("configure", { ...changes, id: usb.id });
            if (wifi) peer.send(JSON.stringify({ type: "configure", ...changes }));
          }
          field("notice").textContent = panel && !pad.panel ? "LED changes last until restart on this firmware." :
            "Settings sent to " + changes.name + ".";
        }));
        const tools = document.createElement("div");
        tools.className = "pad-tools";
        row.append(tools);
        const available = !pad.channel && !wifi?.updating && !transfer && wizard.hidden && !flashing;
        const api = window.KeypadFirmware;
        const known = api.supports(pad.target) && api.valid(pad.version);
        const classic = known && pad.target.startsWith("DartKeyboard-Classic-") && api.compare(pad.version, "1.1.0") < 0;
        const ota = available && admin && wifi?.online && wifi.capacity &&
          wifi.target === pad.target && wifi.version === pad.version;
        const wiredUpdate = known && available && admin && usb?.online && usb.hardwareId &&
          usb.target === pad.target && usb.version === pad.version && usb.route !== "ble";
        const installers = {};
        if (ota) installers["Install via WLAN"] = (file, version) => upload(wifi, file, version);
        if (wiredUpdate) installers["Install via USB"] = (file, version) => prepareUsb(usb, file, version);
        firmwareControls(tools, pad, installers);
        /** Attach one device-specific action without interpolating user-controlled names. */
        const action = (label, run, disabled = false, parent = tools) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = parent === tools ? "btn btn-sm btn-outline-primary" : "btn btn-sm btn-outline-secondary";
          button.textContent = label;
          button.disabled = disabled;
          button.onclick = run;
          parent.append(button);
        };
        if (ota || wiredUpdate) {
          // Keep the manual local-build workflow separate from checked GitHub releases.
          const local = document.createElement("details");
          const title = document.createElement("summary");
          title.textContent = t("Install from file");
          local.append(title);
          for (const [label, install] of Object.entries(installers)) {
            action(t(label), () => {
              const choose = document.createElement("input");
              choose.type = "file";
              choose.accept = ".bin";
              choose.onchange = async () => {
                const file = choose.files[0];
                if (!file || !local.isConnected) return;
                try { await install(file); }
                catch (error) {
                  endUpload("Upload failed.");
                  status.textContent = error.message;
                }
              };
              choose.click();
            }, false, local);
          }
          row.append(local);
        }
        const hints = [];
        if (pad.channel) hints.push("Release in the scoring menu to change LEDs, connection or firmware.");
        else if (pad.online && known && !pad.panel && api.compare(pad.version, "1.1.0") < 0) hints.push("LED changes reset on restart. Update to 1.1.0 or later to save them.");
        if (pad.switchable && !pad.channel) hints.push(t("Select this keypad once in the game. It switches connections automatically."));
        if (classic) hints.push("Check for updates and install via USB once to enable WLAN updates.");
        if (classic && !usb?.online) hints.push("Add this keypad’s USB port below.");
        if ((usb?.online || classic || wifi?.capacity) && !admin) hints.push("For uploads, open http://localhost:" +
          (location.port || 80) + "/settings.html in Chrome or Edge on the server.");
        if (wifi?.online && !wifi.capacity && !classic) hints.push("No update slot reported. Check firmware and pair again over USB.");
        if (hints.length) {
          const hint = document.createElement("small");
          hint.textContent = hints.join(" ");
          tools.append(hint);
        }
        if (usb || (admin && wifi)) {
          const manage = document.createElement("details");
          manage.innerHTML = "<summary>Manage connections</summary>";
          row.append(manage);
          if (usb) {
            action("Remove USB port", () => sendControl("remove", { id: usb.id }), !available, manage);
          }
          if (wifi && admin) {
            action("Forget WLAN", () => {
              if (confirm("Revoke WLAN access for " + wifi.name + "? Restore USB / BLE separately using a cable."))
                peer.send(JSON.stringify({ type: "forget", id: wifi.id }));
            }, !available, manage);
          }
        }
        if (pad.online) list.append(row);
        else {
          const saved = document.createElement("details");
          saved.className = "pad-offline";
          const title = document.createElement("summary");
          title.textContent = pad.name + " · Offline";
          saved.append(title, row);
          list.append(saved);
        }
      }
      if (!devices.length) list.textContent = "No saved keypads. Add a USB port or pair a wireless keypad below.";
    }
    renderDevices = render;

    /** Reconnect the live inventory independently of the optional USB bridge. */
    function watch() {
      peer = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/wlan-keypads");
      peer.onopen = () => peer.send(JSON.stringify({ type: "watch" }));
      peer.onclose = () => {
        admin = false;
        endUpload("Connection lost during upload.");
        start.disabled = true;
        pads = [];
        render();
        const notice = "WLAN service unavailable. Reconnecting…";
        if (!wizard.hidden) finish(notice);
        else status.textContent = notice;
        setTimeout(watch, 3000);
      };
      peer.onmessage = ({ data }) => {
        const msg = JSON.parse(data);
        updateProgress(msg);
        if (msg.type === "test-key") showKeypress(msg.key, (pads.find(p => p.id === msg.id)?.name || msg.id) + " · WLAN");
        if (msg.type === "setup") {
          admin = msg.admin && Boolean(navigator.serial);
          start.disabled = !admin || flashing;
          field("help").textContent = admin ? "Use a data cable for initial setup or to change networks." :
            "For setup, open Settings on the server computer in Chrome or Edge at http://localhost:" + (location.port || 80) + "/settings.html.";
          if (!flashing) status.textContent = "";
          field("hosts").replaceChildren(...msg.hosts.map(host => new Option(host, host)));
          field("host").defaultValue = msg.hosts[0] || "";
        }
        if (msg.type === "pads") {
          pads = msg.pads;
          if (transfer?.restart && pads.some(p => p.id === transfer.id && p.online && p.target))
            endUpload(transfer.version && !pads.some(p => p.id === transfer.id && p.version === transfer.version)
              ? "Keypad restarted but did not confirm the requested firmware version."
              : "Firmware installed. The keypad is back online.");
          render();
        }
        if (msg.type === "denied") {
          const reason = "Release this keypad in the scoring menu before changing its setup.";
          if (!wizard.hidden) finish(reason);
          else field("notice").textContent = reason;
        }
        if (msg.type === "secret" && id && msg.id === id) provision(msg.token, msg.updateKey);
        if (msg.type === "paired" && id && msg.id === id)
          finish("Connected over WLAN · " + id + ". Keep it powered and choose it in the scoring menu.");
      };
    }

    start.onclick = () => {
      wizard.prepend(status);
      start.hidden = form.hidden = true;
      wizard.hidden = field("usb").disabled = field("pair").disabled = field("reset").disabled = false;
      render();
      status.textContent = "Stop scoring while setting up the keypad.";
    };
    field("cancel").onclick = () => finish("Setup closed.");
    field("usb").onclick = async () => {
      field("usb").disabled = field("cancel").disabled = true;
      try {
        port = await navigator.serial.requestPort();
        // Release only adapters matching the chosen device while Web Serial owns it.
        const { usbVendorId, usbProductId } = port.getInfo();
        const hold = { pause: true, usbVendorId, usbProductId };
        sendControl("setup-usb", hold);
        lease = setInterval(() => sendControl("setup-usb", hold), 60000);
        status.textContent = "Reading the keypad identifier…";
        await new Promise(resolve => setTimeout(resolve, 600));
        await port.open({ baudRate: 115200 });
        await new Promise(resolve => setTimeout(resolve, 1800));
        id = await exchange("\nDS?", /DS:([A-F0-9]{12})\r?\n/);
        field("name").value = pads.find(pad => pad.id === id)?.name || "Keypad " + id.slice(-6);
        form.hidden = false;
        status.textContent = "USB keypad · " + id;
      } catch (error) {
        finish(error.name === "NotFoundError" ? "No port selected." :
          "Could not read the keypad. Check the cable, close serial monitors and use WLAN-capable firmware.");
      } finally {
        field("cancel").disabled = false;
      }
    };
    field("reset").onclick = () => {
      if (confirm("Erase Wi-Fi settings on " + id + " and restore USB / BLE?")) provision();
    };
    form.onsubmit = event => {
      event.preventDefault();
      const bytes = value => new TextEncoder().encode(value).length;
      if (bytes(field("ssid").value) > 32 || bytes(field("password").value) > 63 ||
          !field("name").value.trim() || /^(localhost|127\.|0\.0\.0\.0)/i.test(field("host").value)) {
        status.textContent = "Check the name, LAN address, SSID (32 bytes) and password (63 bytes).";
        return;
      }
      field("pair").disabled = field("reset").disabled = true;
      peer.send(JSON.stringify({ type: "pair", id, name: field("name").value }));
    };
    watch();
  }

  bluetoothSettings();
  wlanSettings();
  connect();
})();
