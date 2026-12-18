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

/** Relay focused keyboard throws through the same ordered main-board queue as the phone keypad. */
(() => {
  "use strict";
  if (window.top !== window || !window.DartScoratorChannel.isMain || window.DartScoratorChannel.allBoards ||
      document.body.classList.contains("editing") || new URLSearchParams(location.search).get("setup") === "1") return;

  const hint = document.createElement("output");
  hint.className = "throw-input";
  hint.hidden = true;
  document.body.append(hint);
  const t = window.DartScoratorLanguage.text;
  let draft = "";
  let timer;
  let queue = Promise.resolve();
  let generation = 0;
  const game = () => window.DartScoratorLiveState?.();
  const active = () => game()?.active && !game()?.finished && !document.querySelector(".display-menu");

  /** Clear partial throws when the user leaves the display or pauses entry. */
  function clear() {
    draft = "";
    hint.hidden = true;
    clearTimeout(timer);
  }

  /** Show the pending dart above either the scoreboard or the full-screen camera frame. */
  function show(text) {
    hint.textContent = text;
    hint.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(clear, 6000);
  }

  /** Translate a complete throw into the existing keypad's multiplier and segment codes. */
  function encode(value) {
    const match = /^([DT]?)([0-9]|1[0-9]|20|25|50)$/.exec(value);
    if (!match) return "";
    const [, prefix, digits] = match;
    const n = Number(digits);
    if (prefix && (!n || n === 50 || (prefix === "T" && n === 25))) return "";
    if (n === 50) return "NK";
    const segment = n === 25 ? "K" : "M1234567890ABCDEFGHIJ"[n];
    return (prefix === "D" ? "N" : prefix === "T" ? "O" : "") + segment;
  }

  /** Never replay an uncertain press or send queued darts to a replacement game. */
  function submit(keys) {
    const id = game().game_id;
    const batch = generation;
    queue = queue.then(async () => {
      for (const key of keys) {
        if (batch !== generation || !game()?.active || game().game_id !== id) return;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetch("./php/remote_keys.php", {
            method: "POST", body: new URLSearchParams({ action: "press", key }), signal: controller.signal,
          });
          if (!response.ok) throw new Error();
        } finally { clearTimeout(timeout); }
      }
    }).catch(() => {
      generation++;
      clear();
      show(t("Check the score before entering another dart."));
    });
  }

  let draftGame;
  window.addEventListener("blur", clear);
  document.addEventListener("visibilitychange", clear);
  document.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.repeat ||
        event.target.closest("button, a, input, select, textarea, [contenteditable]") || !active()) return;
    if (draft && draftGame !== game().game_id) clear();
    const key = event.key.toUpperCase();
    if (/^[0-9DT]$/.test(key)) {
      draftGame = game().game_id;
      if (draft.length >= 3) {
        clear();
        show(t("Invalid dart"));
        return;
      }
      draft += key;
      show(draft + " ↵");
    } else if (key === "BACKSPACE" && draft) {
      draft = draft.slice(0, -1);
      if (draft) show(draft + " ↵");
      else clear();
    } else if (key === "ESCAPE") clear();
    else if (key === "U" && !draft) submit("Q");
    else if (key === "ENTER" && draft) {
      const keys = encode(draft);
      clear();
      if (keys) submit(keys);
      else show(t("Invalid dart"));
    } else return;
    event.preventDefault();
  });
})();
