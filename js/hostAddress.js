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

// Build LAN links and QR codes for keypads and displays. The Pi kiosk and Windows launcher publish host
// addresses so pages opened on loopback can still generate links that work on other devices.
(function () {
  "use strict";

  const isLocalHost = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(location.hostname);

  /** Read the latest published addresses when opening a dialog, including after a network change. */
  function hostInfo() {
    return window.DartScoratorApi.request("host-info", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { hostname: "", ips: [] }))
      .catch(() => ({ hostname: "", ips: [] }));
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

  /** Render a QR code for the selected address, with the cell size in pixels. */
  function drawQr(element, text, cellSize = 6) {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    element.innerHTML = qr.createSvgTag({ cellSize, margin: 24, scalable: true });
  }

  /** Copy an address, including on HTTP origins where the clipboard API can be unavailable. */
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
