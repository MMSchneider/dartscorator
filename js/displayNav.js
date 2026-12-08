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

// The logo of the display page leads back: to the page that opened the display (the running game or the start
// page) by closing this window; when it was opened on its own, to the start page.
(function () {
  const links = document.querySelectorAll("#logo-home, #logo-home-idle");
  links.forEach((link) =>
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const opener = window.opener;
      if (opener && !opener.closed) {
        try {
          opener.focus();
        } catch (error) {
          // focusing may be refused; closing this window shows the other one anyway
        }
        window.close();
        // A window that was not opened by a script cannot close itself
        setTimeout(() => (location.href = "index.html"), 300);
        return;
      }
      location.href = "index.html";
    })
  );
})();
