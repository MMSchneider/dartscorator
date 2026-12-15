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

/** Bind the independent Vision 2 and 3 pages to the shared camera switch. */
for (const version of [2, 3]) {
  const name = "Vision " + version;
  const key = "vision" + version;
  const box = document.getElementById("v" + version + "-enabled");
  const status = document.getElementById("v" + version + "-power-status");
  const panel = document.getElementById(key + "-panel");
  const link = document.getElementById(key + "-link");
  const mode = window.DartScoratorVisionMode;
  if (!box || !status || !panel || !link || !mode) continue;
  let busy = false;

  link.href = key + "/?back=" + encodeURIComponent(location.origin + location.pathname);

  /** Show the state of this service: null = the service does not answer (not installed or not running). */
  function show(state) {
    const on = state[key];
    box.disabled = on === null;
    box.checked = on === true;
    panel.hidden = on !== true;
    status.textContent = on === null ? name + " is not running on this installation."
      : on ? name + " is on. Open its page to choose the camera."
      : name + " is off.";
  }

  box.addEventListener("change", async () => {
    const wanted = box.checked;
    busy = true;
    box.disabled = true;
    status.textContent = wanted ? "Starting " + name + "…" : "Stopping " + name + "…";
    try {
      show(await mode.set(key, wanted));
    } catch (error) {
      show(mode.current());
      status.textContent = error.message;
    } finally {
      busy = false;
      box.disabled = mode.current()[key] === null;
    }
  });

  window.addEventListener("dartscorator-vision-mode", (event) => { if (!busy) show(event.detail); });
  mode.refresh().then(show);
}
