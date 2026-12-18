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

// Building blocks of the slides of the displays (display.html): used by js/displayTournament.js (tournaments) and
// js/displayGame.js (single game).
//   icon(name)              inline SVG of a highlight card
//   cardsView(el, {...})    a view with a title and cards (highlights, records)
//   tableView(el, {...})    a view with a title and a ranked table (statistics)
//   createRotation({...})   shows the slides one after the other: sequence() gives [[key, seconds], ...]
(function () {
  "use strict";

  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const ICONS = {
    star: '<path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6.1L12 16.6l-5.4 3 1.2-6.1-4.5-4.2 6.1-.7z"/>',
    bullseye: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
    fire: '<path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 .3 1.5 1 2 2 2-1-3 0-5 1-8z"/>',
    clock: '<circle cx="12" cy="13" r="8"/><path d="M12 8.5V13l3 2M9.5 3h5"/>',
    up: '<path d="M3.5 17l6-6 4 4 7-8"/><path d="M15 7h5.5v5.5"/>',
    target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
    trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8.5 20h7"/>',
    flag: '<path d="M5 21V4M5 5h12l-2 4 2 4H5"/>',
    bolt: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
    hourglass: '<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9"/>',
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.star}</svg>`;

  // cards: [{icon, title, text}]
  function cardsView(el, { title, subtitle = "", cards = [] }) {
    const list = cards.slice(0, 6);
    const cols = list.length <= 1 ? 1 : list.length <= 2 || list.length === 4 ? 2 : 3;
    el.innerHTML = `<div class="tv-head"><h2>${esc(title)}</h2><span>${esc(subtitle)}</span></div>
      <div class="tv-cards" style="--cols:${cols}">${list
        .map((c, i) => `<article class="tv-card" style="--i:${i}"><div class="tv-card-icon">${icon(c.icon)}</div><div><strong>${esc(c.title)}</strong><span>${esc(c.text)}</span></div></article>`)
        .join("")}</div>`;
  }

  // columns: [{label, opt}] after "#" and "Player"; rows: [{name, cells: [html-free text], bar: 0..100 | null, barColumn: index}]
  function tableView(el, { title, subtitle = "", columns = [], rows = [], barColumn = 0 }) {
    const fs = Math.min(3.6, 70 / (2.15 * Math.max(rows.length, 1) + 1.8));
    el.innerHTML = `<div class="tv-head"><h2>${esc(title)}</h2><span>${esc(subtitle)}</span></div>
      <table class="tv-stat-table" style="--fs:${fs.toFixed(2)}vh"><thead><tr><th></th><th>Player</th>${columns.map((c) => `<th${c.opt ? ' class="opt"' : ""}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows
        .map(
          (row, i) =>
            `<tr class="r${i + 1}"><td>${i + 1}</td><td class="player">${esc(row.name)}</td>${row.cells
              .map((cell, c) => {
                const cls = [columns[c].opt ? "opt" : "", c === barColumn ? "avg" : ""].filter(Boolean).join(" ");
                return `<td${cls ? ` class="${cls}"` : ""}${c === barColumn ? ` style="--w:${Math.round(row.bar || 0)}%"` : ""}>${esc(cell)}</td>`;
              })
              .join("")}</tr>`
        )
        .join("")}</tbody></table>`;
  }

  // The slides one after the other, with dots that show where the rotation is.
  //   sequence()       [[key, seconds], ...] of the slides that are in turn; [] = no rotation (show("live") is called)
  //   available(key)   promise / boolean: has this slide something to show? (skipped when not)
  //   show(key)        put the slide on screen
  //   primary()        optional main slide alternating with randomly chosen available slides
  //   labels           key -> name (tooltip of the dot); dots: the element for the dots
  function createRotation({ sequence, available = () => true, show, primary = () => null, labels = {}, dots }) {
    let timer = null;
    let run = 0;
    let signature = null;
    let current = null;

    function renderDots(list, activeKey, secs) {
      dots.innerHTML =
        list.length < 2
          ? ""
          : list
              .map(([key]) => `<span class="tv-dot${key === activeKey ? " on" : ""}" title="${esc(labels[key] || key)}"${key === activeKey ? ` style="--dur:${secs}s"` : ""}>${key === activeKey ? "<i></i>" : ""}</span>`)
              .join("");
    }

    function stop() {
      clearTimeout(timer);
      run++;
      signature = "[]";
      current = null;
      show("live");
      renderDots([], null, 0);
    }

    function start(force = false) {
      const list = sequence();
      const main = list.find(([key]) => key === primary());
      const next = JSON.stringify([list, main]);
      if (!list.length) {
        if (signature !== "[]" || force) stop();
        return;
      }
      if (!force && signature === next && current) return;
      clearTimeout(timer);
      signature = next;
      const mine = ++run;
      let index = force ? Math.max(0, list.findIndex(([key]) => key === "live")) : 0;
      let cutaway = false;
      let previous;
      const step = async () => {
        let candidates = list;
        if (main) {
          // Shuffle once per break. Unavailable slides never delay the return to cameras.
          const others = cutaway ? list.filter(item => item !== main) : [];
          for (let i = others.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [others[i], others[j]] = [others[j], others[i]];
          }
          if (others.length > 1 && others[0][0] === previous) others.push(others.shift());
          candidates = [...others, main];
          index = 0;
        }
        for (let tries = 0; tries < candidates.length; tries++) {
          const [key, secs] = candidates[index % candidates.length];
          index++;
          const ok = await available(key);
          if (mine !== run) return;
          if (!ok) continue;
          if (main) {
            cutaway = key === main[0];
            if (!cutaway) previous = key;
          }
          current = key;
          show(key);
          renderDots(list, key, secs);
          if (list.length > 1 && secs > 0) timer = setTimeout(step, secs * 1000);
          return;
        }
        // nothing to show yet (no data): try again in a moment
        current = "live";
        show("live");
        timer = setTimeout(step, 5000);
      };
      step();
    }

    return { start, stop, key: () => current };
  }

  window.DartScoratorSlides = { esc, icon, cardsView, tableView, createRotation };
})();
