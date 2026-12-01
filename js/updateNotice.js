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

// Shows a blocking "update running" notice on every open page while the Pi installs a software update
// (php/update.php reports state "updating"). The app restarts during the update, so a failing request while the
// notice is shown means "restarting" - the notice stays until the server answers again with another state.
(function () {
  "use strict";

  const POLL_MS = 5000;

  let box = null;
  let text = null;

  function build() {
    const style = document.createElement("style");
    style.textContent = `
      .un { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 3000; display: flex; align-items: center;
        justify-content: center; padding: 16px; background: rgba(8, 10, 14, 0.88); color: #e8eaed; font-family: inherit; }
      .un[hidden] { display: none; }
      .un-card { width: 100%; max-width: 32rem; padding: clamp(1.25rem, 4vmin, 2.5rem); text-align: center;
        background: #171b22; border: 1px solid #2a303b; border-radius: 18px; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6); }
      .un-spin { width: clamp(2.5rem, 9vmin, 4.5rem); height: clamp(2.5rem, 9vmin, 4.5rem); margin: 0 auto 1rem;
        border: 0.3rem solid #2a303b; border-top-color: #4c9aff; border-radius: 50%; animation: un-spin 1s linear infinite; }
      .un-title { margin: 0 0 0.5rem; font-size: clamp(1.3rem, 4.5vmin, 2.4rem); font-weight: 700; color: #9dbaf1; }
      .un-text { margin: 0; font-size: clamp(0.95rem, 2.6vmin, 1.4rem); line-height: 1.4; color: #9aa4b2; }
      @keyframes un-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .un-spin { animation-duration: 3s; } }`;
    document.head.appendChild(style);

    box = document.createElement("div");
    box.className = "un";
    box.hidden = true;
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", "unTitle");
    box.setAttribute("aria-describedby", "unText");
    box.innerHTML =
      '<div class="un-card"><div class="un-spin" aria-hidden="true"></div>' +
      '<h2 class="un-title" id="unTitle">Update running</h2><p class="un-text" id="unText" aria-live="polite"></p></div>';
    document.body.appendChild(box);
    text = box.querySelector("#unText");
  }

  function show(message) {
    if (!box) build();
    text.textContent = message;
    box.hidden = false;
  }

  function hide() {
    if (box) box.hidden = true;
  }

  async function poll() {
    try {
      const response = await window.DartScoratorApi.request("update?action=status", { cache: "no-store" });
      if (!response.ok) throw new Error("status " + response.status);
      const status = await response.json();
      if (status && status.state === "updating") {
        show("The app restarts and is not available for a while. This window closes when the update is done.");
      } else {
        hide();
      }
    } catch (error) {
      // The web container is being rebuilt: keep an open notice, show nothing otherwise
      if (box && !box.hidden) text.textContent = "The app is restarting. Please wait...";
    }
  }

  function start() {
    poll();
    setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) poll();
    });
  }

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
