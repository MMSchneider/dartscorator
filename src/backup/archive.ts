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

/** Stream DartScorator archives with a fixed set of portable settings and data entries. */

import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { open, type Entry, type ZipFile } from "yauzl";
import { ZipFile as ZipWriter } from "yazl";
import { HttpError } from "../server/http-error.js";
import { maxSoundBytes, soundName } from "../services/sound-library.js";

const mib = 1024 * 1024;
export const maxBackupBytes = 256 * mib;
export const maxSettingsBytes = 4 * mib;
export const maxAssetBytes = 10 * mib;
export const databaseEntry = "database.sqlite3";
const manifest = { format: "dartscorator-sqlite", version: 1 };
export const referenceName = /^[A-Za-z0-9-]{1,80}\.jpg$/;

/** Archive contents supplied from validated files or small generated metadata. */
export type ArchivePart = { name: string; path: string } | { name: string; data: Buffer };

/** The private staging paths and portable files extracted from an archive. */
export interface ExtractedBackup {
  database: string;
  appSettings: unknown;
  soundSettings: unknown;
  sounds: Map<string, string>;
  references: Map<string, string>;
}

/** Stream a ZIP to a new private file after checking the total uncompressed size. */
export async function writeBackupArchive(destination: string, database: string, assets: ArchivePart[]): Promise<void> {
  const parts: ArchivePart[] = [
    { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) },
    { name: databaseEntry, path: database }, ...assets,
  ];
  if (new Set(parts.map(part => part.name.toLowerCase())).size !== parts.length) {
    throw new HttpError(400, "The backup contains sound files whose names differ only by case.");
  }
  let total = 0;
  for (const part of parts) {
    total += "data" in part ? part.data.length : (await stat(part.path)).size;
  }
  if (total > maxBackupBytes || parts.length > 8192) throw new HttpError(413, "The database and sound library exceed the backup size limits.");
  const zip = new ZipWriter();
  const output = zip.outputStream as Readable;
  const stream = createWriteStream(destination, { flags: "wx", mode: 0o600 });
  zip.once("error", error => output.destroy(error));
  const writing = pipeline(output, stream);
  try {
    for (const part of parts) {
      if ("data" in part) zip.addBuffer(part.data, part.name);
      else zip.addFile(part.path, part.name);
    }
    zip.end();
    await writing;
  } catch (error) {
    output.destroy();
    await writing.catch(() => undefined);
    throw error;
  }
  if ((await stat(destination)).size > maxBackupBytes) throw new HttpError(413, "The backup archive is larger than 256 MB.");
}

/** Read one member with bounded streaming, exact length validation and verified ZIP CRC. */
async function extractEntry(zip: ZipFile, entry: Entry, path: string): Promise<void> {
  const source = await new Promise<Readable>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream));
  });
  let size = 0;
  let checksum = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      checksum = crc32(chunk, checksum);
      if (size > entry.uncompressedSize) done(new Error("Invalid ZIP entry size"));
      else done(null, chunk);
    },
  });
  await pipeline(source, check, createWriteStream(path, { flags: "wx", mode: 0o600 }));
  if (size !== entry.uncompressedSize || checksum !== entry.crc32) throw new Error("Corrupt ZIP entry");
}

/** Open a ZIP with strict path decoding and advance only after each member has been validated. */
async function forEachEntry(path: string, visit: (zip: ZipFile, entry: Entry) => Promise<void>): Promise<void> {
  const zip = await new Promise<ZipFile>((resolve, reject) => {
    open(path, { lazyEntries: true, autoClose: false, strictFileNames: true }, (error, zip) => error ? reject(error) : resolve(zip));
  });
  let pending: Promise<void> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      zip.once("error", reject);
      zip.once("end", resolve);
      zip.on("entry", entry => {
        pending = visit(zip, entry);
        pending.then(() => zip.readEntry()).catch(reject);
      });
      zip.readEntry();
    });
  } finally {
    await pending?.catch(() => undefined);
    zip.close();
  }
}

