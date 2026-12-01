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

// The local launcher passes a grant in the URL fragment. Keep it in this tab
// across app navigation and remove it from the address before loading the page.
(function () {
  "use strict";

  const storageKey = "dartscorator-power";
  const t = (source) => window.DartScoratorLanguage?.text(source) ?? source;
  const fragment = location.hash.slice(1).split("&");
  const parameter = `${storageKey}=`;
  const grant = fragment.find((part) => part.startsWith(parameter))?.slice(parameter.length);
  let token = "";
  try {
    if (grant && /^[0-9a-f]{64}$/.test(grant)) sessionStorage.setItem(storageKey, grant);
    token = sessionStorage.getItem(storageKey) || "";
  } catch (_) {
    token = grant || "";
  }
  if (grant !== undefined) {
    const hash = fragment.filter((part) => !part.startsWith(parameter)).join("&");
    history.replaceState(history.state, "", location.pathname + location.search + (hash ? `#${hash}` : ""));
  }

  async function request(action) {
    const response = await fetch("./php/power.php", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-DartScorator-Power": token },
      body: JSON.stringify({ action }),
      signal: AbortSignal.timeout?.(3500),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The power request could not be sent.");
    return result;
  }

  document.addEventListener("DOMContentLoaded", () => {
    const button = document.querySelector("[data-power-menu]");
    if (!button) return;
    const dialog = document.createElement("dialog");
    dialog.className = "power-menu";
    dialog.setAttribute("aria-labelledby", "power-menu-title");
    dialog.innerHTML = `
      <h2 id="power-menu-title">Power</h2>
      <button type="button" class="btn btn-secondary" data-power-action="close">Close browser</button>
      <p>Close this Dart Scorator browser and keep the system running.</p>
      <button type="button" class="btn btn-danger" data-power-action="poweroff" disabled>Shut down system</button>
      <p data-power-hint>System shutdown is available from a managed local launcher or kiosk.</p>
      <p class="power-status" role="status"></p>
      <form method="dialog"><button type="submit" class="btn btn-secondary" autofocus>Cancel</button></form>`;
    window.DartScoratorLanguage?.localizeMarkup(dialog);
    document.body.append(dialog);

    const status = dialog.querySelector(".power-status");
    const shutdown = dialog.querySelector('[data-power-action="poweroff"]');
    const close = dialog.querySelector('[data-power-action="close"]');
    const hint = dialog.querySelector("[data-power-hint]");
    let managed = false;
    let busy = false;
    let available = false;
    const unavailableHint = hint.textContent;

    dialog.addEventListener("close", () => button.focus());

    button.addEventListener("click", async () => {
      status.textContent = "";
      dialog.showModal();
      if (!token) return;
      close.disabled = shutdown.disabled = true;
      hint.textContent = unavailableHint;
      try {
        const result = await request("status");
        managed = Boolean(result.managed);
        available = Boolean(result.poweroff);
        shutdown.disabled = !available || busy;
        if (available) hint.textContent = t("Turn off this device. Connected displays and keypads will disconnect.");
      } catch (_) {
        managed = false;
        available = false;
        shutdown.disabled = true;
      } finally {
        close.disabled = busy;
      }
    });

    dialog.addEventListener("click", async (event) => {
      const action = event.target.closest("[data-power-action]")?.dataset.powerAction;
      if (!action || busy) return;
      if (action === "poweroff" && !await window.DartScoratorMessages.confirm("Shut down this computer now?", "Shut down system")) return;
      busy = true;
      shutdown.disabled = close.disabled = true;
      status.textContent = "";
      try {
        await Promise.race([
          Promise.resolve(window.DartScoratorSaveBeforeExit?.()),
          new Promise((resolve) => setTimeout(resolve, 1200)),
        ]);
        if (action === "close" && !managed) {
          window.close();
          status.textContent = t("If this tab stays open, press Ctrl+W or use the browser’s close button.");
        } else {
          await request(action);
          status.textContent = t(action === "poweroff" ? "Shutdown requested." : "Browser close requested.");
        }
      } catch (error) {
        status.textContent = t(error.message || "The power action could not be completed.");
      } finally {
        busy = false;
        shutdown.disabled = !available;
        close.disabled = false;
      }
    });
  });
})();
