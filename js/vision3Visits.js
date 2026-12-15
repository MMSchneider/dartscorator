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

/** Send main-board X01 observations in score order. No image or model work runs in the scorer. */
(() => {
  let pending = Promise.resolve();
  let interval;

  /** Use stable scoring coordinates because saved snapshot indexes can be truncated on resume. */
  function identity(game) {
    return {
      game: String(game.gameId),
      turn: [game.currentSet, game.currentLeg, game.currentRound, game.currentPlayerIndex].join("-"),
      player: String(game.players[game.currentPlayerIndex]?.id ?? game.currentPlayerIndex),
    };
  }

  /** Serialize changes so an undo cannot overtake the original confirmation. */
  function send(event) {
    if (!window.DartScoratorChannel?.isMain || window.DartScoratorGameEnded ||
        (event.action !== "cancel" && window.DartScoratorVisionMode?.current().vision3 !== true)) return;
    const queued = performance.now();
    pending = pending.then(async () => {
      // Late frames must not be assigned to a different visit after a network stall.
      const delay = performance.now() - queued;
      if (delay > 1500 && event.action !== "cancel") return;
      const response = await fetch("/vision3/api/learning/visit", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(event), keepalive: true, signal: AbortSignal.timeout(2000),
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
    }).catch(error => console.warn("Vision 3 could not record a visit", error.message));
  }

  /** Start the existing service camera even when the tester page is closed. */
  function watch(game) {
    if (game.constructor !== GameData) return;
    clearInterval(interval);
    const heartbeat = () => {
      if (!game.gameFinished && game.gameId) send({ ...identity(game), action: "open" });
    };
    heartbeat();
    interval = setInterval(heartbeat, 10000);
    window.addEventListener("dartscorator-vision-mode", heartbeat);
  }

  /** Capture the accepted values before nextPlayer clears the visit. */
  function record(game, action, scoreMs = 0) {
    const event = { ...identity(game), action, scoreMs };
    if (action === "confirm") event.scores = game.throwListText.slice();
    send(event);
    return event;
  }

  /** Only a snapshot immediately following a completed visit has a receipt. */
  function restore(snapshot, undo) {
    const receipt = JSON.parse(snapshot).learningVisit;
    if (receipt) send({ ...receipt, action: undo ? "cancel" : "confirm" });
  }

  window.DartScoratorVisits = { watch, record, restore };
})();
