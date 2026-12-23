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
// Every save carries the version this device saw last. A stale version alone does not prove a scorer takeover.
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
  const WRITE_TIMEOUT_MS = 15000;

  const clientId = window.DartScoratorDevice?.id || (() => {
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
  // Retain this page's undo history separately from the five snapshots sent over the wire.
  let localCheckpoint = null;
  // Keep the entire attempted checkpoint until the server confirms it, even while newer throws are queued.
  let attempt = null;
  let timer = null;
  let sending = false;
  let blocked = false;
  let page;

  /** A scorer has a per-page identity even when several tabs share the same localStorage. */
  async function claimMain(source) {
    if (match) return;
    page = source;
    try {
      const { status, data } = await post({ action: "claim", client_id: clientId });
      if (status === 200 && data.claimed) localStorage.setItem("dartscorator.mainScorer", page);
    } catch { /* Local play remains available when the server is unreachable. */ }
  }

  /** Cancel delayed saves and page-exit writes from a displaced scoring tab. */
  function retire() {
    blocked = true;
    clearTimeout(timer);
    localCheckpoint = latest = attempt = null;
  }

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

  /** Send a claim-aware checkpoint write and bound the wait for its response body. */
  async function post(body, keepalive = false) {
    const claim = window.DartScoratorMatchMode?.data?.display_claim;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), WRITE_TIMEOUT_MS);
    try {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: GAME_KEY, display_claim: claim, page, ...body }),
        signal: controller.signal,
        keepalive,
      });
      return { status: response.status, data: await response.json() };
    } finally {
      clearTimeout(timeout);
    }
  }

  /** A delayed save can leave the browser behind the server version even with newer darts.
   * Only continue from an exact X01 undo position on the active branch of this game.
   * Never infer ancestry from scores alone, redo entries, or another game's snapshots.
   */
  function continuesCheckpoint(server, local) {
    const remote = server.state?.state;
    const state = local?.state;
    if (!page || match || !remote?.gameId || remote.gameId !== state?.gameId ||
        !/^\d+01$/.test(String(remote.gameType)) || remote.gameType !== state.gameType ||
        !Array.isArray(remote.snapshots) || !Array.isArray(state.snapshots) ||
        !Number.isInteger(state.currentSnapshotIndex) || state.currentSnapshotIndex < 0 ||
        state.currentSnapshotIndex >= state.snapshots.length) return false;
    const position = remote.snapshots[remote.currentSnapshotIndex];
    return typeof position === "string" && position.length > 0 &&
      state.snapshots.slice(0, state.currentSnapshotIndex + 1).includes(position);
  }

  /** Read the current version under this page's existing claim. Never reclaim a displaced scorer. */
  async function checkConflict() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch(ENDPOINT + "?key=main&page=" + encodeURIComponent(page),
        { cache: "no-store", signal: controller.signal });
      if (response.status === 409) return { status: "replaced" };
      if (!response.ok) throw new Error("Could not check the current score");
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Confirm the pending checkpoint before sending a newer score. Page-exit calls may use keepalive. */
  async function send(keepalive = false) {
    if (sending || !latest || blocked || window.DartScoratorMatchMode?.canSave?.() === false) return;
    sending = true;
    const pending = attempt ??= { snapshot: latest, base: version, force: forceNext, retry: false };
    let delay = PUSH_DELAY_MS;
    try {
      // Players and score history in the queued object still reference the live game.
      // Capture the JSON representation once, before the next dart can change those objects.
      pending.state ??= JSON.parse(JSON.stringify(pending.snapshot));
      const { status, data } = await post({
        action: "save",
        client_id: clientId,
        state: pending.state,
        base_version: pending.base,
        // A new game can replace a checkpoint once. After an uncertain reply, insist on the original base.
        force: pending.force && !pending.retry,
        retry: pending.retry,
      }, keepalive);
      if (attempt !== pending) return;
      if (status === 200 && Number.isSafeInteger(data.version) && data.version > 0) {
        attempt = null;
        setVersion(data.version);
        forceNext = false;
        if (latest === pending.snapshot) {
          localCheckpoint = latest = null;
          setUnsent(false);
        }
      } else if (status === 409) {
        if (page && !match && data.status === "conflict") {
          const server = await checkConflict();
          if (attempt !== pending) return;
          if (server.status === "replaced") data.status = "replaced";
          else if (server.exists === false) data.status = "gone";
          else if (Number.isSafeInteger(server.version) && server.version > 0 && server.version !== pending.base &&
                   continuesCheckpoint(server, localCheckpoint)) {
            // Send the newest queued darts with a compare-and-swap, never a forced write.
            setVersion(server.version);
            forceNext = false;
            attempt = null;
            delay = 0;
            return;
          }
        }
        // A divergent position stays local. Only a confirmed takeover retires the scorer.
        attempt = null;
        blocked = true;
        window.dispatchEvent(new CustomEvent("activegame-conflict", { detail: data }));
      } else {
        throw new Error(`No checkpoint acknowledgement (HTTP ${status})`);
      }
    } catch (error) {
      if (attempt === pending) {
        pending.retry = true;
        delay = RETRY_MS;
        console.warn("Could not save the game on the server yet:", error);
      }
    } finally {
      sending = false;
      if (latest && !blocked) schedule(delay);
    }
  }

  /** Coalesce score changes and keep at most one retry timer per page. */
  function schedule(delay = PUSH_DELAY_MS) {
    clearTimeout(timer);
    timer = setTimeout(send, delay);
  }

  /** Retain the newest local state while a previous write or ownership check is pending. */
  function push(saved) {
    setUnsent(true);
    if (blocked) return;
    localCheckpoint = saved;
    latest = trim(saved);
    schedule();
  }

  /** Clear local sync state and delete a known server checkpoint after the game is discarded. */
  function remove() {
    const protectRemote = blocked && !match;
    clearTimeout(timer);
    attempt = null;
    localCheckpoint = latest = null;
    blocked = false;
    forceNext = false;
    const hadVersion = version !== null;
    setVersion(null);
    setUnsent(false);
    // Only delete a known checkpoint. SQLite also checks match ownership with this device ID.
    // Tournament completion removes the checkpoint atomically with the result. A second
    // delete races that transaction and is rejected once the scoring claim has closed.
    if (hadVersion && !protectRemote && !(match && window.DartScoratorMatchMode?.finished)) post({ action: "delete", client_id: clientId }, true).catch(() => {});
  }

  /** Start a new game with permission to replace a checkpoint on its first save. */
  function beginNew() {
    clearTimeout(timer);
    attempt = null;
    localCheckpoint = latest = null;
    blocked = false;
    forceNext = true;
    setVersion(null);
  }

  /** Send a pending checkpoint on page exit. The server still checks the claim when a late keepalive arrives. */
  function flushNow() {
    if (!latest || blocked || sending || window.DartScoratorMatchMode?.canSave?.() === false) return;
    clearTimeout(timer);
    return send(true);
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
    if (!authoritative && localStorage.getItem(DIRTY_KEY)) {
      if (!blocked && !latest && !sending && continuesCheckpoint(server, window.DartScoratorActiveGame.read()))
        setVersion(server.version);
      return "kept";
    }

    // another device has a newer copy: it replaces the local one
    window.DartScoratorActiveGame.adopt(server.state);
    setVersion(server.version);
    blocked = false;
    return "adopted";
  }

  // True when the server no longer has the game this device knew: it was finished or deleted elsewhere
  async function ended() {
    if (version === null && !page) return false;
    try {
      const controller = new AbortController();
      const abort = setTimeout(() => controller.abort(), 4000);
      const response = await fetch(`${ENDPOINT}?key=${GAME_KEY}${page ? "&page=" + encodeURIComponent(page) : ""}`,
        { cache: "no-store", signal: controller.signal });
      if (response.status === 409 && page) {
        clearTimeout(abort);
        window.dispatchEvent(new CustomEvent("activegame-conflict", { detail: { status: "replaced" } }));
        return false;
      }
      const server = await response.json();
      clearTimeout(abort);
      return version !== null && server.exists === false;
    } catch (error) {
      return false;
    }
  }

  window.DartScoratorActiveGameSync = { push, remove, beginNew, flushNow, pull, ended, clientId, claimMain, retire };
  window.addEventListener("online", () => {
    // Let an active write finish first so reconnect cannot send two versions at once.
    if (latest && !sending && !blocked) schedule(0);
  });
})();
