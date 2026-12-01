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
