// Loads the application version from the release-controlled VERSION file.
(function () {
  "use strict";
  fetch("./php/version.php", { cache: "no-store" })
    .then((response) => response.json())
    .then((data) => {
      if (!data.version || data.version === "unknown") return;
      document.querySelectorAll("[data-app-version]").forEach((element) => {
        element.textContent = `v${data.version}`;
      });
    })
    .catch(() => {});
})();
