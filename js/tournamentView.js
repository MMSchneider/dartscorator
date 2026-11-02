// Drawing of a tournament: knock-out bracket (SVG), round robin table and match lists. Used by the setup wizard (preview) and by
// tournament.html. Needs css/tournament.css. Data format: the answer of php/tournament.php (players, matches, rounds, standings).
(function () {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const BOX_W = 232;
  const ROW_H = 34;
  const BOX_H = ROW_H * 2;
  const COL_GAP = 48;
  const UNIT = 96;
  const HEAD = 46;
  const PAD = 14;

  const esc = (text) =>
    String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const truncate = (text, max) => (text.length > max ? text.slice(0, max - 1) + "…" : text);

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
      .sort((a, b) => a.round - b.round || (a.stage === "3") - (b.stage === "3") || a.slot - b.slot)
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
      const kind = m[`p${side}_kind`] === "L" ? "Loser" : "Winner";
      return { text: `${kind} of M${ix.number[from]}`, seed: "", known: false };
    }
    return { text: m.status === "bye" ? "Bye" : "TBD", seed: "", known: false, bye: m.status === "bye" };
  }

  const scoreOf = (m, side) => {
    const legs = m[`p${side}_legs`];
    return legs === null || legs === undefined ? "" : String(legs);
  };

  /**
   * Knock-out bracket as SVG.
   * options.onMatchClick(match) makes the matches clickable.
   */
  function renderBracket(container, data, options = {}) {
    const ix = index(data);
    const rounds = (data.rounds || []).filter((r) => r.stage === "W");
    container.innerHTML = "";
    if (rounds.length === 0) return;

    const pos = {};
    const columns = rounds.length;
    const xOf = (round) => PAD + (round - 1) * (BOX_W + COL_GAP);

    rounds.forEach((r) => {
      data.matches
        .filter((m) => m.stage === "W" && m.round === r.round)
        .sort((a, b) => a.slot - b.slot)
        .forEach((m) => {
          let y;
          if (r.round === 1) {
            y = HEAD + PAD + (m.slot - 0.5) * UNIT;
          } else {
            const ys = [m.p1_from, m.p2_from].map((id) => pos[id] && pos[id].y).filter((v) => v !== undefined && v !== null);
            y = ys.reduce((a, b) => a + b, 0) / (ys.length || 1);
          }
          pos[m.id] = { x: xOf(r.round), y };
        });
    });
    let bottom = Math.max(...Object.values(pos).map((p) => p.y)) + BOX_H / 2;
    const third = data.matches.find((m) => m.stage === "3");
    if (third) {
      pos[third.id] = { x: xOf(columns), y: bottom + 60 + BOX_H / 2 };
      bottom = pos[third.id].y + BOX_H / 2;
    }
    const width = PAD * 2 + columns * BOX_W + (columns - 1) * COL_GAP;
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

    rounds.forEach((r) => {
      root.appendChild(svg("text", { x: xOf(r.round) + BOX_W / 2, y: HEAD / 2 + 4, class: "tb-round", "text-anchor": "middle" }, r.name));
    });
    if (third) {
      root.appendChild(svg("text", { x: pos[third.id].x + BOX_W / 2, y: pos[third.id].y - BOX_H / 2 - 14, class: "tb-round", "text-anchor": "middle" }, "Third place"));
    }

    // connectors first, so the boxes are drawn on top
    data.matches.forEach((m) => {
      if (m.stage !== "W" || !pos[m.id]) return;
      [m.p1_from, m.p2_from].forEach((from) => {
        if (from === null || from === undefined || !pos[from]) return;
        const a = pos[from];
        const b = pos[m.id];
        const x1 = a.x + BOX_W;
        const xm = x1 + COL_GAP / 2;
        const done = ix.byId[from] && ["finished", "bye"].includes(ix.byId[from].status);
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
        if (won) row.appendChild(svg("rect", { x: p.x + 1, y: rowTop + 5, width: 4, height: ROW_H - 10, rx: 2, class: "tb-bar" }));
        if (label.seed !== "") row.appendChild(svg("text", { x: p.x + 14, y: rowTop + ROW_H / 2 + 4, class: "tb-seed", "text-anchor": "middle" }, String(label.seed)));
        row.appendChild(svg("text", { x: p.x + 28, y: rowTop + ROW_H / 2 + 5, class: "tb-name" }, truncate(label.text, 21)));
        const score = scoreOf(m, side);
        if (score !== "") row.appendChild(svg("text", { x: p.x + BOX_W - 12, y: rowTop + ROW_H / 2 + 5, class: "tb-score", "text-anchor": "end" }, score));
        g.appendChild(row);
      });
      root.appendChild(g);
    });
    container.appendChild(root);
  }

  /** Round robin table */
  function renderStandings(container, data) {
    const ix = index(data);
    const rows = data.standings || [];
    if (rows.length === 0) {
      container.innerHTML = "";
      return;
    }
    const finished = data.tournament && data.tournament.status === "finished";
    container.innerHTML = `
      <div class="tb-table-wrap"><table class="tb-table">
        <thead><tr><th class="rank">#</th><th>Player</th><th title="Played">P</th><th title="Won">W</th><th title="Lost">L</th>
          <th title="Legs">Legs</th><th title="Leg difference">+/-</th><th class="pts" title="Points">Pts</th></tr></thead>
        <tbody>${rows
          .map((r, i) => {
            const p = ix.players[r.player_id];
            const diff = r.leg_diff > 0 ? `+${r.leg_diff}` : r.leg_diff;
            return `<tr class="${i === 0 && (r.played > 0) ? "lead" : ""}">
              <td class="rank">${r.rank}</td>
              <td class="player">${esc(p ? p.name : r.player_id)}${finished && i === 0 ? ' <i class="fas fa-trophy tb-trophy"></i>' : ""}</td>
              <td>${r.played}</td><td>${r.wins}</td><td>${r.losses}</td>
              <td>${r.legs_for}:${r.legs_against}</td><td>${diff}</td><td class="pts">${r.points}</td></tr>`;
          })
          .join("")}</tbody>
      </table></div>`;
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
        .filter((m) => m.round === r.round && (r.stage === "RR" ? m.stage === "RR" : m.stage === "W" || m.stage === "3"))
        .sort((a, b) => (a.stage === "3") - (b.stage === "3") || a.slot - b.slot);
      const shown = options.filter ? matches.filter(options.filter) : matches;
      if (shown.length) groups.push({ name: r.name, matches: shown });
    });

    container.innerHTML = groups
      .map(
        (g) => `
      <section class="tb-group">
        <h3 class="tb-group-title">${esc(g.name)}</h3>
        <div class="tb-cards">${g.matches.map((m) => card(m, ix, options)).join("")}</div>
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

  window.TournamentView = { renderBracket, renderStandings, renderMatchList, renderPodium, esc, STATUS };
})();
