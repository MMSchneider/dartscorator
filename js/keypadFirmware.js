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

// Match the public keypad catalog to device-reported builds. Never infer a model from a USB adapter.
(function () {
  "use strict";
  const base = "https://raw.githubusercontent.com/MMSchneider/dartscorator/keypad-firmware/firmware/";
  // ESP image header chip IDs. A display or BLE change requires a separate target even on the same MCU.
  const targets = new Map([
    ["DartKeyboard-S3-LED", 9], ["DartKeyboard-S3-TFT", 9],
    ["DartKeyboard-Classic-TFT", 0], ["DartKeyboard-Classic-USB-WLAN", 0]
  ]);
  const valid = value => typeof value === "string" && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value);

  /** Compare numeric release components, leaving legacy builds with an unknown version unranked. */
  function compare(latest, installed) {
    if (!valid(latest) || !valid(installed)) return null;
    const parts = installed.split(".");
    return latest.split(".").reduce((order, part, i) => order || Number(part) - Number(parts[i]), 0);
  }

  /** Accept only an application image for the exact build, never a factory image or bootloader. */
  function matches(bytes, target, version) {
    if (!targets.has(target) || bytes.length < 1024 || bytes.length > (targets.get(target) ? 0x640000 : 0x300000)) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes[0] !== 0xe9 || view.getUint16(12, true) !== targets.get(target) || view.getUint32(32, true) !== 0xabcd5432) return false;
    const image = new TextDecoder("latin1").decode(bytes);
    return version ? valid(version) && image.includes("DS:fw:" + target + ":" + version + "\0") : image.includes(target);
  }

  /** Only request fixed repository paths. A missing or malformed entry must never suggest another model. */
  async function check(target) {
    if (!targets.has(target)) throw Error("Unknown keypad model.");
    const response = await fetch(base + "latest.json", { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error("Firmware catalog unavailable.");
    const entry = (await response.json())[target];
    if (!valid(entry?.version) || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error("No matching release.");
    return { target, version: entry.version, sha256: entry.sha256 };
  }

  /** Verify both the catalog digest and embedded board identity before saving or offering installation. */
  async function download({ target, version, sha256 }) {
    if (!targets.has(target) || !valid(version)) throw Error("Unknown release.");
    if (!globalThis.crypto?.subtle) throw Error("Use localhost or HTTPS to verify downloads.");
    const name = target + "-" + version + ".bin";
    const response = await fetch(base + version + "/" + name, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error("Download failed.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!matches(bytes, target, version)) throw Error("Firmware model or version mismatch.");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") !== sha256) throw Error("Firmware checksum mismatch.");
    return new File([bytes], name, { type: "application/octet-stream" });
  }

  const api = { supports: target => targets.has(target), valid, compare, matches, check, download };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.KeypadFirmware = api;
})();
