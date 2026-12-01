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

// The scoring page of a tournament match (game.html?t=1&m=3&board=2, see js/channel.js). The page does not own the match, it holds
// it for a while: the server gives it to one device at a time (a claim that has to be renewed every 15 seconds).
//
//   start()          claim the match; shows who holds it when it is taken (the admin may take it over with the PIN)
//   heartbeat        renews the claim; when another device took the match over, this page stops scoring
//   finishRequest()  where the finished game is sent (js/gameFinish.js -> php/tournament.php, one transaction on the server)
//   leave()          release the match (it stays "running", its game is saved) and go back to the board page
(function () {
  "use strict";

  const match = window.DartScoratorMatch;
  const mode = { active: Boolean(match), blocked: false, finished: false, data: null };
  window.DartScoratorMatchMode = mode;
  if (!match) return;

  const API = "./php/tournament.php";
  const HEARTBEAT_MS = 15000;
  const device = window.DartScoratorDevice;
  const hubUrl = `board.html?t=${match.tournament}&board=${match.board}`;
  const tokenKey = `dartscorator.tournament.${match.tournament}.token`;
  let timer = null;
  let overlayEl = null;

  const adminToken = () => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(tokenKey));
      return saved && saved.expires > Date.now() ? saved.token : "";
    } catch (error) {
      return "";
    }
  };

  async function call(body, admin = false, keepalive = false) {
    const response = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(admin ? { "X-Admin-Token": adminToken() } : {}) },
      body: JSON.stringify({ id: match.tournament, match_id: match.match, client_id: device.id, ...body }),
      cache: "no-store",
      keepalive,
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(json.error || `Server error ${response.status}`);
      error.status = response.status;
      error.data = json;
      throw error;
    }
    return json;
  }

  // ---------- full page message ----------
  function overlay({ icon, title, text, busy = false, actions = [], pin = false }) {
    if (!overlayEl) {
      overlayEl = document.createElement("div");
      overlayEl.className = "dm-overlay";
      overlayEl.setAttribute("role", "alertdialog");
      overlayEl.setAttribute("aria-modal", "true");
      document.body.appendChild(overlayEl);
    }
    overlayEl.innerHTML = "";
    const card = document.createElement("div");
    card.className = "dm-card";
    const symbol = document.createElement("div");
    symbol.className = "dm-icon";
    symbol.innerHTML = `<i class="fas ${busy ? "fa-spinner fa-spin" : icon}"></i>`;
    const heading = document.createElement("h2");
    heading.textContent = title;
    const paragraph = document.createElement("p");
    paragraph.textContent = text || "";
    card.append(symbol, heading, paragraph);
    if (pin) {
      const form = document.createElement("form");
      form.className = "dm-pin";
      form.innerHTML = '<input type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" placeholder="Admin PIN" aria-label="Admin PIN" required /><button type="submit" class="dm-btn dm-primary">Take over</button>';
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        pin(form.querySelector("input").value);
      });
      card.appendChild(form);
      setTimeout(() => form.querySelector("input").focus(), 50);
    }
    if (actions.length) {
      const row = document.createElement("div");
      row.className = "dm-actions";
      actions.forEach((action) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "dm-btn" + (action.primary ? " dm-primary" : "");
        button.textContent = action.label;
        button.addEventListener("click", action.onClick);
        row.appendChild(button);
      });
      card.appendChild(row);
    }
    overlayEl.appendChild(card);
    overlayEl.hidden = false;
  }

  const hideOverlay = () => {
    if (overlayEl) overlayEl.hidden = true;
  };

  const backAction = { label: "Back to the board", onClick: () => (location.href = hubUrl) };

  // ---------- claim ----------
  function start() {
    return new Promise((resolve) => {
      const attempt = async (force = false) => {
        overlay({ busy: true, title: "Opening the match", text: "Connecting to the tournament..." });
        try {
          const data = await call(
            { action: "claim", label: device.label(), board: match.board, force },
            force
          );
          mode.data = data;
          hideOverlay();
          timer = setInterval(heartbeat, HEARTBEAT_MS);
          decorate(data);
          resolve(data);
        } catch (error) {
          refused(error, attempt);
        }
      };
      attempt();
    });
  }

  function refused(error, attempt) {
    const holder = error.data && error.data.claim_label;
    if (error.status === 409 && holder) {
      overlay({
        icon: "fa-tablet-screen-button",
        title: "Match is being scored",
        text: `This match is being scored on "${holder}". Only one device can score a match at a time. If that device is gone, the match becomes free after about a minute - or the admin takes it over now.`,
        actions: [{ label: "Try again", primary: true, onClick: () => attempt(false) }, backAction],
        pin: (value) => takeOver(value, attempt),
      });
      return;
    }
    overlay({
      icon: error.status === 409 || error.status === 404 ? "fa-flag-checkered" : "fa-triangle-exclamation",
      title: error.status === 409 ? "This match cannot be played now" : "The match could not be opened",
      text: error.message,
      actions: [{ label: "Try again", onClick: () => attempt(false) }, { ...backAction, primary: true }],
    });
  }

  async function takeOver(pin, attempt) {
    try {
      const result = await call({ action: "unlock", pin, match_id: undefined });
      sessionStorage.setItem(tokenKey, JSON.stringify({ token: result.token, expires: Date.now() + ((result.expires_in || 1800) - 30) * 1000 }));
      attempt(true);
    } catch (error) {
      const input = overlayEl && overlayEl.querySelector(".dm-pin input");
      if (input) {
        input.value = "";
        input.placeholder = error.message;
      }
    }
  }

  // ---------- heartbeat ----------
  async function heartbeat() {
    try {
      const answer = await call({ action: "heartbeat" });
      if (answer.finished) lost("This match is finished", "The result is already stored on the server.", "fa-flag-checkered");
    } catch (error) {
      // no connection: keep trying, the match is only lost when the server says so
      if (error.status === 409 || error.status === 404) {
        const holder = error.data && error.data.claim_label;
        lost("Match taken over", holder ? `"${holder}" is scoring this match now. Nothing more is saved from this device.` : "Another device is scoring this match now. Nothing more is saved from this device.");
      }
    }
  }

  function lost(title, text, icon = "fa-right-left") {
    if (mode.finished) return;
    mode.blocked = true;
    clearInterval(timer);
    overlay({ icon, title, text, actions: [{ ...backAction, primary: true }] });
  }

  // ---------- finishing and leaving ----------
  const finishRequest = () => ({
    endpoint: API,
    extra: { action: "finish_match", id: match.tournament, match_id: match.match, client_id: device.id },
  });

  function markFinished() {
    mode.finished = true;
    clearInterval(timer);
  }

  async function leave() {
    clearInterval(timer);
    if (!mode.finished && !mode.blocked) {
      try {
        await call({ action: "release" }, false, true);
      } catch (error) {
        // the claim runs out by itself
      }
    }
    location.href = hubUrl;
  }

  // ---------- page ----------
  function decorate(data) {
    document.body.classList.add("match-mode");
    const title = document.querySelector(".title-text");
    if (title) {
      title.textContent = data.tournament.name;
      const pill = document.createElement("span");
      pill.className = "dm-pill";
      pill.textContent = `${data.round_name} · Board ${match.board}`;
      title.insertAdjacentElement("afterend", pill);
    }
    const back = document.getElementById("backButton");
    if (back) {
      back.removeAttribute("onclick");
      back.addEventListener("click", leave);
    }
    const logo = document.getElementById("titleLogoLink");
    if (logo) {
      logo.href = hubUrl;
      logo.addEventListener("click", (event) => {
        event.preventDefault();
        leave();
      });
    }
    const display = document.getElementById("displayButton");
    if (display) {
      display.removeAttribute("onclick");
      display.addEventListener("click", () =>
        window.open(`display.html?t=${match.tournament}&board=${match.board}`, `dartscorator-display-${match.board}`)
      );
    }
    // the result is stored on the server and moves the winner on: it cannot be undone here (js/resultView.js shows no Undo and
    // labels OK "Back to the board" for the game of a match)
  }

  Object.assign(mode, { start, finishRequest, markFinished, leave, hubUrl });
})();
