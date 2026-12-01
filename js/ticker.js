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

// Scrolling stats ticker of display.html.
// createTicker(track, getState) fills the element with an endless line of facts. getState() returns the
// live state (see js/liveState.js buildLiveState) or null; it is read for every new item, so the numbers
// are always current.
function createTicker(track, getState) {
  let tickerX = 0;
  let last = performance.now();
  let factIndex = 0;

  const esc = (text) =>
    String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const t = (source) => window.DartScoratorLanguage?.text(source) ?? source;
  const label = (text) => `<span class="tk-label">${esc(t(text))}</span>`;
  const name = (text) => `<span class="tk-name">${esc(text)}</span>`;
  const best = (players, key) => players.reduce((a, b) => (b[key] > a[key] ? b : a), players[0]);

  function facts() {
    const state = getState();
    if (!state || !state.players || state.players.length === 0) return [`${name("DART SCORATOR")} ${label("live")}`];
    const P = state.players;
    const g = state.game;
    const out = [];

    out.push(`${label("Game")} ${esc(t(g.type))} ${esc(t(g.format))} ${g.sets} ${esc(t("sets"))} / ${g.legs} ${esc(t("legs"))} ${label("in")} ${esc(t(g.checkin))} ${label("out")} ${esc(t(g.checkout))}`);

    P.forEach((p) => {
      out.push(
        `${name(p.name)} ${label("avg")} ${Number(p.game_average).toFixed(1)} ${label("darts")} ${p.darts} ${label("checkout")} ${p.checkouts}/${p.checkout_opportunities} (${Math.round(p.checkout_quote)}%)`
      );
    });

    out.push(`${label("Score")} ${P.map((p) => `${name(p.name)} ${p.score}`).join(" &nbsp; ")}`);

    const leader = best(P, "game_average");
    if (leader.game_average > 0) out.push(`${label("Best average")} ${name(leader.name)} ${Number(leader.game_average).toFixed(1)}`);

    const high = best(P, "highest");
    if (high.highest > 0) out.push(`${label("Highest round")} ${name(high.name)} <span class="tk-hot">${high.highest}</span>`);

    const n180 = P.filter((p) => p.n180 > 0);
    if (n180.length) out.push(`${label("180s")} ${n180.map((p) => `${name(p.name)} <span class="tk-hot">${p.n180}</span>`).join(" &nbsp; ")}`);

    const n140 = P.filter((p) => p.n140 > 0);
    if (n140.length) out.push(`${label("140+")} ${n140.map((p) => `${name(p.name)} ${p.n140}`).join(" &nbsp; ")}`);

    const n100 = P.filter((p) => p.n100 > 0);
    if (n100.length) out.push(`${label("100+")} ${n100.map((p) => `${name(p.name)} ${p.n100}`).join(" &nbsp; ")}`);

    const checkers = P.filter((p) => p.checkout_opportunities > 0);
    if (checkers.length) {
      const top = best(checkers, "checkout_quote");
      out.push(`${label("Best checkout")} ${name(top.name)} ${Math.round(top.checkout_quote)}%`);
    }

    const closest = P.reduce((a, b) => (b.score < a.score ? b : a), P[0]);
    out.push(`${label("Closest to finish")} ${name(closest.name)} ${closest.score}${closest.finish ? " &nbsp;" + label("needs") + " " + esc(closest.finish.replace(/,/g, " ")) : ""}`);

    if (P.some((p) => p.legs > 0 || p.sets > 0)) {
      out.push(`${label("Legs")} ${P.map((p) => `${name(p.name)} ${p.legs}`).join(" &nbsp; ")} &nbsp; ${label("Sets")} ${P.map((p) => p.sets).join(" : ")}`);
    }

    out.push(`${label("Leg " + g.leg)} ${label("round")} ${g.round}`);
    return out;
  }

  function appendFact() {
    const list = facts();
    const item = document.createElement("div");
    item.className = "tk-item";
    item.innerHTML = list[factIndex % list.length];
    factIndex++;
    track.appendChild(item);
  }

  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    tickerX -= window.innerHeight * 0.17 * dt; // pixels per second

    let first = track.firstElementChild;
    while (first && -tickerX >= first.offsetWidth) {
      tickerX += first.offsetWidth;
      first.remove();
      first = track.firstElementChild;
    }
    const needed = track.parentElement.clientWidth * 2;
    // offsetWidth is 0 while the ticker is hidden: do not fill it then
    if (track.parentElement.clientWidth > 0) {
      while (track.offsetWidth < needed && track.children.length < 60) appendFact();
    }

    track.style.transform = `translate3d(${tickerX}px, 0, 0)`;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    // Start again with the facts of the current state (for example when a new game begins)
    reset() {
      track.innerHTML = "";
      tickerX = 0;
      factIndex = 0;
    },
  };
}
