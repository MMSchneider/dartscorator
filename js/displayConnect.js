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

// Display (display.html) of a game of Connect Four Darts: the matrix with the fields of the players, the field selection with its
// numbered badges and the player on turn, drawn from the live state (state.connect, see js/connectFourGame.js decorateLiveState).
// The slides and the ticker are about darts scores and stay off while this game runs.
(function () {
  "use strict";

  const root = document.getElementById("c4-display");
  if (!root) return;

  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let previousOwners = null;
  let previousGame = null;

  function playersHtml(state, c) {
    return state.players
      .map((player, index) => {
        const slots = [0, 1, 2]
          .map((i) => {
            const text = player.throws && player.throws[i] ? player.throws[i].text : "";
            return `<span class="c4-dart${text !== "" ? " is-claim" : ""}">${esc(text)}</span>`;
          })
          .join("");
        const active = c.current === index && c.mode !== "LEG_COMPLETE";
        return `<article class="c4-player${active ? " is-active" : ""}" data-p="${index}">
          <div class="c4-pname"><i class="c4-chip"></i><span>${esc(player.name)}</span></div>
          <div class="c4-pstats">${state.game.sets > 1 ? `<span>Sets <b>${player.sets || 0}</b></span>` : ""}<span>Legs <b>${player.legs || 0}</b></span><span>Fields <b>${player.score}</b></span></div>
          <div class="c4-darts">${slots}</div>
        </article>`;
      })
      .join("");
  }

  function boardHtml(c) {
    const badge = new Map();
    if (c.mode === "FIELD_SELECTION" && c.pending) {
      c.pending.candidates.forEach((cell, i) => badge.set(cell, c.pending.numbers?.[i] ?? i + 1));
    }
    const win = new Set(c.winLine || []);
    return c.labels
      .map((label, index) => {
        const owner = c.owners[index];
        const classes = ["c4-cell"];
        if (owner !== null) classes.push("is-owned");
        if (previousOwners && owner !== null && previousOwners[index] === null) classes.push("just-claimed");
        if (badge.has(index)) classes.push("is-candidate");
        if (win.has(index)) classes.push("is-win");
        return `<div class="${classes.join(" ")}"${owner !== null ? ` data-owner="${owner}"` : ""}><span class="c4-label">${esc(label)}</span>${badge.has(index) ? `<span class="c4-badge">${esc(badge.get(index))}</span>` : ""}</div>`;
      })
      .join("");
  }

  function render(state) {
    const c = state.connect;
    document.body.classList.add("d-connect");
    root.hidden = false;
    root.style.setProperty("--n", state.players.length);
    root.dataset.players = String(state.players.length);
    if (previousGame !== state.game_id) previousOwners = null;
    previousGame = state.game_id;
    const player = state.players[c.current];
    const sub = c.mode === "FIELD_SELECTION" && c.pending
      ? `${player.name} chooses a field (${c.pending.candidates.map((_, i) => c.pending.numbers?.[i] ?? i + 1).join(", ")})`
      : c.mode === "LEG_COMPLETE"
      ? c.draw ? "No four in a row is possible any more - the leg is played again" : `${state.players[c.winner].name} wins the leg`
      : `${player.name} · Dart ${Math.min(c.dart + 1, 3)}/3`;
    root.innerHTML = `
      <div class="c4-players">${playersHtml(state, c)}</div>
      <div class="c4-stage"><div class="c4-board" style="--cols:${c.columns};--rows:${c.rows}">${boardHtml(c)}</div></div>
      <div class="c4-prompt" data-mode="${esc(c.mode)}"><strong>${esc(c.prompt)}</strong><span>${esc(sub)}</span></div>`;
    previousOwners = [...c.owners];
  }

  function update() {
    const state = window.DartScoratorLiveState ? window.DartScoratorLiveState() : null;
    if (state && state.connect) {
      render(state);
    } else {
      document.body.classList.remove("d-connect");
      root.hidden = true;
      root.innerHTML = "";
      previousOwners = null;
    }
  }

  window.addEventListener("dart-state", update);
  // the first state may have arrived while this script was still loading
  update();
})();
