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

/* Which camera recognition is switched on: Vision 1 (multi-camera workspace, service on VISION_PORT / /vision-api/) or
   Vision 2 (single camera DeepDarts, served under /vision2/). Both services keep their own on-off switch at GET|PUT
   .../api/vision ({enabled}); this module reads both and keeps the rule that they never run together: switching one on
   switches the other off first.

   window.DartScoratorVisionMode
     refresh()          -> Promise<{vision1, vision2}>  true = on, false = off, null = the service does not answer
     current()          -> the last known {vision1, vision2}
     active()           -> true while one of the two is on (the scoring page uses this to know that a camera may be in use)
     set(which, on)     -> Promise<{vision1, vision2}>  which = "vision1" | "vision2"; rejects with a readable Error
   The event "dartscorator-vision-mode" (detail = {vision1, vision2}) fires whenever a value changed. */
(() => {
  "use strict";
  const config = window.DartScoratorConfig || {};
  const REFRESH_MS = 30000;

  const vision1 = new URL(config.visionProxyPath || "/api/", location.href);
  if (!config.visionProxyPath) vision1.port = config.visionPort || 8001;
  const endpoints = {
    vision1: new URL("vision", vision1).href,
    vision2: new URL("vision2/api/vision", location.href).href,
  };
  const NAMES = { vision1: "Vision 1", vision2: "Vision 2" };

  let known = { vision1: null, vision2: null };

  function publish(next) {
    const changed = next.vision1 !== known.vision1 || next.vision2 !== known.vision2;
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
    const [first, second] = await Promise.all([read("vision1"), read("vision2")]);
    return publish({ vision1: first, vision2: second });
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

  async function set(which, on) {
    if (!endpoints[which]) throw new Error("Unknown Vision version");
    const other = which === "vision1" ? "vision2" : "vision1";
    try {
      const before = await refresh();
      // The other version stops first, so the two never run together, not even for a moment
      if (on && before[other] === true) await write(other, false);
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
    active: () => known.vision1 === true || known.vision2 === true,
  };

  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
})();
