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

/** Editable visit in throwing order. A camera correction updates only its own
 * slot. Keep removed IDs suppressed until the next visit, even on repeated polls. */
class RecognitionDraft {
  entries = [];
  seen = new Set();
  multiplier = 1;
  replacing = false;
  limit = 3;
  confirmed = false;
  ready = false;
  sealed = false;
  revision = "";

  /** Reconcile a complete physical snapshot without overwriting manual changes. */
  merge(draft) {
    this.ready = draft.ready;
    this.sealed = draft.sealed;
    this.revision = JSON.stringify(draft.slots.map(s => [s.dartId, s.revision]));
    const hits = new Map(draft.slots.map(s => [s.dartId, s]));
    this.entries = this.entries.filter(e => !e.dartId || hits.has(e.dartId));
    for (const entry of this.entries) if (entry.dartId) entry.segment = hits.get(entry.dartId).segment;
    for (const slot of draft.slots) {
      if (this.seen.has(slot.dartId)) continue;
      this.seen.add(slot.dartId);
      if (this.entries.length < this.limit) this.entries.push({ dartId: slot.dartId, segment: slot.segment });
    }
  }

  /** Q removes the last draft dart. R accepts the displayed darts, including
   * an incomplete visit. A zero always represents a miss, never a multiplier. */
  press(key) {
    if (!this.ready || this.confirmed) return;
    if (key === "Q") {
      if (this.entries.pop()) this.replacing = true;
      this.multiplier = 1;
    } else if (key === "R") {
      this.confirmed = this.entries.length > 0;
      this.multiplier = 1;
    } else if (key === "N" || key === "O") {
      const multiplier = key === "N" ? 2 : 3;
      this.multiplier = multiplier === this.multiplier ? 1 : multiplier;
    } else {
      const number = "M1234567890ABCDEFGHIJ".indexOf(key);
      const value = key === "K" ? 25 : number;
      if (value < 0 || this.entries.length >= this.limit || (value === 25 && this.multiplier === 3)) return;
      this.entries.push({ segment: { number: value, multiplier: value ? this.multiplier : 1 } });
      this.multiplier = 1;
      this.replacing = false;
    }
  }
}

