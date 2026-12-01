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

// Addresses and QR codes that other devices can use. The kiosk browser on the Pi opens the app as http://localhost, which a phone
// cannot use, so the LAN address of the Pi comes from php/host_info.php (published by the kiosk session, see scripts/pi/kiosk-session.sh).
// Used by the "Phone Keypad" dialog (js/keypadQr.js) and by the boards of a tournament (js/board.js, js/tournament.js).
(function () {
  "use strict";

  const isLocalHost = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(location.hostname);
  let infoPromise = null;

  function hostInfo() {
    if (!infoPromise) {
      infoPromise = window.DartScoratorApi.request("host-info", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : { hostname: "", ips: [] }))
        .catch(() => ({ hostname: "", ips: [] })); // not on the Pi: the address of this page is used
    }
    return infoPromise;
  }

  /**
   * Full addresses of a page of this app (page = "keypad.html", query = "?t=1&board=2") that work on other devices.
   * warning: only an address of this device itself is known (localhost)
   */
  async function addresses(page, query = "") {
    const info = await hostInfo();
    const path = new URL(page, location.href).pathname;
    const port = location.port ? `:${location.port}` : "";
    const base = (host) => `${location.protocol}//${host}${port}${path}${query}`;

    // IP addresses first: they work on every phone, the .local name needs mDNS
    const urls = (info.ips || []).map(base);
    if (info.hostname) urls.push(base(`${info.hostname}.local`));
    const own = new URL(page, location.href).href.split("?")[0] + query;
    if (!isLocalHost && !urls.includes(own)) urls.push(own);
    return urls.length === 0 ? { urls: [own], warning: true } : { urls, warning: false };
  }

  function drawQr(element, text, cellSize = 6) {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    element.innerHTML = qr.createSvgTag({ cellSize, margin: 24, scalable: true });
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      // the clipboard API needs https: use a temporary text field instead
      const field = document.createElement("textarea");
      field.value = text;
      document.body.appendChild(field);
      field.select();
      document.execCommand("copy");
      field.remove();
    }
  }

  window.DartScoratorHost = { addresses, drawQr, copy, isLocalHost };
})();
