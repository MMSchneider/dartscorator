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

/** Manage persisted sound choices and WAVs in the existing application volumes. */

import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, copyFile, link, lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { jsonObject, legacyTruthy } from "../api/request-json.js";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "../server/http-error.js";
import { readJsonFile, writeJsonFile } from "./json-file.js";

/** Persistent keys are preserved across versions, including keys unrelated to the current action. */
export type SoundSettings = Record<string, unknown>;

/** A published audio file and the information the browser needs to display and play it. */
export interface SoundFile {
  id: string;
  name: string;
  path: string;
  /** Size in bytes. */
  size: number;
}

export const classicCaller = "classic";
export const soundName = /^[A-Za-z0-9][A-Za-z0-9._ ()-]{0,79}\.wav$/i;
export const maxSoundBytes = 10 * 1024 * 1024;
export const libraryRelative = "events/library";
const activity = new Map<string, Promise<unknown>>();

/** Parse a legacy decimal setting without treating blanks, booleans or hexadecimal as numbers. */
export function soundNumber(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" ||
      !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Truncate and clamp a saved percentage. Invalid or absent settings leave the caller's default in effect. */
export function soundVolume(value: unknown): number | undefined {
  const percent = soundNumber(value);
  return percent === undefined ? undefined : Math.min(100, Math.max(0, Math.trunc(percent)));
}

/** Queue settings, library and backup reads or writes for one installed sound volume. */
export async function withSoundLibrary<T>(config: CoreConfig, work: () => Promise<T>): Promise<T> {
  const key = config.dataDirectory;
  const next = (activity.get(key)?.catch(() => undefined) ?? Promise.resolve()).then(work);
  activity.set(key, next);
  try { return await next; }
  finally { if (activity.get(key) === next) activity.delete(key); }
}

/** Read the sound settings without triggering a filesystem upgrade from playback requests. */
export async function readSoundSettings(directory: string): Promise<SoundSettings> {
  return jsonObject(await readJsonFile(join(directory, "sound_settings.json")));
}

/** Publish a complete settings snapshot atomically on the app-data volume. */
export async function saveSoundSettings(directory: string, settings: SoundSettings): Promise<void> {
  await writeJsonFile(join(directory, "sound_settings.json"), settings, 2).catch(() => {
    throw new HttpError(500, "Could not save the sound settings.");
  });
}

/** Return the selected legacy setting map, treating empty JSON arrays as empty PHP associative maps. */
export function soundChoices(settings: SoundSettings, key: string): SoundSettings {
  const choices = { ...jsonObject(settings[key]) };
  settings[key] = choices;
  return choices;
}

/** List a folder's WAVs and publish them under its browser directory, including a relocated library. */
export async function soundFiles(
  root: string, directory: string, source: string, folder = join(root, directory),
): Promise<SoundFile[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(entries.filter(entry => entry.isFile() && soundName.test(entry.name)).map(async entry => {
    const info = await lstat(join(folder, entry.name)).catch(() => undefined);
    if (!info?.isFile()) return undefined;
    return { id: source + ":" + entry.name, name: entry.name, path: "audio/" + directory + "/" + entry.name, size: info.size };
  }));
  return files.filter(file => file !== undefined).sort((a, b) => {
    // The original catalogue compares ASCII filenames case-insensitively.
    const first = a.name.toLowerCase();
    const second = b.name.toLowerCase();
    return first < second ? -1 : Number(first > second);
  });
}

/** Read the original 12-byte WAV signature without loading an entire upload into memory. */
export async function hasWavHeader(path: string): Promise<boolean> {
  await using file = await open(path, "r");
  const header = Buffer.alloc(12);
  const { bytesRead } = await file.read(header);
  return bytesRead === 12 && header.toString("latin1", 0, 4) === "RIFF" && header.toString("latin1", 8) === "WAVE";
}

/** Convert an uploaded basename into a supported library filename of at most 84 characters. */
export function cleanSoundName(filename: string): string {
  const clean = filename.replace(/[^A-Za-z0-9._ ()-]+/g, "_").replace(/^[. ]+/, "");
  const result = clean.replace(/\.wav$/i, "").slice(0, 80) + ".wav";
  if (!soundName.test(result)) throw new HttpError(400, "Invalid file name");
  return result;
}

/** Hash a recording for deduplicating a legacy upgrade. */
async function digest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** Stage a WAV on its destination filesystem, then publish it without replacing an existing entry. */
export async function publishSound(library: string, source: string, filename: string, legacyHash?: string): Promise<string> {
  let name = filename;
  await mkdir(library, { recursive: true, mode: 0o775 });
  const staged = join(library, ".wav-" + randomUUID());
  try {
    await copyFile(source, staged);
    await chmod(staged, legacyHash === undefined ? 0o664 : 0o644);
    for (let suffix = 2; ; suffix++) {
      const target = join(library, name);
      try {
        await link(staged, target);
        return name;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (legacyHash && (await lstat(target).catch(() => undefined))?.isFile() && await digest(target) === legacyHash) return name;
        const ending = "-" + suffix + ".wav";
        name = filename.slice(0, Math.min(filename.length - 4, 84 - ending.length)) + ending;
      }
    }
  } finally {
    await rm(staged, { force: true });
  }
}

/** Copy legacy per-event uploads once and remap their choices without modifying the old folders. */
export async function migrateSoundLibrary(config: CoreConfig, root: string, settings: SoundSettings, defaults: SoundSettings): Promise<void> {
  if (legacyTruthy(settings._library_migrated)) return;
  const entries = await readdir(join(root, "events"), { withFileTypes: true }).catch(() => []);
  const events = entries.filter(entry => entry.isDirectory() && entry.name !== "library" && /^[a-z0-9_]+$/.test(entry.name));
  const library = config.soundLibraryDirectory;
  try {
    for (const { name: event } of events) {
      for (const file of await soundFiles(root, "events/" + event, "legacy")) {
        const path = join(config.appRoot, file.path);
        const hash = await digest(path);
        const shipped = join(root, "packs", classicCaller, "events", event, file.name);
        if ((await lstat(shipped).catch(() => undefined))?.isFile() && await digest(shipped) === hash) continue;
        const name = await publishSound(library, path, file.name, hash);
        if ((settings[event] ?? defaults[event]) === file.name) {
          soundChoices(settings, "_library_choices")[event] = name;
          delete settings[event];
        }
      }
    }
  } catch {
    throw new HttpError(500, "Could not migrate a legacy audio upload.");
  }
  for (const [event, value] of Object.entries(settings)) {
    if (event.startsWith("_") || typeof value !== "string") continue;
    const packs = soundChoices(settings, "_pack_choices");
    soundChoices(packs, classicCaller)[event] = value === "*" || value === "" ? value : "pack:" + value;
    delete settings[event];
  }
  settings._library_migrated = true;
  if (events.length) await saveSoundSettings(config.dataDirectory, settings);
}

/** Remove a library file and its assignments together. Restore its original name if saving settings fails. */
export async function deleteSound(config: CoreConfig, library: string, filename: string, settings: SoundSettings): Promise<void> {
  if (!soundName.test(filename)) throw new HttpError(400, "Invalid file name");
  const path = join(library, filename);
  if (!(await lstat(path).catch(() => undefined))?.isFile()) throw new HttpError(404, "Library sound not found");
  const staged = join(library, ".deleted-" + randomUUID());
  await rename(path, staged).catch(() => { throw new HttpError(500, "Cannot delete the file (no write permission)"); });
  try {
    const choices = soundChoices(settings, "_library_choices");
    for (const [event, value] of Object.entries(choices)) {
      if (value === filename) delete choices[event];
    }
    await saveSoundSettings(config.dataDirectory, settings);
  } catch (error) {
    await rename(staged, path);
    throw error;
  }
  await rm(staged, { force: true });
}
