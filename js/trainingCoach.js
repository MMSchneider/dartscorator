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
  // CPU-only Kokoro can take six seconds just to generate a short cue.
  // Allow time for playback too. Target changes still cancel immediately.
  const interval = 2500, lifetime = 12000;
  const clips = new Map();

  /** Follow the training voice and shared output limits, independent of X01 speech and event mutes. */
  async function settings(signal) {
    const response = await fetch("./php/sounds.php?action=list",{signal,cache:"no-store"});
    if (!response.ok) throw new Error("Speech settings unavailable");
    const sound = await response.json();
    const voice = sound.training_tts_voice ?? "auto";
    const german = voice === "auto" ? document.documentElement?.lang.startsWith("de") : voice === "de_DE-thorsten-high";
    const audible = voice !== "off" && sound.volume > 0 && sound.volume <= 100 &&
      window.boardMix?.sound !== false && window.boardMix?.level !== 0;
    return {voice, volume:sound.volume, german, audible};
  }

  /** Express the live rule in the coaching language. Numeric scoring totals are never targets. */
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

  /** Build the cue from deterministic drill fields. Dual mode adds the active player separately. */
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
    async function speak(message, signal, deadline, player) {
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
        const {voice,volume,german,audible} = cached;
        if (!audible || !audio) return status(true);
        const text = (player ? player + ". " : "") + phrase(message,german);
        const language = german ? "Deutsch" : "English";
        const key = JSON.stringify([voice,language,text]);
        const saved = clips.get(key);
        const file = saved?.until > Date.now() ? saved.file : await localSpeechClip(language,"training")(text,signal,deadline);
        if (signal.aborted || Date.now() >= deadline) return;
        if (!file) return status(true);
        if (saved?.file !== file) {
          if (clips.size >= 64) clips.delete(clips.keys().next().value);
          clips.set(key,{file,until:Date.now()+600000});
        }
        status(false);
        audio.coach(file,(volume/100)**2,deadline,() => {
          clips.delete(key);
          if (!signal.aborted) status(true);
        });
      } catch {
        if (!signal.aborted) status(true);
      } finally {
        clearTimeout(timer);
      }
    }

    /** Called after rendering. Optional dual player names distinguish turns. Drop rapid changes to prevent a backlog. */
    function update(item,result,round,player = "") {
      const message = cue(item,result);
      const identity = JSON.stringify([player,round,item.drill,result.rounds.length,message]);
      if (identity === previous) return;
      previous = identity;
      cancel();
      const now = Date.now();
      if (now < nextAt || document.hidden) return;
      nextAt = now + interval;
      pending = new AbortController();
      void speak(message,pending.signal,now+lifetime,player);
    }
    return {update,reset,cancel};
  }
  window.TrainingCoach = {create};
})();
