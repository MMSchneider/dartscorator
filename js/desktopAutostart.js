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

/** Save the installed desktop launcher's login and browser preferences independently. */
(() => {
  "use strict";

  const controls = [
    { id: "desktop-autostart", key: "enabled", available: "available" },
    { id: "desktop-fullscreen", key: "fullscreen", available: "fullscreenAvailable" },
  ].map(control => ({ ...control, input: document.getElementById(control.id),
    status: document.getElementById(control.id + "-status") })).filter(control => control.input);

  /** Read or update the launch flags through the same-origin Settings API. */
  async function request(options) {
    const response = await window.DartScoratorApi.request("desktop-autostart", { cache: "no-store", ...options });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The setting could not be saved.");
    return result;
  }

  if (!controls.length) return;
  request().then(result => {
    for (const { input, status, key, available } of controls) {
      input.checked = Boolean(result[key]);
      input.disabled = !result[available];
      status.textContent = result[available] ? "" : "Requires a supported desktop launcher. Run the current installer on the host.";
      input.addEventListener("change", async () => {
        const desired = input.checked;
        input.disabled = true;
        status.textContent = "Saving…";
        try {
          const saved = await request({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ [key]: desired })
          });
          input.checked = Boolean(saved[key]);
          status.textContent = "Saved.";
        } catch (error) {
          input.checked = !desired;
          status.textContent = error.message;
        } finally {
          input.disabled = false;
        }
      });
    }
  }).catch(() => {
    for (const { status } of controls) status.textContent = "Could not load this desktop setting.";
  });
})();
