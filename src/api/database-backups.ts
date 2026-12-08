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

/** Serve the Backup tab's stored and uploaded app backup operations. */

import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import busboy from "busboy";
import { raw, Router, type Request } from "express";
import { maxBackupBytes } from "../backup/archive.js";
import { applicationTimeZone } from "../configuration/core-config.js";
import type { appBackups } from "../backup/service.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { queryField } from "./request-form.js";

const maxBodyBytes = maxBackupBytes + 1024 * 1024;
const smallForm = raw({ type: "application/x-www-form-urlencoded", limit: "64kb" });
export const databaseBackupRoute = "/php/database_backup.php";

/** A multipart upload has a private temporary path and retains its extension for format selection. */
interface UploadedArchive {
  path: string;
  filename: string;
}

/** Stream multipart data to staging and allow the small form requests used by earlier clients. */
async function backupForm(request: Request, stage: string) {
  const fields = new Map<string, string>();
  const contentType = request.get("content-type") ?? "";
  if (!/^multipart\/form-data(?:;|$)/i.test(contentType)) {
    if (Buffer.isBuffer(request.body)) {
      for (const [key, value] of new URLSearchParams(request.body.toString("utf8"))) fields.set(key, value);
    }
    return { fields, upload: undefined };
  }
  if (Number(request.get("content-length")) > maxBodyBytes) throw new HttpError(413, "The backup archive is larger than 256 MB.");
  let upload: UploadedArchive | undefined;
  let saving: Promise<unknown> | undefined;
  let issue: HttpError | undefined;
  let total = 0;
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      total += chunk.length;
      if (total > maxBodyBytes) done(new HttpError(413, "The backup archive is larger than 256 MB."));
      else done(null, chunk);
    },
  });
  try {
    const form = busboy({ headers: request.headers, limits: { files: 1, parts: 12, fields: 10, fieldSize: 4096, fileSize: maxBackupBytes + 1 } });
    form.on("field", (key, value, info) => {
      if (info.valueTruncated || info.nameTruncated) issue = new HttpError(400, "Invalid backup form data");
      fields.set(key, value);
    });
    form.on("file", (key, stream, { filename }) => {
      if (key !== "backup" || !filename) { stream.resume(); return; }
      const path = join(stage, "upload");
      upload = { path, filename };
      stream.once("limit", () => { issue = new HttpError(413, "The backup archive is larger than 256 MB."); });
      saving = pipeline(stream, createWriteStream(path, { flags: "wx", mode: 0o600 })).catch(error => {
        issue ??= new HttpError(500, "Could not stage the backup upload");
        form.destroy(error);
      });
    });
    for (const event of ["filesLimit", "fieldsLimit", "partsLimit"] as const) {
      form.once(event, () => { issue = new HttpError(400, "Invalid backup form data"); });
    }
    await pipeline(request, count, form);
    await saving;
  } catch (error) {
    await saving;
    throw issue ?? (error instanceof HttpError ? error : new HttpError(400, "Invalid backup form data"));
  }
  if (issue) throw issue;
  return { fields, upload };
}

/** Keep the existing action URL and response fields. Automatic backups run only in the scheduler. */
export function databaseBackupRoutes(backups: ReturnType<typeof appBackups>): Router {
  const router = Router({ caseSensitive: true, strict: true });
  router.all(databaseBackupRoute, smallForm, async (request, response, next) => {
    const action = queryField(request, "action") ?? "list";
    try {
      if (request.method === "GET" && action === "list") {
        response.json({ available: true, engine: "sqlite", backups: await backups.list(),
          legacy_time_zones: { applicationTimeZone: applicationTimeZone(), databaseTimeZone: "UTC" } });
        return;
      }
      if (request.method === "GET" && action === "download") {
        const archive = await backups.get(queryField(request, "file"));
        response.type(archive.name.endsWith(".zip") ? "application/zip" : "application/sql");
        response.download(archive.path, archive.name, { dotfiles: "allow", cacheControl: false }, error => {
          if (error) next(error);
        });
        return;
      }
      if (request.method !== "POST") throw new HttpError(405, "Use POST");
      const stage = await backups.staging("upload");
      try {
        const { fields, upload } = await backupForm(request, stage);
        const zones = { applicationTimeZone: fields.get("application_time_zone"), databaseTimeZone: fields.get("database_time_zone") };
        switch (fields.get("action") ?? action) {
          case "create":
            response.json(await backups.create());
            break;
          case "restore": {
            if (!upload) throw new HttpError(400, "No backup was received");
            response.json(await backups.restore(upload.path, upload.filename, zones));
            break;
          }
          case "restore_stored": {
            const archive = await backups.get(fields.get("file"));
            response.json(await backups.restore(archive.path, archive.name, zones));
            break;
          }
          default:
            throw new HttpError(400, "Unknown action");
        }
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      log("error", "app-backup-request-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "The database backup request failed");
    }
  });
  return router;
}
