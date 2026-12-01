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

(() => {
  "use strict";

  const toggle = document.getElementById("desktop-autostart");
  if (!toggle) return;
  const status = document.getElementById("desktop-autostart-status");
  let enabled = false;

  async function request(options) {
    const response = await window.DartScoratorApi.request("desktop-autostart", { cache: "no-store", ...options });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The setting could not be saved.");
    return result;
  }

  request().then((result) => {
    toggle.checked = enabled = result.enabled;
    toggle.disabled = !result.available;
    status.textContent = result.available ? "" : "Available on Linux desktop installations with kiosk mode off.";
  }).catch(() => {
    status.textContent = "Could not load the desktop autostart setting.";
  });

  toggle.addEventListener("change", async () => {
    toggle.disabled = true;
    status.textContent = "Saving…";
    try {
      const result = await request({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: toggle.checked })
      });
      toggle.checked = enabled = result.enabled;
      status.textContent = enabled ? "Enabled for the next desktop sign-in." : "Desktop autostart is off.";
    } catch (error) {
      toggle.checked = enabled;
      status.textContent = error.message;
    } finally {
      toggle.disabled = false;
    }
  });
})();
