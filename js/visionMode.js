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

/** Coordinate the three camera services. A null state means the service is unreachable. */
(() => {
  "use strict";
  const config = window.DartScoratorConfig || {};
  const REFRESH_MS = 30000;

  const vision1 = new URL(config.visionProxyPath || "/api/", location.href);
  if (!config.visionProxyPath) vision1.port = config.visionPort || 8001;
  const endpoints = {
    vision1: new URL("vision", vision1).href,
    vision3: new URL("vision3/api/vision", location.href).href,
    vision2: new URL("vision2/api/vision", location.href).href,
  };
  const NAMES = { vision1: "Vision 1", vision2: "Vision 2", vision3: "Vision 3" };

  const versions = Object.keys(NAMES);
  let known = { vision1: null, vision2: null, vision3: null };

  function publish(next) {
    const changed = versions.some(key => next[key] !== known[key]);
    known = next;
    if (changed) window.dispatchEvent(new CustomEvent("dartscorator-vision-mode", { detail: { ...known } }));
    return { ...known };
  }

  /** The switch of one service: true / false, or null when the service is not installed or not running. */
  async function read(which) {
    try {
      const response = await fetch(endpoints[which], { cache: "no-store", signal: AbortSignal.timeout(4000) });
      if (!response.ok) return null;
      const body = await response.json();
      return typeof body.enabled === "boolean" ? body.enabled : null;
    } catch (_) {
      return null;
    }
  }

  async function refresh() {
    const states = await Promise.all(versions.map(read));
    return publish(Object.fromEntries(versions.map((key, index) => [key, states[index]])));
  }

  async function write(which, on) {
    let response;
    try {
      response = await fetch(endpoints[which], {
        method: "PUT", cache: "no-store", signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: on }),
      });
    } catch (error) {
      throw new Error(error.name === "TimeoutError"
        ? `${NAMES[which]} is taking too long. Check the camera connection and try again.`
        : `${NAMES[which]} is not running on this installation.`);
    }
    if (!response.ok) {
      let detail = response.statusText;
      try { detail = (await response.json()).detail || detail; } catch (_) { /* keep the status text */ }
      throw new Error(typeof detail === "string" ? detail : `${NAMES[which]} could not be switched.`);
    }
    return Boolean((await response.json()).enabled);
  }

  // Serialize clicks within this page so two switches cannot claim the camera at once.
  let pending = Promise.resolve();
  /** Run even after a previous operation failed and return the final observed states. */
  function set(which, on) {
    const operation = pending.then(() => switchService(which, on));
    pending = operation.catch(() => {});
    return operation;
  }

  /** Release every other active camera before starting the selected service. */
  async function switchService(which, on) {
    if (!versions.includes(which)) throw new Error("Unknown Vision version");
    try {
      const before = await refresh();
      if (before[which] === null) throw new Error(NAMES[which] + " is unavailable.");
      for (const other of versions) {
        if (on && other !== which && before[other] && await write(other, false))
          throw new Error(NAMES[other] + " is still running.");
      }
      await write(which, on);
    } finally {
      await refresh();
    }
    return { ...known };
  }

  window.DartScoratorVisionMode = {
    refresh,
    set,
    current: () => ({ ...known }),
    active: () => versions.some(key => known[key] === true),
  };

  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
})();