/** Lease one physical board for the active scorer. Commit only on OK or takeout. */
(async () => {
  if (!window.DartScoratorConfig?.recognition || window.DartScoratorMatchMode?.active || window.DartScoratorMatch) return;
  const training = !!document.getElementById("tr-live");
  if (training && !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return;
  const parent = document.getElementById(training ? "tr-live" : "gameMenu");
  if (!parent || (!training && !window.DartScoratorChannel?.isMain)) return;
  // randomUUID is unavailable on plain HTTP LAN pages.
  const nonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
  const page = training ? "train-" + nonce() : liveEventSource;
  const t = (s) => window.DartScoratorLanguage?.text(s) ?? s;
  let active = false, generation = 0, sessionId = "", context = "", draft = null, applying = false;
  /** Only scoring commands use this route. No credentials or player data leave the page. */
  async function call(action, extra = {}) {
    const response = await fetch("/api/recognition/scorer", {
      method: "POST",
      headers: { "X-Recognition": "1", "content-type": "application/json" },
      body: JSON.stringify({ action, page, training, sessionId, context, ...extra }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  try {
    if (!(await call("available")).available) return;
  } catch { return; }
  const button = document.createElement("button");
  button.id = "automaticInput";
  button.type = "button";
  button.className = "btn btn-outline-primary";
  button.textContent = t("Automatic Scoring");
  const controls = document.createElement("div");
  controls.id = "visitControls";
  controls.hidden = true;
  if (training) parent.prepend(button, controls);
  else {
    document.getElementById("gameMenuToggle").before(button);
    parent.closest(".title-card").after(controls);
  }
  const hint = document.createElement("span");
  hint.setAttribute("role", "status");
  controls.append(hint);
  for (const [label, key] of [["Undo", "Q"], ["Miss", "M"], ["OK", "R"]]) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "btn btn-secondary";
    item.textContent = t(label);
    item.onclick = () => edit(key);
    controls.append(item);
  }
  /** Display only the pending visit. Committed scores stay in the normal scorecards. */
  function render() {
    if (!draft) return;
    const labels = draft.entries.map(({ segment: s }) => s.number ? ["", "S", "D", "T"][s.multiplier] + s.number : t("Miss"));
    button.textContent = t("Pause") + " · " + (labels.join(" ") || t(draft.ready ? "Ready" : "Clear board"));
    hint.textContent = draft.confirmed ? t("Confirming…") : !draft.ready ? t("Clear board")
      : draft.multiplier > 1 ? draft.multiplier + "×"
      : draft.replacing ? t("Enter correction or press OK")
      : draft.sealed ? t("Add misses or press OK")
      : t("Remove darts or press OK");
    for (const item of controls.querySelectorAll("button")) item.disabled = !draft.ready || draft.confirmed;
  }
  /** While the board is leased, keypad edits must never also reach the scorecard. */
  function edit(key) {
    if (!active || applying || !/^[0-9A-KM-OQR]$/.test(key)) return false;
    if (!draft || draft.confirmed) return true;
    if (key === "Q" && !draft.entries.length && !draft.replacing && draft.ready && !training) {
      // Once the board is clear, Undo belongs to game history. Fence the
      // previous camera visit before accepting the replacement.
      if (gameData.currentSnapshotIndex > 0) {
        const run = ++generation;
        const release = call("pause");
        sessionId = "";
        draft = null;
        controls.hidden = true;
        gameData.undo();
        button.textContent = t("Connecting...");
        release.then(result => {
          if (run === generation && result.paused && current()) listen(run, true);
          else if (run === generation) stop(true);
        }).catch(() => { if (run === generation) stop(true); });
      }
      return true;
    }
    draft.press(key);
    render();
    return true;
  }
  window.DartScoratorDraftKey = edit;
  // Intercept the score pad before its inline handlers and variant click listeners.
  document.getElementById("buttonContainer")?.addEventListener("click", event => {
    const node = event.target.closest("button");
    if (!node || !active) return;
    const action = node.dataset.act;
    const key = node.id === "doubleButton" ? "N" : node.id === "tripleButton" ? "O"
      : action === "undo" ? "Q" : action === "redo" ? "R"
      : node.dataset.n === "25" ? "K" : "M1234567890ABCDEFGHIJ"[Number(node.dataset.n)];
    if (key && edit(key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  /** The snapshot index fences manual edits including keypad undo and redo. */
  function current() {
    if (training) return window.recognitionTraining?.context();
    const g = gameData;
    if (
      !g ||
      !g.players?.length ||
      window.DartScoratorGameEnded ||
      g.gameFinished ||
      g.pendingWin ||
      g.currentMultiplier !== 1 ||
      window.boardMenuKey ||
      window.DartScoratorBullOff?.open(g) ||
      g.connect?.pending ||
      (g.isRoyale && (!Royale.actions(g.royale).canThrow || g.royale.retrieve))
    )
      return null;
    return [
      g.gameId,
      g.currentPlayerIndex,
      g.currentRound,
      g.currentLeg,
      g.currentSet,
      g.isRoyale ? Royale.actions(g.royale).thrower : null,
      g.currentSnapshotIndex,
      g.players[g.currentPlayerIndex]?.throws,
    ];
  }
  /** Release the lease and invalidate in-flight replies on pause or navigation. */
  function stop(review = false) {
    generation++;
    if (sessionId) call("pause").catch(() => {});
    active = false;
    sessionId = "";
    draft = null;
    controls.hidden = true;
    button.textContent = t(review ? "Review · Manual input" : "Automatic Scoring");
  }
  /** Stop at any game-owned decision or turn change, even after a first-dart finish. */
  function score(slots) {
    const first = current();
    for (const { segment } of slots) {
      const before = current();
      if (
        !before ||
        JSON.stringify(before.slice(0, training ? 3 : 6)) !== JSON.stringify(first.slice(0, training ? 3 : 6))
      )
        break;
      if (training) window.recognitionTraining.enter(segment);
      else {
        if (gameData.isRoyale && segment.number === 0) break;
        gameData.currentMultiplier = segment.multiplier;
        gameData.handleThrow(segment.number);
      }
      if (JSON.stringify(before) === JSON.stringify(current())) break;
    }
  }
  /** Scope every poll and commit to the same player and visit. A fresh lease
   * waits for an empty board before accepting the next player's darts. */
  async function listen(run, afterUndo = false) {
    try {
      const snapshot = JSON.stringify(current());
      if (!current()) throw Error();
      context = nonce();
      const status = await call("status");
      if (run !== generation) return;
      if (status.review && !confirm(t("Review the score and clear the board before reconnecting."))) throw Error();
      if (status.simulation && (!status.test || !confirm(t("Simulation · Use a disposable test game only")))) throw Error();
      const bound = await call("claim", { test: status.simulation, review: status.review });
      if (run !== generation) return;
      sessionId = bound.sessionId;
      draft = new RecognitionDraft();
      if (!training && isX01Game()) {
        const used = gameData.players[gameData.currentPlayerIndex]?.throws;
        if (used === 1 || used === 2) draft.limit -= used;
      }
      draft.replacing = afterUndo;
      controls.hidden = false;
      const check = () => {
        if (run !== generation || snapshot !== JSON.stringify(current()) || document.hidden) throw Error();
      };
      while (true) {
        check();
        const physical = await call("poll");
        check();
        if (!draft.confirmed) draft.merge(physical);
        render();
        const full = draft.entries.length === draft.limit && !draft.replacing && draft.multiplier === 1;
        if (draft.confirmed || (physical.sealed && full)) {
          const manual = draft.confirmed;
          draft.confirmed = true;
          render();
          await call(manual ? "confirm" : "consume", { visitId: physical.visitId, revision: draft.revision });
          check();
          sessionId = "";
          applying = true;
          try { score(draft.entries); } finally { applying = false; }
          await call("ack", { visitId: physical.visitId });
          if (generation !== run) return;
          if (!bound.simulation && current()) return listen(run);
          stop();
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    } catch {
      if (run === generation) stop(true);
    }
  }
  button.onclick = () => {
    if (active) return stop();
    active = true;
    button.textContent = t("Connecting...");
    listen(++generation);
  };
  addEventListener("pagehide", () => stop());
})();
