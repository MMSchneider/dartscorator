import express, { type ErrorRequestHandler } from "express";
import type { DatabaseSync } from "node:sqlite";
import { checkpointRoutes } from "../api/checkpoints.js";
import { checkout } from "../api/checkout.js";
import { gameSettingsRoutes } from "../api/game-settings.js";
import { installationRoutes } from "../api/installation.js";
import { kioskDisplayRoutes } from "../api/kiosk-display.js";
import { liveStateRoutes } from "../api/live-state.js";
import { metadataRoutes } from "../api/metadata.js";
import { resultRoutes } from "../api/results.js";
import { rosterRoutes } from "../api/roster.js";
import { updateRoutes } from "../api/updates.js";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "./http-error.js";
import { log } from "./logger.js";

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
  app.use(updateRoutes(config));
  if (database) {
    app.use(gameSettingsRoutes(database));
    app.use(checkpointRoutes(database));
    app.use(rosterRoutes(database));
    app.use(resultRoutes(database));
  }
  app.get("/api/x01/checkout", checkout);
  app.use((_request, _response, next) => {
    next(new HttpError(404, "Not found"));
  });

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
