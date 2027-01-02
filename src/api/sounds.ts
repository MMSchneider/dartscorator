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

/** Serve the Sound tab and scorer using the existing catalogue, form actions and app volumes. */

import { lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Router, raw } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "../server/http-error.js";
import { alsaMixerSet } from "../services/alsa-mixer.js";
import { localTtsConfig, ttsEngines, validTrainingVoice } from "../services/player-name-tts.js";
import {
  activeCaller, buildSoundList, callerEventFiles, callerPacks, callerScores, isX01SoundEvent,
  outputModes, scoreModes, soundEvents, x01SoundPreferences, type CallerPack,
} from "../services/sound-catalog.js";
import {
  classicCaller, cleanSoundName, deleteSound, hasWavHeader, maxSoundBytes,
  migrateSoundLibrary, publishSound, readSoundSettings, saveSoundSettings, soundChoices, soundName,
  soundNumber, withSoundLibrary, type SoundSettings,
} from "../services/sound-library.js";
import { formFields, queryField } from "./request-form.js";
import { legacyTruthy } from "./request-json.js";
import { soundUploads, type StagedSound } from "./sound-uploads.js";

const smallSoundForm = raw({ type: "application/x-www-form-urlencoded", limit: "64kb" });

/** Check the event before it becomes part of a library or pack path. */
function eventId(value: string | undefined): string {
  if (value === undefined || !Object.hasOwn(soundEvents, value)) throw new HttpError(400, "Unknown event");
  return value;
}

/** Round the UI's decimal gain or mixer percentage to the persisted integer format. */
function volume(form: Map<string, string>, label: string): number {
  const value = soundNumber(form.get("volume"));
  if (value === undefined || value < 0 || value > 100) throw new HttpError(400, label + " must be between 0 and 100");
  return Math.round(value);
}

/** Merge only the X01 fields supplied by this request, including bracketed event form names. */
function updateX01(form: Map<string, string>, settings: SoundSettings): void {
  const previous = x01SoundPreferences(settings);
  const scoreMode = form.get("score_mode");
  const darts = form.get("announce_darts");
  if (darts !== undefined && darts !== "0" && darts !== "1") throw new HttpError(400, "Invalid dart announcement setting.");
  const names = form.get("player_names");
  if (scoreMode !== undefined && !scoreModes.includes(scoreMode)) throw new HttpError(400, "Unknown X01 score announcement mode.");
  if (names !== undefined && names !== "0" && names !== "1") throw new HttpError(400, "Invalid player-name setting.");
  if (form.has("events")) throw new HttpError(400, "Invalid X01 event settings.");
  const muted = new Set(previous.muted_events);
  for (const [field, enabled] of form) {
    if (!field.startsWith("events[")) continue;
    const event = /^events\[([^\]]+)\]$/.exec(field)?.[1];
    if (event === undefined || !isX01SoundEvent(event) || (enabled !== "0" && enabled !== "1")) {
      throw new HttpError(400, "Invalid X01 event setting.");
    }
    if (enabled === "0") muted.add(event);
    else muted.delete(event);
  }
  settings._x01_sound = { board_effects_configured: true, score_mode: scoreMode ?? previous.score_mode,
    announce_darts: darts === undefined ? previous.announce_darts : darts === "1",
    player_names: names === undefined ? previous.player_names : names === "1", muted_events: [...muted] };
}

/** A library choice overrides the active pack. Clearing it restores the pack's prior selection. */
async function selectSound(
  root: string, library: string, pack: CallerPack, settings: SoundSettings, form: Map<string, string>,
): Promise<void> {
  const event = eventId(form.get("event"));
  const choice = form.get("file") ?? "default";
  const libraryChoices = soundChoices(settings, "_library_choices");
  delete libraryChoices[event];
  if (choice.startsWith("library:")) {
    const name = choice.slice("library:".length);
    if (!soundName.test(name) || !(await lstat(join(library, name)).catch(() => undefined))?.isFile()) {
      throw new HttpError(404, "Library sound not found");
    }
    libraryChoices[event] = name;
    return;
  }
  const choices = soundChoices(soundChoices(settings, "_pack_choices"), pack.id);
  if (choice === "default") {
    delete choices[event];
    return;
  }
  if (choice !== "" && choice !== "*" && !(await callerEventFiles(root, pack.id, event)).some(file => file.id === choice)) {
    throw new HttpError(404, "Caller pack sound not found");
  }
  choices[event] = choice;
}

