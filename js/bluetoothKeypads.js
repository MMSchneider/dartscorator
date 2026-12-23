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

// Manage browser-authorized Nordic UART keypads for both match scoring and Settings diagnostics.
(() => {
  "use strict";
  const bluetooth = window.navigator?.bluetooth;
  const serviceId = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
  const devices = new Map();
  const profiles = new Map();

  /** Resolve the local alias and repeat interval for this origin's opaque Bluetooth ID. */
  function profile(device) {
    const id = device.id;
    if (!profiles.has(id)) {
      let saved;
      try { saved = JSON.parse(localStorage.getItem("dartscorator.ble." + id)); } catch (_) { /* Private browsing. */ }
      profiles.set(id, { id, name: saved?.name || device.name || "Bluetooth keypad", debounce: saved?.debounce || 0 });
    }
    return profiles.get(id);
  }

  /** Keep granted devices usable in this document even in browsers without getDevices(). */
  function remember(device) {
    devices.set(device.id, device);
    return profile(device);
  }

  /** Reserve one device across same-origin tabs, retry radio loss and return a synchronous release function.
   * Report a feedback writer only after notifications are subscribed. Reject stale events after switching.
   */
  function open(id, key, status) {
    const device = devices.get(id);
    let stopped = false, generation = 0, retry, unlock;
    const presses = new Map();

    /** Drop the current feedback writer before attempting a fresh GATT subscription. */
    function disconnected() {
      generation++;
      clearTimeout(retry);
      if (stopped) return;
      status(null, "Reconnecting");
      retry = setTimeout(connect, 3000);
    }

    /** Serialize UTF-8 lines into minimum-size ATT packets without interleaving commands. */
    async function connect() {
      const current = ++generation;
      try {
        const server = await device.gatt.connect();
        if (current !== generation) return;
        const service = await server.getPrimaryService(serviceId);
        const output = await service.getCharacteristic(serviceId.replace("0001-", "0002-"));
        const input = await service.getCharacteristic(serviceId.replace("0001-", "0003-"));
        if (current !== generation) return;
        await input.startNotifications();
        if (current !== generation) return;
        input.oncharacteristicvaluechanged = event => {
          const value = event.target.value;
          if (current !== generation || value.byteLength !== 1) return;
          const code = String.fromCharCode(value.getUint8(0));
          const now = Date.now();
          if (now - (presses.get(code) || 0) < profile(device).debounce) return;
          presses.set(code, now);
          key(code);
        };
        // An older UART service has no metadata characteristic. Scoring still works.
        let firmware;
        try {
          const info = await service.getCharacteristic(serviceId.replace("0001-", "0004-"));
          const [target, version] = new TextDecoder().decode(await info.readValue()).split(":");
          firmware = { target, version };
        } catch (_) { /* Legacy keypad. */ }
        if (current !== generation) return;
        let writes = Promise.resolve();
        status(message => {
          const bytes = new TextEncoder().encode(JSON.stringify(message) + "\n");
          writes = writes.then(async () => {
            for (let i = 0; i < bytes.length && current === generation; i += 20)
              await output.writeValueWithResponse(bytes.slice(i, i + 20));
          }).catch(() => { if (current === generation) device.gatt.disconnect(); });
        }, "Connected", firmware);
      } catch {
        if (current !== generation) return;
        if (device.gatt.connected) device.gatt.disconnect();
        else disconnected();
      }
    }

    /** Hold the browser lock until the game or test releases this specific keypad. */
    function start(lock) {
      if (stopped) return;
      if (!lock) return status(null, "In use");
      device.addEventListener("gattserverdisconnected", disconnected);
      connect();
      return new Promise(resolve => { unlock = resolve; });
    }
    if (navigator.locks) navigator.locks.request("dart-keypad-" + id, { ifAvailable: true }, start);
    else start(true);
    return () => {
      stopped = true;
      generation++;
      clearTimeout(retry);
      if (!unlock) return;
      device.removeEventListener("gattserverdisconnected", disconnected);
      device.gatt.disconnect();
      unlock();
    };
  }

  window.BluetoothKeypads = {
    available: Boolean(bluetooth), open,
    /** Request permission directly from a click or selection. */
    async choose() {
      return remember(await bluetooth.requestDevice({ filters: [{ services: [serviceId] }] }));
    },
    /** Restore known keypad grants without prompting for an unrelated Bluetooth device. */
    async list() {
      try {
        for (const device of await bluetooth?.getDevices?.() || [])
          if (localStorage.getItem("dartscorator.ble." + device.id)) remember(device);
      } catch (_) { /* Explicit pairing remains available. */ }
      return [...profiles.values()];
    },
    /** Store user-facing preferences without exposing Bluetooth identifiers to the server. */
    save(pad) {
      profiles.set(pad.id, pad);
      try { localStorage.setItem("dartscorator.ble." + pad.id, JSON.stringify(pad)); } catch (_) { /* Session only. */ }
    }
  };
})();
