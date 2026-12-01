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

/** Resolve the player-name voice catalog and validate voice choices for previews and profile edits. */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { HttpError } from "../server/http-error.js";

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

/** Read the selected engine from sound settings, defaulting to Piper when no supported engine is configured. */
export async function playerNameTtsConfig(dataDirectory: string) {
  const settings: { _name_tts_engine?: unknown } | null = await readFile(join(dataDirectory, "sound_settings.json"), "utf8")
    .then(text => JSON.parse(text), () => null)
    .catch(() => null);
  const engine = settings?._name_tts_engine === "kokoro" ? "kokoro" : "piper";
  return { engine, ...nameVoices[engine] };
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
