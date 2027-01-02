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

/** Track physical hits and keypad additions in throwing order. Keep the IDs of
 * undone hits so a later camera poll cannot reinsert them. */
class RecognitionDraft {
  entries = [];
  seen = new Set();
  multiplier = 1;
  replacing = false;
  limit = 3;
  closing = false;
  ready = false;
  revision = "";

  /** Reconcile a complete physical snapshot without overwriting manual changes. */
  merge(draft) {
    this.ready = draft.ready;
    this.revision = JSON.stringify(draft.slots.map(s => [s.dartId, s.revision]));
    const hits = new Map(draft.slots.map(s => [s.dartId, s]));
    this.entries = this.entries.filter(e => !e.dartId || hits.has(e.dartId));
    // Convert right/up outer-double radii to millimetres once at the scoring boundary.
    const measured = ({ segment, position: p }) => p && Math.hypot(p.x, p.y) <= 2
      ? { ...segment, xy: [p.x, p.y].map(v => Math.round(v * 17000) / 100) } : segment;
    for (const entry of this.entries) if (entry.dartId) entry.segment = measured(hits.get(entry.dartId));
    for (const slot of draft.slots) {
      if (this.seen.has(slot.dartId)) continue;
      this.seen.add(slot.dartId);
      if (this.entries.length < this.limit) this.entries.push({ dartId: slot.dartId, segment: measured(slot) });
    }
  }

