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

/** Optional, local spoken practice cues. No dependency on match state or commentary. */
(() => {
  "use strict";
  const interval = 2500, lifetime = 4000;
  const clips = new Map();

  /** Resolve the same language, engine and voice as the scoreboard. Fail closed on missing settings. */
  async function settings(signal) {
    const [game,sound] = await Promise.all(["load_settings.php","sounds.php?action=list"].map(async path => {
      const response = await fetch("./php/"+path,{signal,cache:"no-store"});
      if (!response.ok) throw new Error("Speech settings unavailable");
      return response.json();
    }));
    const mode = game.speech_type ?? game.speechType;
    const override = sound.x01_sound?.score_mode;
    const language = game.speech_language ?? game.speechLanguage ?? "English";
    const audible = mode === "AI" && (!override || ["default","AI"].includes(override)) &&
      sound.volume > 0 && sound.volume <= 100 && window.boardMix?.sound !== false && window.boardMix?.level !== 0;
    return {sound,language,audible};
  }

  /** Express the live rule in the score voice's language. Numeric scoring totals are never targets. */
  function cue(item, result) {
    const {target, checkout, rounds} = result;
    const id = item.drill;
    if (checkout) return ["checkout",target];
    if (window.TrainingStarter.numbered.includes(id)) return ["number",target];
    if (window.TrainingStarter.exact.includes(id)) return [target[0],target.slice(1)];
    if (id === "bull") return ["bull"];
    if (String(target).endsWith("+")) return ["floor",parseInt(target,10)];
    if (id === "first") return ["first"];
    return rounds.length ? ["score",rounds.at(-1).score] : ["points"];
  }

  /** Use only deterministic drill fields and completed visit scores, never user-entered names. */
  function phrase([kind,n], german) {
    const words = {
      checkout:[n+" remaining.", "Rest "+n+"."],
      number:["Aim for "+n+".", "Ziel ist "+n+"."],
      D:["Double "+n+".", "Doppel "+n+"."],
      T:["Treble "+n+".", "Triple "+n+"."],
      bull:["Aim for the bull.", "Ziel ist Bull."],
      floor:["Score at least "+n+".", "Mindestens "+n+" Punkte."],
      first:["Only the first dart counts.", "Nur der erste Dart zählt."],
      points:["Score as many points as possible.", "Sammle möglichst viele Punkte."],
      score:[n+" points.", n+" Punkte."],
    };
    return words[kind][german ? 1 : 0];
  }

  /** Keep only the current target eligible. Cancellation covers slow settings, synthesis and playback. */
  function create(status) {
    let pending, previous, nextAt = 0, cached, refreshAt = 0;
    const audio = window.DartScoratorDisplayAudio;
    /** Stop only our cue, preserving the rate limit during rapid corrections. */
    function cancel() {
      pending?.abort();
      pending = null;
      audio?.stop("training");
    }
    /** A boundary also invalidates the settings snapshot, so a new session rechecks mute switches. */
    function reset() {
      cancel();
      previous = null;
      nextAt = refreshAt = 0;
    }

    /** Reuse a clip for up to ten minutes, shorter than the server's fifteen-minute expiry. */
    async function speak(message, signal, deadline) {
      const timer = setTimeout(() => {
        if (!signal.aborted) { cancel(); status(true); }
      }, lifetime);
      try {
        if (Date.now() >= refreshAt) {
          const value = await settings(signal);
          if (signal.aborted) return;
          cached = value;
          refreshAt = Date.now()+5000;
        }
        const {sound,language,audible} = cached;
        if (!audible || !audio) return status(true);
        const muted = sound.x01_sound?.muted_events || [];
        if (message[0] === "checkout" && muted.includes("checkout") ||
            message[0] === "score" && !message[1] && muted.includes("x01_no_score")) return;
        const text = phrase(message,germanSpeech(sound,language));
        const key = JSON.stringify([sound.name_tts_engine,sound.score_tts_voice,language,text]);
        const saved = clips.get(key);
        const file = saved?.until > Date.now() ? saved.file : await localSpeechClip(language)(text,signal,deadline);
        if (signal.aborted || Date.now() >= deadline) return;
        if (!file) return status(true);
        if (saved?.file !== file) {
          if (clips.size >= 64) clips.delete(clips.keys().next().value);
          clips.set(key,{file,until:Date.now()+600000});
        }
        status(false);
        audio.coach(file,(sound.volume/100)**2,deadline,() => {
          clips.delete(key);
          if (!signal.aborted) status(true);
        });
      } catch {
        if (!signal.aborted) status(true);
      } finally {
        clearTimeout(timer);
      }
    }

    /** Called after rendering. Drop rapid changes instead of building a backlog. */
    function update(item,result,round) {
      const message = cue(item,result);
      const identity = JSON.stringify([round,item.drill,result.rounds.length,message]);
      if (identity === previous) return;
      previous = identity;
      cancel();
      const now = Date.now();
      if (now < nextAt || document.hidden) return;
      nextAt = now + interval;
      pending = new AbortController();
      void speak(message,pending.signal,now+lifetime);
    }
    return {update,reset,cancel};
  }
  window.TrainingCoach = {create};
})();
