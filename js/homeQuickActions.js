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

// Start-page shortcuts for the phone keypad and the USB Dartkeypad. Primary
// actions are numbered in their visual order, so the number shown on a button
// is the number that activates it on either keypad.
(function () {
  "use strict";

  const root = document.getElementById("settings-output");
  if (!root) return;

  let actions = new Map();
  let remoteLast = null;
  let navigating = false;
  let socket = null;
  let training = false;
  let socketUrlIndex = 0;
  let reconnectTimer = null;
  let observer = null;

  const cleanKey = (value) =>
    String(value == null ? "" : value)
      .trim()
      .replace(/[\x00-\x1F\x7F-\x9F]/g, "");

  function isVisible(element) {
    return !element.closest(".d-none") && !element.hidden && element.getClientRects().length > 0;
  }

  function refresh() {
    if (observer) observer.disconnect();
    root.querySelectorAll(".home-quick-key").forEach((badge) => badge.remove());
    root.querySelectorAll("[data-home-quick-action]").forEach((element) => {
      delete element.dataset.homeQuickKey;
      element.removeAttribute("aria-keyshortcuts");
    });
    actions = new Map();
    const candidates = [...root.querySelectorAll("[data-home-quick-action]")].filter(
      (element) => isVisible(element) && !element.disabled && element.getAttribute("aria-disabled") !== "true"
    );
    candidates.slice(0, 9).forEach((element, index) => {
      const key = String(index + 1);
      const badge = document.createElement("span");
      badge.className = "home-quick-key";
      badge.textContent = key;
      badge.title = `Press ${key} on the phone or USB keypad`;
      badge.setAttribute("aria-hidden", "true");
      element.prepend(badge);
      element.dataset.homeQuickKey = key;
      element.setAttribute("aria-keyshortcuts", key);
      actions.set(key, element);
    });
    if (observer) {
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "hidden", "disabled", "aria-disabled"],
      });
    }
  }

  /** Return true only for navigation. Practice must consume every key in a phone poll batch. */
  function handleKey(value) {
    const key = cleanKey(value);
    if (navigating || document.visibilityState !== "visible" || document.querySelector(".modal.show") || document.querySelector("dialog[open]")) return false;
    if (window.DartTraining?.active()) {
      window.DartTraining.key(key);
      return false;
    }
    const action = actions.get(key);
    if (!action || !isVisible(action)) return false;
    navigating = true;
    action.click();
    return true;
  }

  /** Resume shortcut delivery from the last received key until a shortcut navigates away. */
  async function listenToPhoneKeypad() {
    while (!navigating) {
      try {
        const result = await window.DartScoratorApi.pollKeys(remoteLast);
        remoteLast = result.last;
        result.keys.some((entry) => handleKey(entry.key));
      } catch (error) {
        await window.DartScoratorApi.waitForReconnect(2000);
      }
    }
  }

  /** Resolve the configured local bridge and optional fallback, in priority order. */
  function keypadUrls() {
    const host = window.location.hostname || "dartscorator.local";
    const port = window.DartScoratorConfig?.keyserverPort || 8080;
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    const proxy = window.DartScoratorConfig?.keyserverProxyPath;
    if (proxy) return [`${scheme}://${window.location.host}${proxy}`];
    return [...new Set([`${scheme}://${host}:${port}`, `${scheme}://localhost:${port}`])];
  }

  /** Use the lightweight USB shortcut subscription outside training only. */
  function connectHardwareKeypad() {
    if (training) return;
    const urls = keypadUrls();
    const url = urls[socketUrlIndex % urls.length];
    try {
      socket = new WebSocket(url);
    } catch (error) {
      scheduleReconnect();
      return;
    }
    const peer = socket;
    socket.addEventListener("message", (event) => {
      if (socket !== peer || training) return;
      try {
        const data = JSON.parse(event.data);
        handleKey(data && data.data);
      } catch (error) {
        console.error("Invalid message from keypad server:", error);
      }
    });
    const retry = () => { if (socket === peer) scheduleReconnect(); };
    socket.addEventListener("close", retry);
    socket.addEventListener("error", retry);
  }

  /** Back off before trying the next USB address. */
  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      socketUrlIndex++;
      connectHardwareKeypad();
    }, 1500);
  }

  /** Invalidate the old socket before closing it. Otherwise a late close can
   * reconnect the shortcut listener and duplicate a selected USB throw. */
  function releaseHardware() {
    clearTimeout(reconnectTimer);
    const previous = socket;
    socket = null;
    previous?.close();
    if (training) window.DartScoratorTrainingKeypads.stop();
    training = false;
  }

  /** Both training variants share the game picker. Keep one phone poller throughout. */
  function syncHardware() {
    const selected = !!(window.DartTraining?.active() && window.DartScoratorTrainingKeypads);
    if (selected === training && (training || socket)) return;
    releaseHardware();
    training = selected;
    if (training) window.DartScoratorTrainingKeypads.start(keypadUrls(), handleKey);
    else connectHardwareKeypad();
  }

  // Running tournaments and an active game arrive asynchronously. Watching
  // child changes keeps the numbers correct without coupling this file to
  // either renderer.
  observer = new MutationObserver(refresh);
  refresh();
  listenToPhoneKeypad();
  syncHardware();
  document.getElementById("game-tabs")?.addEventListener("shown.bs.tab", syncHardware);
  window.addEventListener?.("pagehide", releaseHardware);
  window.addEventListener?.("pageshow", syncHardware);

  window.DartScoratorHomeQuickActions = { refresh, handleKey };
})();
