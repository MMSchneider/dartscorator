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

/** Optional Linux MJPEG camera driver. Each active device feeds one bounded, shared preview. */
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { HttpError } from "../server/http-error.js";

const run = promisify(execFile);
const tool = "/usr/bin/v4l2-ctl";
const directory = "/dev/v4l/by-id";

/** Only expose image controls, never driver-specific actions or arbitrary command strings. */
const allowed = new Set([
  "brightness", "contrast", "saturation", "sharpness", "hue", "gamma", "gain",
  "white_balance_automatic", "white_balance_temperature", "power_line_frequency",
  "auto_exposure", "exposure_time_absolute", "exposure_dynamic_framerate",
  "backlight_compensation", "focus_automatic_continuous", "focus_absolute",
  "zoom_absolute", "pan_absolute", "tilt_absolute",
]);

/** Numeric bounds and enum choices are supplied by the device, including auto-dependent locks. */
export interface CameraControl {
  name: string; type: string; min: number; max: number; step: number; value: number;
  initial: number; inactive: boolean; options: Record<string, string>;
}

/** Decode the English control listing from v4l2-ctl -L, preserving non-contiguous menu values. */
export function parseControls(text: string): CameraControl[] {
  const result: CameraControl[] = [];
  let menu: CameraControl | undefined;
  for (const line of text.split("\n")) {
    const option = line.match(/^\s*(-?\d+): (.+)$/);
    if (menu && option) {
      menu.options[option[1]] = option[2];
      continue;
    }
    const match = line.match(/^\s*(\w+) 0x[\da-f]+ \((int|bool|menu)\)\s*:/i);
    if (!match) continue;
    menu = undefined;
    const [, name, type] = match;
    if (!allowed.has(name)) continue;
    const fields = Object.fromEntries([...line.matchAll(/(\w+)=(-?\d+)/g)].map(m => [m[1], Number(m[2])]));
    const control = {
      name, type, min: fields.min ?? 0, max: fields.max ?? 1, step: fields.step || 1,
      initial: fields.default, value: fields.value, inactive: /inactive|read-only|disabled/.test(line), options: {},
    };
    if (!Number.isInteger(control.value) || !Number.isInteger(control.initial)) continue;
    result.push(control);
    if (type === "menu") menu = control;
  }
  return result;
}

/** Validate a single driver value before passing it as a numeric argument. */
export function accepts(control: CameraControl, n: number): boolean {
  return !control.inactive && Number.isSafeInteger(n) && n >= control.min && n <= control.max &&
    (n - control.min) % control.step === 0 && (control.type !== "menu" || Object.hasOwn(control.options, n));
}

/** Limit the preview to commonly supported capture modes with bounded bandwidth. */
export function parseModes(text: string): string[] {
  const modes = new Set<string>();
  let mjpeg = false;
  let size = "";
  for (const line of text.split("\n")) {
    if (/\[\d+\]:/.test(line)) {
      mjpeg = line.includes("'MJPG'");
      size = "";
    }
    if (!mjpeg) continue;
    if (line.includes("Size:")) size = line.match(/Discrete (640x480|1024x576|1280x720|1920x1080)\s*$/)?.[1] ?? "";
    const fps = line.match(/\((10|15|20|30)\.0+ fps\)/)?.[1];
    if (size && fps) modes.add(size + "@" + fps);
  }
  return [...modes];
}

/** Query a stable device symlink without invoking a shell or accepting client paths. */
export async function cameraCommand(path: string, ...args: string[]) {
  try {
    return (await run(tool, ["--device", path, ...args], { timeout: 3000, env: { LC_ALL: "C" } })).stdout;
  } catch {
    throw new HttpError(409, "Camera unavailable. Check USB, permissions and other camera apps.");
  }
}

/** Discover capture nodes by USB identity so unplugging cannot redirect a saved camera to another node. */
export async function discoverCameras() {
  const names = await readdir(directory).catch(() => [] as string[]);
  const cameras = await Promise.all(names.filter(n => n.endsWith("-video-index0")).map(async name => {
    const path = join(directory, name);
    try {
      if (!/^\/dev\/video\d+$/.test(await realpath(path))) return null;
      const modes = parseModes(await cameraCommand(path, "--list-formats-ext"));
      if (!modes.length) return null;
      const id = createHash("sha256").update(name).digest("hex").slice(0, 20);
      const label = name.replace(/^usb-/, "").replace(/-video-index0$/, "").replaceAll("_", " ");
      return { id, label, path, modes };
    } catch { return null; }
  }));
  return cameras.filter(c => c !== null);
}

/** Split arbitrary pipe chunks into whole MJPEG images; discard oversized or truncated data. */
export function jpegReader(publish: (image: Buffer) => void) {
  let pending: Buffer = Buffer.alloc(0);
  return (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    for (;;) {
      const start = pending.indexOf("\xff\xd8", 0, "latin1");
      if (start < 0) {
        pending = pending.subarray(-1);
        break;
      }
      const end = pending.indexOf("\xff\xd9", start + 2, "latin1");
      if (end < 0) {
        pending = pending.length > 6_000_000 ? Buffer.alloc(0) : pending.subarray(start);
        break;
      }
      publish(pending.subarray(start, end + 2));
      pending = pending.subarray(end + 2);
    }
  };
}

/** Keep only the newest frame. Release USB after viewers leave, or when the driver stalls. */
export function startPreview(path: string, mode: string) {
  const [size, fps] = mode.split("@");
  const [width, height] = size.split("x");
  const child = spawn(tool, ["--device", path, "--set-fmt-video=width=" + width + ",height=" + height +
    ",pixelformat=MJPG", "--set-parm=" + fps, "--stream-mmap", "--stream-to=-"], { stdio: ["ignore", "pipe", "ignore"] });
  let requested = Date.now();
  let received = requested;
  let latest: { image: Buffer; stamp: number } | undefined;
  let stopped = false;
  child.stdout.on("data", jpegReader(image => { received = Date.now(); latest = { image, stamp: received }; }));
  /** Discard stale frames immediately and stop the native process once. */
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    latest = undefined;
    if (child.exitCode === null && !child.killed) child.kill();
  }
  const timer = setInterval(() => {
    if (Date.now() - requested > 2500 || Date.now() - received > 5000) stop();
  }, 500);
  child.once("error", stop);
  child.once("close", stop);
  return {
    stop,
    get stopped() { return stopped; },
    get idle() { return Date.now() - requested > 2500; },
    /** Renew the short viewer lease, returning nothing until a fresh frame is available. */
    frame() {
      requested = Date.now();
      return requested - received < 1500 ? latest : undefined;
    },
  };
}
