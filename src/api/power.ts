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

/** Accept capability-protected power requests using the Raspberry Pi launcher file protocol. */

import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { Router } from "express";
import { HttpError } from "../server/http-error.js";
import { accessibleFile } from "../services/host-files.js";
import { readJsonObject, smallJsonBody } from "./request-json.js";

const unavailable = "The local power controls are unavailable";

/** Match the host kiosk capability without reading more than a token and its trailing newline. */
async function isKiosk(directory: string, token: string): Promise<boolean> {
  try {
    await using file = await open(join(directory, "kiosk-token"), constants.O_RDONLY | constants.O_NONBLOCK);
    if (!(await file.stat()).isFile()) return false;
    const bytes = Buffer.alloc(65);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const expected = Buffer.from(bytes.toString("utf8", 0, bytesRead).trim());
    return expected.length === 64 && timingSafeEqual(expected, Buffer.from(token));
  } catch {
    return false;
  }
}

/** Desktop launchers refresh a writable session inode while their browser is open. */
async function activeSession(path: string): Promise<boolean> {
  const info = await lstat(path).catch(() => undefined);
  return Boolean(info?.isFile() && Date.now() - info.mtimeMs <= 20_000 && await accessibleFile(path, constants.W_OK));
}

/** Lock the already-open inode. Linux keeps the lock on the parent's shared descriptor after flock exits. */
function lockRequest(fd: number): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn("/usr/bin/flock", ["-x", "-w", "2", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
    child.once("error", () => resolve(false));
    child.once("close", code => resolve(code === 0));
  });
}

/** Coordinate with the host's flock before reading and replacing the existing request contents. */
async function sendPowerRequest(path: string, desktopClose: boolean, action: "close" | "poweroff"): Promise<void> {
  try {
    const flags = constants.O_RDWR | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0);
    await using file = await open(path, flags);
    if (!(await file.stat()).isFile() || !await lockRequest(file.fd)) throw new HttpError(503, unavailable);
    const now = Math.floor(Date.now() / 1000);
    if (!desktopClose) {
      const previous = Buffer.alloc(127);
      const { bytesRead } = await file.read(previous, 0, previous.length, 0);
      const pending = /^(\d+) (?:poweroff|close-kiosk)\n/.exec(previous.toString("utf8", 0, bytesRead));
      if (pending && Math.abs(now - Number(pending[1])) <= 30) {
        throw new HttpError(409, "A power request is already pending");
      }
    }
    const line = Buffer.from(desktopClose ? "close\n" : `${now} ${action === "close" ? "close-kiosk" : "poweroff"}\n`);
    try {
      // Use the existing inode so the host sees the write on its bind mount.
      if ((await file.write(line, 0, line.length, 0)).bytesWritten !== line.length) throw new Error();
      await file.truncate(line.length);
    } catch {
      throw new HttpError(503, "Could not send the power request");
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, unavailable);
  }
}

/** Power-off of the machine itself, for desktop installations that run as the logged-in user. */
export interface NativePower {
  /** Whether this host can be powered off by the service. */
  available(): Promise<boolean>;
  /** Ask the operating system to power off; rejects with an HttpError if the request was refused. */
  poweroff(): Promise<void>;
}

/**
 * Native Linux desktop installations have no root watcher like the Pi, but the service runs in the user's own login
 * session, which logind/polkit allows to power off the machine. The command only needs the system bus, not a session bus.
 */
export function nativeSystemPower(command = "/usr/bin/systemctl"): NativePower {
  let requestedAt = 0;
  return {
    available: () => accessibleFile(command, constants.X_OK),
    poweroff() {
      if (Date.now() - requestedAt < 30_000) throw new HttpError(409, "A power request is already pending");
      requestedAt = Date.now();
      return new Promise((resolve, reject) => {
        const child = spawn(command, ["poweroff", "--no-ask-password"], { stdio: "ignore" });
        const timeout = setTimeout(() => child.kill(), 10_000);
        const refuse = () => { requestedAt = 0; reject(new HttpError(503, "The system refused the shutdown request")); };
        child.once("error", () => { clearTimeout(timeout); refuse(); });
        child.once("close", code => { clearTimeout(timeout); if (code === 0) resolve(); else refuse(); });
      });
    },
  };
}

/** Expose launcher status, close and poweroff on the existing browser route. */
export function powerRoutes(directory = "/run/dartscorator-power", native?: NativePower): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const path = "/php/power.php";
  router.post(path, (request, _response, next) => {
    const host = request.get("host") ?? "";
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host) ||
        request.get("origin") !== `${request.protocol}://${host}`) {
      throw new HttpError(403, "Power controls require the local Dart Scorator launcher");
    }
    next();
  }, async (request, response, next) => {
    // A native desktop has no launcher token. Loopback Host, matching Origin and the custom header (which a
    // cross-site page cannot send without a failed preflight) restrict it to Dart Scorator's own local pages.
    if (native && request.get("x-dartscorator-power") !== undefined) {
      response.locals.powerSession = { native: true };
      next();
      return;
    }
    const token = request.get("x-dartscorator-power") ?? "";
    if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError(403, "Power controls require a managed browser session");
    const kiosk = await isKiosk(directory, token);
    const session = join(directory, "sessions", token);
    if (!kiosk && !await activeSession(session)) throw new HttpError(403, "The managed browser session is unavailable");
    response.locals.powerSession = { kiosk, session };
    next();
  }, smallJsonBody, async (request, response) => {
    const { kiosk, session, native: direct } = response.locals.powerSession;
    const { action } = readJsonObject(request.body, "Unknown power action");
    if (direct && native) {
      // The page closes its own browser tab, so only status and power-off are handled here.
      if (action === "status") response.json({ managed: false, poweroff: await native.available() });
      else if (action === "poweroff") {
        if (!await native.available()) throw new HttpError(503, unavailable);
        await native.poweroff();
        response.json({ success: true });
      } else throw new HttpError(400, "Unknown power action");
      return;
    }
    const target = join(directory, "request");
    if (action === "status") {
      response.json({ managed: true, poweroff: await accessibleFile(target, constants.W_OK) });
      return;
    }
    if (action !== "poweroff" && action !== "close") throw new HttpError(400, "Unknown power action");
    const desktopClose = action === "close" && !kiosk;
    await sendPowerRequest(desktopClose ? session : target, desktopClose, action);
    response.json({ success: true });
  });
  router.all(path, () => { throw new HttpError(405, "Use POST"); });
  return router;
}
