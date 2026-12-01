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

import { createServer } from "node:http";
import { loadConfig } from "../configuration/core-config.js";
import { openDatabase } from "../database/database.js";
import { createApp } from "./app.js";
import { log } from "./logger.js";

function main(): void {
  const config = loadConfig();
  const database = openDatabase(config.databaseFile);
  const server = createServer(createApp(config, database));
  server.once("error", (error: NodeJS.ErrnoException) => {
    if (database.isOpen) database.close();
    log("error", "listen-failed", { code: error.code ?? error.name });
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => {
    log("info", "listening", { host: config.host, port: config.port });
  });

  let stopping = false;
  function shutdown(signal: NodeJS.Signals): void {
    if (stopping) return;
    stopping = true;
    log("info", "shutdown", { signal });
    const deadline = setTimeout(() => server.closeAllConnections(), 5000);
    deadline.unref();
    server.close((error) => {
      clearTimeout(deadline);
      if (database.isOpen) database.close();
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
