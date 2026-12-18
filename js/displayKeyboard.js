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

/** Score on the focused X01 camera theme or relay main-board display actions to its scorer. */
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
  const local = !!document.getElementById("gameThemeSelect");
  const segments = "M1234567890ABCDEFGHIJ";

  /** Read the local scorer directly only in video mode. Other themes keep their usual controls. */
  function game() {
    if (!local) return window.DartScoratorLiveState?.();
    if (!document.getElementById("game-video") || !gameData) return null;
    return { active: true, game_id: gameData.gameId, finished: gameData.gameFinished,
      result: gameData.pendingResult, bull_off: window.DartScoratorBullOff.liveState(gameData) };
  }

  let decision = "";
  let locked = false;
  /** Ignore repeated presses while the scorer is still processing the same decision. */
  function decide(key) {
    if (!key || locked || !game()?.active) return;
    if (!local) locked = true;
    clear();
    submit(key);
  }

  /** Render the same decision over the outer display, never in the passive camera iframe. */
  function syncDialogs() {
    const camera = document.getElementById("screen") || document.body.classList.contains("camera-visible");
    const state = camera ? game() : null;
    const result = state?.result;
    const bull = state?.bull_off;
    const token = result || bull ? JSON.stringify([state.game_id, result, bull]) : "";
    if (token === decision) return;
    decision = token;
    locked = false;
    clear();
    window.DartScoratorResult.renderLive(result, decide);
    window.DartScoratorBullOff.renderLive(bull, n => decide(n === null ? "Q" : segments[n]));
  }
  if (!local) {
    window.addEventListener("dart-state", syncDialogs);
    window.addEventListener("camera-view", syncDialogs);
    syncDialogs();
  }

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
    const segment = n === 25 ? "K" : segments[n];
    return (prefix === "D" ? "N" : prefix === "T" ? "O" : "") + segment;
  }

  /** Never replay an uncertain press or send queued darts to a replacement game. */
  function submit(keys) {
    if (local) {
      for (const key of keys) processKeypadData(key, false);
      return;
    }
    const id = game().game_id;
    const pending = decision;
    const batch = generation;
    queue = queue.then(async () => {
      for (const key of keys) {
        if (batch !== generation || pending !== decision || !game()?.active || game().game_id !== id) return;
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
      locked = false;
      generation++;
      clear();
      show(t("Check the score before entering another dart."));
    });
  }

  let draftGame;
  window.addEventListener("blur", clear);
  document.addEventListener("visibilitychange", clear);
  document.addEventListener("keydown", event => {
    const state = game();
    if (!state?.active || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
        document.querySelector(".display-menu, .modal.show, #gameMenu.is-open")) return;
    const key = event.key.toUpperCase();
    if (state.result) {
      if (event.repeat && key === "ENTER") event.preventDefault();
      if (event.repeat || !window.DartScoratorResult.visible()) return;
      if (key === "U" && state.result.type !== "game") decide("Q");
      else if (key === "ENTER" && !event.target.closest("button, a, input, select")) decide("R");
      else return;
      event.preventDefault();
      return;
    }
    if (event.repeat || state.finished || event.target.closest("a, input, select, textarea, [contenteditable]") ||
        (event.target.closest("button") && !event.target.closest("#bullOffPanel"))) return;
    if (draft && draftGame !== state.game_id) clear();
    if (state.bull_off) {
      // A player number selects a seat, never a multiplier or a dart.
      const seat = Number(key);
      if (key === "U" && state.bull_off.picked.length) decide("Q");
      else if (/^[1-9]$/.test(key) && seat <= state.bull_off.players.length && !state.bull_off.picked.includes(seat - 1)) {
        decide(segments[seat]);
      } else return;
      event.preventDefault();
      return;
    }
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
