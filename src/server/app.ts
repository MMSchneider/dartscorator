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

/** Assemble the Node HTTP service, attach optional SQLite routes, and map errors to public responses. */

import express, { type ErrorRequestHandler } from "express";
import type { DatabaseSync } from "node:sqlite";
import { checkpointRoutes } from "../api/checkpoints.js";
import { checkout } from "../api/checkout.js";
import { gameSettingsRoutes } from "../api/game-settings.js";
import { historyRoutes } from "../api/history.js";
import { installationRoutes } from "../api/installation.js";
import { kioskDisplayRoutes } from "../api/kiosk-display.js";
import { liveStateRoutes } from "../api/live-state.js";
import { mailSettingsRoutes } from "../api/mail-settings.js";
import { metadataRoutes } from "../api/metadata.js";
import { playerNameAudioRoutes } from "../api/player-name-audio.js";
import { playerProfileRoutes } from "../api/player-profile.js";
import { resultRoutes } from "../api/results.js";
import { rosterRoutes } from "../api/roster.js";
import { updateRoutes } from "../api/updates.js";
import type { CoreConfig } from "../configuration/core-config.js";
import { playerNameRecords } from "../games/player-name-record.js";
import { playerNamePreviews } from "../services/player-name-previews.js";
import { HttpError } from "./http-error.js";
import { log } from "./logger.js";

/** Create the Express app. Passing a SQLite connection enables the database-backed preview workflows. */
export function createApp(config: CoreConfig, database?: DatabaseSync): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.enable("case sensitive routing");
  app.enable("strict routing");
  app.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });

  app.get("/api/health", (_request, response) => {
    response.json({ service: "dartscorator-core", status: "ok" });
  });
  app.use(metadataRoutes(config));
  app.use(installationRoutes(config));
  app.use(kioskDisplayRoutes(config));
  app.use(liveStateRoutes(config));
  app.use(mailSettingsRoutes(config.dataDirectory));
  app.use(updateRoutes(config));
  if (database) {
    // Share preview tokens across the pronunciation dialog and the profile form that saves its recording.
    const nameRecords = playerNameRecords(database);
    const namePreviews = playerNamePreviews();
    app.use(gameSettingsRoutes(database));
    app.use(checkpointRoutes(database));
    app.use(playerProfileRoutes(database, nameRecords, namePreviews, config));
    app.use(rosterRoutes(database));
    app.use(playerNameAudioRoutes(nameRecords, namePreviews, config));
    app.use(resultRoutes(database));
    app.use(historyRoutes(database, config.dataDirectory));
  }
  app.get("/api/x01/checkout", checkout);
  app.use((_request, _response, next) => {
    next(new HttpError(404, "Not found"));
  });

  /** Return stable API errors and keep unexpected diagnostic details out of the response. */
  const handleError: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    if (error instanceof HttpError) {
      response.status(error.status).json({ error: error.message });
      return;
    }
    if (error?.type === "entity.too.large") {
      response.status(413).json({ error: "Request body is too large" });
      return;
    }
    log("error", "request-failed", { error: error instanceof Error ? error.name : "Unknown" });
    response.status(500).json({ error: "Internal server error" });
  };
  app.use(handleError);
  return app;
}
