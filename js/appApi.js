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

(function () {
  "use strict";

  const root = new URL("../", document.currentScript?.src || location.href);
  const compatibility = new Map([
    ["version", "version.php"],
    ["host-info", "host_info.php"],
    ["desktop-autostart", "desktop_autostart.php"],
    ["display", "display.php"],
    ["display-slides", "display_slides.php"],
    ["update", "update.php"],
    ["live-state", "live_state.php"],
  ]);
  const legacyRoutes = new Set();
  const apiRoutes = new Set();

  function legacyUrl(resource) {
    const url = new URL("api/" + resource, root);
    return new URL("php/" + compatibility.get(resource.split("?", 1)[0]) + url.search, root);
  }

  async function request(resource, options) {
    const url = new URL("api/" + resource, root);
    const name = resource.split("?", 1)[0];
    const legacy = compatibility.get(name);
    if (!legacyRoutes.has(name)) {
      const response = await fetch(url, options);
      // Older Apache installs have these endpoints under /php. An API error or
      // a lost connection is never retried against the old URL.
      if (!legacy || response.status !== 404 || !response.headers.get("content-type")?.includes("text/html")) {
        apiRoutes.add(name);
        return response;
      }
      legacyRoutes.add(name);
      apiRoutes.delete(name);
    }
    return fetch(legacyUrl(resource), options);
  }

  function beaconUrl(resource) {
    const name = resource.split("?", 1)[0];
    return apiRoutes.has(name) ? new URL("api/" + resource, root) : legacyUrl(resource);
  }

  window.DartScoratorApi = Object.freeze({ request, beaconUrl });
})();
