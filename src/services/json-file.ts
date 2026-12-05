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

/** Read tolerant JSON settings and publish complete replacements with an atomic rename. */

import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export async function readJsonFile(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/** Stage JSON on the same filesystem and optionally let the caller guard the final atomic rename. */
export async function writeJsonFile(
  file: string, value: unknown, spaces?: number, publish?: (stage: string, target: string) => void,
): Promise<void> {
  const stage = join(dirname(file), ".backup-setting-" + randomUUID());
  try {
    await writeFile(stage, JSON.stringify(value, null, spaces), { flag: "wx", mode: 0o600 });
    if (publish) publish(stage, file);
    else await rename(stage, file);
  } finally {
    await rm(stage, { force: true });
  }
}
