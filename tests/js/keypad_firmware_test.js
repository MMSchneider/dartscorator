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

// Exercise version ordering, exact ESP image matching and failures in the GitHub download path.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHash } = require("node:crypto");
const firmware = require("../../js/keypadFirmware.js");

const target = "DartKeyboard-S3-TFT";
const version = "1.10.0";

/** Minimal app header and metadata used to exercise the preflight filter without real hardware. */
function image(model, chip) {
  const bytes = Buffer.alloc(2048);
  bytes[0] = 0xe9;
  bytes.writeUInt16LE(chip, 12);
  bytes.writeUInt32LE(0xabcd5432, 32);
  bytes.write("DS:fw:" + model + ":" + version, 400);
  return bytes;
}

test("classify known versions without guessing legacy firmware", () => {
  assert.ok(firmware.compare(version, "1.9.9") > 0);
  assert.equal(firmware.compare(version, version), 0);
  assert.ok(firmware.compare(version, "2.0.0") < 0);
  assert.equal(firmware.compare(version, undefined), null);
  assert.equal(firmware.compare(version, "unknown"), null);
});

test("reject a different ESP, screen, radio profile, descriptor or release", () => {
  assert.equal(firmware.matches(image(target, 0), target, version), false);
  assert.equal(firmware.matches(image("DartKeyboard-S3-LED", 9), target, version), false);
  assert.equal(firmware.matches(image("DartKeyboard-Classic-TFT", 0), "DartKeyboard-Classic-USB-WLAN", version), false);
  assert.equal(firmware.matches(image(target, 9), target, "1.1.0"), false);
  const bytes = image(target, 9);
  bytes[32] = 0;
  assert.equal(firmware.matches(bytes, target, version), false);
});

test("only download the verified target from a fixed release path", async t => {
  const bytes = image(target, 9);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  t.mock.method(globalThis, "fetch", async url => {
    if (url.endsWith("/latest.json")) return Response.json({ [target]: { version, sha256 } });
    assert.equal(url, "https://raw.githubusercontent.com/MMSchneider/dartscorator/refs/heads/keypad-firmware/firmware/1.10.0/DartKeyboard-S3-TFT-1.10.0.bin");
    return new Response(bytes);
  });
  await assert.rejects(firmware.check("../invalid"));
  await assert.rejects(firmware.check("DartKeyboard-S3-LED"));
  const entry = await firmware.check(target);
  assert.equal((await firmware.download(entry)).size, bytes.length);
  bytes[1000] = 1;
  await assert.rejects(firmware.download(entry), /checksum/);
});

test("USB migration requires the exact classic model, release and intact application digest", async () => {
  const model = "DartKeyboard-Classic-USB-WLAN";
  const bytes = image(model, 0);
  bytes[23] = 1;
  createHash("sha256").update(bytes.subarray(0, -32)).digest().copy(bytes, bytes.length - 32);
  assert.equal(await firmware.classicImage(bytes, model), true);
  assert.equal(await firmware.classicImage(bytes, "DartKeyboard-Classic-TFT"), false);
  assert.equal(await firmware.classicImage(bytes, target), false);
  bytes[500] = 1;
  assert.equal(await firmware.classicImage(bytes, model), false);
  bytes.write("1.0.0\0", bytes.indexOf(version));
  createHash("sha256").update(bytes.subarray(0, -32)).digest().copy(bytes, bytes.length - 32);
  assert.equal(await firmware.classicImage(bytes, model), false);
});

/** Standard Arduino partition rows from gen_esp32part.py, without erased trailing bytes. */
function partitionTable(base64) {
  const bytes = Buffer.alloc(3072, 255);
  Buffer.from(base64, "base64").copy(bytes);
  return bytes;
}

