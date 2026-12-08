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

// Info icons next to settings: <button class="info-btn" data-info-title="Title" data-info="Explanation">.
// A tap or click shows the explanation, a tap elsewhere hides it again.
(function () {
  function init(root) {
    root.querySelectorAll(".info-btn:not([data-info-ready])").forEach((button) => {
      button.dataset.infoReady = "1";
      new bootstrap.Popover(button, {
        trigger: "focus",
        placement: "top",
        container: "body",
        customClass: "info-popover",
        title: button.dataset.infoTitle || "",
        content: button.dataset.info || "",
      });
      // Some browsers (Safari) do not focus a button on click
      button.addEventListener("click", () => button.focus());
    });
  }

  window.initInfoButtons = init;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => init(document));
  } else {
    init(document);
  }
})();
