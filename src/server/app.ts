import express, { type ErrorRequestHandler } from "express";
import { checkout } from "../api/checkout.js";
import { metadataRoutes } from "../api/metadata.js";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "./http-error.js";
import { log } from "./logger.js";

export function createApp(config: CoreConfig): express.Express {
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
    log("error", "request-failed", { error: error instanceof Error ? error.name : "Unknown" });
    response.status(500).json({ error: "Internal server error" });
  };
  app.use(handleError);
  return app;
}