const s3Table = partitionTable("qlABAgCQAAAAUAAAbnZzAAAAAAAAAAAAAAAAAAAAAACqUAEAAOAAAAAgAABvdGFkYXRhAAAAAAAAAAAAAAAAAKpQABAAAAEAAABkAGFwcDAAAAAAAAAAAAAAAAAAAAAAqlAAEQAAZQAAAGQAYXBwMQAAAAAAAAAAAAAAAAAAAACqUAGCAADJAAAANgBzcGlmZnMAAAAAAAAAAAAAAAAAAKpQAQMAAP8AAAABAGNvcmVkdW1wAAAAAAAAAAAAAAAA6+v//////////////////7Mtzbg7FnSvJ3aMkrH4imI=");
const legacyTable = partitionTable("qlABAgCQAAAAUAAAbnZzAAAAAAAAAAAAAAAAAAAAAACqUAEAAOAAAAAgAABvdGFkYXRhAAAAAAAAAAAAAAAAAKpQABAAAAEAAAAwAGFwcDAAAAAAAAAAAAAAAAAAAAAAqlABggAAMQAAAA4Ac3BpZmZzAAAAAAAAAAAAAAAAAACqUAEDAAA/AAAAAQBjb3JlZHVtcAAAAAAAAAAAAAAAAOvr//////////////////+Y9JKkcbVCoVctWOM+YU3I");

/** Encode the factory boot_app0.bin selector, then optionally a successful slot-one update. */
function selector(updated) {
  const bytes = Buffer.alloc(8192, 255);
  bytes.writeUInt32LE(1, 0);
  bytes.writeUInt32LE(0x4743989a, 28);
  bytes.writeUInt32LE(updated ? 2 : 0, 4096);
  if (updated) {
    bytes.writeUInt32LE(2, 4096 + 24);
    bytes.writeUInt32LE(0x55f63774, 4096 + 28);
  }
  return bytes;
}

/** Simulate the read-only portion of an esptool connection. */
function board(table, classic = false) {
  return {
    chip: { CHIP_NAME: classic ? "ESP32" : "ESP32-S3", readMac: async () => "01:02:03:04:05:06" },
    detectFlashSize: async () => classic ? "4MB" : "16MB",
    readFlash: async address => address === 0x8000 ? table : selector(false)
  };
}

/** Give the test application a valid appended digest. */
function application(model, chip) {
  const bytes = image(model, chip);
  bytes[23] = 1;
  createHash("sha256").update(bytes.subarray(0, -32)).digest().copy(bytes, bytes.length - 32);
  return bytes;
}

test("USB installs the application before switching slots and rejects corrupt selectors", async () => {
  const app = application(target, 9);
  const files = await firmware.usbFiles(board(s3Table), target, "060504030201", app, false);
  assert.deepEqual(files.map(f => f.address), [0x650000, 0xf000]);
  assert.equal(files[0].data, app);
  assert.equal(Buffer.from(files[1].data).readUInt32LE(28), 0x55f63774);
  const next = firmware.nextSlot(selector(true), 0x640000);
  assert.equal(next.address, 0x10000);
  assert.equal(next.selector.address, 0xe000);
  assert.equal(Buffer.from(next.selector.data).readUInt32LE(0), 3);
  assert.equal(firmware.nextSlot(Buffer.alloc(8192, 255), 0x640000).address, 0x650000);
  for (const byte of [0, 28, 4096 + 24, 4096 + 28]) {
    const corrupt = selector(true);
    corrupt[byte] ^= 1;
    assert.throws(() => firmware.nextSlot(corrupt, 0x640000), /boot selector/);
  }
  await assert.rejects(firmware.usbFiles(board(s3Table), target, "000000000000", app, false), /another keypad/);
  await assert.rejects(firmware.usbFiles(board(legacyTable, true), target, "060504030201", app, true), /Wrong ESP/);
  await assert.rejects(firmware.usbFiles(board(legacyTable), target, "060504030201", app, true), /layout/);
  app[100] ^= 1;
  await assert.rejects(firmware.usbFiles(board(s3Table), target, "060504030201", app, false), /Invalid USB/);
});

test("classic migration needs explicit consent and creates a recognised two-slot partition table", async () => {
  const model = "DartKeyboard-Classic-TFT";
  const app = application(model, 0);
  const plan = (table, migrate) => firmware.usbFiles(board(table, true), model, "060504030201", app, migrate);
  await assert.rejects(plan(legacyTable, false), /layout/);
  const migration = await plan(legacyTable, true);
  assert.deepEqual(migration.map(f => f.address), [0x10000, 0xe000, 0x8000]);
  const upgrade = await plan(migration[2].data, false);
  assert.deepEqual(upgrade.map(f => f.address), [0x200000, 0xf000]);
});