/** Apply one caller, voice, volume or event preference while retaining the other saved keys. */
async function changePreferences(
  action: string, form: Map<string, string>, settings: SoundSettings,
  packs: ReadonlyMap<string, CallerPack>, classic: CallerPack, root: string, library: string,
): Promise<void> {
  switch (action) {
    case "caller": {
      const caller = form.get("caller");
      if (!caller || !packs.has(caller)) throw new HttpError(400, "Unknown caller pack");
      settings._caller = caller;
      break;
    }
    case "announce_player_names": {
      const caller = form.get("caller");
      const enabled = form.get("enabled");
      if (!caller || !packs.has(caller) || (enabled !== "0" && enabled !== "1") ||
          !(await callerScores(root, "packs/" + caller + "/extras/after_name")).length) {
        throw new HttpError(400, "This caller does not support player names.");
      }
      soundChoices(settings, "_announce_player_names")[caller] = enabled === "1";
      break;
    }
    case "name_tts_engine": {
      const engine = form.get("engine");
      if (!engine || !Object.hasOwn(ttsEngines, engine)) throw new HttpError(400, "Unknown name audio engine.");
      settings._name_tts_engine = engine;
      break;
    }
    case "training_tts_voice": {
      const voice = form.get("voice");
      if (!validTrainingVoice(voice)) throw new HttpError(400, "Unknown training voice.");
      settings._training_tts_voice = voice;
      break;
    }
    case "score_tts_voice": {
      const { engine, voices } = localTtsConfig(settings);
      const voice = form.get("voice");
      if (!voice || !Object.hasOwn(voices, voice)) throw new HttpError(400, "Choose a voice from the selected engine.");
      soundChoices(settings, "_score_tts_voices")[engine] = voice;
      break;
    }
    case "output": {
      const output = form.get("output") ?? "";
      if (!outputModes.includes(output)) throw new HttpError(400, "Unknown output");
      settings._output = output;
      break;
    }
    case "volume":
      settings._volume = volume(form, "Volume");
      break;
    case "x01_sound":
      if (form.has("volume")) settings._volume = volume(form, "Volume");
      updateX01(form, settings);
      break;
    case "mixer_volume": {
      const mixer = await alsaMixerSet(volume(form, "Mixer volume"));
      if (!mixer.available) throw new HttpError(503, mixer.reason);
      settings._mixer_volume = mixer.volume;
      break;
    }
    case "display_sound":
      settings._display_sound = legacyTruthy(form.get("enabled"));
      break;
    case "select":
      await selectSound(root, library, activeCaller(settings, packs, classic), settings, form);
      break;
    default:
      throw new HttpError(400, "Unknown action");
  }
}

/** Validate every upload before publishing. Roll back the batch if a write or event assignment fails. */
async function publishUploads(
  config: CoreConfig, library: string, form: Map<string, string>, files: StagedSound[], settings: SoundSettings,
): Promise<string[]> {
  const event = form.has("event") ? eventId(form.get("event")) : undefined;
  if (!files.length) throw new HttpError(400, "No file received (the file may be larger than the server allows: upload_max_filesize=256M)");
  if (event && files.length !== 1) throw new HttpError(400, "Choose one WAV file to assign to the event.");
  const candidates = await Promise.all(files.map(async ({ filename, path }) => {
    if ((await lstat(path)).size > maxSoundBytes) throw new HttpError(400, filename + ": larger than 10 MB");
    if (!await hasWavHeader(path)) throw new HttpError(400, filename + ": not a wav file");
    return { path, name: cleanSoundName(filename) };
  }));
  const saved: string[] = [];
  try {
    for (const file of candidates) saved.push(await publishSound(library, file.path, file.name));
    if (event) {
      soundChoices(settings, "_library_choices")[event] = saved[0];
      await saveSoundSettings(config.dataDirectory, settings);
    }
    return saved;
  } catch (error) {
    await Promise.allSettled(saved.map(name => rm(join(library, name), { force: true })));
    if (error instanceof HttpError) throw error;
    throw new HttpError(500, "Cannot save the file to the sound library");
  }
}

/** Retain the single sound endpoint and the full catalogue in successful mutation responses. */
export function soundRoutes(config: CoreConfig): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const root = join(config.appRoot, "audio");
  const library = config.soundLibraryDirectory;
  router.all("/php/sounds.php", smallSoundForm, async (request, response) => {
    const multipart = request.method === "POST" && request.is("multipart/form-data");
    const stage = multipart ? await mkdtemp(join(tmpdir(), "dartscorator-sound-")) : undefined;
    try {
      const { fields, files } = stage ? await soundUploads(request, stage) : { fields: await formFields(request), files: [] };
      const action = fields.get("action") ?? queryField(request, "action") ?? "list";
      if (action !== "list" && request.method !== "POST") throw new HttpError(405, "Use POST");
      const result = await withSoundLibrary(config, async () => {
        const packs = await callerPacks(root);
        const classic = packs.get(classicCaller);
        if (!classic) throw new HttpError(500, "The Classic caller pack is missing.");
        const settings = await readSoundSettings(config.dataDirectory);
        await migrateSoundLibrary(config, root, settings, classic.events);
        let saved: string[] | undefined;
        if (action === "upload") saved = await publishUploads(config, library, fields, files, settings);
        else if (action === "delete") await deleteSound(config, library, fields.get("file") ?? "", settings);
        else if (action !== "list") {
          await changePreferences(action, fields, settings, packs, classic, root, library);
          await saveSoundSettings(config.dataDirectory, settings);
        }
        return { ...await buildSoundList(root, library, settings, packs, classic), ...(saved ? { saved } : {}) };
      });
      response.json(result);
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true });
    }
  });
  return router;
}
