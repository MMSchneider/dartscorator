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

/** Stage multipart WAV uploads with the existing form fields and a bounded footprint. */

import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import busboy from "busboy";
import type { Request } from "express";
import { HttpError } from "../server/http-error.js";
import { maxSoundBytes } from "../services/sound-library.js";

/** Original filename for validation messages and a private staging path for the file bytes. */
export interface StagedSound {
  filename: string;
  path: string;
}

const maxBodyBytes = 265 * 1024 * 1024;
const bodyTooLarge = "The sound upload exceeds the server limit (265 MB)";

/** Parse both single and multi-file upload fields. Staged files belong to the route's temporary directory. */
export async function soundUploads(request: Request, stage: string) {
  if (Number(request.get("content-length")) > maxBodyBytes) throw new HttpError(413, bodyTooLarge);
  const fields = new Map<string, string>();
  const files: StagedSound[] = [];
  const saving: Promise<void>[] = [];
  let issue: HttpError | undefined;
  let total = 0;
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      total += chunk.length;
      if (total > maxBodyBytes) done(new HttpError(413, bodyTooLarge));
      else done(null, chunk);
    },
  });
  try {
    const form = busboy({
      headers: request.headers,
      defParamCharset: "utf8",
      limits: { files: 20, parts: 100, fields: 70, fieldSize: 4096, fileSize: maxSoundBytes + 1 },
    });
    form.on("field", (key, value, info) => {
      if (info.valueTruncated || info.nameTruncated) issue ??= new HttpError(400, "Invalid sound form data");
      fields.set(key, value);
    });
    form.on("file", (key, stream, { filename }) => {
      if ((key !== "sound" && key !== "sound[]") || !filename) { stream.resume(); return; }
      const path = join(stage, String(files.length));
      files.push({ filename, path });
      stream.once("limit", () => { issue ??= new HttpError(400, filename + ": larger than 10 MB"); });
      saving.push(pipeline(stream, createWriteStream(path, { flags: "wx", mode: 0o600 })).catch(error => {
        issue ??= new HttpError(500, "Could not stage the sound upload");
        form.destroy(error);
      }));
    });
    for (const event of ["filesLimit", "fieldsLimit", "partsLimit"] as const) {
      form.once(event, () => { issue ??= new HttpError(400, "Invalid sound form data"); });
    }
    await pipeline(request, count, form);
  } catch (error) {
    throw issue ?? (error instanceof HttpError ? error : new HttpError(400, "Invalid sound form data"));
  } finally {
    await Promise.all(saving);
  }
  if (issue) throw issue;
  return { fields, files };
}
