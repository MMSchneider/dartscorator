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
import { recognition } from "../recognition/routes.js";
import type { DatabaseSync } from "node:sqlite";
import { checkpointRoutes } from "../api/checkpoints.js";
import { checkout } from "../api/checkout.js";
import { dualCameraRoutes } from "../api/dual-camera.js";
import { databaseBackupRoute, databaseBackupRoutes } from "../api/database-backups.js";
import { gameSettingsRoutes } from "../api/game-settings.js";
import { historyRoutes } from "../api/history.js";
import { installationRoutes } from "../api/installation.js";
import { kioskDisplayRoutes } from "../api/kiosk-display.js";
import { liveStateRoutes } from "../api/live-state.js";
import { mailSettingsRoutes } from "../api/mail-settings.js";
import { metadataRoutes } from "../api/metadata.js";
import { playerNameAudioRoutes } from "../api/player-name-audio.js";
import { playerProfileRoutes } from "../api/player-profile.js";
import { nativeSystemPower, powerRoutes } from "../api/power.js";
import { resultRoutes } from "../api/results.js";
import { rosterRoutes } from "../api/roster.js";
import { scoreSpeechRoutes } from "../api/score-speech.js";
import { soundRoutes } from "../api/sounds.js";
import { speakerRoutes } from "../api/speaker.js";
import { tournamentRoutes } from "../api/tournaments.js";
import { updateRoutes } from "../api/updates.js";
import { appBackups } from "../backup/service.js";
import type { CoreConfig } from "../configuration/core-config.js";
import { practiceRecorder } from "../games/practice-throws.js";
import { playerNameRecords } from "../games/player-name-record.js";
import { playerNamePreviews } from "../services/player-name-previews.js";
import { HttpError } from "./http-error.js";
import { log } from "./logger.js";
import { publicAssetRoutes } from "./public-assets.js";
import { publicHttpProxy, type PublicUpstreams } from "./public-proxy.js";

/** Create the API with optional SQLite workflows and the public asset and proxy routes for installed mode. */
export function createApp(
  config: CoreConfig, database?: DatabaseSync, backups = database && appBackups(config, database),
  publicWeb?: PublicUpstreams,
): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.enable("case sensitive routing");
  app.enable("strict routing");
  app.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  if (publicWeb) {
    app.use(publicHttpProxy(publicWeb));
    app.use(publicAssetRoutes(config.appRoot, config.soundLibraryDirectory));
  }
  if (backups) {
    app.use((request, response, next) => {
      if (request.path !== databaseBackupRoute && request.path !== "/api/health") {
        const leave = backups.enterRequest();
        response.once("finish", leave);
        response.once("close", leave);
      }
      next();
    });
    app.use(databaseBackupRoutes(backups));
  }

  app.get("/api/health", (_request, response) => {
    response.json({ service: "dartscorator-core", status: "ok" });
  });
  app.use(metadataRoutes(config));
  app.use(installationRoutes(config));
  app.use(kioskDisplayRoutes(config));
  if (publicWeb) app.use("/api/dual-camera", dualCameraRoutes(config.dataDirectory));
  // The transitional Apache image can serve display snapshots through Node while PHP owns the matches.
  // One scorer tab owns both the main display and the resumable checkpoint.
  const mainScorer = { page: "" };
  if (process.env.DARTSCORATOR_PROVIDER_DIR) app.use("/api/recognition", recognition(
    process.env.DARTSCORATOR_PROVIDER_DIR, mainScorer, process.env.DARTSCORATOR_TEST_GAME === "1",
    process.env.DARTSCORATOR_PROVIDER_DEV === "1", process.env.DARTSCORATOR_BOARD_APP,
    database ? practiceRecorder(database) : undefined));
  app.use(liveStateRoutes(config, config.sqliteMode === "legacy" ? undefined : database, mainScorer));
  app.use(mailSettingsRoutes(config.dataDirectory));
  app.use(updateRoutes(config));
  if (database) {
    // Share preview tokens across the pronunciation dialog and the profile form that saves its recording.
    const nameRecords = playerNameRecords(database);
    const namePreviews = playerNamePreviews();
    app.use(gameSettingsRoutes(database));
    app.use(checkpointRoutes(database, mainScorer));
    app.use(playerProfileRoutes(database, nameRecords, namePreviews, config));
    app.use(rosterRoutes(database));
    app.use(playerNameAudioRoutes(nameRecords, namePreviews, config));
    app.use(powerRoutes("/run/dartscorator-power",
      config.nativeInstallRoot && process.platform === "linux" ? nativeSystemPower() : undefined));
    app.use(scoreSpeechRoutes(config));
    app.use(soundRoutes(config));
    app.use(speakerRoutes(config, nameRecords));
    app.use(resultRoutes(database));
    app.use(historyRoutes(database, config.dataDirectory));
    app.use(tournamentRoutes(database, config.dataDirectory));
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
      response.status(error.status).json({ ...error.data, error: error.message });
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
