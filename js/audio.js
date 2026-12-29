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

/** Shared local speech helpers for score announcements and optional practice cues. */

/** Follow an explicit score voice before the default language, matching the local synthesis service. */
function germanSpeech(settings, language) {
  if (settings?.score_tts_voice) return settings.score_tts_voice === "de_DE-thorsten-high";
  return settings?.name_tts_engine !== "kokoro" && language === "Deutsch";
}

/** Memoise one announcement for retries. Abort generation on cancellation or expiry (epoch ms).
 * The training action selects the independent coaching voice. A missing clip lets callers choose a recording or continue silently. */
function localSpeechClip(language, action) {
  let file;
  return async (text, signal, expiresAt = Infinity) => {
    if (file !== undefined) return file;
    if (signal?.aborted || Date.now() >= expiresAt) return null;
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, Math.min(55000, Math.max(0, expiresAt - Date.now())));
    try {
      const body = new URLSearchParams({ text, language: language || "English" });
      if (action) body.set("action", action);
      const response = await fetch("./php/audio/announceScoreAI.php", {
        method: "POST",
        body,
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok || typeof data.file !== "string") throw new Error(data.error || "Speech generation failed");
      file = data.file;
    } catch (error) {
      if (controller.signal.aborted) return null;
      console.warn("Local voice announcement:", error);
      file = null;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
    return file;
  };
}
