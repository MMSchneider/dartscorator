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

/* The Vision 2 checkbox of the Vision settings tab and the Vision 2 panel with the link to its page.
   The checkbox is the on-off switch of the Vision 2 service; Vision 1 and Vision 2 never run together, so switching
   Vision 2 on switches Vision 1 off (js/visionMode.js does both). Only while Vision 2 is on the panel with the link
   to its own page is shown, next to the Vision 1 workspace, not inside it.
   The app's server forwards /vision2/ to the service (see src/server/public-proxy.ts), so the same address works
   from every device. Installations without the service leave the checkbox disabled. A "back" parameter lets
   Vision 2 offer a way home. */
(() => {
  "use strict";
  const box = document.getElementById("v2-enabled");
  const status = document.getElementById("v2-power-status");
  const panel = document.getElementById("vision2-panel");
  const link = document.getElementById("vision2-link");
  const mode = window.DartScoratorVisionMode;
  if (!box || !status || !panel || !link || !mode) return;
  let busy = false;

  link.href = "vision2/?back=" + encodeURIComponent(location.origin + location.pathname);

  /** Show the state of Vision 2: null = the service does not answer (not installed or not running). */
  function show(state) {
    const on = state.vision2;
    box.disabled = on === null;
    box.checked = on === true;
    panel.hidden = on !== true;
    status.textContent = on === null ? "Vision 2 is not running on this installation."
      : on ? "Vision 2 is on. Open its page to choose the camera."
      : "Vision 2 is off.";
  }

  box.addEventListener("change", async () => {
    const wanted = box.checked;
    busy = true;
    box.disabled = true;
    status.textContent = wanted ? "Starting Vision 2 and switching Vision 1 off…" : "Stopping Vision 2 and releasing the camera…";
    try {
      show(await mode.set("vision2", wanted));
    } catch (error) {
      show(mode.current());
      status.textContent = error.message;
    } finally {
      busy = false;
      box.disabled = mode.current().vision2 === null;
    }
  });

  window.addEventListener("dartscorator-vision-mode", (event) => { if (!busy) show(event.detail); });
  mode.refresh().then(show);
})();
