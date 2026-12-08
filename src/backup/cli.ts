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

/** Pair a converted legacy database with the companion files from its original app ZIP. */

import { link, mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { restoreDatabase } from "../database/maintenance.js";
import { extractBackupArchive, writeBackupArchive } from "./archive.js";
import { archiveAssets } from "./assets.js";

/** Publish a new SQLite ZIP, leaving the legacy archive and imported database untouched. */
async function run([command, archive, database, destination, ...extra]: string[]): Promise<void> {
  if (command !== "convert-zip" || !archive || !database || !destination || extra.length || !/\.zip$/i.test(destination)) {
    throw new Error("Usage: app-backup convert-zip <legacy ZIP> <converted SQLite file> <new ZIP>");
  }
  const target = resolve(destination);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(dirname(target), ".app-backup-"));
  try {
    const assets = archiveAssets(await extractBackupArchive(resolve(archive), stage, true));
    const checked = join(stage, "checked.db");
    const schemaVersion = await restoreDatabase(resolve(database), checked);
    const zip = join(stage, "app.zip");
    await writeBackupArchive(zip, checked, assets);
    await link(zip, target);
    console.log(JSON.stringify({ ok: true, schemaVersion }));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

run(process.argv.slice(2)).catch(error => {
  console.error(error instanceof Error ? error.message : "The backup could not be converted");
  process.exitCode = 1;
});
