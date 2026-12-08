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

// Hands a finished game to the server (php/finishGame.php) and makes sure it arrives: the game is kept in the browser
// until the server has confirmed it, and sent again after a lost connection, a crashed page or a power loss.
// The server records a game id only once, so repeating is always safe.
//
// A game of a tournament match is sent to php/tournament.php instead: its entry has "endpoint" and "extra" (action, ids of the match).
(function () {
  "use strict";

  const STORAGE_KEY = "dartscorator.pendingFinish.v1";
  const RETRY_MS = 30000;
  let flushing = null;
  let timer = null;

  function readQueue() {
    try {
      const queue = JSON.parse(localStorage.getItem(STORAGE_KEY));
      return Array.isArray(queue) ? queue : [];
    } catch (error) {
      return [];
    }
  }

  function writeQueue(queue) {
    try {
      if (queue.length === 0) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
    } catch (error) {
      console.warn("Could not store the pending game:", error);
    }
  }

  // "saved": on the server; "rejected": the server will never accept it; "retry": try again later
  async function post(payload) {
    try {
      const { endpoint, extra, ...body } = payload;
      const response = await fetch(endpoint || "./php/finishGame.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...extra, ...body }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.success) return "saved";
      if (response.status >= 400 && response.status < 500) {
        console.error("The server rejected the game:", result.error);
        return "rejected";
      }
    } catch (error) {
      console.warn("Game could not be sent yet:", error);
    }
    return "retry";
  }

  function schedule() {
    clearTimeout(timer);
    if (readQueue().length > 0) timer = setTimeout(flush, RETRY_MS);
  }

  /** Identify the page's submission so an older tournament reply cannot clear the new page's result. */
  function sameSubmission(left, right) {
    return left.gameInfo.gameId === right.gameInfo.gameId &&
      (left.extra?.display_claim ?? null) === (right.extra?.display_claim ?? null);
  }

  // Sends everything that is waiting, oldest first; returns the game ids that are saved now
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      const saved = [];
      for (const entry of readQueue()) {
        const outcome = await post(entry);
        if (outcome === "retry") break;
        writeQueue(readQueue().filter(item => !sameSubmission(item, entry)));
        if (outcome === "saved") saved.push(entry.gameInfo.gameId);
      }
      flushing = null;
      schedule();
      return saved;
    })();
    return flushing;
  }

  /** Queue this page's result and return whether the server has recorded the game. */
  async function send(payload) {
    const queue = readQueue().filter(item => !sameSubmission(item, payload));
    queue.push(payload);
    writeQueue(queue);
    const id = payload.gameInfo.gameId;
    let saved = await flush();
    // a send that was already running may have started before this game was queued
    if (!saved.includes(id) && readQueue().some(item => sameSubmission(item, payload))) {
      saved = saved.concat(await flush());
    }
    return saved.includes(id);
  }

  window.DartScoratorFinish = { send, flush, hasPending: () => readQueue().length > 0 };
  window.addEventListener("online", flush);
  if (readQueue().length > 0) flush();
})();
