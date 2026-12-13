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

// The channel of this page: which game/board it belongs to. Live state (display, keypad) and keypad keys are exchanged per
// channel, so several games can run next to each other (boards of a tournament). The default channel "main" is the normal
// single game and behaves exactly as before.
//
//   game.html?channel=t1-b2      scoring page of board 2 of tournament 1
//   keypad.html?channel=t1-b2    keypad of that board
//   display.html?channel=t1-b2   display of that board
//   display.html?t=1             display of all boards of tournament 1 (rotates with bracket / table, js/displayTournament.js)
//   &hw=0 or &hw=1               override the browser's hardware Dartkeypad setting for a Board 1 scoring link
//   keypad.html?t=1&board=2      the same board, linked with tournament and board (so it can be paired)
//   game.html?t=1&m=3&board=2    match 3 of tournament 1 on board 2: channel t1-b2, the running game is saved per match (t1-m3)
(function () {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const positive = (name) => {
    const value = params.get(name);
    return /^[1-9][0-9]{0,8}$/.test(value || "") ? Number(value) : null;
  };
  const tournament = positive("t");
  const board = positive("board");
  const matchId = positive("m");
  // Pages of a board (game, keypad, display) are linked with t and board; a scoring page of a match also has m
  const boardChannel = tournament && board && board <= 4 ? `t${tournament}-b${board}` : null;
  const match = boardChannel && matchId ? { tournament, match: matchId, board, key: `t${tournament}-m${matchId}`, channel: boardChannel } : null;
  const requested = boardChannel || params.get("channel") || "main";
  const channel = /^[A-Za-z0-9_-]{1,40}$/.test(requested) ? requested : "main";
  const hardwareKeypadKey = "dartscorator.hardwareKeypad";

  /** Enable the shared keypad for the main game and Board 1, including scorers using the host's LAN address. */
  function usesHardwareKeypad() {
    if (channel === "main") return true;
    const override = params.get("hw");
    if (!boardChannel) return override === "1"; // Keep explicit opt-in for older channel links.
    if (board !== 1) return false;
    if (override === "0" || override === "1") return override === "1";
    return window.localStorage.getItem(hardwareKeypadKey) !== "0";
  }

  window.DartScoratorMatch = match;
  window.DartScoratorChannel = {
    channel,
    isMain: channel === "main",
    tournament: boardChannel ? tournament : null,
    board: boardChannel ? board : null,
    // display.html?t=1 (no board): the display of all boards of a tournament
    allBoards: !boardChannel && tournament ? tournament : null,
    hardwareKeypad: usesHardwareKeypad(),
    /** Save the Board 1 preference for the next scoring page opened in this browser. */
    setHardwareKeypad(enabled) {
      window.localStorage.setItem(hardwareKeypadKey, enabled ? "1" : "0");
    },
    // "?channel=..." / "&channel=..." for the URLs of the PHP endpoints, empty for the main channel
    param(prefix = "?") {
      return channel === "main" ? "" : `${prefix}channel=${encodeURIComponent(channel)}`;
    },
  };
})();
