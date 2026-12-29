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

/** Capture and restore the settings, sound library and Vision references carried by app backups. */

import { randomUUID } from "node:crypto";
import {
  chmodSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "../server/http-error.js";
import { desktopSettingsDirectory } from "../services/host-files.js";
import { nameVoiceProvider, validTrainingVoice } from "../services/player-name-tts.js";
import { callerPacks } from "../services/sound-catalog.js";
import { uiPreferencesFile, normalizeUiPreferences } from "../services/ui-preferences.js";
import { classicCaller, maxSoundBytes, migrateSoundLibrary, soundName, withSoundLibrary } from "../services/sound-library.js";
import { maxAssetBytes, maxBackupBytes, maxSettingsBytes, referenceName, type ArchivePart, type ExtractedBackup } from "./archive.js";

const desktopFlags = ["desktop-autostart", "desktop-fullscreen"] as const;
const settings = ["mail", "commentary", "slides", "display", "keypad", "ui", ...desktopFlags, "vision", "vision-ai"] as const;
type Setting = typeof settings[number];

/** Portable setting files are text, and null records a setting using the installation default. */
type SettingsFiles = Partial<Record<Setting, string | null>>;
type Undo = (() => void)[];

/** Return the installed flag path only when the host launcher provisioned its file. */
function desktopFlagPath(directory: string, name: typeof desktopFlags[number]): string | null {
  const path = join(directory, name);
  return regularFile(path) ? path : null;
}

/** Allow real JSON objects, including the empty-array representation used by the legacy sound setting. */
function object(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/** Resolve only installed destinations. An unavailable host capability is reported on restore. */
function pathsFor(config: CoreConfig): Record<Setting, string | null> {
  const data = config.dataDirectory;
  const desktop = desktopSettingsDirectory(data);
  const vision = process.env.DARTS_VISION_DATA_DIR;
  return {
    mail: join(data, "mail_settings.json"),
    commentary: join(data, "commentary_settings.json"),
    slides: join(data, "display_slides.json"),
    display: existsSync(join(data, "display")) ? join(data, "display", "display.conf") : null,
    keypad: join(data, "keypad.json"),
    ui: join(data, uiPreferencesFile),
    "desktop-autostart": desktopFlagPath(desktop, "desktop-autostart"),
    "desktop-fullscreen": desktopFlagPath(desktop, "desktop-fullscreen"),
    vision: vision ? resolve(vision, "config.json") : null,
    "vision-ai": vision ? resolve(vision, "ai-settings.json") : null,
  };
}

/** Check a file without following its final path component. */
function regularFile(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error("Cannot read linked or non-file backup settings");
  return stat;
}

/** Read one small setting, retaining its original permissions for rollback. */
function savedFile(path: string, limit: number): { data: Buffer; mode: number } | null {
  const stat = regularFile(path);
  if (!stat) return null;
  if (stat.size > limit) throw new Error("Backup setting exceeds the size limit");
  const data = readFileSync(path);
  if (data.length > limit) throw new Error("Backup setting exceeds the size limit");
  return { data, mode: stat.mode & 0o777 };
}

/** Parse and validate the setting schema and collect every declared Vision reference name. */
function validateSettings(input: unknown): { files: SettingsFiles; names: Set<string> } {
  const files = object(input);
  if (!files || !["mail", "slides", "keypad"].every(key => Object.hasOwn(files, key))) {
    throw new HttpError(400, "The backup contains an invalid app settings file.");
  }
  const names = new Set<string>();
  for (const [key, value] of Object.entries(files)) {
    if (!settings.some(setting => setting === key) || (value !== null && typeof value !== "string")) {
      throw new HttpError(400, "Invalid saved setting in the backup.");
    }
    if (value === null) continue;
    if (desktopFlags.some(flag => flag === key)) {
      if (value !== "0" && value !== "1") throw new HttpError(400, "Invalid desktop startup setting in the backup.");
      continue;
    }
    if (key === "display") {
      if (!value.trim().split(/\r?\n/).every(line => /^(?:output=[A-Za-z0-9-]+|mode=(?:auto|[0-9]{3,5}x[0-9]{3,5})|rotation=(?:normal|left|right|inverted)|pointer=(?:show|idle))$/.test(line))) {
        throw new HttpError(400, "Invalid kiosk display settings in the backup.");
      }
      continue;
    }
    let json: Record<string, unknown> | undefined;
    try { json = object(JSON.parse(value)); } catch { /* The same error covers malformed JSON and other types. */ }
    if (!json) throw new HttpError(400, "Invalid JSON settings in the backup.");
    if (key === "keypad" && (typeof json.port !== "string" ||
        !/^(?:|COM[0-9]+|\/(?:host\/)?dev\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*|serial\/by-id\/[A-Za-z0-9_-][A-Za-z0-9._:+-]*))$/i.test(json.port))) {
      throw new HttpError(400, "Invalid keypad settings in the backup.");
    }
    if (key === "ui" && Object.keys(normalizeUiPreferences(json)).length !== Object.keys(json).length) {
      throw new HttpError(400, "Invalid browser preference defaults in the backup.");
    }
    if (key !== "vision") continue;
    if (!Array.isArray(json.cameras) || json.cameras.length > 3) throw new HttpError(400, "Invalid camera settings in the backup.");
    for (const camera of json.cameras) {
      const item = object(camera);
      if (!item) throw new HttpError(400, "Invalid camera settings in the backup.");
      const name = object(item.calibration)?.reference;
      if (name == null) continue;
      if (typeof name !== "string" || !referenceName.test(name)) throw new HttpError(400, "Invalid calibration reference name in the backup.");
      names.add(name);
    }
  }
  return { files: files as SettingsFiles, names };
}

/** Reject sound assignments with unexpected types or paths. Other sound preferences remain portable. */
function validateSounds(input: unknown): Record<string, unknown> {
  const sound = object(input) ?? (Array.isArray(input) && !input.length ? {} : undefined);
  if (!sound) throw new HttpError(400, "Invalid sound settings in the backup.");
  const values = (value: unknown) => Array.isArray(value) ? value : Object.values(object(value) ?? {});
  for (const key of ["_pack_choices", "_library_choices", "_announce_player_names", "_score_tts_voices"]) {
    const value = sound[key];
    if (value != null && !object(value) && !Array.isArray(value)) throw new HttpError(400, "Invalid audio assignments in the backup.");
  }
  if (values(sound._pack_choices).some(group => (!object(group) && !Array.isArray(group)) || values(group).some(choice => typeof choice !== "string")) ||
      values(sound._library_choices).some(name => typeof name !== "string" || !soundName.test(name)) ||
      values(sound._announce_player_names).some(enabled => typeof enabled !== "boolean")) {
    throw new HttpError(400, "Invalid audio assignments in the backup.");
  }
  for (const key of ["_caller", "_output", "_score_style", "_name_tts_engine"]) {
    if (sound[key] != null && typeof sound[key] !== "string") throw new HttpError(400, "Invalid sound setting in the backup.");
  }
  if (sound._name_tts_engine != null && !["piper", "kokoro"].includes(String(sound._name_tts_engine))) {
    throw new HttpError(400, "Invalid name audio engine in the backup.");
  }
  if (sound._training_tts_voice != null && !validTrainingVoice(sound._training_tts_voice)) {
    throw new HttpError(400, "Invalid training voice in the backup.");
  }
  for (const [engine, voice] of Object.entries(object(sound._score_tts_voices) ?? {})) {
    if (typeof voice !== "string" || nameVoiceProvider(voice)?.engine !== engine) {
      throw new HttpError(400, "Invalid score voice in the backup.");
    }
  }
  return sound;
}

/** Serialize small settings and produce stable WAV copies for the asynchronous ZIP writer. */
export async function captureAssets(config: CoreConfig, stage: string): Promise<ArchivePart[]> {
  const paths = pathsFor(config);
  const files: SettingsFiles = {};
  for (const key of settings) {
    const path = paths[key];
    if (path !== null) files[key] = savedFile(path, maxSettingsBytes)?.data.toString("utf8") ?? null;
  }
  const { names } = validateSettings(files);
  const assets: ArchivePart[] = [];
  const missing = new Set<string>();
  for (const name of names) {
    const source = savedFile(join(dirname(paths.vision!), "references", name), maxAssetBytes);
    if (source?.data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
      assets.push({ name: "vision-references/" + name, data: source.data });
    } else {
      missing.add(name);
    }
  }
  if (missing.size && files.vision) {
    // Keep the calibration when its old reference is already missing or unreadable.
    const vision = JSON.parse(files.vision);
    for (const camera of vision.cameras) {
      if (missing.has(camera.calibration?.reference)) camera.calibration.reference = null;
    }
    files.vision = JSON.stringify(vision);
  }
  const apps = Buffer.from(JSON.stringify(files, null, 2));
  if (apps.length > maxSettingsBytes) throw new HttpError(413, "App settings exceed the backup size limit.");
  assets.push({ name: "app-settings.json", data: apps });
  await withSoundLibrary(config, async () => {
    // Capture settings and their referenced WAVs under the same queue as Sound tab actions.
    const root = join(config.appRoot, "audio");
    const soundFile = savedFile(join(config.dataDirectory, "sound_settings.json"), maxSettingsBytes);
    const sound = validateSounds(soundFile ? JSON.parse(soundFile.data.toString("utf8")) : {});
    // The first scheduled archive can run before anyone opens the Sound tab after an upgrade.
    if (!sound._library_migrated) {
      const classic = (await callerPacks(root)).get(classicCaller);
      if (classic) await migrateSoundLibrary(config, root, sound, classic.events);
    }
    assets.push({ name: "sound-settings.json", data: Buffer.from(JSON.stringify(sound)) });
    const library = config.soundLibraryDirectory;
    const copy = join(stage, "sounds");
    await mkdir(copy);
    let total = 0;
    if (existsSync(library)) {
      for (const entry of readdirSync(library, { withFileTypes: true })) {
        if (!entry.isFile() || !soundName.test(entry.name)) continue;
        const source = join(library, entry.name);
        const size = regularFile(source)?.size;
        if (size === undefined) continue;
        total += size;
        if (size > maxSoundBytes || total > maxBackupBytes) throw new HttpError(413, "The sound library exceeds the backup size limits.");
        const path = join(copy, entry.name);
        await copyFile(source, path);
        assets.push({ name: "sound-library/" + entry.name, path });
      }
    }
  });
  return assets;
}

/** Validate cross-referenced ZIP members and return them in the portable asset format. */
export function archiveAssets(snapshot: ExtractedBackup): ArchivePart[] {
  const sound = validateSounds(snapshot.soundSettings);
  const app = snapshot.appSettings === undefined ? undefined : validateSettings(snapshot.appSettings);
  const expected = app?.names ?? new Set<string>();
  if (expected.size !== snapshot.references.size || [...expected].some(name => !snapshot.references.has(name))) {
    throw new HttpError(400, "The backup ZIP has missing or unexpected calibration references.");
  }
  const parts: ArchivePart[] = [{ name: "sound-settings.json", data: Buffer.from(JSON.stringify(sound)) }];
  if (app) parts.push({ name: "app-settings.json", data: Buffer.from(JSON.stringify(app.files)) });
  for (const [name, path] of snapshot.sounds) parts.push({ name: "sound-library/" + name, path });
  for (const [name, path] of snapshot.references) parts.push({ name: "vision-references/" + name, path });
  return parts;
}

/** Create missing asset directories and atomically replace files, preserving autostart marker ownership. */
function publishSetting(path: string, data: Buffer | null, mode: number, inPlace = false): void {
  if (data === null) {
    if (regularFile(path)) unlinkSync(path);
    return;
  }
  if (inPlace) {
    const file = openSync(path, "r+");
    try { writeSync(file, data, 0, data.length, 0); } finally { closeSync(file); }
    return;
  }
  // Camera reference directories may not exist on a fresh install that has never been calibrated.
  mkdirSync(dirname(path), { recursive: true });
  const staged = join(dirname(path), ".backup-setting-" + randomUUID());
  try {
    writeFileSync(staged, data, { flag: "wx", mode });
    chmodSync(staged, mode);
    renameSync(staged, path);
  } finally {
    rmSync(staged, { force: true });
  }
}

/** Stage a replacement library on its destination filesystem, including for a bind-mounted sounds volume. */
export async function stageAssets(config: CoreConfig, snapshot: ExtractedBackup) {
  archiveAssets(snapshot);
  const paths = pathsFor(config);
  const target = config.soundLibraryDirectory;
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing && !existing.isDirectory()) throw new Error("Invalid sound library destination");
  mkdirSync(target, { recursive: true, mode: 0o775 });
  const staging = mkdtempSync(join(target, ".restore-sounds-"));
  const source = join(staging, "incoming");
  const previous = join(staging, "previous");
  const undo: Undo = [];
  try {
    await mkdir(source, { mode: 0o755 });
    await mkdir(previous, { mode: 0o700 });
    for (const [name, path] of snapshot.sounds) {
      const dest = join(source, name);
      await copyFile(path, dest);
      chmodSync(dest, 0o644);
    }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }

  /** Record an undo step before changing a setting. */
  function applySetting(path: string, value: Buffer | null, mode: number, limit = maxSettingsBytes, inPlace = false) {
    const old = savedFile(path, limit);
    if ((old === null && value === null) || (value && old?.data.equals(value))) return false;
    undo.push(() => publishSetting(path, old?.data ?? null, old?.mode ?? mode, inPlace));
    publishSetting(path, value, mode, inPlace);
    return true;
  }

  /** Publish all companion files synchronously and return notices for optional host features. */
  function publish(): string[] {
    const notices = new Set<string>();
    for (const [name, path] of snapshot.references) {
      if (paths.vision) applySetting(join(dirname(paths.vision), "references", name), readFileSync(path), 0o644, maxAssetBytes);
    }
    const files = snapshot.appSettings === undefined ? {} : validateSettings(snapshot.appSettings).files;
    for (const key of settings) {
      let value = files[key];
      if (value === undefined) continue;
      const path = paths[key];
      const absent = {
        display: "The target has no managed kiosk to apply the saved display settings.",
        vision: "The target has no Vision volume to apply the saved camera settings.",
        "vision-ai": "The target has no Vision volume to apply the saved camera settings.",
        "desktop-autostart": "The target has no desktop autostart setting to apply.",
        "desktop-fullscreen": "The target has no desktop fullscreen setting to apply.",
      } as const;
      if (path === null) {
        if (value !== null && key in absent) notices.add(absent[key as keyof typeof absent]);
        continue;
      }
      if (key === "display" && value === null && existsSync(path)) value = "output=auto\nmode=auto\nrotation=normal\npointer=show\n";
      const desktopFlag = desktopFlags.some(flag => flag === key);
      if (desktopFlag && value === null) continue;
      const mode = key === "display" ? 0o664 : key === "vision" || key === "vision-ai" ? 0o644 : 0o600;
      const changed = applySetting(path, value === null ? null : Buffer.from(value), mode, maxSettingsBytes, desktopFlag);
      if (changed && (key === "vision" || key === "vision-ai")) notices.add("Restart the Vision service to load the restored camera settings.");
      if (changed && key === "keypad") notices.add("If a USB keypad bridge is running, restart it to load the restored port.");
    }

    // Docker cannot rename a lower-layer directory or a bind mount. Move the managed WAVs within
    // their own directory and retain the old files until the database transaction has committed.
    for (const entry of readdirSync(target, { withFileTypes: true })) {
      if (!entry.isFile() || !soundName.test(entry.name)) continue;
      const current = join(target, entry.name);
      const saved = join(previous, entry.name);
      renameSync(current, saved);
      undo.push(() => renameSync(saved, current));
    }
    for (const name of snapshot.sounds.keys()) {
      const incoming = join(source, name);
      const destination = join(target, name);
      if (lstatSync(destination, { throwIfNoEntry: false })) throw new Error("An unmanaged file occupies a sound name");
      renameSync(incoming, destination);
      undo.push(() => renameSync(destination, incoming));
    }
    const sound = validateSounds(snapshot.soundSettings);
    applySetting(join(config.dataDirectory, "sound_settings.json"),
      Buffer.from(JSON.stringify({ ...sound, _library_migrated: true }, null, 2)), 0o644);
    if (typeof sound._mixer_volume === "number") notices.add("The saved speaker volume will be reapplied when the web service restarts.");
    return [...notices];
  }

  /** Restore every changed file even if one undo action fails. */
  function rollback(): boolean {
    let ok = true;
    for (const revert of undo.reverse()) {
      try { revert(); } catch { ok = false; }
    }
    return ok;
  }
  return { publish, rollback, cleanup: () => rmSync(staging, { recursive: true, force: true }) };
}
