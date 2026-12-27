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
    if (await sha(bytes) !== sha256) throw Error("Firmware checksum mismatch.");
    return new File([bytes], name, { type: "application/octet-stream" });
  }

  /** Compute a lower-case SHA-256 digest for local image and partition checks. */
  async function sha(bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      byte => byte.toString(16).padStart(2, "0")).join("");
  }

  /** Accept only complete classic application images with the new dual-slot firmware. */
  async function classicImage(bytes, target) {
    if (!targets.has(target) || !target.startsWith("DartKeyboard-Classic-") || bytes.length > 0x1f0000 ||
        !matches(bytes, target) || bytes[23] !== 1) return false;
    const metadata = new TextDecoder("latin1").decode(bytes).match(/DS:fw:([\w-]+):([\d.]+)\0/);
    return metadata?.[1] === target && valid(metadata[2]) && compare(metadata[2], "1.1.0") >= 0 &&
      await sha(bytes.subarray(0, -32)) === Array.from(bytes.slice(-32), b => b.toString(16).padStart(2, "0")).join("");
  }

  /** Migrate only a known single-slot ESP32. Preserve the bootloader and NVS.
   * Write and verify app0 before changing the partition map. An erased OTA selector boots app0.
   * The table below is gen_esp32part.py output for ota_nofs_4MB.csv without trailing FF padding.
   */
  async function migrateClassic(port, hardwareId, bytes, report) {
    const { ESPLoader, Transport } = await import("./lib/esptool.js");
    const transport = new Transport(port);
    const loader = new ESPLoader({ transport, baudrate: 460800 });
    try {
      await loader.main();
      if (loader.chip.CHIP_NAME !== "ESP32" || await loader.detectFlashSize() !== "4MB")
        throw Error("Expected a classic 4 MB ESP32.");
      // ESP.getEfuseMac() formats the six MAC bytes as a little-endian integer.
      const id = (await loader.chip.readMac(loader)).split(":").reverse().join("").toUpperCase();
      if (id !== hardwareId) throw Error("USB port belongs to another keypad.");
      const current = await loader.readFlash(0x8000, 3072);
      if (await sha(current) !== "aaae2888c5a6a348004b5b436f47abb25ae32e72d9003902955a998eda723edd")
        throw Error("Expected the original huge_app layout. Use WLAN or PlatformIO for this board.");
      const table = new Uint8Array(3072).fill(255);
      table.set(Uint8Array.from(atob("qlABAgCQAAAAUAAAbnZzAAAAAAAAAAAAAAAAAAAAAACqUAEAAOAAAAAgAABvdGFkYXRhAAAAAAAAAAAAAAAAAKpQABAAAAEAAAAfAGFwcDAAAAAAAAAAAAAAAAAAAAAAqlAAEQAAIAAAAB8AYXBwMQAAAAAAAAAAAAAAAAAAAACqUAEDAAA/AAAAAQBjb3JlZHVtcAAAAAAAAAAAAAAAAOvr//////////////////9uY81VeUH5qw4LtIwCIFkb"), c => c.charCodeAt(0)));
      await loader.writeFlash({
        fileArray: [{ address: 0x10000, data: bytes }, { address: 0xe000, data: new Uint8Array(8192).fill(255) },
          { address: 0x8000, data: table }],
        flashSize: "keep", flashMode: "keep", flashFreq: "keep", compress: true, eraseAll: false,
        reportProgress: (index, written, total) => report(index ? "Finishing USB upgrade…" :
          "Uploading via USB · " + Math.floor(100 * written / total) + "%")
      });
    } finally {
      try { if (loader.chip) await loader.after(); }
      finally { await transport.disconnect(); }
    }
  }

  const api = { migrateClassic, classicImage, sha, supports: target => targets.has(target), valid, compare, matches, check, download };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.KeypadFirmware = api;
})();
