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

import { Router } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { readVersion } from "../services/version.js";

export function metadataRoutes(config: CoreConfig): Router {
  const router = Router({ caseSensitive: true, strict: true });

  router.all(["/api/version", "/php/version.php"], async (_request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(await readVersion(config.versionFile)));
  });

  router.all("/php/runtime_config.php", (_request, response) => {
    const configScript = JSON.stringify(config.browser)
      .replaceAll("\u2028", "\\u2028")
      .replaceAll("\u2029", "\\u2029");
    response.type("application/javascript").send(`window.DartScoratorConfig = Object.freeze(${configScript});`);
  });

  return router;
}