  /** Undo the last hit or add one manual dart. A miss always counts as a single. */
  press(key) {
    if (!this.ready || this.closing) return;
    if (key === "Q") {
      if (this.entries.pop()) this.replacing = true;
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

/** Score every accepted hit immediately. Takeout closes the physical visit only. */
(async () => {
  if (!window.DartScoratorConfig?.recognition || window.DartScoratorMatchMode?.active || window.DartScoratorMatch) return;
  const training = !!document.getElementById("tr-live");
  const parent = document.getElementById(training ? "tr-live" : "gameMenu");
  if (!parent || (!training && !window.DartScoratorChannel?.isMain)) return;
  // randomUUID is unavailable on plain HTTP LAN pages.
  const nonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
  // Snapshot the game after our own synchronous edits so unrelated changes
  // (another tab, game controls or a restored checkpoint) still stop the lease.
  let expected = "", turn = "", posted = [];
  const page = training ? "train-" + nonce() : liveEventSource;
  const t = (s) => window.DartScoratorLanguage?.text(s) ?? s;
  let active = false, generation = 0, sessionId = "", context = "", draft = null, applying = false;
  /** Distinguish lost transport or an expired lease from a scoring failure. */
  class ConnectionLost extends Error {}
  /** Only discovery, status, claim and polling can recover automatically. Never
   * repeat a visit closure whose reply or acknowledgement may have been lost. */
  async function call(action, extra = {}) {
    const recoverable = ["available", "status", "claim", "poll"].includes(action);
    let response;
    try {
      response = await fetch("/api/recognition/scorer", {
        method: "POST",
        headers: { "X-Recognition": "1", "content-type": "application/json" },
        body: JSON.stringify({ action, page, training, sessionId, context, ...extra }),
        signal: AbortSignal.timeout(action === "resetBoard" ? 8000 : 3000),
      });
      if (response.ok) return await response.json();
    } catch (error) {
      if (recoverable && (error instanceof TypeError || ["AbortError", "TimeoutError"].includes(error.name)))
        throw new ConnectionLost();
      throw error;
    }
    if (recoverable && ([408, 409, 429].includes(response.status) || response.status >= 500))
      throw new ConnectionLost();
    throw Error();
  }
  /** Back off to one attempt every eight seconds during a prolonged outage. */
  const backoff = attempt => Math.min(8000, 500 * 2 ** Math.min(attempt, 4));
  for (let attempt = 0; ; attempt++) {
    try {
      if (!(await call("available")).available) return;
      break;
    } catch (error) {
      if (!(error instanceof ConnectionLost)) return;
      await new Promise(resolve => setTimeout(resolve, backoff(attempt)));
    }
  }
  const button = document.createElement("button");
  button.id = "automaticInput";
  button.type = "button";
  button.className = "btn btn-outline-primary";
  button.textContent = t("Automatic Scoring");
  const controls = document.createElement("div");
  controls.id = "visitControls";
  controls.hidden = true;
  // Preferences belong to this scoring browser. Practice and ordinary games
  // are independent, and a stored preference never opts into simulation.
  const preference = "dartscorator.automatic." + (training ? "training" : "game");
  let preferred = false, suspended = false, checkScore = false;
  try { preferred = localStorage.getItem(preference) === "1"; } catch { /* session only */ }
  const setup = training ? document.createElement("button") : null;
  /** Persist an explicit choice, keeping this page usable with storage blocked. */
  function remember(enabled) {
    preferred = enabled;
    try { localStorage.setItem(preference, enabled ? "1" : "0"); } catch { /* session only */ }
    if (setup) {
      setup.textContent = t(enabled ? "Automatic Scoring · On" : "Automatic Scoring");
      setup.setAttribute("aria-pressed", String(enabled));
      setup.classList.toggle("btn-success", enabled);
    }
  }
  if (training) {
    setup.id = "trainingAutomatic";
    setup.type = "button";
    setup.className = "btn btn-outline-success";
    setup.onclick = () => {
      suspended = false;
      remember(!preferred);
    };
    document.querySelector("#tr-home .tr-toolbar").append(setup);
    remember(preferred);
    parent.prepend(button, controls);
    window.addEventListener("training-pause", () => { if (active) stop(); });
  } else {
    document.getElementById("gameMenuToggle").before(button);
    parent.closest(".title-card").after(controls);
  }
  // Keep the command accessible even when a stale board prevents the first claim.
  const resetButton = document.createElement("button");
  resetButton.id = "resetBoard";
  resetButton.type = "button";
  resetButton.hidden = true;
  resetButton.className = "btn btn-warning";
  resetButton.textContent = t("Reset Autodarts");
  resetButton.title = t("Remove darts first. Hold Double + Triple for 2 seconds to reset. Scores are kept.");
  controls.append(resetButton);
  let resetVisit = "", resetting = false;
  /** Only a live provider with local reset support offers the current visit ID. */
  function showReset(visit = "") {
    resetVisit = visit;
    resetButton.hidden = !visit;
    // Keep recovery reachable before claim without crowding the compact title bar.
    if (!draft) {
      controls.hidden = !visit;
      hint.textContent = t("Clear board");
      for (const item of controls.querySelectorAll("button")) if (item !== resetButton) item.hidden = true;
    }
  }
  /** Stop applying old polls immediately. Retain the displayed score and start a
   * fresh visit only after Desktop reports an empty board. Never retry a reset. */
  async function resetBoard() {
    if (!active || resetting || !resetVisit || document.hidden || !current() || draft?.closing) return;
    const run = ++generation;
    const visitId = resetVisit;
    const snapshot = JSON.stringify(current());
    resetting = true;
    showReset();
    controls.hidden = true;
    button.textContent = t("Resetting board…");
    try {
      await call("resetBoard", { visitId });
      if (run !== generation) return;
      sessionId = "";
      draft = null;
      resetting = false;
      if (snapshot !== JSON.stringify(current()) || document.hidden) return stop(true);
      button.textContent = t("Waiting for board · Cancel");
      listen(run);
    } catch {
      if (run !== generation) return;
      suspended = true;
      stop(true);
      button.textContent = t("Reset failed · Check board");
    }
  }
  resetButton.onclick = resetBoard;
  window.DartScoratorResetBoard = resetBoard;
  window.DartMultiplierHold?.(() => active && resetVisit, button => button.click(), resetBoard);
  const hint = document.createElement("span");
  hint.setAttribute("role", "status");
  controls.append(hint);
  for (const [label, key] of [["Undo", "Q"], ["Miss", "M"]]) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "btn btn-secondary";
    item.textContent = t(label);
    item.onclick = () => edit(key);
    controls.append(item);
  }
  /** Keep the live hit list visible until removal, without prompting for acceptance. */
  function render() {
    if (!draft) return;
    const labels = posted.map(s => s.number ? ["", "S", "D", "T"][s.multiplier] + s.number : t("Miss"));
    button.textContent = t("Pause") + " · " + (labels.join(" ") || t(draft.ready ? "Ready" : "Clear board"));
    hint.textContent = !draft.ready || draft.closing || turnKey() !== turn ? t("Clear board")
      : draft.multiplier > 1 ? draft.multiplier + "×"
      : draft.replacing ? t("Enter correction")
      : checkScore && !posted.length ? t("Reconnected · Check score") : t("Ready");
    for (const item of controls.querySelectorAll("button")) {
      if (item === resetButton) continue;
      item.hidden = false;
      item.disabled = !draft.ready || draft.closing;
    }
  }
  /** Intercept the hardware, phone and screen paths before their normal score handlers. */
  function edit(key) {
    if (!active || applying || (!training && gameData?.pendingWin) || !/^[0-9A-KM-OQR]$/.test(key)) return false;
    if (resetting || !draft || draft.closing || !draft.ready || key === "R") return true;
    if (expected !== JSON.stringify(current()) || document.hidden) {
      stop(true);
      return false;
    }
    try {
      if (key === "Q" && !posted.length && !training && !draft.seen.size) {
        // After removal the last dart lives in game history, not in this lease.
        if (gameData.currentSnapshotIndex > 0) {
          undoLast();
          beginVisit();
          draft.replacing = true;
        }
      } else {
        if (turnKey() !== turn && key !== "Q") return true;
        draft.press(key);
        synchronize();
      }
      render();
    } catch { stop(true); }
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
  /** Detach the old visit before retrying. Late responses cannot change the
   * current score and the new lease must establish its own empty baseline. */
  function releaseVisit() {
    if (sessionId) call("pause").catch(() => {});
    showReset();
    resetting = false;
    sessionId = "";
    draft = null;
    controls.hidden = true;
  }
  /** Invalidate pending polls and watchdog timers on pause or navigation. */
  function stop(review = false) {
    generation++;
    active = false;
    releaseVisit();
    button.textContent = t(review ? "Review · Manual input" : "Automatic Scoring");
  }
  /** A change of player, round, leg or training block ends this turn, even on a bust. */
  function turnKey() {
    return JSON.stringify(current()?.slice(0, training ? 3 : 6));
  }
  /** Bind the physical visit to the remaining darts, including after an early removal. */
  function beginVisit() {
    if (!current()) throw Error();
    expected = JSON.stringify(current());
    turn = turnKey();
    posted = [];
    draft.limit = 3;
    if (!training && isX01Game()) {
      const used = gameData.players[gameData.currentPlayerIndex]?.throws;
      if (used === 1 || used === 2) draft.limit -= used;
    }
  }
  /** Use the game's ordinary undo path so a correction restores all counters and logs. */
  function undoLast() {
    const before = JSON.stringify(current());
    applying = true;
    try {
      if (training) window.recognitionTraining.undo();
      else {
        clearGameAudio();
        gameData.undo();
      }
    } finally { applying = false; }
    expected = JSON.stringify(current());
    if (!current() || expected === before) throw Error();
  }
  /** Repeated snapshots do nothing. Rewind only the changed suffix for a camera
   * revision or withdrawal, then score it in order through the game's own API. */
  function synchronize() {
    let common = 0;
    while (common < posted.length) {
      const segment = draft.entries[common]?.segment;
      if (!segment || segment.number !== posted[common].number || segment.multiplier !== posted[common].multiplier ||
          String(segment.xy) !== String(posted[common].xy)) break;
      common++;
    }
    while (posted.length > common) {
      undoLast();
      posted.pop();
    }
    while (posted.length < draft.entries.length && current() && turnKey() === turn) {
      const entry = draft.entries[posted.length];
      const { segment } = entry;
      const before = expected;
      applying = true;
      try {
        if (training) window.recognitionTraining.enter(segment);
        else {
          if (gameData.isRoyale && segment.number === 0) throw Error();
          // A camera revision can replay the suffix. Only the first observation
          // of a physical hit has an impact, never a miss or keypad correction.
          if (entry.dartId && !entry.scored && segment.number) window.playBoardCue?.("x01_dart_impact");
          entry.scored = true;
          gameData.currentMultiplier = segment.multiplier;
          // A temporary, non-enumerable value stays out of undo snapshots and checkpoints.
          Object.defineProperty(gameData, "measuredXY", { value: segment.xy, configurable: true });
          try { gameData.handleThrow(segment.number); }
          finally { delete gameData.measuredXY; }
        }
      } finally { applying = false; }
      expected = JSON.stringify(current());
      if (expected === before) throw Error();
      posted.push(segment);
    }
    // A bust or a finish must not leak the rest of the physical hits to the next player.
    draft.entries.length = posted.length;
  }
  /** Wait for an explicit empty baseline while the service and board start in
   * either order. The same button cancels waiting. Never take over another tab. */
  async function waitForBoard(run, snapshot, recovering) {
    while (run === generation) {
      const status = await call("status");
      if (run !== generation || document.hidden || snapshot !== JSON.stringify(current()) || !status.enabled) throw Error();
      showReset(status.board === "empty" ? "" : status.resetVisit);
      if (status.online && (status.simulation || (!status.board && !status.review) || status.board === "empty")) return status;
      button.textContent = t(status.board === "occupied" ? "Clear board · Cancel"
        : status.board === "busy" ? "Board in use · Cancel" : recovering ? "Reconnecting · Cancel" : "Waiting for board · Cancel");
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw Error();
  }
  /** Close the server lease without replaying its slots. No hit depends on an
   * OK key or removal. After an interrupted reply the displayed score survives. */
  async function listen(run, continuing = false, automatic = false, attempts = 0) {
    const snapshot = JSON.stringify(current());
    let simulated = false;
    try {
      if (!current()) throw Error();
      context = nonce();
      // After takeout we already saw clearance. Reclaim immediately so the
      // provider can establish the next baseline before the following throw.
      const status = continuing ? await call("status") : await waitForBoard(run, snapshot, attempts > 0);
      if (run !== generation) return;
      simulated = status.simulation;
      if ((automatic || attempts) && simulated) {
        suspended = true;
        return stop();
      }
      // Live recovery never guesses missing throws or replays the old visit.
      // Show a nonblocking reminder only after an explicit empty baseline.
      if (status.review && !simulated && status.board !== "empty") return listen(run, false, automatic, attempts + 1);
      checkScore = !!status.review;
      if (status.simulation && (!status.test || !confirm(t("Simulation · Use a disposable test game only")))) throw Error();
      showReset();
      const bound = await call("claim", { test: status.simulation, review: status.review });
      if (run !== generation) return;
      sessionId = bound.sessionId;
      if (!bound.simulation && !continuing && !automatic) remember(true);
      if (snapshot !== JSON.stringify(current())) throw Error();
      draft = new RecognitionDraft();
      beginVisit();
      render();
      controls.hidden = false;
      const check = () => {
        if (run !== generation || expected !== JSON.stringify(current()) || document.hidden) throw Error();
      };
      while (true) {
        check();
        const physical = await call("poll");
        check();
        if (physical.ready) attempts = 0;
        showReset(physical.resetVisit);
        draft.merge(physical);
        synchronize();
        render();
        // A keypad-only turn has no physical takeout. An ending decision
        // belongs to the game, which must receive OK and Undo immediately.
        const decision = !current();
        if (physical.sealed || decision || (physical.ready && !physical.slots.length && turnKey() !== turn)) {
          showReset();
          draft.closing = true;
          if (decision) {
            controls.hidden = true;
          }
          await call(physical.sealed ? "consume" : "confirm", { visitId: physical.visitId, revision: draft.revision });
          if (generation !== run) return;
          sessionId = "";
          await call("ack", { visitId: physical.visitId });
          if (generation !== run) return;
          // Turn advance alone is too early. Require confirmed removal and
          // successful acknowledgement before signalling the next player.
          if (physical.sealed && !training && !decision && turnKey() !== turn && draft.seen.size)
            window.playBoardCue?.("x01_board_clear");
          if (!decision && !bound.simulation && current()) return listen(run, true);
          stop();
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 120));
      }
    } catch (error) {
      if (run !== generation) return;
      const before = draft ? expected : snapshot;
      // The server invalidates a lease when provider heartbeats stop. Reconnect
      // only to the same unchanged game. Keep already posted darts intact.
      if (error instanceof ConnectionLost && !simulated && !document.hidden &&
          current() && JSON.stringify(current()) === before) {
        releaseVisit();
        button.textContent = t("Reconnecting · Cancel");
        setTimeout(() => {
          if (run !== generation) return;
          if (document.hidden || JSON.stringify(current()) !== before) {
            suspended = true;
            return stop(true);
          }
          listen(run, false, automatic, attempts + 1);
        }, backoff(attempts));
        return;
      }
      suspended = true;
      stop(true);
    }
  }
  /** A terminal result releases the previous lease. Re-arm only once play
   * resumes, leaving winner dialogs and unrelated training screens alone. */
  function start(automatic) {
    suspended = false;
    active = true;
    button.textContent = t("Connecting...");
    listen(++generation, false, automatic);
  }
  button.onclick = () => {
    if (active) {
      remember(false);
      return stop();
    }
    start(false);
  };
  setInterval(() => {
    if (preferred && !active && !suspended && !document.hidden && current()) start(true);
  }, 350);
  addEventListener("pagehide", () => stop());
})();
