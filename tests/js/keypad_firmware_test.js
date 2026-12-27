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
    assert.equal(url, "https://raw.githubusercontent.com/MMSchneider/dartscorator/keypad-firmware/firmware/1.10.0/DartKeyboard-S3-TFT-1.10.0.bin");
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
