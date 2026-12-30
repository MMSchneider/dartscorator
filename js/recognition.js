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

/** Lease a physical board for one scorer. Mutable drafts stay out of scoring until takeout. */
(async () => {
  if (
    !window.DartScoratorConfig?.recognition ||
    !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ||
    window.DartScoratorMatchMode?.active ||
    window.DartScoratorMatch
  )
    return;
  const training = !!document.getElementById("tr-live");
  const parent = document.getElementById(training ? "tr-live" : "gameMenu");
  if (!parent || (!training && !window.DartScoratorChannel?.isMain)) return;
  const url = "/api/recognition",
    headers = { "X-Recognition": "1" };
  try {
    const r = await fetch(url, { headers });
    if (!r.ok || !(await r.json()).available) return;
  } catch {
    return;
  }
  const page = training ? "train-" + crypto.randomUUID() : liveEventSource;
  const t = (s) => window.DartScoratorLanguage?.text(s) ?? s;
  const button = document.createElement("button");
  button.id = "automaticInput";
  button.className = "btn btn-outline-primary";
  button.textContent = t("Automatic Scoring");
  if (training) parent.prepend(button);
  else parent.before(button);
  const dialog = document.createElement("dialog");
  dialog.innerHTML =
    '<form method="dialog"><label></label><p><input required type="password" autocomplete="off" maxlength="64"></p><button value="ok"></button> <button formnovalidate value="cancel"></button></form>';
  document.body.append(dialog);
  dialog.querySelector("label").textContent = t("Host access code");
  const input = dialog.querySelector("input");
  input.id = "hostCode";
  dialog.querySelector("label").htmlFor = input.id;
  dialog.querySelector("button").textContent = t("Connect");
  dialog.querySelector("button:last-child").textContent = t("Cancel");
  let token = "",
    generation = 0,
    sessionId = "",
    context = "";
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
  /** Keep names and game data off the provider channel. */
  async function call(action, extra = {}) {
    const r = await fetch(url, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ action, page, training, sessionId, context, ...extra }),
      signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) throw Error();
    return r.json();
  }
  /** Retire pending asynchronous responses when the host pauses or the page closes. */
  function stop(review = false) {
    generation++;
    if (sessionId) call("pause").catch(() => {});
    token = sessionId = "";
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
  /** Consume once only after the user confirms an incomplete visit. */
  async function listen(run) {
    try {
      const snapshot = JSON.stringify(current());
      if (!current()) throw Error();
      context = crypto.randomUUID();
      const status = await call("status");
      if (run !== generation) return;
      if (status.review && !confirm(t("Review the score and clear the board before reconnecting."))) throw Error();
      if (status.simulation && (!status.test || !confirm(t("Simulation · Use a disposable test game only"))))
        throw Error();
      const bound = await call("claim", { test: status.simulation, review: status.review });
      if (run !== generation) return;
      sessionId = bound.sessionId;
      const check = () => {
        if (run !== generation || snapshot !== JSON.stringify(current()) || document.hidden) throw Error();
      };
      while (true) {
        check();
        const draft = await call("poll");
        check();
        const labels = draft.slots.map(({ segment: s }) => ["", "S", "D", "T"][s.multiplier] + s.number);
        button.textContent =
          (bound.simulation ? t("Simulation") + " · " : "") +
          t("Pause") +
          " · " +
          (labels.join(" ") || t(draft.ready ? "Ready" : "Clear board"));
        if (draft.sealed) {
          if (
            labels.length < 3 &&
            !confirm(t("Early removal. Accept only the displayed darts?") + " " + labels.join(" "))
          )
            throw Error();
          const { slots } = await call("consume", { visitId: draft.visitId });
          check();
          sessionId = "";
          score(slots);
          await call("ack", { visitId: draft.visitId });
          if (generation !== run) return;
          if (!bound.simulation && labels.length === 3 && current()) return listen(run);
          stop();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    } catch {
      if (run === generation) stop(true);
    }
  }
  button.onclick = () => {
    if (token) stop();
    else {
      dialog.returnValue = "";
      dialog.showModal();
    }
  };
  dialog.onclose = () => {
    if (dialog.returnValue === "ok") {
      token = input.value.trim();
      listen(++generation);
    }
    input.value = "";
  };
  addEventListener("pagehide", () => stop());
})();
