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

// Serialize display announcements and optional local practice cues without overlapping playback.
(function () {
  "use strict";
  const player = new Audio();
  player.preload = "auto";
  const queue = [];
  const MAX_QUEUE_AGE = 10000;
  let current = null;
  let blocked = false;
  let timer;
  function notice(message) {
    console.warn(message);
    const status = document.querySelector(".display-menu-status") || document.getElementById("banner");
    if (status) {
      status.textContent = message;
      status.classList.add("show");
    }
  }
  function finish(event, played) {
    if (!event || current !== event) return;
    clearTimeout(timer);
    current = null;
    if (played && event.followUp) {
      queue.unshift({ ...event, url: event.followUp, followUp: null });
    } else if (!played && event.fallback) {
      queue.unshift({ ...event, url: event.fallback, followUp: null, fallback: null });
    }
    next();
  }
  player.addEventListener("ended", () => {
    if (player.ended) finish(current, true);
  });
  player.addEventListener("error", () => {
    if (!current || !player.error) return;
    if (current.coaching) current.failed();
    else if (!current.fallback) notice("Display audio could not load. Check the sound file and TV volume.");
    finish(current, false);
  });
  function next() {
    prune();
    if (current || blocked || !queue.length) return;
    const event = queue.shift();
    current = event;
    player.src = event.url;
    player.volume = event.volume;
    // A slow media load must not start a practice cue after its target has expired.
    const timeout = event.coaching ? Math.max(0,event.expiresAt - Date.now()) : 40000;
    timer = setTimeout(() => { player.pause(); finish(event, false); }, timeout);
    player.play().catch(error => {
      if (current !== event) return;
      if (event.coaching) {
        event.failed();
        finish(event, false);
      } else if (error.name === "NotAllowedError") {
        clearTimeout(timer);
        current = null;
        if (!event.commentary) queue.unshift(event);
        blocked = true;
        notice("Press OK or click to enable display audio.");
      } else {
        if (!event.fallback) notice("Display audio playback failed: " + error.message);
        finish(event, false);
      }
    });
  }
  function prune(source) {
    const now = Date.now();
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].expiresAt <= now || (source !== undefined && queue[i].source === source)) queue.splice(i, 1);
    }
  }
  function stop(source = "") {
    prune(source);
    if (current?.source === source) {
      clearTimeout(timer);
      current = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    next();
  }
  function stopCommentary(source) {
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].commentary && (source === undefined || queue[i].source === source)) queue.splice(i, 1);
    }
    if (current?.commentary && (source === undefined || current.source === source)) {
      clearTimeout(timer);
      current = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
      next();
    }
  }
  function wavUrl(path) {
    if (typeof path === "string" && /^php\/audio\/announceScoreAI\.php\?clip=[a-f0-9]{32}$/.test(path)) return path;
    if (typeof path !== "string" || !/^audio\/[A-Za-z0-9._ ()/-]+\.wav$/i.test(path)
        || path.split("/").some(part => part === "." || part === "..")) return null;
    return path.split("/").map(encodeURIComponent).join("/");
  }
  /** Queue a cue using elapsed time from the snapshot, with a timestamp fallback for older scorers. */
  function play(event, source = "") {
    const commentary = event.type === "commentary_sound";
    const url = commentary ? (/^commentary-api\/audio\/[a-f0-9]{64}\.wav$/.test(event.text) ? event.text : null) : wavUrl(event.text);
    if (!url) return;
    const volume = Number(event.volume);
    const now = Date.now();
    const issuedAt = Number.isSafeInteger(event.id) ? Math.floor(event.id / 100) : now;
    const age = Number.isFinite(event.age_ms) ? Math.max(0, event.age_ms) : Math.max(0, now - issuedAt);
    const remaining = Number.isFinite(event.expires_in_ms) ? event.expires_in_ms : (Number(event.expiresAt) || 0) - now;
    const expiresAt = now + Math.min(MAX_QUEUE_AGE - age, commentary ? remaining : Infinity);
    if (expiresAt <= now) return;
    prune();
    if (commentary && (blocked || current?.commentary || queue.some((entry) => entry.commentary))) return;
    if (current?.coaching) stop("training");
    if (!commentary) stopCommentary();
    if (queue.length >= 30) queue.shift();
    const fallback = wavUrl(event.fallbackAudio);
    const intro = /^php\/player_name_audio\.php\?id=[1-9][0-9]{0,9}&wav=1$/.test(event.nameAudio)
      ? event.nameAudio
      : wavUrl(event.introAudio);
    const entry = { url, expiresAt, source, commentary, volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1 };
    if (fallback && intro) {
      Object.assign(entry, { url: intro, followUp: url, fallback });
    }
    queue.push(entry);
    next();
  }
  /** Practice is expendable. Never wait behind a score, retry after autoplay denial or
   * publish to a remote display. An ordinary call can immediately interrupt this clip. */
  function coach(path, volume, expiresAt, failed) {
    const url = wavUrl(path);
    prune();
    if (!url || current || blocked || queue.length || expiresAt <= Date.now()) return;
    queue.push({url, volume, expiresAt, failed, source:"training", coaching:true});
    next();
  }

  function unlock() { blocked = false; next(); }
  document.addEventListener("pointerdown", unlock);
  document.addEventListener("keydown", unlock);
  function test() {
    // A generated PCM WAV tests the same HTML5 media path as recorded announcements.
    const rate = 22050;
    const count = rate / 2;
    const bytes = new Uint8Array(44 + count * 2);
    const view = new DataView(bytes.buffer);
    function word(offset, value) { for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i); }
    word(0, "RIFF"); view.setUint32(4, bytes.length - 8, true); word(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); word(36, "data");
    view.setUint32(40, count * 2, true);
    for (let i = 0; i < count; i++) view.setInt16(44 + i * 2, Math.sin(i * 2 * Math.PI * 660 / rate) * 6000 * Math.min(1, i / 200, (count - i) / 200), true);
    const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    blocked = false;
    queue.push({ url, volume: 1, expiresAt: Date.now() + MAX_QUEUE_AGE }); next();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    notice("Playing a test tone. For game audio enable Settings → Sounds → Also play on the display.");
  }
  window.DartScoratorDisplayAudio = { play, stop, stopCommentary, unlock, test, coach };
})();
