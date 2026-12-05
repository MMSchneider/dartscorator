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

/** Load the Node listener, deployment mode and browser-facing configuration. */

import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface BrowserConfig {
  keyserverPort: number;
  visionPort: number;
  keyserverProxyPath: string | null;
  visionProxyPath: string | null;
  desktopPlatform: string | null;
}

export interface CoreConfig {
  host: string;
  port: number;
  versionFile: string;
  appRoot: string;
  dataDirectory: string;
  databaseFile: string;
  /** The installed web mode, omitted for a standalone SQLite listener. */
  sqliteMode: string | undefined;
  browser: BrowserConfig;
}

function parsePort(value: string | undefined): number | undefined {
  if (!value || !/^\+?[1-9][0-9]*$/.test(value.trim())) return undefined;
  const port = Number(value);
  return port <= 65535 ? port : undefined;
}

function legacyValue(value: string | undefined): string | null {
  // PHP's ?: applies the default for an empty value and the string "0".
  return value && value !== "0" ? value : null;
}

export function databasePath(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.DARTSCORATOR_DB_PATH || join(homedir(), ".dartscorator", "dartscorator.db"));
}

export function applicationTimeZone(): string {
  return process.env.TZ ? Intl.DateTimeFormat().resolvedOptions().timeZone : "Europe/Berlin";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CoreConfig {
  const port = parsePort(env.DARTSCORATOR_CORE_PORT ?? "3000");
  if (port === undefined) {
    throw new Error("DARTSCORATOR_CORE_PORT must be an integer from 1 to 65535");
  }

  const appRoot = resolve(env.DARTSCORATOR_APP_ROOT || resolve(__dirname, "../../../.."));
  return {
    host: env.DARTSCORATOR_CORE_HOST || "127.0.0.1",
    port,
    appRoot,
    versionFile: join(appRoot, "VERSION"),
    dataDirectory: resolve(env.DARTS_DATA_DIR || join(appRoot, "data")),
    databaseFile: databasePath(env),
    sqliteMode: env.DARTSCORATOR_SQLITE_MODE,
    browser: {
      keyserverPort: parsePort(env.KEYSERVER_PORT) ?? 8080,
      visionPort: parsePort(env.VISION_PORT) ?? 8001,
      keyserverProxyPath: legacyValue(env.KEYSERVER_PROXY_PATH),
      visionProxyPath: legacyValue(env.VISION_PROXY_PATH),
      desktopPlatform: legacyValue(env.DARTSCORATOR_DESKTOP_PLATFORM),
    },
  };
}
