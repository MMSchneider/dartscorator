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

// Who is this device? A stable id (the same one that js/activeGameSync.js uses) and a name that is shown to the other devices
// of a tournament ("iPad Bar" holds this match, "Phone" is the keypad of board 2).
(function () {
  "use strict";

  const ID_KEY = "dartscorator.clientId";
  const LABEL_KEY = "dartscorator.deviceLabel";

  const id = (() => {
    let value = localStorage.getItem(ID_KEY);
    if (!value) {
      value = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).slice(0, 40);
      localStorage.setItem(ID_KEY, value);
    }
    return value;
  })();

  function guess() {
    const ua = navigator.userAgent || "";
    if (/AFTM|AFTT|AFTB|AFTS|Silk/i.test(ua)) return "Fire TV";
    if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
    if (/iPhone/i.test(ua)) return "iPhone";
    if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Phone" : "Tablet";
    return "Computer";
  }

  window.DartScoratorDevice = {
    // The server permits one running match per client. Keep this identity stable across
    // menu/game navigation, reloads and side swaps, within the 40-character client limit.
    id: window.DartScoratorChannel?.splitLane ? id.slice(0, 37) + "-b" + window.DartScoratorChannel.board : id,
    label: () => (localStorage.getItem(LABEL_KEY) || guess()).slice(0, 40),
    setLabel(value) {
      const clean = String(value || "").replace(/\s+/g, " ").trim().slice(0, 40);
      if (clean) localStorage.setItem(LABEL_KEY, clean);
      else localStorage.removeItem(LABEL_KEY);
    },
  };
})();
