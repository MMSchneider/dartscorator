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

// The bull-off at the start of a game (game setting "Starting order": Bull-off, off by default).
// Every player throws one dart at the bull. The players are then chosen with the number keys in the order of their darts:
// the closest first. The order of the choices is the playing order of the game.
//   hardware keypad: the keys 1..n of the players that are still open blink (js/keyserverConnect.js blinkButton)
//   phone keypad:    the live state carries bull_off, keypad.js highlights the same keys
//   screen:          a panel with one button per player; the on-screen keypad of X01 highlights the same numbers
// While the bull-off is open gameData.startOrder = {picks: [player indexes]} and handleThrow / undo of the game are taken over
// (GameData.interceptThrow): the number n chooses players[n - 1] of the order the players had before, Undo takes back the last
// choice. With n - 1 choices the last player is clear and the order is applied (GameData.applyStartOrder).
(function () {
  "use strict";

  let remotePick = null;
  const PANEL_ID = "bullOffPanel";
  const BLINK_MS = 450;
  const text = (source, values) => window.DartScoratorLanguage?.text(source, values) ?? String(source).replace(/\{(\w+)\}/g, (match, key) => values?.[key] ?? match);
  const ordinal = (position) => `${position}.`;

  const open = (game) => Boolean(game && game.startOrder);
  // gameData is a top-level let of js/game.js: visible to every script of the page, but not a property of window
  const currentGame = () => (typeof gameData === "undefined" ? null : gameData);
  const remaining = (game) => game.players.map((_, index) => index).filter((index) => !game.startOrder.picks.includes(index));

  // A bull-off is only for a game of several players that is not a match of a tournament
  function applicable(game) {
    const match = window.DartScoratorMatchMode;
    return Boolean(game && game.bullOff && game.players.length > 1 && !(match && match.active));
  }

  function panel() {
    let element = document.getElementById(PANEL_ID);
    if (element) return element;
    element = document.createElement("section");
    element.id = PANEL_ID;
    element.className = "bo";
    element.setAttribute("role", "group");
    element.setAttribute("aria-labelledby", "bullOffTitle");
    element.innerHTML = `
      <h2 class="bo-title" id="bullOffTitle"><i class="fas fa-bullseye" aria-hidden="true"></i><span>${text("Bull-off")}</span></h2>
      <p class="bo-prompt" id="bullOffPrompt" role="status" aria-live="polite"></p>
      <div class="bo-players" id="bullOffPlayers"></div>
      <div class="bo-actions"><button type="button" class="bo-undo" id="bullOffUndo"><i class="fas fa-rotate-left" aria-hidden="true"></i><span>${text("Undo")}</span></button></div>`;
    element.querySelector("#bullOffPlayers").addEventListener("click", (event) => {
      const button = event.target.closest("button[data-n]");
      if (remotePick && button && !button.disabled) return remotePick(Number(button.dataset.n));
      if (button && !button.disabled && open(currentGame())) pick(currentGame(), Number(button.dataset.n));
    });
    element.querySelector("#bullOffUndo").addEventListener("click", () => {
      if (remotePick) return remotePick(null);
      if (open(currentGame())) undo(currentGame());
    });
    document.body.appendChild(element);
    return element;
  }

  // The number keys of the on-screen keypad of X01 (other games have their own keys): the open players blink
  function markScreenKeys(game) {
    const free = new Set(game && open(game) ? remaining(game).map((index) => index + 1) : []);
    document.querySelectorAll("#buttonContainer button").forEach((button) => {
      const match = /handleThrow\((\d+)\)/.exec(button.getAttribute("onclick") || "");
      button.classList.toggle("bo-key", Boolean(match) && free.has(Number(match[1])));
    });
  }

  /** Restore the hardware key hints for players still waiting to be picked, including after a keypad handoff. */
  function blinkKeys(game) {
    if (typeof blinkingOff !== "function" || typeof blinkButton !== "function") return;
    blinkingOff();
    if (open(game)) remaining(game).forEach((index) => blinkButton(index + 1, BLINK_MS, 255, 255, 255, true));
  }

  /** Mirror a live bull-off without assigning a local game or publishing choices twice. */
  function renderLive(state, choose) {
    if (!state || !Array.isArray(state.players) || !Array.isArray(state.picked)) {
      if (remotePick) document.getElementById(PANEL_ID).hidden = true;
      remotePick = null;
      return;
    }
    remotePick = choose;
    render({ players: state.players.map(name => ({ name })), startOrder: { picks: state.picked } });
  }

  /** Draw the numbered choices and update peripherals only on the owning scoring page. */
  function render(game) {
    if (!open(game)) return;
    const { picks } = game.startOrder;
    const element = panel();
    element.hidden = false;
    document.getElementById("bullOffPrompt").textContent = picks.length === 0
      ? text("Who was closest to the bull? Press the number of the player.")
      : text("Who was next? Press the number of the player.");
    document.getElementById("bullOffPlayers").innerHTML = game.players
      .map((player, index) => {
        const position = picks.indexOf(index) + 1;
        const name = String(player.name ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
        return `<button type="button" class="bo-player${position ? " is-picked" : " is-open"}" data-n="${index + 1}"${position ? " disabled" : ""}
          aria-label="${text("Player {number}: {name}", { number: index + 1, name })}${position ? `, ${text("position {number}", { number: position })}` : ""}">
          <b class="bo-number">${index + 1}</b><span class="bo-name">${name}</span>${position ? `<em class="bo-order">${ordinal(position)}</em>` : ""}</button>`;
      })
      .join("");
    document.getElementById("bullOffUndo").disabled = picks.length === 0;
    if (remotePick) {
      element.querySelector(".bo-title i").textContent = "◎";
      return;
    }
    markScreenKeys(game);
    blinkKeys(game);
    if (typeof pushLiveState === "function") pushLiveState();
    if (window.DartScoratorActiveGame) window.DartScoratorActiveGame.save(game);
  }

  function hide(game) {
    const element = document.getElementById(PANEL_ID);
    if (element) element.hidden = true;
    markScreenKeys(game);
    if (typeof blinkingOff === "function") blinkingOff();
  }

  /** Start the bull-off of a new game. Returns false (nothing to do) when the setting is off or there is nobody to compare. */
  function begin(game) {
    if (!applicable(game)) {
      game.startOrder = null;
      return false;
    }
    game.startOrder = { picks: [] };
    showStatus("Bull-off: press the number of the player who is closest to the bull");
    render(game);
    return true;
  }

  /** Show the bull-off again after a game was resumed in the middle of it. */
  function resume(game) {
    if (open(game) && applicable(game)) render(game);
    else if (game) game.startOrder = null;
  }

  /** A key 1..n was pressed: that player is next in the order. */
  function pick(game, number) {
    if (!open(game)) return;
    const index = number - 1;
    if (!Number.isInteger(number) || index < 0 || index >= game.players.length) {
      showStatus("Bull-off: press the number of a player");
      render(game);
      return;
    }
    if (game.startOrder.picks.includes(index)) {
      showStatus("Bull-off: this player is already in the order");
      render(game);
      return;
    }
    game.startOrder.picks.push(index);
    if (remaining(game).length > 1) {
      render(game);
      return;
    }
    finish(game);
  }

  /** Undo: the last chosen player is open again. */
  function undo(game) {
    if (!open(game)) return;
    game.startOrder.picks.pop();
    render(game);
  }

  // Everybody is in the order (the last player needs no key): the game starts with the first one
  function finish(game) {
    const order = [...game.startOrder.picks, ...remaining(game)];
    game.startOrder = null;
    game.applyStartOrder(order);
    hide(game);
    if (typeof updatePlayerCards === "function") updatePlayerCards();
    showStatus(`${game.players[0].name} starts`, "{name} starts", { name: game.players[0].name });
    if (typeof announceGameStart === "function") announceGameStart();
    if (game.isAroundWorld || game.isRoyale) game.announceTurn(false);
    if (typeof welcomeKeyserver === "function") welcomeKeyserver();
  }

  /** The state for the phone keypad (js/liveState.js): the players and the order so far, or null. */
  function liveState(game) {
    return open(game) ? { players: game.players.map((player) => player.name), picked: [...game.startOrder.picks] } : null;
  }

  window.DartScoratorBullOff = { begin, resume, pick, undo, open, liveState, renderLive, blinkKeys };
})();
