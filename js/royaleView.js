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

// The playing field of Dart Royale on the scoring page (game.html): the board of js/royaleBoard.js, the big BANK / CONTINUE buttons,
// the buttons of the other decisions (an opponent, the gamble, the darts out of the board), the card flip, the effects and the
// on-screen keypad. It has no rules: every button calls the game (js/royaleGame.js) and the view draws what the game says.
(function () {
  "use strict";

  const t = (source, values) => window.DartScoratorLanguage?.text(source, values) ?? String(source).replace(/\{(\w+)\}/g, (match, key) => (values && values[key] !== undefined ? values[key] : match));
  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let keypadBuilt = false;
  let lastCard = null;
  let lastGame = null;
  let toastTimer = null;
  let fxTimer = null;
  let shakeTimer = null;

  const game = () => (typeof gameData !== "undefined" ? gameData : null);
  const view = () => document.getElementById("royaleView");

  // Shows the view instead of the player cards and builds the parts once
  function mount() {
    const el = view();
    if (!el) return null;
    if (el.hidden) {
      el.hidden = false;
      document.body.classList.add("ry-mode");
      const cards = document.getElementById("players");
      // the scoreboard themes set display with !important
      if (cards) cards.style.setProperty("display", "none", "important");
      el.innerHTML = `
        <div class="rb" id="rbBoard" role="group" aria-label="${esc(t("Dart Royale"))}"></div>
        <div class="ry-actions" id="ryActions"></div>
        <div class="ry-fx" id="ryFx" aria-hidden="true"></div>
        <div class="ry-toast" id="ryToast" role="status" aria-live="polite" hidden></div>`;
      el.addEventListener("click", onClick);
    }
    if (!keypadBuilt) buildKeypad();
    return el;
  }

  // ---------------------------------------------------------------- buttons
  async function onClick(event) {
    const g = game();
    if (!g || !g.royale) return;
    const button = event.target.closest("[data-act]");
    if (button && !button.disabled) {
      switch (button.dataset.act) {
        case "bank": g.bank(); break;
        case "continue": g.continueTurn(); break;
        case "retrieved": g.dartsRetrieved(); break;
        case "gamble-yes": g.answerGamble(true); break;
        case "gamble-no": g.answerGamble(false); break;
        case "mini-cancel": {
          const current = g.royale.mini;
          if (await window.DartScoratorMessages.confirm("Cancel this minigame?", "Cancel minigame") && g.royale.mini === current) g.miniCancel();
          break;
        }
        case "mini-leave": {
          const current = g.royale.mini;
          const choice = document.getElementById("mini-leaving-player");
          if (!choice || choice.value === "") break;
          const slot = Number(choice.value);
          if (await window.DartScoratorMessages.confirm("{name} is leaving this minigame?", "Mark as left", { name: current.m.names[slot] })
            && g.royale.mini === current) g.miniForfeit(slot);
          break;
        }
        default: break;
      }
      return;
    }
    const option = event.target.closest(".rb-player.is-option");
    if (option) g.choosePlayer(Number(option.dataset.p));
  }

  /** A button of the minigame stage (Ready, Continue, Bank, Pass, a bid ...) is pressed. */
  function miniAction(id, payload) {
    const g = game();
    if (!g || !g.royale) return;
    if (id === "ready") g.miniReady();
    else if (id === "continue") g.miniContinue();
    else g.miniAction(id, payload);
  }

  // The buttons below the board depend on what the game expects now
  function actionsHtml(r) {
    const btn = (act, cls, title, sub, disabled = false) =>
      `<button type="button" class="ry-btn ${cls}" data-act="${act}"${disabled ? " disabled" : ""}><b>${esc(title)}</b><small>${esc(sub)}</small></button>`;
    if (r.over) return `<p class="ry-hint">${esc(t("Press OK on the result to start a new game"))}</p>`;
    if (r.retrieve) return btn("retrieved", "is-continue ry-wide", t("Darts are out"), t("Press OK or this button"));
    if (r.mini) {
      if (r.mini.view.stage === "done") return "";
      const { view } = r.mini;
      const options = view.names.map((name, slot) => view.forfeits.includes(slot) || view.slots[slot]?.out ? "" :
        `<option value="${slot}">${esc(name)}</option>`).join("");
      return `<select class="form-select form-select-sm ry-leaver" id="mini-leaving-player" aria-label="${esc(t("Player who left"))}">
        <option value="">${esc(t("Player who left"))}</option>${options}</select>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-act="mini-leave">${esc(t("Mark as left"))}</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-act="mini-cancel">${esc(t("Cancel minigame"))}</button>`;
    }
    switch (r.phase) {
      case "DECISION":
        return btn("bank", "is-bank", t("BANK {pot}", { pot: r.pot }), t("Next player"), !r.canBank) + btn("continue", "is-continue", t("CONTINUE"), t("Draw next card"));
      case "GAMBLE_OFFER":
        return btn("gamble-yes", "is-continue", t("GAMBLE"), t("Double the pot or lose it")) + btn("gamble-no", "is-bank", t("NO THANKS"), t("Keep the pot"));
      case "CHOOSE_OPPONENT":
        return `<p class="ry-hint">${esc(t("Choose an opponent: tap a player or press the number"))}</p>`;
      default: {
        // the camera is only mentioned while Vision is on (the engine then also asks for the darts to be taken out)
        const camera = window.DartScoratorVisionMode && window.DartScoratorVisionMode.active();
        return `<p class="ry-hint">${esc(t(camera ? "Enter the dart on the keypad or let the camera do it" : "Enter the dart on the keypad"))}</p>`;
      }
    }
  }

  // ---------------------------------------------------------------- keypad (the keyboard button of the title bar shows / hides it)
  function buildKeypad() {
    const box = document.getElementById("buttonContainer");
    if (!box) return;
    keypadBuilt = true;
    const numbers = Array.from({ length: 20 }, (_, i) => `<button type="button" class="rk-key rk-num" data-n="${i + 1}">${i + 1}</button>`).join("");
    box.classList.add("ry-keys");
    box.innerHTML = `<div class="rk">
      <div class="rk-numbers">${numbers}</div>
      <div class="rk-row">
        <button type="button" class="rk-key rk-num" data-n="25">25</button>
        <button type="button" class="rk-key rk-miss" data-n="0"><b>MISS</b></button>
        <button type="button" class="rk-key rk-mult" id="doubleButton" data-act="double"><b>D</b><small>Double</small></button>
        <button type="button" class="rk-key rk-mult" id="tripleButton" data-act="triple"><b>T</b><small>Triple</small></button>
        <button type="button" class="rk-key rk-ok" data-act="ok"><b>OK</b></button>
      </div>
      <div class="rk-row rk-row-2">
        <button type="button" class="rk-key rk-undo" data-act="undo"><b>Undo</b></button>
        <button type="button" class="rk-key rk-redo" data-act="redo"><b>Redo</b></button>
      </div>
    </div>`;
    const mark = () => document.body.classList.toggle("ry-keypad-open", !box.classList.contains("hidden"));
    new MutationObserver(mark).observe(box, { attributes: true, attributeFilter: ["class"] });
    mark();
    box.addEventListener("click", (event) => {
      const key = event.target.closest(".rk-key");
      const g = game();
      if (!key || key.disabled || !g) return;
      if (key.dataset.n !== undefined) g.handleThrow(Number(key.dataset.n));
      else if (key.dataset.act === "double") handleMultiplier(2);
      else if (key.dataset.act === "triple") handleMultiplier(3);
      else if (key.dataset.act === "undo") g.undo();
      else if (key.dataset.act === "redo") g.redo();
      else if (key.dataset.act === "ok") {
        if (!g.handleOkKey()) g.redo();
      }
    });
  }

  // The numbers are darts while a dart is expected, the numbers of the players while an opponent is chosen
  function updateKeypad(g, r) {
    const box = document.getElementById("buttonContainer");
    if (!box) return;
    const choose = r.phase === "CHOOSE_OPPONENT";
    const mini = r.mini ? r.mini.view : null;
    const throwing = ((r.phase === "THROW" || r.phase === "DUEL") || (mini && mini.input.dart)) && !r.retrieve && !r.over;
    const choices = mini ? mini.input.choices.map((c) => Number(c.key)) : [];
    const zeroButton = Boolean(mini && mini.input.buttons.some((b) => b.key === "M" && b.enabled !== false));
    box.querySelectorAll(".rk-num, .rk-miss, .rk-mult").forEach((key) => {
      const n = Number(key.dataset.n);
      if (choose && key.dataset.n !== undefined) key.disabled = !(r.options || []).includes(n - 1);
      else if (mini && !throwing) key.disabled = !(choices.includes(n) || (n === 0 && zeroButton));
      else key.disabled = !throwing;
      key.classList.toggle("is-choice", (choose || (mini && !throwing)) && !key.disabled);
    });
    box.querySelector(".rk-ok").disabled = Boolean(g.gameFinished);
    box.querySelector(".rk-undo").disabled = g.gameFinished;
  }

  // ---------------------------------------------------------------- drawing
  function render(g) {
    const el = mount();
    if (!el || !g.royale) return;
    const r = g.liveRoyale();
    const board = document.getElementById("rbBoard");
    const cardId = window.RoyaleBoard.render(board, r, { onAction: miniAction, autoTimers: !g.canRedoMinigameAction() });
    document.getElementById("ryActions").innerHTML = actionsHtml(r);
    document.body.dataset.ryPhase = r.retrieve ? "RETRIEVE" : r.phase;
    // a new card is turned over (not after an undo to a card that was shown already)
    const card = board.querySelector(".rb-card");
    if (card && lastGame === g.gameId && lastCard !== null && cardId > lastCard) card.classList.add("is-flip");
    lastCard = cardId;
    lastGame = g.gameId;
    updateKeypad(g, r);
  }

  // The game is gone (another game type): the next render starts without a flip
  function reset() {
    lastCard = null;
    lastGame = null;
  }

  // A short effect over the board: the icon of the event and its words (bank, bust, multiplier, steal, prison, freeze, jackpot ...)
  function effect(type, line) {
    const layer = document.getElementById("ryFx");
    if (!layer || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const icon = window.RoyaleBoard.FX[type];
    if (!icon) return;
    layer.className = `ry-fx is-on fx-${type}`;
    layer.innerHTML = `<i class="fa-solid ${icon}"></i><span>${esc(line ? t(line.key, line.values) : "")}</span>`;
    clearTimeout(fxTimer);
    fxTimer = setTimeout(() => {
      layer.className = "ry-fx";
      layer.innerHTML = "";
    }, 1600);
  }

  function shake() {
    const box = document.getElementById("rbBoard");
    if (!box) return;
    box.classList.remove("ry-shake");
    void box.offsetWidth;
    box.classList.add("ry-shake");
    clearTimeout(shakeTimer);
    shakeTimer = setTimeout(() => box.classList.remove("ry-shake"), 500);
  }

  // The messages of the game (js/game.js showStatus) as a short note over the board (the status card is hidden in this view)
  function note(text) {
    const toast = document.getElementById("ryToast");
    if (!toast) return;
    toast.textContent = String(text || "");
    toast.hidden = !text;
    clearTimeout(toastTimer);
    if (text) toastTimer = setTimeout(() => (toast.hidden = true), 3800);
  }

  window.RoyaleView = { render, reset, shake, effect, note };
})();
