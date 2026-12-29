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

/** Resolve the shared local voice catalog and the voice choices saved by each audio workflow. */

import { jsonObject } from "../api/request-json.js";
import { HttpError } from "../server/http-error.js";
import { readSoundSettings } from "./sound-library.js";

// Keep voice IDs and labels aligned with php/lib/player_name_tts.php during the migration.
const nameVoices = {
  piper: { label: "Piper", voices: {
    "en_US-ryan-high": "Ryan · English (US)",
    "de_DE-thorsten-high": "Thorsten · German",
  } },
  kokoro: { label: "Kokoro", voices: {
    af_heart: "Heart · English (US)",
    am_michael: "Michael · English (US)",
    bf_emma: "Emma · English (UK)",
    bm_george: "George · English (UK)",
  } },
} satisfies Record<string, { label: string; voices: Record<string, string> }>;

/** The engine choices shown in sound settings, in their original display order. */
export const ttsEngines = { piper: nameVoices.piper.label, kokoro: nameVoices.kokoro.label };

/** Enumerate the local voice choices for both engines in the order used by commentary settings. */
export function localSpeechVoices() {
  return (["piper", "kokoro"] as const).flatMap(engine =>
    Object.entries(nameVoices[engine].voices).map(([id, label]) => ({ id, label, engine })));
}

/** Training may follow the UI language or use any installed provider independently of matches. */
export function validTrainingVoice(value: unknown): value is string {
  return typeof value === "string" && (value === "auto" || value === "off" || !!nameVoiceProvider(value));
}

/** Read the selected engine from sound settings, defaulting to Piper when no supported engine is configured. */
export async function playerNameTtsConfig(dataDirectory: string) {
  return localTtsConfig(await readSoundSettings(dataDirectory));
}

/** Select the active provider and its ordered voice catalog from a sound settings snapshot. */
export function localTtsConfig(settings: Record<string, unknown>) {
  const engine = settings._name_tts_engine === "kokoro" ? "kokoro" : "piper";
  return { engine, ...nameVoices[engine] };
}

/** Return the saved score voice for the active engine, or null when the browser should use the default. */
export function configuredScoreVoice(settings: Record<string, unknown>, tts = localTtsConfig(settings)): string | null {
  const voice = jsonObject(settings._score_tts_voices)[tts.engine];
  return typeof voice === "string" && Object.hasOwn(tts.voices, voice) ? voice : null;
}

/** Find the provider and display labels for a saved voice, even after the active engine changes. */
export function nameVoiceProvider(voice: string | null) {
  for (const engine of ["piper", "kokoro"] as const) {
    const profile = nameVoices[engine];
    const voices: Record<string, string> = profile.voices;
    if (voice !== null && Object.hasOwn(voices, voice)) {
      return { engine, label: profile.label, voiceLabel: voices[voice] };
    }
  }
  return undefined;
}

/** Return the legacy metadata labels. Missing or unknown voices have null labels. */
export function savedVoiceLabels(voice: string | null) {
  const provider = nameVoiceProvider(voice);
  return { saved_voice_label: provider?.voiceLabel ?? null, saved_engine_label: provider?.label ?? null };
}

/** The active engine and the ordered voice choices returned to the browser. */
export type NameTtsConfig = Awaited<ReturnType<typeof playerNameTtsConfig>>;

/** Use the active engine's first voice by default. Reject a supplied voice outside that engine's catalog. */
export function configuredNameVoice(tts: NameTtsConfig, voice: unknown): string {
  if (voice == null) return Object.keys(tts.voices)[0];
  if (typeof voice !== "string" || !Object.hasOwn(tts.voices, voice)) {
    throw new HttpError(400, `Choose a voice for ${tts.label}. Reopen the player form if the engine changed.`);
  }
  return voice;
}
