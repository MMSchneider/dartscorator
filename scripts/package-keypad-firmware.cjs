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

// Stage a complete, versioned keypad release in a checkout of the public keypad-firmware branch.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const firmware = require("../js/keypadFirmware.js");

const root = path.join(__dirname, "..");
const source = path.join(root, "Arduino ESP32");
const code = fs.readFileSync(path.join(source, "dartKeyboard..cpp"), "utf8");
const version = code.match(/^#define KEYPAD_VERSION "([^"]+)"$/m)?.[1];
if (!firmware.valid(version) || !process.argv[2]) throw Error("Provide an output directory and set KEYPAD_VERSION to major.minor.patch");
const directory = path.resolve(process.argv[2], "firmware");
const release = path.join(directory, version);
const catalog = path.join(directory, "latest.json");
const previous = fs.existsSync(catalog) ? JSON.parse(fs.readFileSync(catalog, "utf8")) : {};
const latest = {};
const images = new Map();
for (const [environment, target] of [
  ["keypad-classic-usb-wlan", "DartKeyboard-Classic-USB-WLAN"],
  ["keypad-classic-tft", "DartKeyboard-Classic-TFT"],
  ["keypad-s3", "DartKeyboard-S3-LED"],
  ["keypad-s3-tft", "DartKeyboard-S3-TFT"]
]) {
  const bytes = fs.readFileSync(path.join(source, ".pio", "build", environment, "firmware.bin"));
  if (!firmware.matches(bytes, target, version)) throw Error("Wrong application, target or version for " + environment);
  if (previous[target] && !(firmware.compare(version, previous[target].version) > 0)) throw Error("Increase KEYPAD_VERSION before publishing");
  latest[target] = { version, sha256: createHash("sha256").update(bytes).digest("hex") };
  images.set(target, bytes);
}

// Validate all four images before creating a new immutable release directory.
fs.mkdirSync(directory, { recursive: true });
fs.mkdirSync(release);
for (const [target, bytes] of images) fs.writeFileSync(path.join(release, target + "-" + version + ".bin"), bytes);
for (const name of ["dartKeyboard..cpp", "platformio.ini", "README.md", "SOLDERING.md"]) fs.copyFileSync(path.join(source, name), path.join(release, name));
fs.copyFileSync(path.join(root, "LICENSE"), path.join(release, "LICENSE"));
fs.writeFileSync(catalog, JSON.stringify(latest, null, 2) + "\n");
