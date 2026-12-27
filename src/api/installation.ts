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
import { desktopSettingsDirectory, readHostText } from "../services/host-files.js";
import { loadUiPreferences, saveUiPreferences } from "../services/ui-preferences.js";
import { legacyTruthy, readJsonObject, smallJsonBody } from "./request-json.js";

const slideRoutes = ["/api/display-slides", "/php/display_slides.php"];
const preferenceRoutes = ["/api/ui-preferences", "/php/ui_preferences.php"];
const autostartRoutes = ["/api/desktop-autostart", "/php/desktop_autostart.php"];

/** Read a provisioned, writable launcher flag without following links or creating a host file. */
async function desktopFlag(path: string): Promise<boolean | undefined> {
  const available = await lstat(path).then(async stat => {
    if (!stat.isFile()) return false;
    await access(path, constants.W_OK);
    return true;
  }).catch(() => false);
  if (!available) return undefined;
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const byte = Buffer.alloc(1);
    const { bytesRead } = await file.read(byte, 0, byte.length, 0);
    return bytesRead === 1 && byte[0] === 49;
  } finally {
    await file.close();
  }
}

/** Register host and display routes, including the original PHP-compatible URLs. */
export function installationRoutes(config: CoreConfig): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const hostFile = join(config.dataDirectory, "display", "host.txt");
  const desktopDirectory = desktopSettingsDirectory(config.dataDirectory);
  const autostartFile = join(desktopDirectory, "desktop-autostart");
  const fullscreenFile = join(desktopDirectory, "desktop-fullscreen");

  /** Preserve the legacy response when only its login flag is provisioned. */
  async function desktopSettings() {
    const [enabled, fullscreen] = await Promise.all([desktopFlag(autostartFile), desktopFlag(fullscreenFile)]);
    return {
      available: enabled !== undefined, enabled: enabled ?? false,
      ...(fullscreen === undefined ? {} : { fullscreenAvailable: true, fullscreen }),
    };
  }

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

  // Defaults for browser-local preferences. `?format=js` lets pages read them before their first paint.
  router.post(preferenceRoutes, smallJsonBody, async (request, response) => {
    const saved = await saveUiPreferences(config.dataDirectory, readJsonObject(request.body)).catch(() => {
      log("error", "ui-preferences-write-failed");
      throw new HttpError(500, "Cannot store the preferences (no write permission for the data folder)");
    });
    if (!saved) throw new HttpError(400, "Send a valid scale, language, theme, date format or heatmap style.");
    response.json(saved);
  });
  router.all(preferenceRoutes, async (request, response) => {
    if (request.method !== "GET") throw new HttpError(405, "Use GET or POST");
    const preferences = await loadUiPreferences(config.dataDirectory);
    if (request.query.format === "js") {
      response.type("application/javascript").send(`window.DartScoratorServerPreferences = Object.freeze(${JSON.stringify(preferences)});`);
      return;
    }
    response.json(preferences);
  });

  router.all(autostartRoutes, (request, response, next) => {
    if (request.method === "GET" || request.method === "POST") return next();
    response.set("Allow", "GET, POST");
    throw new HttpError(405, "Method not allowed.");
  });

  router.get(autostartRoutes, async (_request, response) => {
    try {
      response.json(await desktopSettings());
    } catch {
      throw new HttpError(500, "Could not read the desktop autostart setting.");
    }
  });
  router.post(autostartRoutes, async (request, _response, next) => {
    const settings = await desktopSettings();
    if (!settings.available && !settings.fullscreenAvailable) {
      throw new HttpError(409, "Desktop autostart is unavailable on this installation.");
    }
    if (request.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      throw new HttpError(415, "Send a JSON setting.");
    }
    next();
  }, smallJsonBody, async (request, response) => {
    const message = "Choose whether desktop autostart or fullscreen is enabled.";
    const { enabled, fullscreen } = readJsonObject(request.body, message);
    const changingFullscreen = fullscreen !== undefined;
    const value = changingFullscreen ? fullscreen : enabled;
    if (typeof value !== "boolean" || (changingFullscreen && enabled !== undefined)) throw new HttpError(400, message);
    const path = changingFullscreen ? fullscreenFile : autostartFile;
    if (await desktopFlag(path) === undefined) throw new HttpError(409, "This desktop setting is unavailable.");
    const file = await open(path, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0)).catch(() => {
      throw new HttpError(500, "Could not open the desktop autostart setting.");
    });
    try {
      const { bytesWritten } = await file.write(value ? "1" : "0", 0);
      if (bytesWritten !== 1) throw new Error("Incomplete write");
      await file.sync();
    } catch {
      throw new HttpError(500, "Could not save the desktop autostart setting.");
    } finally {
      await file.close();
    }
    response.json(await desktopSettings());
  });
  return router;
}
