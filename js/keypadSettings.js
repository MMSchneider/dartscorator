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

  /** Reuse one editor per physical device, retaining unsaved values across status refreshes. */
  function editor(type, pad, save) {
    const key = type + ":" + pad.id;
    const form = document.createElement("form");
    form.className = "keypad-editor";
    form.innerHTML = '<label>Keypad name<input class="form-control" maxlength="40" required></label>' +
      '<label>Debounce · <output></output><input class="form-range" type="range" min="0" max="500" step="10"></label>' +
      '<button class="btn btn-outline-primary" type="submit" disabled>Save</button>';
    const [name, delay] = form.querySelectorAll("input");
    const button = form.querySelector("button");
    const draft = drafts.get(key) || pad;
    name.value = draft.name;
    delay.value = draft.debounce || 0;
    const update = () => {
      form.querySelector("output").textContent = delay.value + " ms";
      button.disabled = !name.value.trim() || (name.value === pad.name && Number(delay.value) === (pad.debounce || 0));
    };
    update();
    form.oninput = () => {
      drafts.set(key, { name: name.value, debounce: Number(delay.value) });
      update();
    };
    form.onsubmit = event => {
      event.preventDefault();
      if (!name.value.trim()) return;
      drafts.delete(key);
      save({ id: pad.id, name: name.value.trim(), debounce: Number(delay.value) });
    };
    return form;
  }
  const drafts = new Map();

  /** Keep completed checks across inventory refreshes without persisting stale versions between visits. */
  const releases = new Map();

  /** Offer only a device-reported build. USB and Bluetooth use verified application downloads. */
  function firmwareControls(row, pad, install) {
    const api = window.KeypadFirmware;
    const line = document.createElement("div");
    line.className = "d-flex flex-wrap gap-2 align-items-center small mt-2";
    row.append(line);
    if (!pad.online) return;
    if (!api.supports(pad.target)) {
      line.textContent = "Firmware unknown · Waiting for the keypad model. Older firmware may need a USB update first.";
      return;
    }
    const installed = api.valid(pad.version) ? pad.version : "";
    const info = document.createElement("span");
    info.textContent = pad.target + " · Installed " + (installed ? "v" + installed : "version unknown");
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
      result.textContent = order === 0 ? "Up to date" : order < 0 ? "Installed version is newer" :
        (order === null ? "Latest v" : "Update available · v") + entry.version;
      if (order !== null && order <= 0) return;
      line.append(action(install ? "Install via WLAN" : "Download for USB", async () => {
        result.textContent = "Verifying download…";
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
    const check = action("Check for updates", async () => {
      display();
      result.textContent = "Checking GitHub…";
      const entry = await api.check(pad.target);
      releases.set(pad.target, entry);
      display(entry);
    });
    display(releases.get(pad.target));
  }

  /** List all enabled serial adapters separately from the port picker used to add another one. */
  function renderUsb(pads) {
    const list = document.getElementById("usb-list");
    const snapshot = JSON.stringify(pads);
    if (list.dataset.snapshot === snapshot) return;
    list.dataset.snapshot = snapshot;
    list.replaceChildren();
    for (const pad of pads) {
      const row = document.createElement("div");
      row.className = "border-bottom py-3";
      const route = { fallback: "USB", usb: "USB", wlan: "WLAN", waiting: "Waiting for WLAN", ble: "Bluetooth" }[pad.route];
      row.textContent = pad.path + " · " + (pad.online ? route || "Port open" : "Offline") + " · " + (pad.channel || "Unassigned");
      firmwareControls(row, pad);
      row.append(editor("usb", pad, changes => sendControl("configure", changes)));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-sm btn-outline-secondary mt-2";
      remove.textContent = "Remove USB keypad";
      remove.disabled = Boolean(pad.channel);
      remove.onclick = () => sendControl("remove", { id: pad.id });
      row.append(remove);
      list.append(row);
    }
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
        row.append(editor("ble", pad, changes => {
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
              (_, state, firmware) => {
                notice.textContent = pad.name + " · " + state;
                if (state === "Connected") versions.set(pad.id, firmware || {});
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

    renderUsb(data.pads || []);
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
    renderUsb([]);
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
      status.textContent = message;
      const previous = port;
      port = null;
      await previous?.close().catch(() => {});
      sendControl("setup-usb", { pause: false });
      render();
      start.hidden = false;
      start.disabled = !admin;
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
        if (!token) return finish("USB / BLE restored. You can forget the old WLAN entry below.");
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
      start.disabled = !admin;
      render();
    }

    /** Inspect the ESP image and the build's display variant before authorizing a transfer. */
    async function upload(pad, file, version) {
      if (!file || transfer || !wizard.hidden) return;
      if (file.size < 1024 || file.size > pad.capacity || !/\.bin$/i.test(file.name)) {
        status.textContent = "Choose a firmware.bin that fits the keypad’s inactive app slot.";
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      // ESP image header, S3 chip ID, then the app descriptor after the first segment header.
      if (!pad.capacity || !window.KeypadFirmware.matches(bytes, pad.target, version)) {
        status.textContent = "Wrong image. Select the " + pad.target + " application firmware.bin for this keypad.";
        return;
      }
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const hash = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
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

    /** Render public WLAN profiles and show local provisioning actions only when available. */
    function render() {
      const list = field("list");
      list.replaceChildren();
      for (const pad of pads) {
        const row = document.createElement("li");
        row.className = "list-group-item d-flex align-items-center gap-2 flex-wrap";
        row.textContent = pad.name + " · " + pad.id + " · " + (pad.online ? "Online" : "Offline") +
          " · " + (pad.channel || "Unassigned");
        if (pad.updating) row.append(" · Updating");
        const available = admin && !pad.channel && !pad.updating && !transfer && wizard.hidden;
        firmwareControls(row, pad, available && pad.capacity ? (file, version) => upload(pad, file, version) : null);
        if (available) {
          if (pad.capacity) {
            const choose = document.createElement("input");
            choose.type = "file";
            choose.accept = ".bin";
            choose.onchange = () => upload(pad, choose.files[0]).catch(() => {
              endUpload("Could not start firmware upload.");
              status.textContent = "Could not read the file or reach the keypad.";
            });
            const button = document.createElement("button");
            button.type = "button";
            button.className = "btn btn-sm ms-auto btn-outline-primary";
            button.textContent = "Install local file";
            button.onclick = () => choose.click();
            row.append(button);
          } else if (pad.online) row.append(" · Firmware updates via USB");

          const forget = document.createElement("button");
          forget.type = "button";
          forget.className = "btn btn-sm ms-auto btn-outline-danger";
          forget.textContent = "Forget";
          forget.onclick = () => {
            if (confirm("Revoke WLAN access for " + pad.name + "? Restore USB / BLE separately using a cable."))
              peer.send(JSON.stringify({ type: "forget", id: pad.id }));
          };
          row.append(forget);
        }
        if (!pad.updating) row.append(editor("wifi", pad, changes =>
          peer.send(JSON.stringify({ type: "configure", ...changes }))));
        list.append(row);
      }
      if (!pads.length) list.textContent = "No WLAN keypads paired yet.";
    }

    /** Reconnect the live inventory independently of the optional USB bridge. */
    function watch() {
      peer = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/wlan-keypads");
      peer.onopen = () => peer.send(JSON.stringify({ type: "watch" }));
      peer.onclose = () => {
        admin = false;
        endUpload("Connection lost during upload.");
        start.disabled = true;
        field("list").replaceChildren();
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
          start.disabled = !admin;
          status.textContent = admin ? "Use a data cable for initial setup or to change networks." :
            "For setup, open Settings on the server computer in Chrome or Edge at http://localhost:" + (location.port || 80) + "/settings.html.";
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
        if (msg.type === "denied") finish("Release this keypad in the scoring menu before changing its setup.");
        if (msg.type === "secret" && id && msg.id === id) provision(msg.token, msg.updateKey);
        if (msg.type === "paired" && id && msg.id === id)
          finish("Connected over WLAN · " + id + ". Keep it powered and choose it in the scoring menu.");
      };
    }

    start.onclick = () => {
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
