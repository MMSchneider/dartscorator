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

/** Share temporary score WAVs between HTTP delivery and the local speaker. */

import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpError } from "../server/http-error.js";

/** Route and basename are also used by the browser's existing playback requests. */
export const scoreClipRoute = "/php/audio/announceScoreAI.php";
const prefix = "dartscorator-score-";
const ttl = 900_000;

/** Return the full path of a current, regular score WAV or undefined for an invalid or expired token. */
export async function scoreClipPath(token: string | undefined): Promise<string | undefined> {
  if (!token || !/^[0-9a-f]{32}$/.test(token)) return undefined;
  const path = join(tmpdir(), prefix + token + ".wav");
  const info = await lstat(path).catch(() => undefined);
  return info?.isFile() && Date.now() - info.mtimeMs <= ttl ? path : undefined;
}

/** Open a fresh clip with its original bytes. Reject a symlink even if the directory entry changed. */
export async function readScoreClip(token: string | undefined): Promise<Buffer | undefined> {
  const path = await scoreClipPath(token);
  if (!path) return undefined;
  try {
    await using file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
    if (!(await file.stat()).isFile()) return undefined;
    return await file.readFile();
  } catch {
    return undefined;
  }
}

/** Persist a clip for 15 minutes using the existing token format, and prune expired score files. */
export async function storeScoreClip(wav: Buffer): Promise<string> {
  const directory = tmpdir();
  try {
    const now = Date.now();
    for (const entry of await readdir(directory)) {
      if (!/^dartscorator-score-[0-9a-f]{32}\.wav$/.test(entry)) continue;
      const path = join(directory, entry);
      const info = await lstat(path).catch(() => undefined);
      if (info?.isFile() && now - info.mtimeMs > ttl) await unlink(path).catch(() => {});
    }
    const token = randomBytes(16).toString("hex");
    const path = join(directory, prefix + token + ".wav");
    const file = await open(path, "wx", 0o600);
    try {
      await using staged = file;
      await staged.writeFile(wav);
    } catch (error) {
      // Remove only a file this request created, including after a partial write.
      await unlink(path).catch(() => {});
      throw error;
    }
    return scoreClipRoute.slice(1) + "?clip=" + token;
  } catch {
    throw new HttpError(503, "Could not store the generated WAV.");
  }
}
