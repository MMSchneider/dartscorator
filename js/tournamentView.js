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

// Drawing of a tournament: knock-out bracket (SVG), round robin table and match lists. Used by the setup wizard (preview) and by
// tournament.html. Needs css/tournament.css. Data format: the answer of php/tournament.php (players, matches, rounds, standings).
(function () {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const BOX_W = 248;
  const ROW_H = 34;
  const BOX_H = ROW_H * 2;
  const COL_GAP = 48;
  const UNIT = 96;
  const HEAD = 46;
  const PAD = 14;

  const esc = (text) =>
    String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const truncate = (text, max) => (text.length > max ? text.slice(0, max - 1) + "…" : text);

  const FORMAT = { single_elim: "Single elimination", round_robin: "Round robin", double_elim: "Double elimination", groups_ko: "Groups + knock-out", swiss: "Swiss system" };
  const ordinal = (n) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
  // the bracket reset of a double elimination that was not needed (the winners bracket player won the grand final)
  const skipped = (m) => m.stage === "F" && m.round === 2 && m.status === "bye";

  const STATUS = {
    pending: ["Waiting", "pending"],
    ready: ["Ready", "ready"],
    running: ["Playing", "running"],
    finished: ["Finished", "finished"],
    bye: ["Bye", "bye"],
  };

  function svg(name, attrs = {}, text) {
    const node = document.createElementNS(NS, name);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Numbers of the matches (M1, M2, ...) in the order of the draw, and lookups
  function index(data) {
    const players = {};
    (data.players || []).forEach((p) => (players[p.id] = p));
    const byId = {};
    const number = {};
    [...data.matches]
      .sort((a, b) => a.id - b.id)
      .forEach((m, i) => {
        byId[m.id] = m;
        number[m.id] = i + 1;
      });
    return { players, byId, number };
  }

  // What is shown in a slot: the player, "Winner of M5" while the match is still to be played, or "Bye"
  function slotLabel(m, side, ix) {
    const id = m[`p${side}_id`];
    if (id !== null && id !== undefined) {
      const p = ix.players[id];
      return { text: p ? p.name : `Player ${id}`, seed: p ? p.seed : "", known: true };
    }
    const from = m[`p${side}_from`];
    if (from !== null && from !== undefined && ix.byId[from]) {
      const source = ix.byId[from];
      const code = m[`p${side}_kind`];
      // nobody will come: the loser of a bye does not exist
      if (source.status === "bye" && (code === "L" || source.winner_id === null)) return { text: "Bye", seed: "", known: false, bye: true };
      if (code === "A" || code === "B") return { text: "Finalist", seed: "", known: false };
      const kind = code === "L" ? "Loser" : "Winner";
      return { text: `${kind} of M${ix.number[from]}`, seed: "", known: false };
    }
    const ref = m[`p${side}_ref`];
    if (ref === "S") return { text: "To be paired", seed: "", known: false };
    if (ref) {
      const [group, rank] = ref.split(":");
      return { text: `Group ${String.fromCharCode(64 + Number(group.slice(1)))} · ${ordinal(Number(rank))}`, seed: "", known: false };
    }
    return { text: m.status === "bye" ? "Bye" : "TBD", seed: "", known: false, bye: m.status === "bye" };
  }

  const scoreOf = (m, side) => {
    const legs = m[`p${side}_legs`];
    return legs === null || legs === undefined ? "" : String(legs);
  };

  /** Select the current match per board, using its live game ID when older running matches still occupy that board in the draw. */
  function liveBoardMatches(data, boards) {
    if (data.tournament.status !== "running") return [];
    const active = [];
    for (let board = 1; board <= data.tournament.boards; board++) {
      const candidates = data.matches.filter((match) => match.status === "running" && match.board === board);
      const state = boards[board];
      const snapshotMatch = candidates.find((match) => state?.game_id === `T${data.tournament.id}M${match.id}`);
      // Released matches can stay running and keep their last snapshot. A new
      // scorer's claim takes priority until it has published a matching score.
      const match = snapshotMatch?.claim_active ? snapshotMatch
        : candidates.reverse().find((candidate) => candidate.claim_active) ?? snapshotMatch;
      if (!match) continue;
      const score = match === snapshotMatch ? state : null;
      if (score?.active === false || score?.finished) continue;
      const liveScore = score?.active && score.players?.length ? score : null;
      if (liveScore || match.claim_active) active.push({ board, match, state: liveScore });
    }
    return active;
  }

  /** Update only live bracket counters, keeping the draw stable as each board publishes its score. */
  function updateBracketScores(container, data, boards) {
    const scoreboards = new Map(liveBoardMatches(data, boards).map(({ match, state }) => [match.id, state]));
    const names = new Map(data.players.map((player) => [player.id, player.name]));
    const text = window.DartScoratorLanguage?.text ?? ((label) => label);
    for (const match of data.matches) {
      if (match.status !== "running") continue;
      const box = container.querySelector(`.tb-match[data-match="${match.id}"]`);
      if (!box) continue;
      box.classList.toggle("is-live", scoreboards.has(match.id));
      const scoreboard = scoreboards.get(match.id);
      const players = scoreboard?.players ?? [];
      const distinctNames = names.get(match.p1_id) !== names.get(match.p2_id);
      for (const side of [1, 2]) {
        const id = match[`p${side}_id`];
        // Bull-off can reorder the scorer's players. Previous snapshots only
        // published names, which work as a fallback when the two names differ.
        const player = players.find((p) => p.id != null && String(p.id) === String(id)) ??
          (distinctNames ? players.find((p) => p.id == null && p.name === names.get(id)) : null);
        const counts = box.querySelector(`[data-live-score="${side}"]`);
        const label = player ? `${text("Sets")} ${player.sets ?? 0} · ${text("Legs")} ${player.legs ?? 0}` : "—";
        if (counts && counts.textContent !== label) counts.textContent = label;
      }
    }
  }

  /**
   * Bracket as SVG: knock-out (with third place match), double elimination (winners bracket, losers bracket and grand final below / at
   * the right) and the knock-out stage of groups + knock-out.
   * options.onMatchClick(match) makes the matches clickable.
   */
  function renderBracket(container, data, options = {}) {
    const ix = index(data);
    const wRounds = (data.rounds || []).filter((r) => r.stage === "W");
    const lRounds = (data.rounds || []).filter((r) => r.stage === "L");
    const double = lRounds.length > 0;
    container.innerHTML = "";
    if (wRounds.length === 0) return;

    const pos = {};
    const columns = Math.max(wRounds.length, lRounds.length);
    const xOf = (column) => PAD + (column - 1) * (BOX_W + COL_GAP);
    const ofStage = (stage, round) => data.matches.filter((m) => m.stage === stage && m.round === round).sort((a, b) => a.slot - b.slot);
    // a match stands in the middle of the matches of its own bracket that feed it
    const middle = (m, stage) => {
      const ys = [m.p1_from, m.p2_from]
        .filter((id) => id !== null && id !== undefined && ix.byId[id] && ix.byId[id].stage === stage && pos[id])
        .map((id) => pos[id].y);
      return ys.reduce((a, b) => a + b, 0) / (ys.length || 1);
    };

    wRounds.forEach((r) =>
      ofStage("W", r.round).forEach((m) => {
        pos[m.id] = { x: xOf(r.round), y: r.round === 1 ? HEAD + PAD + (m.slot - 0.5) * UNIT : middle(m, "W") };
      })
    );
    let bottom = Math.max(...Object.values(pos).map((p) => p.y)) + BOX_H / 2;
    const third = data.matches.find((m) => m.stage === "3");
    if (third) {
      pos[third.id] = { x: xOf(wRounds.length), y: bottom + 60 + BOX_H / 2 };
      bottom = pos[third.id].y + BOX_H / 2;
    }

    let losersTop = 0;
    let finalMatch = null;
    let resetMatch = null;
    if (double) {
      losersTop = bottom + 78;
      lRounds.forEach((r) =>
        ofStage("L", r.round).forEach((m) => {
          pos[m.id] = { x: xOf(r.round), y: r.round === 1 ? losersTop + (m.slot - 0.5) * UNIT * 2 : middle(m, "L") };
        })
      );
      bottom = Math.max(...data.matches.filter((m) => m.stage === "L").map((m) => pos[m.id].y)) + BOX_H / 2;
      finalMatch = data.matches.find((m) => m.stage === "F" && m.round === 1);
      resetMatch = data.matches.find((m) => m.stage === "F" && m.round === 2 && !skipped(m));
      if (finalMatch) {
        const sources = [finalMatch.p1_from, finalMatch.p2_from].filter((id) => pos[id]).map((id) => pos[id].y);
        const y = sources.reduce((a, b) => a + b, 0) / (sources.length || 1);
        pos[finalMatch.id] = { x: xOf(columns + 1), y };
        if (resetMatch) {
          pos[resetMatch.id] = { x: xOf(columns + 1), y: y + BOX_H + 56 };
          bottom = Math.max(bottom, pos[resetMatch.id].y + BOX_H / 2);
        }
      }
    }
    const totalColumns = columns + (double ? 1 : 0);
    const width = PAD * 2 + totalColumns * BOX_W + (totalColumns - 1) * COL_GAP;
    const height = bottom + PAD;

    const root = svg("svg", {
      viewBox: `0 0 ${width} ${height}`,
      class: "tb-svg",
      role: "img",
      "aria-label": "Tournament bracket",
    });
    root.style.minWidth = `${Math.min(width, 760)}px`;
    root.style.width = "100%";
    root.style.maxWidth = `${width * 1.35}px`;

    const title = (x, y, text, cls = "tb-round") => root.appendChild(svg("text", { x, y, class: cls, "text-anchor": "middle" }, text));
    wRounds.forEach((r) => title(xOf(r.round) + BOX_W / 2, HEAD / 2 + 4, r.name));
    if (third) title(pos[third.id].x + BOX_W / 2, pos[third.id].y - BOX_H / 2 - 14, "Third place");
    if (double) {
      root.appendChild(svg("text", { x: PAD, y: 12, class: "tb-section" }, "WINNERS BRACKET"));
      root.appendChild(svg("text", { x: PAD, y: losersTop - 14, class: "tb-section" }, "LOSERS BRACKET"));
      lRounds.forEach((r) => title(xOf(r.round) + BOX_W / 2, losersTop + 22, r.name));
      if (finalMatch) title(pos[finalMatch.id].x + BOX_W / 2, pos[finalMatch.id].y - BOX_H / 2 - 22, "Grand final");
      if (resetMatch) title(pos[resetMatch.id].x + BOX_W / 2, pos[resetMatch.id].y - BOX_H / 2 - 22, "Bracket reset");
    }

    // connectors first, so the boxes are drawn on top; players that drop into the losers bracket have no line (their slot says "Loser of M5")
    data.matches.forEach((m) => {
      if (!pos[m.id]) return;
      [[m.p1_from, m.p1_kind], [m.p2_from, m.p2_kind]].forEach(([from, kind]) => {
        const source = from === null || from === undefined ? null : ix.byId[from];
        if (!source || !pos[source.id] || kind === "A" || kind === "B" || (source.stage !== m.stage && m.stage !== "F")) return;
        const a = pos[source.id];
        const b = pos[m.id];
        const x1 = a.x + BOX_W;
        const xm = x1 + COL_GAP / 2;
        const done = ["finished", "bye"].includes(source.status);
        root.appendChild(svg("path", { d: `M${x1} ${a.y} H${xm} V${b.y} H${b.x}`, class: "tb-link" + (done ? " done" : "") }));
      });
    });

    data.matches.forEach((m) => {
      const p = pos[m.id];
      if (!p) return;
      const g = svg("g", { class: `tb-match ${m.status}`, "data-match": m.id });
      if (options.onMatchClick) {
        g.classList.add("clickable");
        g.setAttribute("tabindex", "0");
        g.setAttribute("role", "button");
        g.addEventListener("click", () => options.onMatchClick(m));
        g.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            options.onMatchClick(m);
          }
        });
      }
      const top = p.y - BOX_H / 2;
      g.appendChild(svg("title", {}, `M${ix.number[m.id]} · ${STATUS[m.status] ? STATUS[m.status][0] : m.status}`));
      g.appendChild(svg("rect", { x: p.x, y: top, width: BOX_W, height: BOX_H, rx: 10, class: "tb-box" }));
      g.appendChild(svg("line", { x1: p.x + 8, x2: p.x + BOX_W - 8, y1: p.y, y2: p.y, class: "tb-sep" }));
      g.appendChild(svg("text", { x: p.x + BOX_W - 8, y: top - 5, class: "tb-no", "text-anchor": "end" }, m.status === "running" && m.board ? `M${ix.number[m.id]} · Board ${m.board}` : `M${ix.number[m.id]}`));

      [1, 2].forEach((side) => {
        const label = slotLabel(m, side, ix);
        const rowTop = top + (side - 1) * ROW_H;
        const won = m.winner_id !== null && m.winner_id === m[`p${side}_id`];
        const lost = m.winner_id !== null && m.status !== "bye" && !won && label.known;
        const row = svg("g", { class: "tb-row" + (won ? " win" : "") + (lost ? " lose" : "") + (label.known ? "" : " unknown") + (label.bye ? " bye" : "") });
        const running = m.status === "running";
        if (running) row.appendChild(svg("title", {}, label.text));
        if (won) row.appendChild(svg("rect", { x: p.x + 1, y: rowTop + 5, width: 4, height: ROW_H - 10, rx: 2, class: "tb-bar" }));
        if (label.seed !== "") row.appendChild(svg("text", { x: p.x + 14, y: rowTop + ROW_H / 2 + 4, class: "tb-seed", "text-anchor": "middle" }, String(label.seed)));
        row.appendChild(svg("text", { x: p.x + 28, y: rowTop + ROW_H / 2 + 5, class: "tb-name" }, truncate(label.text, running ? 13 : 21)));
        const score = scoreOf(m, side);
        if (running) {
          row.appendChild(svg("text", { x: p.x + BOX_W - 10, y: rowTop + ROW_H / 2 + 5, class: "tb-progress", "text-anchor": "end", "data-live-score": side }, "—"));
        } else if (score !== "") {
          row.appendChild(svg("text", { x: p.x + BOX_W - 12, y: rowTop + ROW_H / 2 + 5, class: "tb-score", "text-anchor": "end" }, score));
        }
        g.appendChild(row);
      });
      root.appendChild(g);
    });
    container.appendChild(root);
  }

  /**
   * Table (round robin, or one group). options.advance: the first rows move on (highlighted); options.trophy: false = no trophy
   * for the leader of a finished tournament.
   */
  function renderStandings(container, data, options = {}) {
    const ix = index(data);
    const rows = data.standings || [];
    if (rows.length === 0) {
      container.innerHTML = "";
      return;
    }
    const finished = options.trophy !== false && data.tournament && data.tournament.status === "finished";
    const swiss = rows[0].buchholz !== undefined; // the Swiss system has the Buchholz column
    container.innerHTML = `
      <div class="tb-table-wrap"><table class="tb-table">
        <thead><tr><th class="rank">#</th><th>Player</th><th title="Played">P</th><th title="Won">W</th><th title="Lost">L</th>
          <th title="Legs">Legs</th><th title="Leg difference">+/-</th>${swiss ? '<th title="Buchholz: points of the opponents">Bu</th>' : ""}<th class="pts" title="Points">Pts</th></tr></thead>
        <tbody>${rows
          .map((r, i) => {
            const p = ix.players[r.player_id];
            const diff = r.leg_diff > 0 ? `+${r.leg_diff}` : r.leg_diff;
            return `<tr class="${i === 0 && r.played > 0 ? "lead" : ""}${options.advance && i < options.advance ? " adv" : ""}">
              <td class="rank">${r.rank}</td>
              <td class="player">${esc(p ? p.name : r.player_id)}${finished && i === 0 ? ' <i class="fas fa-trophy tb-trophy"></i>' : ""}</td>
              <td>${r.played}</td><td>${r.wins}</td><td>${r.losses}</td>
              <td>${r.legs_for}:${r.legs_against}</td><td>${diff}</td>${swiss ? `<td>${r.buchholz}</td>` : ""}<td class="pts">${r.points}</td></tr>`;
          })
          .join("")}</tbody>
      </table></div>`;
  }

  /** The tables of the groups of a groups + knock-out tournament (data.groups); the players that move on are highlighted. */
  function renderGroups(container, data, options = {}) {
    const groups = data.groups || [];
    const settings = (data.tournament && data.tournament.settings) || data.settings || {};
    const advance = options.advance || settings.advance || 0;
    container.innerHTML = `<div class="tb-groups">${groups
      .map((g) => `<section class="tb-group-card"><h3 class="tb-group-title">${esc(g.name)}</h3><div data-group="${esc(g.stage)}"></div></section>`)
      .join("")}</div>`;
    groups.forEach((g) =>
      renderStandings(container.querySelector(`[data-group="${g.stage}"]`), { players: data.players, matches: data.matches, standings: g.standings, tournament: { status: "running" } }, { advance, trophy: false })
    );
  }

  /**
   * Matches as cards, grouped by round (the list view; also the view for phones).
   * options.actions(match) -> HTML string with buttons for the match (optional).
   * options.filter(match) -> false hides a match (the numbers M1, M2, ... stay those of the whole draw).
   */
  function renderMatchList(container, data, options = {}) {
    const ix = index(data);
    const groups = [];
    (data.rounds || []).forEach((r) => {
      const matches = data.matches
        .filter((m) => m.round === r.round && (m.stage === r.stage || (m.stage === "3" && r.stage === "W")) && !skipped(m))
        .sort((a, b) => (a.stage === "3") - (b.stage === "3") || a.slot - b.slot);
      const shown = options.filter ? matches.filter(options.filter) : matches;
      // a Swiss round that is not paired yet: a note instead of empty matches
      const unpaired = shown.length > 0 && shown.every((m) => m.stage === "S" && m.p1_id === null && m.p1_ref === "S");
      if (unpaired && (!options.stages || options.stages.includes(r.stage))) {
        groups.push({ name: r.name, matches: [], note: `The pairings follow when round ${r.round - 1} is finished.` });
        return;
      }
      if (shown.length && (!options.stages || options.stages.some((s) => (s === "G" ? /^G\d+$/.test(r.stage) : s === r.stage)))) groups.push({ name: r.name, matches: shown });
    });

    container.innerHTML = groups
      .map(
        (g) => `
      <section class="tb-group">
        <h3 class="tb-group-title">${esc(g.name)}</h3>
        <div class="tb-cards">${g.matches.map((m) => card(m, ix, options)).join("")}</div>${g.note ? `<div class="tb-note"><i class="fas fa-hourglass-half me-2"></i>${esc(g.note)}</div>` : ""}
      </section>`
      )
      .join("");
  }

  function card(m, ix, options) {
    const [statusText, statusClass] = STATUS[m.status] || [m.status, m.status];
    const side = (n) => {
      const label = slotLabel(m, n, ix);
      const won = m.winner_id !== null && m.winner_id === m[`p${n}_id`];
      const lost = m.winner_id !== null && !won && label.known && m.status !== "bye";
      return `<div class="tb-side${won ? " win" : ""}${lost ? " lose" : ""}${label.known ? "" : " unknown"}">
        <span class="tb-side-name">${label.seed !== "" ? `<span class="tb-seed-badge">${label.seed}</span>` : ""}${esc(label.text)}</span>
        <span class="tb-side-score">${esc(scoreOf(m, n))}</span></div>`;
    };
    const s = m.settings || {};
    const rule = s.gameType ? `${s.gameType} · ${s.gameFormat === "Best of" ? "Best of" : "First to"} ${s.numLegs} leg${s.numLegs > 1 ? "s" : ""}${s.numSets > 1 ? `, ${s.numSets} sets` : ""}` : "";
    const actions = options.actions ? options.actions(m) : "";
    return `<article class="tb-card ${m.status}" data-match="${m.id}">
      <header class="tb-card-head"><span class="tb-card-no">M${ix.number[m.id]}</span>
        ${m.board ? `<span class="tb-card-board">Board ${m.board}</span>` : ""}
        <span class="tb-status ${statusClass}">${statusText}</span></header>
      ${side(1)}${side(2)}
      <footer class="tb-card-foot"><span class="tb-rule">${esc(rule)}</span>${actions}</footer>
    </article>`;
  }

  /** Top three of a finished tournament */
  function renderPodium(container, data) {
    const placed = (data.players || []).filter((p) => p.final_rank !== null && p.final_rank <= 3).sort((a, b) => a.final_rank - b.final_rank);
    if (!placed.length) {
      container.innerHTML = "";
      return;
    }
    const medal = { 1: "gold", 2: "silver", 3: "bronze" };
    container.innerHTML = `<div class="tb-podium">${placed
      .map((p) => `<div class="tb-place ${medal[p.final_rank]}"><i class="fas fa-trophy"></i><strong>${esc(p.name)}</strong><span>${p.final_rank === 1 ? "Winner" : p.final_rank === 2 ? "Runner-up" : "Third place"}</span></div>`)
      .join("")}</div>`;
  }

  window.TournamentView = { renderBracket, updateBracketScores, liveBoardMatches, renderStandings, renderGroups, renderMatchList, renderPodium, esc, STATUS, FORMAT, skipped };
})();
