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

/* Points the "Vision 2" button of the Vision settings tab at the Vision 2 service.
   The app's server forwards /vision2/ to the service (see src/server/public-proxy.ts), so the same address works
   from every device. Installations without the service answer the health check with an error; the button then
   says so instead of leading to an error page. A "back" parameter lets Vision 2 offer a way home. */
(() => {
  "use strict";
  const link = document.getElementById("vision2-link");
  if (!link) return;
  const back = location.origin + location.pathname;
  link.href = "vision2/?back=" + encodeURIComponent(back);
  link.addEventListener("click", (event) => {
    if (link.getAttribute("aria-disabled") === "true") event.preventDefault();
  });
  fetch("vision2/api/health", { cache: "no-store", signal: AbortSignal.timeout?.(4000) })
    .then((response) => response.json())
    .then((health) => {
      if (health.service !== "dartscorator-vision2") throw new Error("unexpected service");
    })
    .catch(() => {
      link.setAttribute("aria-disabled", "true");
      link.classList.add("disabled");
      link.title = "Vision 2 is not running on this installation";
    });
})();
