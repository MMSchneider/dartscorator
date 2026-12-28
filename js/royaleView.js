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
  let keypadAnchor = null;
  let miniActionsMarkup = "";
  let lastScores = new Map();
  const pointChanges = new Map();
  let pointsFrame = 0;
  const SCORE_COUNT_MS = 700;
  const SCORE_HIGHLIGHT_MS = 1350;
  const TURN_FEEDBACK = new Set(["bank", "bust", "secondChance", "shieldUsed", "lockHeld", "forcedPlayCleared"]);

  const game = () => (typeof gameData !== "undefined" ? gameData : null);
  const view = () => document.getElementById("royaleView");
  const miniDialog = () => document.getElementById("royaleMinigameDialog");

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
        <div class="ry-toast" id="ryToast" role="status" aria-live="polite" hidden></div>
        <div class="ry-actions" id="ryActions"></div>
        <div class="ry-fx" id="ryFx" aria-hidden="true"></div>`;
      el.addEventListener("click", onClick);
      miniDialog().addEventListener("click", onClick);
      // Leaving the dialog is a game action through Continue or Cancel, with the result captured in Undo.
      miniDialog().addEventListener("cancel", (event) => event.preventDefault());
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
        case "mini-keypad": {
          const keypad = document.getElementById("buttonContainer");
          window.DartScoratorInputToggle.setVisible(keypad.classList.contains("hidden"));
          syncMiniKeypadToggle(keypad);
          break;
        }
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
    if (!g || !g.royale || g.royale.retrieve) return;
    if (id === "ready") g.miniReady();
    else if (id === "continue") g.miniContinue();
    else g.miniAction(id, payload);
  }

  // The buttons below the board depend on what the game expects now
  function actionsHtml(r) {
    const btn = (act, cls, title, sub) =>
      `<button type="button" class="ry-btn ${cls}" data-act="${act}"><b>${esc(title)}</b><small>${esc(sub)}</small></button>`;
    if (r.over) return `<p class="ry-hint">${esc(t("Choose 1 or 2, then press OK to save. You can still undo."))}</p>`;
    if (r.retrieve) return btn("retrieved", "is-continue ry-wide", t("Darts are out"), t("Press OK or this button"));
    if (r.mini) {
      if (r.mini.view.stage === "done") return "";
      const { view } = r.mini;
      const options = view.names.map((name, slot) => view.forfeits.includes(slot) || view.slots[slot]?.out ? "" :
        `<option value="${slot}">${esc(name)}</option>`).join("");
      return `<details class="ry-mini-options"><summary>${esc(t("Minigame options"))}</summary><div>
        <select class="form-select form-select-sm ry-leaver" id="mini-leaving-player" aria-label="${esc(t("Player who left"))}">
        <option value="">${esc(t("Player who left"))}</option>${options}</select>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-act="mini-leave">${esc(t("Mark as left"))}</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-act="mini-cancel">${esc(t("Cancel minigame"))}</button></div></details>`;
    }
    switch (r.phase) {
      case "DECISION":
        return (r.canBank ? btn("bank", "is-bank", t("BANK {pot}", { pot: r.pot }), t("0 · Next player")) : "") + btn("continue", "is-continue", t("CONTINUE"), t("OK · Draw next card"));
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
      else if (key.dataset.act === "ok") g.handleOkKey();
    });
  }

  // The numbers are darts while a dart is expected, the numbers of the players while an opponent is chosen
  function updateKeypad(g, r) {
    const box = document.getElementById("buttonContainer");
    if (!box) return;
    const choose = r.phase === "CHOOSE_OPPONENT" && !r.retrieve;
    const mini = r.mini ? r.mini.view : null;
    const throwing = ((r.phase === "THROW" || r.phase === "DUEL") || (mini && mini.input.dart)) && !r.retrieve && !r.over;
    const choices = mini ? mini.input.choices.map((c) => Number(c.key)) : [];
    const zeroButton = mini?.input.buttons.find((b) => b.key === "M" && b.enabled !== false);
    const zeroLabel = r.retrieve ? "" : r.canBank ? t("Bank") : r.phase === "GAMBLE_OFFER" ? t("No thanks")
      : zeroButton ? t(zeroButton.label?.key || "0", zeroButton.label?.values) : "";
    box.querySelectorAll(".rk-num, .rk-miss, .rk-mult").forEach((key) => {
      const n = Number(key.dataset.n);
      if (r.retrieve || r.over) key.disabled = true;
      else if (choose) key.disabled = !(r.options || []).includes(n - 1);
      else if (!throwing && n === 0 && zeroLabel) key.disabled = false;
      else if (mini && !throwing) key.disabled = !choices.includes(n);
      else key.disabled = !throwing;
      key.classList.toggle("is-choice", (choose || (mini && !throwing)) && !key.disabled);
    });
    box.querySelector(".rk-miss b").textContent = zeroLabel || t("MISS");
    const ok = g.okControl();
    box.querySelector(".rk-ok").disabled = !ok;
    box.querySelector(".rk-ok b").textContent = t(ok?.label || "OK");
    box.querySelector(".rk-undo").disabled = g.gameFinished;
    box.querySelector(".rk-redo").disabled = !g.canRedoMinigameAction();
  }

  /** Mirror the scorer's keypad toggle in the modal toolbar. */
  function syncMiniKeypadToggle(keypad) {
    const toggle = document.getElementById("ryMiniKeypadToggle");
    const visible = !keypad.classList.contains("hidden");
    toggle.textContent = t(visible ? "Hide Keypad" : "Show Keypad");
    toggle.setAttribute("aria-expanded", String(visible));
  }

  /** Give a minigame the whole viewport while preserving the player's on-screen keypad preference. */
  function renderMinigameDialog(g, r) {
    const dialog = miniDialog();
    const stage = document.getElementById("ryMiniStage");
    const toast = document.getElementById("ryToast");
    if (!r.mini) {
      if (!keypadAnchor) return;
      const keypad = document.getElementById("buttonContainer");
      window.MinigameView.clear(stage);
      keypadAnchor.replaceWith(keypad);
      keypadAnchor = null;
      view().insertBefore(toast, document.getElementById("ryActions"));
      dialog.close();
      if (g.pendingWin) document.getElementById("rv-ok")?.focus({ preventScroll: true });
      return;
    }
    const keypad = document.getElementById("buttonContainer");
    if (!keypadAnchor) {
      keypadAnchor = document.createComment("On-screen keypad");
      keypad.before(keypadAnchor);
      document.getElementById("ryMiniKeypad").append(keypad);
      document.getElementById("ryMiniStatus").append(toast);
    }
    syncMiniKeypadToggle(keypad);
    const markup = actionsHtml(r);
    if (markup !== miniActionsMarkup) {
      document.getElementById("ryMiniActions").innerHTML = markup;
      miniActionsMarkup = markup;
    }
    const stageChanged = stage.dataset.stage !== r.mini.view.stage;
    dialog.setAttribute("aria-label", t(r.mini.view.name));
    window.RoyaleBoard.renderMinigame(stage, r, { onAction: miniAction, autoTimers: !r.retrieve && !g.canRedoMinigameAction() });
    if (!dialog.open) dialog.showModal();
    if (stageChanged && r.mini.view.stage !== "play") {
      stage.querySelector(".mg-btn.is-primary")?.focus({ preventScroll: true });
    }
    if (r.mini.view.stage === "done") note("");
  }

  /** Clear score effects when leaving a game or restoring its timeline. */
  function resetPointChanges() {
    cancelAnimationFrame(pointsFrame);
    pointsFrame = 0;
    pointChanges.clear();
    lastScores.clear();
  }

  /** Paint the active point changes on the mounted board, including after a redraw. */
  function paintPointChanges(now) {
    const board = document.getElementById("rbBoard");
    for (const [key, change] of pointChanges) {
      const score = board?.querySelector(`[data-ry-score="${key}"]`);
      if (!score) {
        pointChanges.delete(key);
        continue;
      }
      const [number, label] = score.children;
      const age = Math.max(0, now - change.started);
      if (age >= SCORE_HIGHLIGHT_MS) {
        number.textContent = change.to;
        label.textContent = "";
        delete score.dataset.change;
        pointChanges.delete(key);
        continue;
      }
      const delta = change.to - change.from;
      if (!score.dataset.change) {
        score.dataset.change = delta > 0 ? "gain" : "loss";
        label.textContent = delta > 0 ? `+${delta}` : `−${-delta}`;
      }
      const progress = Math.min(1, age / SCORE_COUNT_MS);
      const displayed = String(Math.round(change.from + delta * (1 - (1 - progress) ** 2)));
      if (number.textContent !== displayed) number.textContent = displayed;
    }
    pointsFrame = pointChanges.size ? requestAnimationFrame(paintPointChanges) : 0;
  }

  /** Compare authoritative score snapshots. Only a card effect starts a count and queued redraws preserve its progress. */
  function updatePointChanges(r, animate) {
    const scores = new Map([["pot", r.pot], ...r.players.map((p, index) => [index, p.banked])]);
    const now = performance.now();
    let started = false;
    for (const [key, to] of scores) {
      const from = lastScores.get(key);
      if (animate && from !== undefined && from !== to) {
        pointChanges.set(key, { from, to, started: now });
        started = true;
      } else if (pointChanges.get(key)?.to !== to) pointChanges.delete(key);
    }
    if (started) {
      // The score itself carries the feedback for point cards. Keep the existing Bank and Bust cues.
      const layer = document.getElementById("ryFx");
      if (layer?.classList.contains("is-on") && !layer.matches(".fx-bank, .fx-bust")) {
        clearTimeout(fxTimer);
        layer.className = "ry-fx";
        layer.textContent = "";
      }
    }
    lastScores = scores;
    cancelAnimationFrame(pointsFrame);
    paintPointChanges(now);
  }

  /** Draw the scorer and start point feedback when an action resolved a scoring card effect. */
  function render(g, animatePoints = false) {
    const el = mount();
    if (!el || !g.royale) return;
    const r = g.liveRoyale();
    const board = document.getElementById("rbBoard");
    const cardId = window.RoyaleBoard.render(board, r.mini ? { ...r, mini: null } : r, { scorer: true });
    document.getElementById("ryActions").innerHTML = r.mini ? "" : actionsHtml(r);
    document.body.dataset.ryPhase = r.retrieve ? "RETRIEVE" : r.phase;
    // a new card is turned over (not after an undo to a card that was shown already)
    const card = board.querySelector(".rb-card");
    if (card && lastGame === g.gameId && lastCard !== null && cardId > lastCard) card.classList.add("is-flip");
    if (lastGame !== g.gameId || r.mini) resetPointChanges();
    else if (cardId !== lastCard) pointChanges.clear(); // A pending score animation belongs to the previous card.
    if (!r.mini) updatePointChanges(r, animatePoints);
    lastCard = cardId;
    lastGame = g.gameId;
    updateKeypad(g, r);
    renderMinigameDialog(g, r);
  }

  // The game is gone (another game type): the next render starts without a flip
  function reset() {
    lastCard = null;
    lastGame = null;
    resetPointChanges();
  }

  /** Show brief event feedback. Turn outcomes and consumed protections always animate. */
  function effect(type, line) {
    const layer = document.getElementById("ryFx");
    const icon = window.RoyaleBoard.FX[type];
    if (!layer || !icon) return;
    if (!TURN_FEEDBACK.has(type) && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Consecutive events of the same type need to restart the animation.
    layer.classList.remove("is-on");
    void layer.offsetWidth;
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

  /** Reserve a separate row for transient messages. Result views show their own outcome and save status. */
  function note(text) {
    const toast = document.getElementById("ryToast");
    if (!toast) return;
    const r = game()?.royale;
    if (r?.over || r?.mini?.m.done) text = "";
    toast.textContent = String(text || "");
    toast.hidden = !text;
    clearTimeout(toastTimer);
    if (text) toastTimer = setTimeout(() => (toast.hidden = true), 3800);
  }

  window.RoyaleView = { render, reset, resetPointChanges, shake, effect, note };
})();
