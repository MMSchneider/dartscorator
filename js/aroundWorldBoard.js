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

(function () {
  "use strict";

  const rules = window.AroundWorld;
  const playerColors = ["#67d7ff", "#ffb276", "#75e5a9", "#bf9dff", "#ff93bc", "#f5e578"];
  const escape = (text) => String(text).replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

  function position(angle, radius) {
    return `--x:${(50 + radius * Math.sin(angle)).toFixed(2)}%;--y:${(50 - radius * Math.cos(angle)).toFixed(2)}%`;
  }

  function render(root, leg, players) {
    const active = players[leg.current];
    if (!active) return;
    const total = leg.numbers.length;
    const leader = Math.max(...leg.progress);
    const showRace = players.length > 1 && leader > 0;
    const tiedLead = showRace && leg.progress.filter((count) => count === leader).length > 1;
    const complete = leg.winner !== null;
    const direction = leg.numbers[0] === 20 ? "20 → 1" : "1 → 20";
    const target = rules.targetFor(leg);
    const colorFor = (index) => playerColors[index % playerColors.length];
    const markersByTarget = leg.numbers.map(() => []);
    const rings = players.map((player, index) => {
      const count = leg.progress[index];
      const color = colorFor(index);
      if (count > 0) {
        const last = rules.label(leg.numbers[count - 1]);
        markersByTarget[count - 1].push(`<span style="--aw-player-color:${color}" title="${escape(player.name)} · Last hit ${last}"></span>`);
      }
      return `<span class="aw-ring" style="--aw-lane:${index};--aw-player-color:${color};--aw-completion:${100 * count / total}%"></span>`;
    }).join("");
    const ticks = leg.numbers.map((number, index) => {
      const angle = index * Math.PI * 2 / total;
      const markers = markersByTarget[index];
      const status = number === target ? "is-target" : markers.length ? "is-reached" : "";
      return `<li>
        <span class="aw-tick ${status}" style="${position(angle, 41)}">${number === 25 ? "◎" : number}</span>
        ${markers.length ? `<span class="aw-markers" style="${position(angle, 47.5)};--aw-tick-angle:${angle}rad">${markers.join("")}</span>` : ""}
      </li>`;
    }).join("");
    const cards = players.map((player, index) => {
      const count = leg.progress[index];
      const visit = rules.visitFor(leg, index);
      const current = index === leg.current;
      const darts = [0, 1, 2].map((slot) => {
        const dart = visit[slot];
        const status = dart ? (dart.hit ? "is-hit" : "is-miss") : "";
        const label = dart ? `${dart.text} (${dart.hit ? "target hit" : "off target"})` : "No dart";
        return `<span class="aw-dart ${status}" aria-label="${escape(label)}">${dart ? escape(dart.text) : "–"}</span>`;
      }).join("");
      const latestVisit = visit.length ? visit : leg.visits[index] ?? [];
      const visitHits = latestVisit.filter((dart) => dart.hit).length;
      const visitStat = latestVisit.length ? `+${visitHits}` : "–";
      const visitHint = current && visit.length && !complete ? "Targets hit this visit" : "Targets hit in the last visit";
      const behind = leader - count;
      const raceLabel = behind ? `${behind} behind` : tiedLead ? "Tied" : "Lead";
      const raceHint = behind ? `${behind} ${behind === 1 ? "target" : "targets"} behind the leader`
        : tiedLead ? "Tied for the lead" : "Leading this leg";
      const next = count === total ? "<b>Finished</b>" : `Next <b>${rules.label(rules.targetFor(leg, index))}</b>`;
      return `<article class="aw-player${current ? " is-active" : ""}" style="--aw-player-color:${colorFor(index)}"${current ? ' aria-current="true"' : ""}>
        <div class="aw-player-head">
          <strong title="${escape(player.name)}">${escape(player.name)}</strong>
          <div class="aw-player-progress">
            ${showRace ? `<span class="aw-race-gap" title="${raceHint}">${raceLabel}</span>` : ""}
            <span class="aw-count">${count}<span>/${total}</span></span>
          </div>
        </div>
        <div class="aw-player-details">
          <div class="aw-player-meta">
            <span title="${visitHint}">Visit <b>${visitStat}</b></span><span>${next}</span>
            <span>Legs <b>${player.legs || 0}</b></span><span>Sets <b>${player.sets || 0}</b></span>
          </div>
          <div class="aw-darts">${darts}</div>
        </div>
        <progress max="${total}" value="${count}" aria-label="${escape(player.name)} targets completed"></progress>
      </article>`;
    }).join("");

    if (root.hidden) {
      root.hidden = false;
      root.innerHTML = `<div class="aw-stage">
        <div class="aw-clock-area">
          <div class="aw-clock">
            <div class="aw-rings" aria-hidden="true"></div>
            <ol class="aw-ticks" aria-hidden="true"></ol>
            <div class="aw-face" role="status">
              <span class="aw-aim"></span><strong></strong><span class="aw-active-name"></span>
            </div>
          </div>
        </div>
        <div class="aw-context"></div>
      </div>
      <div class="aw-players" aria-label="Player progress"></div>`;
    }
    root.style.setProperty("--aw-count", players.length);
    root.style.setProperty("--aw-start-angle", `${-180 / total}deg`);
    const markup = { ".aw-rings": rings, ".aw-ticks": ticks, ".aw-players": cards };
    for (const [selector, html] of Object.entries(markup)) {
      const node = root.querySelector(selector);
      if (node.innerHTML !== html) node.innerHTML = html;
    }
    const face = root.querySelector(".aw-face");
    const prompt = complete ? "Leg complete" : "Aim for";
    const value = complete ? "✓" : rules.label(target);
    const text = { ".aw-aim": prompt, "strong": value, ".aw-active-name": active.name };
    for (const [selector, content] of Object.entries(text)) {
      const node = face.querySelector(selector);
      if (node.textContent !== content) node.textContent = content;
    }
    root.querySelector(".aw-context").textContent = `${direction}${total === 21 ? " + Bull" : ""} · Round ${leg.round}${complete ? "" : ` · Dart ${leg.dart + 1} of 3`}`;
  }

  function renderGame(game) {
    document.body.classList.add("aw-mode");
    const players = game.players.map((player) => ({ name: player.name, sets: player.numberOfSetsWon, legs: player.numberOfLegsWon }));
    render(document.getElementById("aroundView"), game.around, players);
    const keypad = document.getElementById("buttonContainer");
    const target = rules.targetFor(game.around);
    keypad.querySelectorAll('button[onclick^="gameData.handleThrow"], #doubleButton, #tripleButton').forEach((key) => {
      const action = key.getAttribute("onclick");
      if (action === "gameData.handleThrow(25)") key.textContent = "Bull";
      if (action === "gameData.handleThrow(0)") key.textContent = "Miss";
      key.disabled = Boolean(game.pendingWin);
      key.classList.toggle("aw-key-target", !game.pendingWin && action === `gameData.handleThrow(${target})`);
    });
  }

  const display = document.getElementById("around-display");
  if (display) {
    const update = () => {
      const state = window.DartScoratorLiveState?.();
      document.body.classList.toggle("d-around", Boolean(state?.around));
      if (state?.around) render(display, state.around, state.players);
      else display.hidden = true;
    };
    window.addEventListener("dart-state", update);
    update();
  }

  window.AroundWorldBoard = { renderGame };
})();
