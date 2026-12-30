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
  const base = "https://raw.githubusercontent.com/MMSchneider/dartscorator/refs/heads/keypad-firmware/firmware/";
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
    if (await sha(bytes) !== sha256) throw Error("Firmware checksum mismatch.");
    return new File([bytes], name, { type: "application/octet-stream" });
  }

  /** Compute a lower-case SHA-256 digest for local image and partition checks. */
  async function sha(bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      byte => byte.toString(16).padStart(2, "0")).join("");
  }

  /** Verify the exact model and the ESP application's appended SHA-256 before USB access.
   * Return the embedded version for comparison, or null for a malformed or oversized image. */
  async function usbVersion(bytes, target) {
    if (!matches(bytes, target) || bytes[23] !== 1 ||
        (targets.get(target) === 0 && bytes.length > 0x1f0000)) return null;
    const metadata = new TextDecoder("latin1").decode(bytes).match(/DS:fw:([\w-]+):([\d.]+)\0/);
    if (metadata?.[1] !== target || !valid(metadata[2])) return null;
    const digest = Array.from(bytes.slice(-32), b => b.toString(16).padStart(2, "0")).join("");
    return await sha(bytes.subarray(0, -32)) === digest ? metadata[2] : null;
  }

  /** Only 1.1.0 and newer classic applications support the dual-slot layout. */
  async function classicImage(bytes, target) {
    if (targets.get(target) !== 0) return false;
    const version = await usbVersion(bytes, target);
    return version !== null && compare(version, "1.1.0") >= 0;
  }

  /** ESP-IDF bootloader_common_ota_select_crc covers the four little-endian sequence bytes.
   * The ROM CRC32 starts with the complement of 0xffffffff and complements the result. */
  function sequenceCrc(sequence) {
    let crc = sequence;
    for (let bit = 0; bit < 32; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    return ~crc >>> 0;
  }

  /** Select the inactive app and the older OTA metadata sector. The bootloader uses
   * (sequence - 1) % 2, independently of the sector containing the record. An erased
   * selector boots app0. Refuse ambiguous, interrupted or unconfirmed boots. */
  function nextSlot(selector, slotSize) {
    if (selector.length !== 8192) throw Error("Incomplete boot selector.");
    const view = new DataView(selector.buffer, selector.byteOffset, selector.byteLength);
    const records = [0, 4096].map(offset => {
      if (selector.subarray(offset, offset + 32).every(v => v === 255)) return 0;
      const seq = view.getUint32(offset, true);
      const state = view.getUint32(offset + 24, true);
      // Arduino boot_app0.bin seeds sector two with a zero sequence and erased padding.
      if (offset && !seq && selector.subarray(offset + 4, offset + 32).every(v => v === 255)) return 0;
      if (!seq || seq >= 0xfffffffe || ![2, 0xffffffff].includes(state) ||
          view.getUint32(offset + 28, true) !== sequenceCrc(seq))
        throw Error("Unrecognised boot selector. Check the board with PlatformIO.");
      return seq;
    });
    const current = Math.max(...records);
    if (current && records[0] === records[1]) throw Error("Ambiguous boot selector.");
    const sequence = current ? current + 1 : 2;
    const data = new Uint8Array(4096).fill(255);
    const next = new DataView(data.buffer);
    next.setUint32(0, sequence, true);
    next.setUint32(28, sequenceCrc(sequence), true);
    return { address: 0x10000 + ((sequence - 1) % 2) * slotSize,
      selector: { address: records[0] > records[1] ? 0xf000 : 0xe000, data } };
  }

  /** Build a write list only for known PlatformIO partition tables. esptool verifies each
   * file before starting the next. Never overwrite the active dual-slot image, NVS or bootloader.
   * The legacy classic migration explicitly replaces the former filesystem and selector. */
  async function usbFiles(loader, target, hardwareId, bytes, migrate) {
    if (!targets.has(target)) throw Error("Unknown keypad model.");
    const version = await usbVersion(bytes, target);
    if (!version || (targets.get(target) === 0 && compare(version, "1.1.0") < 0))
      throw Error("Invalid USB application for this model.");
    const s3 = targets.get(target) === 9;
    if (loader.chip.CHIP_NAME !== (s3 ? "ESP32-S3" : "ESP32") ||
        await loader.detectFlashSize() !== (s3 ? "16MB" : "4MB"))
      throw Error("Wrong ESP model or flash size for " + target + ".");
    const id = (await loader.chip.readMac(loader)).split(":").reverse().join("").toUpperCase();
    if (id !== hardwareId) throw Error("USB port belongs to another keypad.");
    const current = await sha(await loader.readFlash(0x8000, 3072));
    if (migrate && !s3 && current === "aaae2888c5a6a348004b5b436f47abb25ae32e72d9003902955a998eda723edd") {
      // gen_esp32part.py output for ota_nofs_4MB.csv without trailing FF padding.
      const table = new Uint8Array(3072).fill(255);
      table.set(Uint8Array.from(atob("qlABAgCQAAAAUAAAbnZzAAAAAAAAAAAAAAAAAAAAAACqUAEAAOAAAAAgAABvdGFkYXRhAAAAAAAAAAAAAAAAAKpQABAAAAEAAAAfAGFwcDAAAAAAAAAAAAAAAAAAAAAAqlAAEQAAIAAAAB8AYXBwMQAAAAAAAAAAAAAAAAAAAACqUAEDAAA/AAAAAQBjb3JlZHVtcAAAAAAAAAAAAAAAAOvr//////////////////9uY81VeUH5qw4LtIwCIFkb"), c => c.charCodeAt(0)));
      return [{ address: 0x10000, data: bytes }, { address: 0xe000, data: new Uint8Array(8192).fill(255) },
        { address: 0x8000, data: table }];
    }
    const expected = s3 ? "bd0f7954aca2ef7d925ee21aaa1f3dc8822d1d6ce5cbbd26a135e5886bfff6ce" :
      "6d574ef034d3df9cc43f75e69b0ab9d6a6e6904c8393a1a8cb1a9e789e24adef";
    if (current !== expected) throw Error("Unsupported partition layout. Use PlatformIO for this board.");
    const slot = nextSlot(await loader.readFlash(0xe000, 8192), s3 ? 0x640000 : 0x1f0000);
    return [{ address: slot.address, data: bytes }, slot.selector];
  }

  /** Install a preflighted USB image, releasing Web Serial even after a failed write. */
  async function installUsb(port, usb, bytes, migrate, report) {
    const { ESPLoader, Transport } = await import("./lib/esptool.js");
    const transport = new Transport(port);
    const loader = new ESPLoader({ transport, baudrate: 230400 });
    try {
      await loader.main();
      if (!loader.canVerifyWrittenFlashMd5()) throw Error("Cannot verify writes on this device.");
      const fileArray = await usbFiles(loader, usb.target, usb.hardwareId, bytes, migrate);
      await loader.writeFlash({
        fileArray,
        flashSize: "keep", flashMode: "keep", flashFreq: "keep", compress: true, eraseAll: false,
        reportProgress: (index, written, total) => report(index ? "Finishing USB upgrade…" :
          "Uploading via USB · " + Math.floor(100 * written / total) + "%")
      });
    } finally {
      try { if (loader.chip) await loader.after(); }
      finally { await transport.disconnect(); }
    }
  }

  const api = { installUsb, usbVersion, classicImage, sha, supports: target => targets.has(target), valid, compare, matches, check, download };
  if (typeof module !== "undefined" && module.exports) module.exports = { ...api, nextSlot, usbFiles };
  else window.KeypadFirmware = api;
})();
