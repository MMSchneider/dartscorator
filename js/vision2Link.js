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
   The service runs next to the app on its own port (default 8002, see vision2/README.md), so the address
   is built from the host this page was opened on.  A "back" parameter lets Vision 2 offer a way home. */
(() => {
  "use strict";
  const link = document.getElementById("vision2-link");
  if (!link) return;
  const port = link.dataset.port || "8002";
  const back = location.origin + location.pathname;
  link.href = location.protocol + "//" + location.hostname + ":" + port + "/?back=" + encodeURIComponent(back);
})();
