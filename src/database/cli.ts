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

import { resolve } from "node:path";
import { databasePath } from "../configuration/core-config.js";
import { backupDatabase, checkDatabase, restoreDatabase } from "./maintenance.js";

async function run([command, ...args]: string[]): Promise<void> {
  let schemaVersion: number;
  if (command === "check" && args.length === 0) {
    schemaVersion = checkDatabase(databasePath());
  } else if (command === "backup" && args.length === 1) {
    schemaVersion = await backupDatabase(databasePath(), args[0]);
  } else if (command === "restore" && args.length === 2) {
    schemaVersion = await restoreDatabase(resolve(args[0]), args[1]);
  } else {
    throw new Error("Usage: db check | backup <destination> | restore <backup-file> <new-db-file>");
  }
  console.log(JSON.stringify({ ok: true, schemaVersion }));
}

run(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The database command failed");
  process.exitCode = 1;
});
