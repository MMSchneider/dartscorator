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

/** Start the core HTTP service and its optional SQLite app backup schedule. */

import { readFile } from "node:fs";
import { wlanKeypads } from "./wlan-keypads.js";
import { createServer } from "node:http";
import { appBackups, startBackupSchedule } from "../backup/service.js";
import { loadConfig } from "../configuration/core-config.js";
import { openDatabase } from "../database/database.js";
import { checkDatabase } from "../database/maintenance.js";
import { createApp } from "./app.js";
import { log } from "./logger.js";
import { attachPublicSockets, publicUpstreams } from "./public-proxy.js";

/** Verify a requested imported cutover before opening the writable application connection. */
function main(): void {
  const config = loadConfig();
  const publicWeb = process.env.DARTSCORATOR_PUBLIC_WEB === "1" ? publicUpstreams() : undefined;
  if (process.env.DARTSCORATOR_SQLITE_MODE === "imported") checkDatabase(config.databaseFile);
  const database = openDatabase(config.databaseFile);
  const backups = appBackups(config, database);
  const server = createServer(createApp(config, database, backups, publicWeb));
  const wlan = publicWeb && wlanKeypads(config.dataDirectory);
  const closeSockets = publicWeb && attachPublicSockets(server, publicWeb, wlan?.hub);
  const stopRequest = process.env.DARTSCORATOR_STOP_REQUEST;
  let stopSchedule: (() => void) | undefined;
  let stopWatcher: NodeJS.Timeout | undefined;
  server.once("error", (error: NodeJS.ErrnoException) => {
    if (database.isOpen) database.close();
    log("error", "listen-failed", { code: error.code ?? error.name });
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => {
    log("info", "listening", { host: config.host, port: config.port });
    if (process.env.DARTSCORATOR_AUTO_BACKUP === "1") stopSchedule = startBackupSchedule(backups);
    if (stopRequest) {
      // The Windows launcher and the server share a private file for graceful shutdown without a console.
      stopWatcher = setInterval(() => {
        readFile(stopRequest, "utf8", (error, value) => {
          if (!error && value.trim() === String(process.pid)) shutdown("launcher");
        });
      }, 250);
      stopWatcher.unref();
    }
  });

  let stopping = false;
  /** Clear the schedule and drain HTTP activity before closing SQLite. */
  function shutdown(signal: NodeJS.Signals | "launcher"): void {
    if (stopping) return;
    stopping = true;
    clearInterval(stopWatcher);
    stopSchedule?.();
    wlan?.close();
    closeSockets?.();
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
