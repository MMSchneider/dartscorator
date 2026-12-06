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

/** Send same-origin app requests and keep the compatibility routes usable during upgrades. */
(function () {
  "use strict";

  const root = new URL("../", document.currentScript?.src || location.href);
  const compatibility = new Map([
    ["version", "version.php"],
    ["host-info", "host_info.php"],
    ["desktop-autostart", "desktop_autostart.php"],
    ["display", "display.php"],
    ["display-slides", "display_slides.php"],
    ["update", "update.php"],
    ["live-state", "live_state.php"],
  ]);
  const legacyRoutes = new Set();
  const apiRoutes = new Set();

  function legacyUrl(resource) {
    const url = new URL("api/" + resource, root);
    return new URL("php/" + compatibility.get(resource.split("?", 1)[0]) + url.search, root);
  }

  async function request(resource, options) {
    const url = new URL("api/" + resource, root);
    const name = resource.split("?", 1)[0];
    const legacy = compatibility.get(name);
    if (!legacyRoutes.has(name)) {
      const response = await fetch(url, options);
      // Older Apache installs have these endpoints under /php. An API error or
      // a lost connection is never retried against the old URL.
      if (!legacy || response.status !== 404 || !response.headers.get("content-type")?.includes("text/html")) {
        apiRoutes.add(name);
        return response;
      }
      legacyRoutes.add(name);
      apiRoutes.delete(name);
    }
    return fetch(legacyUrl(resource), options);
  }

  /** Read an entire JSON response within a deadline in milliseconds. Failed responses keep their HTTP status. */
  async function readJson(send, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await send({ cache: "no-store", signal: controller.signal });
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  /** Fetch JSON from an app resource with the normal compatibility fallback. */
  function requestJson(resource, timeoutMs) {
    return readJson(options => request(resource, options), timeoutMs);
  }

  /** Read one batch from the phone keypad relay. A null cursor starts at the latest key. */
  async function pollKeys(after, channelQuery = "") {
    const position = after === null ? "" : `&after=${after}`;
    const url = new URL(`php/remote_keys.php?action=poll&wait=15${position}${channelQuery}`, root);
    const result = await readJson(options => fetch(url, options), 20000);
    if (result?.error || !Number.isSafeInteger(result?.last) || result.last < 0 || !Array.isArray(result.keys)) {
      throw new Error(result?.error || "Invalid phone keypad poll response");
    }
    return result;
  }

  /** Wait the retry interval, or wake early when the browser reports a connection. */
  function waitForReconnect(delayMs) {
    return new Promise(resolve => {
      const resume = () => {
        clearTimeout(timer);
        window.removeEventListener("online", resume);
        resolve();
      };
      const timer = setTimeout(resume, delayMs);
      window.addEventListener("online", resume);
    });
  }

  function beaconUrl(resource) {
    const name = resource.split("?", 1)[0];
    return apiRoutes.has(name) ? new URL("api/" + resource, root) : legacyUrl(resource);
  }

  window.DartScoratorApi = Object.freeze({ request, requestJson, readJson, pollKeys, waitForReconnect, beaconUrl });
})();
