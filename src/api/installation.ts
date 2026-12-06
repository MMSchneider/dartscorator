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

/** Handle host discovery and the installed app's desktop and display controls. */

import { constants } from "node:fs";
import { access, lstat, open } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { join } from "node:path";
import { Router } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { loadDisplaySlides, saveDisplaySlides } from "../services/display-slides.js";
import { readHostText } from "../services/host-files.js";
import { legacyTruthy, readJsonObject, smallJsonBody } from "./request-json.js";

const slideRoutes = ["/api/display-slides", "/php/display_slides.php"];
const autostartRoutes = ["/api/desktop-autostart", "/php/desktop_autostart.php"];

/** Register host and display routes, including the original PHP-compatible URLs. */
export function installationRoutes(config: CoreConfig): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const hostFile = join(config.dataDirectory, "display", "host.txt");
  const autostartFile = join(config.dataDirectory, "update", "desktop-autostart");

  router.all(["/api/host-info", "/php/host_info.php"], async (_request, response) => {
    if (config.browser.desktopPlatform === "windows") {
      // Docker Desktop's Linux network interfaces do not carry the Windows host's LAN addresses.
      response.json({ hostname: "", ips: config.windowsLanIPs });
      return;
    }
    const contents = await readHostText(hostFile);
    const info = { hostname: "", ips: [] as string[] };
    for (const line of contents.split(/\r?\n/)) {
      const hostname = /^hostname=([A-Za-z0-9-]{1,63})$/.exec(line)?.[1];
      if (hostname) info.hostname = hostname;
      if (line.startsWith("ip=") && isIPv4(line.slice(3))) info.ips.push(line.slice(3));
    }
    response.json(info);
  });

  router.post(slideRoutes, smallJsonBody, async (request, response) => {
    const body = readJsonObject(request.body);
    try {
      response.json(await saveDisplaySlides(config.dataDirectory, legacyTruthy(body.reset) ? {} : body));
    } catch (error) {
      log("error", "display-slides-write-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "Cannot store the slide settings (no write permission for the data folder)");
    }
  });
  router.all(slideRoutes, async (request, response) => {
    if (request.method !== "GET") throw new HttpError(405, "Use GET or POST");
    response.json(await loadDisplaySlides(config.dataDirectory));
  });

  router.all(autostartRoutes, (request, response, next) => {
    if (request.method === "GET" || request.method === "POST") return next();
    response.set("Allow", "GET, POST");
    throw new HttpError(405, "Method not allowed.");
  }, async (request, response, next) => {
    const available = await lstat(autostartFile).then(async (stat) => {
      if (!stat.isFile()) return false;
      await access(autostartFile, constants.W_OK);
      return true;
    }).catch(() => false);
    if (available) return next();
    if (request.method === "POST") throw new HttpError(409, "Desktop autostart is unavailable on this installation.");
    response.json({ available: false, enabled: false });
  });

  router.get(autostartRoutes, async (_request, response) => {
    try {
      const file = await open(autostartFile, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const byte = Buffer.alloc(1);
        const { bytesRead } = await file.read(byte, 0, byte.length, 0);
        response.json({ available: true, enabled: bytesRead === 1 && byte[0] === 49 });
      } finally {
        await file.close();
      }
    } catch {
      throw new HttpError(500, "Could not read the desktop autostart setting.");
    }
  });
  router.post(autostartRoutes, (request, _response, next) => {
    if (request.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      throw new HttpError(415, "Send a JSON setting.");
    }
    next();
  }, smallJsonBody, async (request, response) => {
    const message = "Choose whether desktop autostart is enabled.";
    const { enabled } = readJsonObject(request.body, message);
    if (typeof enabled !== "boolean") throw new HttpError(400, message);
    const file = await open(autostartFile, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0)).catch(() => {
      throw new HttpError(500, "Could not open the desktop autostart setting.");
    });
    try {
      const { bytesWritten } = await file.write(enabled ? "1" : "0", 0);
      if (bytesWritten !== 1) throw new Error("Incomplete write");
      await file.sync();
    } catch {
      throw new HttpError(500, "Could not save the desktop autostart setting.");
    } finally {
      await file.close();
    }
    response.json({ available: true, enabled });
  });
  return router;
}
