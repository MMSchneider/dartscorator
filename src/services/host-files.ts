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

import { closeSync, constants, ftruncateSync, openSync, writeFileSync } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/** Desktop Docker installations use host-bound flags, while native and Pi installs keep them in app data. */
export function desktopSettingsDirectory(dataDirectory: string): string {
  return process.env.DARTS_DESKTOP_SETTINGS_DIR || join(dataDirectory, "update");
}

export async function accessibleFile(path: string, mode = constants.R_OK): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, mode);
    return true;
  } catch {
    return false;
  }
}

export async function readHostText(path: string): Promise<string> {
  if (!await accessibleFile(path)) return "";
  return readFile(path, "utf8").catch(() => "");
}

export function writeHostText(path: string, text: string): void {
  // The kiosk and update watchers watch the existing inode, including close-after-write events.
  const file = openSync(path, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    writeFileSync(file, text);
    ftruncateSync(file, Buffer.byteLength(text));
  } finally {
    closeSync(file);
  }
}
