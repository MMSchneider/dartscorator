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

/** Generate local score announcements and serve them at the existing browser clip URL. */

import { Router } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "../server/http-error.js";
import { synthesizeLocalSpeech } from "../services/player-name-synthesis.js";
import { configuredNameVoice, configuredScoreVoice, localTtsConfig, nameVoiceProvider } from "../services/player-name-tts.js";
import { readScoreClip, scoreClipRoute, storeScoreClip } from "../services/score-clips.js";
import { readSoundSettings } from "../services/sound-library.js";
import { formFields, queryField, smallFormBody } from "./request-form.js";

const germanVoice = "de_DE-thorsten-high";

/** Resolve the configured voice and preserve the original benchmark and zero-score phrases. */
function scoreSpeechInput(form: Map<string, string>, settings: Record<string, unknown>) {
  const action = form.get("action") ?? "score";
  // Training has its own global mute and provider. Never use a client-supplied model path.
  if (action === "training") {
    const choice = settings._training_tts_voice ?? "auto";
    const voice = choice === "auto" ? (form.get("language") === "Deutsch" ? germanVoice : "en_US-ryan-high") : choice;
    const tts = typeof voice === "string" && nameVoiceProvider(voice);
    if (!tts || typeof voice !== "string") throw new HttpError(400, "Training speech unavailable.");
    return { tts, voice, voiceLabel: tts.voiceLabel, text: announcementText(form) };
  }
  if (action !== "score" && action !== "benchmark") throw new HttpError(400, "Unknown speech action.");
  const tts = localTtsConfig(settings);
  const voices: Record<string, string> = tts.voices;
  const voice = configuredScoreVoice(settings, tts) ??
    (tts.engine === "piper" && form.get("language") === "Deutsch" ? germanVoice : configuredNameVoice(tts, null));
  const german = voice === germanVoice;
  if (action === "benchmark") {
    const text = german
      ? "Einhundertachtzig! Der nächste Spieler benötigt einhundertsiebzig."
      : "One hundred and eighty! The next player requires one hundred and seventy.";
    return { tts, voice, voiceLabel: voices[voice], text };
  }
  const input = announcementText(form);
  const text = input === "0" ? (german ? "Keine Punkte!" : "No score!") : input;
  return { tts, voice, voiceLabel: voices[voice], text };
}

/** Apply the same length and control-character limits to all local speech. */
function announcementText(form: Map<string, string>) {
  // Match PHP's ASCII trim and count Unicode code points when checking the original length limit.
  const input = (form.get("text") ?? "").replace(/^[\0\t\n\v\r ]+|[\0\t\n\v\r ]+$/g, "");
  if (!/^[^\p{C}]{1,512}$/u.test(input)) throw new HttpError(400, "Enter up to 512 characters of announceable text.");
  return input;
}

/** Register score synthesis and read-only GET/HEAD delivery for its expiring WAVs. */
export function scoreSpeechRoutes({ appRoot, dataDirectory }: CoreConfig): Router {
  const router = Router({ caseSensitive: true, strict: true });
  router.get(scoreClipRoute, async (request, response) => {
    const wav = await readScoreClip(queryField(request, "clip"));
    if (!wav) throw new HttpError(404, "Generated audio is no longer available.");
    response.type("audio/wav").send(wav);
  });
  router.post(scoreClipRoute, smallFormBody, async (request, response) => {
    const form = await formFields(request);
    const settings = await readSoundSettings(dataDirectory);
    const { tts, voice, voiceLabel, text } = scoreSpeechInput(form, settings);
    const start = performance.now();
    const wav = await synthesizeLocalSpeech(appRoot, voice, text);
    const generationMs = Math.round((performance.now() - start) * 10) / 10;
    response.json({ file: await storeScoreClip(wav), generation_ms: generationMs, engine: tts.label, voice: voiceLabel, text });
  });
  router.all(scoreClipRoute, () => { throw new HttpError(405, "Use POST to generate audio."); });
  return router;
}
