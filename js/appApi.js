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
