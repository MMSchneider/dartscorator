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

// Keeps a copy of the running game on the server (php/active_game.php), so it can be resumed on another device and survives a
// browser that lost its storage. The browser's own copy (js/activeGame.js) stays the primary one and works without network.
//
//   push(saved)   called by activeGame.save() after every change; sent to the server shortly after (debounced)
//   remove()      called by activeGame.clear() when the game ended or was discarded
//   pull()        fetch the server copy and take it over when another device has a newer one
//   beginNew()    a new game is started on purpose: it may overwrite a game that is saved on the server
//
// Every save carries the version this device saw last; the server refuses an older one (a second device is playing).
(function () {
  "use strict";

  const ENDPOINT = "./php/active_game.php";
  // the game of a tournament match is saved under the key of the match (js/channel.js), next to the main game
  const match = window.DartScoratorMatch;
  const GAME_KEY = match ? match.key : "main";
  const SUFFIX = match ? `.${match.key}` : "";
  const CLIENT_KEY = "dartscorator.clientId";
  const VERSION_KEY = "dartscorator.activeGame.serverVersion" + SUFFIX;
  const DIRTY_KEY = "dartscorator.activeGame.unsent" + SUFFIX;
  const SERVER_SNAPSHOTS = 5; // undo steps kept on the server (the browser keeps more)
  const PUSH_DELAY_MS = 1000;
  const RETRY_MS = 10000;

  const clientId = (() => {
    let id = localStorage.getItem(CLIENT_KEY);
    if (!id) {
      id = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).slice(0, 40);
      localStorage.setItem(CLIENT_KEY, id);
    }
    return id;
  })();

  let version = Number(localStorage.getItem(VERSION_KEY)) || null;
  let forceNext = false;
  let latest = null;
  let timer = null;
  let sending = false;
  let blocked = false;

  const setVersion = (value) => {
    version = value;
    if (value === null) localStorage.removeItem(VERSION_KEY);
    else localStorage.setItem(VERSION_KEY, String(value));
  };
  const setUnsent = (value) => {
    if (value) localStorage.setItem(DIRTY_KEY, "1");
    else localStorage.removeItem(DIRTY_KEY);
  };

  function trim(saved) {
    const snapshots = (saved.state.snapshots || []).slice(-SERVER_SNAPSHOTS);
    return { ...saved, state: { ...saved.state, snapshots, currentSnapshotIndex: snapshots.length - 1 } };
  }

  /** Save or delete a checkpoint, using the tournament claim held by this scoring page. */
  async function post(body, keepalive = false) {
    const claim = window.DartScoratorMatchMode?.data?.display_claim;
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: GAME_KEY, display_claim: claim, ...body }),
      keepalive,
    });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  }

  /** Publish the latest queued checkpoint and stop retrying if the page loses its claim. */
  async function send() {
    if (sending || !latest || blocked || window.DartScoratorMatchMode?.canSave?.() === false) return;
    sending = true;
    const payload = latest;
    try {
      const { status, data } = await post({
        action: "save",
        client_id: clientId,
        state: payload,
        base_version: version,
        force: forceNext,
      });
      if (status === 200) {
        setVersion(data.version);
        forceNext = false;
        if (latest === payload) {
          latest = null;
          setUnsent(false);
        }
      } else if (status === 409) {
        // another device saved this game meanwhile, or it ended there: stop overwriting it
        blocked = true;
        window.dispatchEvent(new CustomEvent("activegame-conflict", { detail: data }));
      } else {
        throw new Error(`Server answered ${status}`);
      }
    } catch (error) {
      console.warn("Could not save the game on the server yet:", error);
      timer = setTimeout(send, RETRY_MS);
      sending = false;
      return;
    }
    sending = false;
    if (latest) schedule(); // changed while sending
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(send, PUSH_DELAY_MS);
  }

  function push(saved) {
    setUnsent(true);
    if (blocked) return;
    latest = trim(saved);
    schedule();
  }

  function remove() {
    clearTimeout(timer);
    latest = null;
    blocked = false;
    forceNext = false;
    const hadVersion = version !== null;
    setVersion(null);
    setUnsent(false);
    // Only delete a known checkpoint. SQLite also checks match ownership with this device ID.
    if (hadVersion) post({ action: "delete", client_id: clientId }, true).catch(() => {});
  }

  function beginNew() {
    clearTimeout(timer);
    latest = null;
    blocked = false;
    forceNext = true;
    setVersion(null);
  }

  /** Send a pending checkpoint on page exit. The server still checks the claim when a late keepalive arrives. */
  function flushNow() {
    if (!latest || blocked || sending || window.DartScoratorMatchMode?.canSave?.() === false) return;
    clearTimeout(timer);
    return post(
      { action: "save", client_id: clientId, state: latest, base_version: version, force: forceNext },
      true
    ).catch(() => {});
  }

  // Take over the game of another device. Returns "none" | "own" | "same" | "adopted" | "kept" (local changes not sent yet)
  // authoritative: a copy of another device always wins (a match that was taken over), even when this device has unsent changes
  async function pull(authoritative = false) {
    let server;
    try {
      const controller = new AbortController();
      const abort = setTimeout(() => controller.abort(), 4000);
      server = await (await fetch(`${ENDPOINT}?key=${GAME_KEY}`, { cache: "no-store", signal: controller.signal })).json();
      clearTimeout(abort);
    } catch (error) {
      return "none";
    }
    if (!server.exists) {
      // the game this device knew was finished or discarded elsewhere: drop the local copy, nothing to tell the server
      if (version !== null && !localStorage.getItem(DIRTY_KEY)) {
        setVersion(null);
        blocked = false;
        window.DartScoratorActiveGame.dropLocal();
        return "ended";
      }
      return "none";
    }
    if (server.client_id === clientId) {
      // our own last save (possibly sent while the page closed): continue from its version
      if (!blocked && !latest && !sending) setVersion(server.version);
      return "own";
    }
    if (server.version === version) return "same";
    if (!authoritative && localStorage.getItem(DIRTY_KEY)) return "kept";

    // another device has a newer copy: it replaces the local one
    window.DartScoratorActiveGame.adopt(server.state);
    setVersion(server.version);
    blocked = false;
    return "adopted";
  }

  // True when the server no longer has the game this device knew: it was finished or deleted elsewhere
  async function ended() {
    if (version === null) return false;
    try {
      const controller = new AbortController();
      const abort = setTimeout(() => controller.abort(), 4000);
      const server = await (await fetch(`${ENDPOINT}?key=${GAME_KEY}`, { cache: "no-store", signal: controller.signal })).json();
      clearTimeout(abort);
      return server.exists === false;
    } catch (error) {
      return false;
    }
  }

  window.DartScoratorActiveGameSync = { push, remove, beginNew, flushNow, pull, ended, clientId };
})();