/** Recognize WAV and JPEG headers without loading the complete media file. */
async function verifyMedia(path: string, kind: "sound" | "reference"): Promise<void> {
  const bytes = createReadStream(path, { start: 0, end: 11 });
  let head = Buffer.alloc(0);
  for await (const chunk of bytes) head = Buffer.concat([head, chunk]);
  const valid = kind === "sound" ? head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WAVE"
    : head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (!valid) throw new HttpError(400, kind === "sound" ? "The sound library contains an invalid WAV file."
    : "Invalid calibration reference image in the backup.");
}

/** Extract only known members. The offline converter can also read companion files from a legacy ZIP. */
export async function extractBackupArchive(path: string, stage: string, legacy = false): Promise<ExtractedBackup> {
  if ((await stat(path)).size > maxBackupBytes) throw new HttpError(413, "The backup archive is larger than 256 MB.");
  await mkdir(join(stage, "sounds"));
  await mkdir(join(stage, "references"));
  const result: ExtractedBackup = {
    database: join(stage, databaseEntry), appSettings: undefined, soundSettings: undefined,
    sounds: new Map(), references: new Map(),
  };
  const expectedDatabase = legacy ? "database.sql" : databaseEntry;
  const seen = new Set<string>();
  let total = 0;
  try {
    await forEachEntry(path, async (zip, entry) => {
      const { fileName: name, uncompressedSize: size } = entry;
      const key = name.toLowerCase(); // Keep a ZIP portable to case-insensitive filesystems.
      if (seen.has(key) || seen.size >= 8192) throw new HttpError(400, "The backup ZIP contains duplicate or too many entries.");
      seen.add(key);
      total += size;
      if (total > maxBackupBytes) throw new HttpError(413, "The unpacked backup is larger than 256 MB.");
      if (name === "database.sql" && !legacy) throw legacyBackupError();
      if (name === expectedDatabase && size > 0) {
        await extractEntry(zip, entry, result.database);
        return;
      }
      if (name === "manifest.json" && !legacy && size <= 1024) {
        const file = join(stage, name);
        await extractEntry(zip, entry, file);
        const value = JSON.parse(await readFile(file, "utf8"));
        if (value?.format !== manifest.format || value?.version !== manifest.version) throw new Error("Unknown backup format");
        return;
      }
      if ((name === "sound-settings.json" || name === "app-settings.json") && size <= maxSettingsBytes) {
        const file = join(stage, name);
        await extractEntry(zip, entry, file);
        const value: unknown = JSON.parse(await readFile(file, "utf8"));
        if (name === "sound-settings.json") result.soundSettings = value;
        else result.appSettings = value;
        return;
      }
      const [directory, filename, extra] = name.split("/");
      if (!extra && filename) {
        if (directory === "sound-library" && soundName.test(filename) && size <= maxSoundBytes) {
          const file = join(stage, "sounds", filename);
          await extractEntry(zip, entry, file);
          await verifyMedia(file, "sound");
          result.sounds.set(filename, file);
          return;
        }
        if (directory === "vision-references" && referenceName.test(filename) && size <= maxAssetBytes && result.references.size < 3) {
          const file = join(stage, "references", filename);
          await extractEntry(zip, entry, file);
          await verifyMedia(file, "reference");
          result.references.set(filename, file);
          return;
        }
      }
      throw new HttpError(400, "The backup ZIP contains an unexpected or oversized file.");
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Could not read the backup ZIP or one of its files is corrupt.");
  }
  if (!seen.has(expectedDatabase) || (!legacy && !seen.has("manifest.json")) || result.soundSettings === undefined) {
    throw new HttpError(400, "The backup ZIP is missing its database, manifest or sound settings.");
  }
  return result;
}

/** Direct SQL replay stays in the isolated migration workflow. */
export function legacyBackupError(): HttpError {
  return new HttpError(400, "Convert the legacy SQL backup with the Dart Scorator migration tool before restoring it here.");
}
