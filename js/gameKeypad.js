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

// "Connect Phone" button of the scoring page: QR code and address to pair a phone or tablet as keypad while a game is running.
// A match of a tournament gets the address of its board (the keypad is paired with this board), every other game the plain
// keypad address (with the channel of this page, if it has one).
(function () {
  "use strict";

  const modalEl = document.getElementById("gameKeypadModal");
  if (!modalEl) return;
  const host = window.DartScoratorHost;
  const channel = window.DartScoratorChannel;
  const el = (id) => document.getElementById(id);
  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function target() {
    const match = window.DartScoratorMatch;
    const mode = window.DartScoratorMatchMode;
    if (match) {
      const data = mode && mode.data ? mode.data : null;
      // keypads of a tournament that only pair with the board's QR code or only choose their board on the keypad
      const via = data && data.tournament.keypad_pairing === "chooser" ? "chooser" : "qr";
      return {
        query: `?t=${match.tournament}&board=${match.board}&via=${via}`,
        title: `Connect Phone to Board ${match.board}`,
        text: `${data ? `${data.tournament.name} · ${data.round_name}. ` : ""}A keypad that is paired this way only works for board ${match.board}. It can be switched to another game or board with the button at the top of the keypad.`,
      };
    }
    return {
      query: channel.param("?"),
      title: "Connect Phone to This Game",
      text: "The phone works as a keypad, alone or together with the hardware keypad. A keypad can be switched to a tournament board with the button at the top of the keypad.",
    };
  }

  async function build() {
    const t = target();
    el("gk-title").textContent = t.title;
    el("gk-text").textContent = t.text;
    el("gk-qr").innerHTML = '<div class="spinner-border text-primary" role="status"></div>';
    el("gk-url").textContent = "";
    el("gk-alt").innerHTML = "";
    el("gk-note").classList.add("d-none");

    const { urls, warning } = await host.addresses("keypad.html", t.query);
    const [primary, ...others] = urls;
    host.drawQr(el("gk-qr"), primary);
    el("gk-url").textContent = primary;
    el("gk-open").href = primary;
    if (others.length) el("gk-alt").innerHTML = "Other addresses of this device: " + others.map((u) => `<code>${esc(u)}</code>`).join(" ");
    if (warning) {
      el("gk-note").textContent =
        "This address only works on this device. Open the app through the network address of the computer (for example http://192.168.1.20) to get a code that phones can use.";
      el("gk-note").classList.remove("d-none");
    }
  }

  el("gk-copy").addEventListener("click", async () => {
    await host.copy(el("gk-url").textContent);
    el("gk-copy").innerHTML = '<i class="fas fa-check me-1"></i>Copied';
    setTimeout(() => (el("gk-copy").innerHTML = '<i class="fas fa-copy me-1"></i>Copy'), 1500);
  });

  modalEl.addEventListener("show.bs.modal", build);
})();
