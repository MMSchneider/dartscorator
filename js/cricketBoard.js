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

// The board of a game of Cricket: the numbers in the middle, the marks of every player beside them, the points and the darts of the
// visit on top. One renderer for the scoreboard of game.html (js/cricketView.js) and the beamer display (js/displayCricket.js): both
// draw the live state (state.cricket, see js/cricketGame.js decorateLiveState), so they always look the same.
(function () {
  "use strict";

  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // One, two or three marks as a picture: / then X then a circle around the X
  function markSvg(marks) {
    if (marks <= 0) return "";
    const parts = [];
    if (marks >= 1) parts.push('<line x1="9" y1="31" x2="31" y2="9"/>');
    if (marks >= 2) parts.push('<line x1="9" y1="9" x2="31" y2="31"/>');
    if (marks >= 3) parts.push('<circle cx="20" cy="20" r="17"/>');
    return `<svg viewBox="0 0 40 40" aria-hidden="true">${parts.join("")}</svg>`;
  }

  const marksWord = (marks) => (marks >= 3 ? "closed" : marks === 0 ? "no marks" : `${marks} mark${marks === 1 ? "" : "s"}`);
  const fixed = (value, digits = 2) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? "–" : Number(value).toFixed(digits));

  // Players left and right of the numbers: 1 = 1|0, 2 = 1|1, 3 = 2|1, 4 = 2|2
  function split(count) {
    const left = Math.ceil(count / 2);
    return { left, right: count - left };
  }

  function headHtml(state, index) {
    const c = state.cricket;
    const player = state.players[index];
    const active = c.current === index && c.mode !== "LEG_COMPLETE";
    const winner = c.mode === "LEG_COMPLETE" && c.winner === index;
    const leader = c.scoring && c.leaders.includes(index) && c.points.some((p) => p > 0);
    const closedCount = c.marks[index].filter((m) => m >= 3).length;
    const darts = [0, 1, 2]
      .map((i) => {
        const text = player.throws && player.throws[i] ? player.throws[i].text : "";
        return `<span class="cr-dart${text !== "" ? " has-dart" : ""}${active && i === c.dart && text === "" ? " is-next" : ""}">${esc(text)}</span>`;
      })
      .join("");
    const sets = state.game && state.game.sets > 1 ? `<span>Sets <b>${player.sets || 0}</b></span>` : "";
    const legs = `<span>Legs <b>${player.legs || 0}</b></span>`;
    return `<div class="cr-head${active ? " is-active" : ""}${winner ? " is-winner" : ""}" data-p="${index}"${active ? ' aria-current="true"' : ""}>
      <div class="cr-name"><i class="cr-chip"></i><span>${esc(player.name)}</span></div>
      <div class="cr-score${leader ? " is-leader" : ""}"${c.scoring ? ` aria-label="${c.points[index]} points"` : ""}><b>${c.scoring ? c.points[index] : `${closedCount}<em>/${c.numbers.length}</em>`}</b><small>${c.scoring ? "pts" : "closed"}</small></div>
      <div class="cr-meta">${c.starter === index ? '<span class="cr-start">Started</span>' : ""}<span>Leg MPR <b>${fixed(c.legMpr[index])}</b></span><span>Game MPR <b>${fixed(c.mpr[index])}</b><button type="button" class="cr-info-btn" aria-label="About MPR" aria-controls="crInfo" aria-expanded="false"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button></span>${sets}${legs}</div>
      <div class="cr-darts" aria-label="Darts of the visit">${darts}</div>
    </div>`;
  }

  function cellHtml(state, index, row, previous) {
    const c = state.cricket;
    const marks = Math.min(3, c.marks[index][row]);
    const dead = c.dead[row];
    const active = c.current === index && c.mode !== "LEG_COMPLETE";
    const grown = previous && previous[index] && marks > previous[index][row];
    const scoring = marks >= 3 && !dead && c.scoring;
    const locked = Boolean(c.bullLocked && c.bullLocked[index] && c.numbers[row] === 25 && marks < 3);
    const classes = ["cr-cell"];
    if (marks >= 3) classes.push("is-closed");
    if (scoring) classes.push("is-scoring");
    if (dead) classes.push("is-dead");
    if (locked) classes.push("is-locked");
    if (active) classes.push("is-active");
    if (grown) classes.push("just-marked");
    const status = dead ? "closed for everyone" : scoring ? "closed, open for scoring" : locked ? "locked until all other numbers are closed" : marksWord(marks);
    return `<div class="${classes.join(" ")}" data-p="${index}" data-m="${marks}" role="img" aria-label="${esc(state.players[index].name)}: ${esc(c.labels[row])} ${status}">${markSvg(marks)}</div>`;
  }

  // The board as HTML. previous = the marks of the last drawing (for the pop of a new mark), or null
  function html(state, previous) {
    const c = state.cricket;
    const count = state.players.length;
    const { left, right } = split(count);
    const order = Array.from({ length: count }, (_, i) => i);
    const leftSide = order.slice(0, left);
    const rightSide = order.slice(left);
    const corner = `<div class="cr-corner"><small>Round</small><b>${c.round}</b><em>${esc(c.variantLabel)}</em></div>`;
    const rows = c.numbers
      .map((number, row) => {
        const num = `<div class="cr-num${c.dead[row] ? " is-dead" : ""}${number === 25 ? " is-bull" : ""}"><span>${esc(c.labels[row])}</span></div>`;
        return leftSide.map((i) => cellHtml(state, i, row, previous)).join("") + num + rightSide.map((i) => cellHtml(state, i, row, previous)).join("");
      })
      .join("");
    return leftSide.map((i) => headHtml(state, i)).join("") + corner + rightSide.map((i) => headHtml(state, i)).join("") + rows;
  }

  // The template of the columns of the board: the players, the numbers, the players
  function columns(count) {
    const { left, right } = split(count);
    return `repeat(${left}, minmax(0, 1fr)) minmax(3.2em, 0.62fr)${right ? ` repeat(${right}, minmax(0, 1fr))` : ""}`;
  }

  // The text under the board: what to do next
  function prompt(state) {
    const c = state.cricket;
    const player = state.players[c.current];
    if (c.mode === "LEG_COMPLETE" && c.winner !== null && state.players[c.winner]) {
      const name = state.players[c.winner].name.toUpperCase();
      return state.finished
        ? { main: `${name} WINS THE GAME`, sub: window.DartScoratorLanguage?.text("Review the result") ?? "Review the result", mode: c.mode }
        : { main: `${name} WINS THE LEG`, sub: "Press OK to go on", mode: c.mode };
    }
    return { main: "ENTER DART", sub: `${player.name} · Dart ${Math.min(c.dart + 1, 3)}/3`, mode: c.mode };
  }

  // Draws the board into the element and remembers the marks for the next drawing; reset = a different game (no pop on the first drawing)
  function render(element, state, reset) {
    if (reset) element._marks = null;
    element.style.setProperty("--n", state.players.length);
    element.style.gridTemplateColumns = columns(state.players.length);
    element.innerHTML = html(state, element._marks);
    element._marks = state.cricket.marks.map((row) => [...row]);
  }

  window.CricketBoard = { render, html, prompt, columns, split };
})();
