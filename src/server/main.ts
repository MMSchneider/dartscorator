import { createServer } from "node:http";
import { loadConfig } from "../configuration/core-config.js";
import { createApp } from "./app.js";
import { log } from "./logger.js";

function main(): void {
  const config = loadConfig();
  const server = createServer(createApp(config));
  server.once("error", (error: NodeJS.ErrnoException) => {
    log("error", "listen-failed", { code: error.code ?? error.name });
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => {
    log("info", "listening", { host: config.host, port: config.port });
  });

  function shutdown(signal: NodeJS.Signals): void {
    log("info", "shutdown", { signal });
    const deadline = setTimeout(() => server.closeAllConnections(), 5000);
    deadline.unref();
    server.close((error) => {
      clearTimeout(deadline);
      if (error) {
        log("error", "shutdown-failed", { error: error.name });
        process.exitCode = 1;
      }
    });
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

try {
  main();
} catch (error) {
  log("error", "startup-failed", { error: error instanceof Error ? error.message : "Unknown" });
  process.exitCode = 1;
}
