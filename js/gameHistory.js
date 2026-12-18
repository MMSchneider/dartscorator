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

// Game History page (gameStats.html): totals, standings, tournaments and the list of all games with filters and per-game details.
// Data: php/gameHistory.php. A game can be e-mailed from its details (php/emailGameStats.php) and deleted (php/deleteGame.php);
// a game of a tournament can only be deleted together with its tournament.
(function () {
  const PAGE_SIZE = 10;
  const standingsToggle = document.getElementById("toggle-standings");
  const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const $ = (id) => document.getElementById(id);
  const els = {
    error: $("history-error"), notice: $("history-notice"), kpis: $("kpis"), standingsPanel: $("standings-panel"), standings: $("standings"),
    tournamentsPanel: $("tournaments-panel"), tournamentList: $("tournament-list"), tournamentCount: $("tournament-count"),
    search: $("filter-search"), player: $("filter-player"), type: $("filter-type"), period: $("filter-period"),
    sort: $("filter-sort"), date: $("filter-date"), count: $("result-count"), loading: $("loading"), list: $("game-list"),
    empty: $("empty"), emptyTitle: $("empty-title"), emptyText: $("empty-text"), more: $("show-more"),
    modal: $("delete-modal"), deleteTitle: $("delete-title"), deleteText: $("delete-text"), deleteWarn: $("delete-warn"),
    deleteError: $("delete-error"), deleteConfirm: $("delete-confirm"),
  };

  let data = null;
  let filtered = [];
  let shown = PAGE_SIZE;
  let dateMode = localStorage.getItem("dateFormat") || window.DartScoratorPreferences?.defaults.dateFormat || "german";

  const escapeHtml = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  /** Link by stable ID and keep names from older responses readable. */
  const playerLink = (p) => p.id
    ? `<a class="player-link" href="playerStats.html?playerId=${encodeURIComponent(p.id)}">${escapeHtml(p.name)}</a>`
    : escapeHtml(p.name);
  const pad = (n) => String(n).padStart(2, "0");
  const num = (n, d = 0) => Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) + "%" : "-");

  function fmtDuration(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  function fmtTotalTime(seconds) {
    return seconds >= 3600 ? num(seconds / 3600, 1) + " h" : Math.round(seconds / 60) + " min";
  }

  function dateParts(ts) {
    const d = new Date(ts * 1000);
    if (dateMode === "german") {
      return {
        day: `${WEEKDAYS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(-2)}`,
        time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
      };
    }
    return {
      day: d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
      time: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
  }

  const score = (game, p) => (game.sets > 1 ? p.sets_won : p.legs_won);
  const bestAverage = (game) => Math.max(...game.players.map((p) => p.average));

  // Totals --------------------------------------------------------------------
  function renderKpis() {
    const t = data.totals;
    const r = data.records;
    const tiles = [
      [data.games.length, "Games", data.games.length ? `including Cricket` : ""],
      [t.players, "Players", ""],
      [fmtTotalTime(t.seconds), "Time at the board", ""],
      [num(t.darts), "X01 darts thrown", `Average ${num(t.average, 1)}`],
      [t.n180, "180s", t.highest ? `Highest round ${t.highest}` : ""],
      [r.best_average ? num(r.best_average.value, 1) : "-", "Best game average", r.best_average],
    ];
    els.kpis.innerHTML = tiles
      .map(([value, label, sub]) => `<div class="kpi"><div class="kpi-value">${escapeHtml(value)}</div><div class="kpi-label">${label}</div>${sub ? `<div class="kpi-sub">${typeof sub === "object" ? playerLink(sub) : escapeHtml(sub)}</div>` : ""}</div>`)
      .join("");
  }

  /** Keep each rule's average and checkout rate together on narrow screens. */
  function outCell(stats) {
    const avg = stats?.average == null ? "-" : num(stats.average, 1);
    const rate = stats ? pct(stats.co_hits, stats.co_opps) : "-";
    return `<td class="num">${avg}<br><small class="text-muted">${rate}</small></td>`;
  }

  /** Render the overall rankings with separate X01 finishing rules. */
  function renderStandings() {
    els.standingsPanel.hidden = !data.standings.length;
    if (!data.standings.length) {
      els.standings.innerHTML = "";
      return;
    }
    standingsToggle.hidden = data.standings.length <= 10;
    const expanded = standingsToggle.getAttribute("aria-expanded") === "true";
    standingsToggle.textContent = expanded ? "Show top 10" : "Show all players";
    const rows = data.standings.slice(0, expanded ? data.standings.length : 10)
      .map((p, i) => {
        const form = p.form.map((r) => `<span class="form-box ${r === "W" ? "w" : ""}">${r}</span>`).join("");
        return `<tr><td class="name"><div class="nm"><span class="rank">${i + 1}.</span><span>${playerLink(p)}</span></div></td>
          <td class="num hide-sm">${p.games}</td><td class="num">${p.wins}</td><td class="num">${num(p.win_rate, 0)}%</td>
          <td class="num">${p.average ? num(p.average, 1) : "-"}</td>
          ${outCell(p.by_out?.single)}${outCell(p.by_out?.double)}
          <td class="num hide-sm">${p.best_avg ? num(p.best_avg, 1) : "-"}</td>
          <td class="num hide-sm">${p.n180}</td><td class="num hide-sm">${p.highest || "-"}</td><td class="hide-sm"><span class="form-boxes">${form}</span></td></tr>`;
      })
      .join("");
    els.standings.innerHTML = `<div class="table-wrap" style="overflow-x:auto"><table class="stat-table">
      <thead><tr><th>Player</th><th class="num hide-sm">Games</th><th class="num">Wins</th><th class="num">Win %</th><th class="num">Avg</th>
      <th class="num">Single out<br><small>Avg / CO%</small></th>
      <th class="num">Double out<br><small>Avg / CO%</small></th>
      <th class="num hide-sm">Best avg</th><th class="num hide-sm">180s</th><th class="num hide-sm">High</th><th class="hide-sm">Form</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  standingsToggle.addEventListener("click", () => {
    standingsToggle.setAttribute("aria-expanded", String(standingsToggle.getAttribute("aria-expanded") !== "true"));
    renderStandings();
  });

  // Filters -------------------------------------------------------------------
  const typeLabel = (type) => type === "around" ? "Around the World" : type;

  function fillFilters() {
    const keep = { player: els.player.value, type: els.type.value };
    const players = new Map(data.games.flatMap((g) => g.players.map((p) => [p.id, p.name])));
    const playerOptions = [...players].sort((a, b) => a[1].localeCompare(b[1]));
    els.player.innerHTML = '<option value="">All players</option>' + playerOptions.map(([id, name]) => `<option value="${id}">${escapeHtml(name)}</option>`).join("");
    const types = [...new Set(data.games.map((g) => g.type))].sort((a, b) => Number(a) - Number(b));
    els.type.innerHTML = '<option value="">All games</option>' + types.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(typeLabel(t))}</option>`).join("");
    // a reload after a deletion keeps the filters that still exist
    els.player.value = keep.player;
    els.type.value = keep.type;
    els.date.value = dateMode;
  }

  function periodStart(value) {
    const days = { "7d": 7, "30d": 30, "12m": 365 }[value];
    return days ? data.server_time - days * 86400 : 0;
  }

  function haystack(game) {
    const d = dateParts(game.end_ts);
    return [game.id, typeLabel(game.type), game.format, d.day, d.time, new Date(game.end_ts * 1000).toISOString().slice(0, 10), ...game.players.map((p) => p.name)].join(" ").toLowerCase();
  }

  function applyFilters() {
    const query = els.search.value.trim().toLowerCase();
    const playerId = els.player.value;
    const type = els.type.value;
    const since = periodStart(els.period.value);
    filtered = data.games.filter(
      (g) => (!query || haystack(g).includes(query)) && (!type || g.type === type) && g.end_ts >= since && (!playerId || g.players.some((p) => String(p.id) === playerId))
    );
    const sorters = {
      newest: (a, b) => b.end_ts - a.end_ts,
      oldest: (a, b) => a.end_ts - b.end_ts,
      longest: (a, b) => b.duration - a.duration,
      shortest: (a, b) => a.duration - b.duration,
      average: (a, b) => bestAverage(b) - bestAverage(a),
    };
    filtered.sort(sorters[els.sort.value] || sorters.newest);
    shown = PAGE_SIZE;
    renderList();
  }

  // Game list -----------------------------------------------------------------
  const tournamentById = (id) => (data.tournaments || []).find((t) => t.id === id);
  const gamesOfTournament = (id) => data.games.filter((g) => g.tournament_id === id);

  function tournamentTag(game) {
    const t = game.tournament_id ? tournamentById(game.tournament_id) : null;
    return t ? `<small class="g-tournament"><i class="fas fa-trophy"></i><span>${escapeHtml(t.name)}</span></small>` : "";
  }

  function chipsHtml(game) {
    return game.players
      .map((p) => `<span class="chip ${p.id === game.winner_id ? "winner" : ""}">${p.id === game.winner_id ? '<i class="fas fa-trophy"></i>' : ""}<span class="chip-name">${playerLink(p)}</span><span class="chip-score">${score(game, p)}</span></span>`)
      .join("");
  }

  function gameHtml(game) {
    const d = dateParts(game.end_ts);
    const chips = chipsHtml(game);
    const winner = game.players.find((p) => p.id === game.winner_id) || game.players[0];
    const format = game.sets > 1 ? `${game.format} ${game.sets} sets, ${game.legs} legs` : `${game.format} ${game.legs} leg${game.legs === 1 ? "" : "s"}`;
    const around = game.type === "around";
    const cricket = game.type === "cricket";
    const metric = winner ? (around ? winner.points : num(winner.average, cricket ? 2 : 1)) : "–";
    const metricLabel = around ? "targets hit" : cricket ? "winner MPR" : game.winner_id ? "winner avg" : "avg";
    return `<article class="game" data-id="${escapeHtml(game.id)}">
      <div class="game-row">
        <div class="g-date"><b>${escapeHtml(d.day)}</b><small>${escapeHtml(d.time)} &middot; ${fmtDuration(game.duration)} min</small></div>
        <div class="g-players">${chips}</div>
        <div class="g-meta"><span class="type-badge">${escapeHtml(typeLabel(game.type))}</span><small>${escapeHtml(format)}</small>${tournamentTag(game)}</div>
        <div class="g-avg"><b>${metric}</b><small>${metricLabel}</small></div>
        <button type="button" class="chev" aria-label="Toggle details" aria-expanded="false"><i class="fas fa-chevron-down"></i></button>
      </div>
      <div class="game-details" hidden></div>
    </article>`;
  }

  function detailsHtml(game) {
    if (game.type === "around") {
      const rows = game.players.map((p) => `<tr class="${p.id === game.winner_id ? "win" : ""}"><td class="name">${playerLink(p)}</td><td class="num">${p.points}</td><td class="num">${p.darts}</td><td class="num">${p.legs_won}</td><td class="num">${p.sets_won}</td></tr>`).join("");
      return `<div class="table-wrap"><table class="stat-table"><thead><tr><th>Player</th><th class="num">Targets hit</th><th class="num">Darts</th><th class="num">Legs won</th><th class="num">Sets won</th></tr></thead><tbody>${rows}</tbody></table></div>
        <div class="game-facts"><span>${escapeHtml(game.checkin)} · ${escapeHtml(game.checkout)}</span><span>Duration <b>${fmtDuration(game.duration)} min</b></span></div>
        <div class="game-actions"><a class="btn btn-sm btn-outline-primary" href="gameCompletionStats.html?gameId=${encodeURIComponent(game.id)}"><i class="fas fa-chart-column me-2"></i>Full details</a>
        <button type="button" class="btn btn-sm btn-outline-primary send-mail"><i class="fas fa-envelope me-2"></i>E-mail report</button><span class="send-result"></span>
        <button type="button" class="btn btn-sm btn-outline-danger delete-game ms-auto"><i class="fas fa-trash me-2"></i>Delete</button></div>`;
    }
    if (game.type === "cricket") {
      const rows = game.players.map((p) => `<tr class="${p.id === game.winner_id ? "win" : ""}"><td class="name">${playerLink(p)}</td><td class="num">${num(p.average, 2)}</td><td class="num">${p.points}</td><td class="num">${p.darts}</td><td class="num">${p.legs_won}-${p.legs_lost}</td></tr>`).join("");
      return `<div class="table-wrap"><table class="stat-table"><thead><tr><th>Player</th><th class="num">MPR</th><th class="num">Points</th><th class="num">Darts</th><th class="num">Legs</th></tr></thead><tbody>${rows}</tbody></table></div>
        <div class="game-facts"><span>Variant <b>${escapeHtml(game.checkout)}</b></span><span>Duration <b>${fmtDuration(game.duration)} min</b></span></div>
        <div class="game-actions"><a class="btn btn-sm btn-outline-primary" href="gameCompletionStats.html?gameId=${encodeURIComponent(game.id)}"><i class="fas fa-chart-column me-2"></i>Cricket statistics</a>
        <button type="button" class="btn btn-sm btn-outline-primary send-mail"><i class="fas fa-envelope me-2"></i>E-mail report</button><span class="send-result"></span>
        <button type="button" class="btn btn-sm btn-outline-danger delete-game ms-auto"><i class="fas fa-trash me-2"></i>Delete</button></div>`;
    }
    const withSets = game.sets > 1;
    const rows = game.players
      .map(
        (p) => `<tr class="${p.id === game.winner_id ? "win" : ""}">
        <td class="name"><div class="nm">${p.id === game.winner_id ? '<i class="fas fa-trophy" style="color:#7ee7b9"></i>' : ""}<span>${playerLink(p)}</span></div></td>
        <td class="num">${num(p.average, 1)}</td><td class="num">${p.darts}</td><td class="num">${p.highest || "-"}</td>
        <td class="num">${p.n180}</td><td class="num">${p.n100}</td><td class="num">${p.n60}</td>
        <td class="num">${p.co_opps ? `${pct(p.co_hits, p.co_opps)} <small class="text-muted">(${p.co_hits}/${p.co_opps})</small>` : "-"}</td>
        <td class="num">${p.legs_won}-${p.legs_lost}</td>${withSets ? `<td class="num">${p.sets_won}-${p.sets_lost}</td>` : ""}</tr>`
      )
      .join("");
    const start = dateParts(game.start_ts);
    const end = dateParts(game.end_ts);
    const legsPlayed = game.players.reduce((sum, p) => sum + p.legs_won, 0);
    return `<div class="table-wrap"><table class="stat-table">
      <thead><tr><th>Player</th><th class="num">Avg</th><th class="num">Darts</th><th class="num">High</th><th class="num">180</th><th class="num">100+</th><th class="num">60+</th>
      <th class="num">Checkout</th><th class="num">Legs</th>${withSets ? '<th class="num">Sets</th>' : ""}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="game-facts">
        <span>Rules <b>check-in ${escapeHtml(game.checkin)}, checkout ${escapeHtml(game.checkout)}</b></span>
        <span>Played <b>${escapeHtml(start.day)} ${escapeHtml(start.time)} - ${escapeHtml(end.time)}</b></span>
        <span>Duration <b>${fmtDuration(game.duration)} min</b></span>
        <span>Legs <b>${legsPlayed}</b></span>
      </div>
      <div class="game-actions">
        <a class="btn btn-sm btn-outline-primary" href="gameCompletionStats.html?gameId=${encodeURIComponent(game.id)}"><i class="fas fa-chart-column me-2"></i>Full details</a>
        <button type="button" class="btn btn-sm btn-outline-primary send-mail"><i class="fas fa-envelope me-2"></i>E-mail report</button>
        <span class="send-result"></span>
        <button type="button" class="btn btn-sm btn-outline-danger delete-game ms-auto"><i class="fas fa-trash me-2"></i>Delete</button>
      </div>`;
  }

  function renderList() {
    els.loading.classList.add("d-none");
    const visible = filtered.slice(0, shown);
    els.list.innerHTML = visible.map(gameHtml).join("");
    const total = data.games.length;
    els.count.textContent = total ? (filtered.length === total ? `${total} games` : `${filtered.length} of ${total} games`) : "";
    const none = filtered.length === 0;
    els.empty.classList.toggle("d-none", !none);
    if (none) {
      els.emptyTitle.textContent = total ? "No games match your filters" : "No games yet";
      els.emptyText.textContent = total ? "Change the search or the filters above." : "Finished games show up here with their statistics.";
    }
    const left = filtered.length - visible.length;
    els.more.classList.toggle("d-none", left <= 0);
    els.more.textContent = `Show ${Math.min(left, PAGE_SIZE)} more (${left} left)`;
  }

  // Tournaments ---------------------------------------------------------------
  const STATUS = { setup: "Setup", running: "Running", finished: "Finished", aborted: "Aborted" };
  const formatName = (format) => String(format || "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

  function tournamentTs(t) {
    const ts = Date.parse(String(t.created_at).replace(" ", "T"));
    return Number.isNaN(ts) ? 0 : Math.floor(ts / 1000);
  }

  function tournamentHtml(t) {
    const games = gamesOfTournament(t.id);
    const d = dateParts(tournamentTs(t));
    const winner = t.winner ? `<span class="chip winner"><i class="fas fa-trophy"></i><span class="chip-name">${playerLink({ id: t.winner_id, name: t.winner })}</span></span>` : "";
    return `<article class="game tournament" data-tid="${t.id}">
      <div class="game-row">
        <div class="g-date"><b>${escapeHtml(t.name)}</b><small>${escapeHtml(d.day)} &middot; ${escapeHtml(formatName(t.format))}</small></div>
        <div class="g-players">${winner}<span class="chip"><span class="chip-name">${t.players} players</span></span></div>
        <div class="g-meta"><span class="type-badge t-status t-${escapeHtml(t.status)}">${escapeHtml(STATUS[t.status] || t.status)}</span><small>${t.done} of ${t.total} matches</small></div>
        <div class="g-avg"><b>${games.length}</b><small>games</small></div>
        <button type="button" class="chev" aria-label="Toggle details" aria-expanded="false"><i class="fas fa-chevron-down"></i></button>
      </div>
      <div class="game-details" hidden></div>
    </article>`;
  }

  function tournamentDetailsHtml(t) {
    const games = gamesOfTournament(t.id).sort((a, b) => a.end_ts - b.end_ts);
    const rows = games
      .map((g) => {
        const d = dateParts(g.end_ts);
        const winner = g.players.find((p) => p.id === g.winner_id) || g.players[0];
        return `<li class="t-game"><span class="t-when">${escapeHtml(d.day)} <small>${escapeHtml(d.time)}</small></span><span class="g-players">${chipsHtml(g)}</span><span class="t-avg">${winner ? num(winner.average, 1) : "-"}<small>avg</small></span></li>`;
      })
      .join("");
    return `<ul class="t-games">${rows || '<li class="t-empty">No games played yet.</li>'}</ul>
      <div class="game-actions">
        <a class="btn btn-sm btn-outline-primary" href="tournament.html?id=${t.id}"><i class="fas fa-sitemap me-2"></i>Open tournament</a>
        <button type="button" class="btn btn-sm btn-outline-danger delete-tournament ms-auto"><i class="fas fa-trash me-2"></i>Delete tournament</button>
      </div>`;
  }

  function renderTournaments() {
    const list = data.tournaments || [];
    els.tournamentsPanel.hidden = list.length === 0;
    els.tournamentCount.textContent = list.length ? `${list.length} tournament${list.length === 1 ? "" : "s"}` : "";
    els.tournamentList.innerHTML = list.map(tournamentHtml).join("");
  }

  // Deleting ------------------------------------------------------------------
  let pendingDelete = null;

  function askDelete(request) {
    pendingDelete = request;
    els.deleteTitle.textContent = request.title;
    els.deleteText.textContent = request.text;
    els.deleteWarn.textContent = request.warn || "";
    els.deleteWarn.classList.toggle("d-none", !request.warn);
    els.deleteError.classList.add("d-none");
    els.deleteConfirm.disabled = false;
    els.deleteConfirm.lastChild.textContent = request.button;
    bootstrap.Modal.getOrCreateInstance(els.modal).show();
  }

  function askDeleteGame(game) {
    const names = game.players.map((p) => p.name).join(" vs ");
    const d = dateParts(game.end_ts);
    const t = game.tournament_id ? tournamentById(game.tournament_id) : null;
    if (t) {
      const count = gamesOfTournament(t.id).length;
      askDelete({
        title: "Delete tournament?",
        text: `${names} (${d.day} ${d.time}) is a game of the tournament "${t.name}". The tournament cannot continue without it.`,
        warn: `The whole tournament and its ${count} game${count === 1 ? "" : "s"} will be deleted and taken out of the statistics.`,
        button: "Delete tournament",
        body: { game_id: game.id },
        done: `Tournament "${t.name}" deleted.`,
      });
      return;
    }
    askDelete({
      title: "Delete game?",
      text: `${names} (${d.day} ${d.time}).`,
      warn: "The game is taken out of the statistics of its players (standings, averages, records, all-time values).",
      button: "Delete game",
      body: { game_id: game.id },
      done: "Game deleted.",
    });
  }

  function askDeleteTournament(t) {
    const count = gamesOfTournament(t.id).length;
    askDelete({
      title: "Delete tournament?",
      text: `"${t.name}" with ${count} game${count === 1 ? "" : "s"}${t.status === "running" ? ". It is still running" : ""}.`,
      warn: "The tournament and its games are taken out of the statistics of the players.",
      button: "Delete tournament",
      body: { tournament_id: t.id },
      done: `Tournament "${t.name}" deleted.`,
    });
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const request = pendingDelete;
    els.deleteConfirm.disabled = true;
    try {
      const response = await fetch("./php/deleteGame.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.body),
      });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      bootstrap.Modal.getOrCreateInstance(els.modal).hide();
      pendingDelete = null;
      showNotice(request.done);
      await load();
    } catch (error) {
      els.deleteError.textContent = `Not deleted: ${error.message}`;
      els.deleteError.classList.remove("d-none");
      els.deleteConfirm.disabled = false;
    }
  }

  let noticeTimer = null;
  function showNotice(text) {
    els.notice.textContent = text;
    els.notice.classList.remove("d-none");
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => els.notice.classList.add("d-none"), 6000);
  }

  function toggleDetails(article, build) {
    const details = article.querySelector(".game-details");
    const open = details.hidden;
    if (open && !details.innerHTML) details.innerHTML = build();
    details.hidden = !open;
    article.classList.toggle("open", open);
    article.querySelector(".chev").setAttribute("aria-expanded", String(open));
  }

  // Events --------------------------------------------------------------------
  els.list.addEventListener("click", async (event) => {
    const send = event.target.closest(".send-mail");
    const article = event.target.closest(".game");
    if (!article) return;
    const game = data.games.find((g) => g.id === article.dataset.id);

    if (event.target.closest(".delete-game")) {
      askDeleteGame(game);
      return;
    }

    if (send) {
      const result = article.querySelector(".send-result");
      send.disabled = true;
      result.className = "send-result text-muted";
      result.textContent = "Sending...";
      try {
        const response = await fetch("./php/emailGameStats.php", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ gameId: game.id }),
        });
        const json = await response.json();
        if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
        result.className = "send-result text-success";
        result.textContent = `Sent to ${json.recipients} recipient${json.recipients === 1 ? "" : "s"}.`;
      } catch (error) {
        result.className = "send-result text-danger";
        result.textContent = error.message;
      }
      send.disabled = false;
      return;
    }

    if (!event.target.closest("a") && event.target.closest(".game-row")) toggleDetails(article, () => detailsHtml(game));
  });

  els.tournamentList.addEventListener("click", (event) => {
    const article = event.target.closest(".game");
    if (!article) return;
    const t = tournamentById(Number(article.dataset.tid));
    if (event.target.closest(".delete-tournament")) askDeleteTournament(t);
    else if (!event.target.closest("a") && event.target.closest(".game-row")) toggleDetails(article, () => tournamentDetailsHtml(t));
  });

  els.deleteConfirm.addEventListener("click", confirmDelete);
  els.modal.addEventListener("hidden.bs.modal", () => {
    pendingDelete = null;
  });

  els.more.addEventListener("click", () => {
    shown += PAGE_SIZE;
    renderList();
  });
  let searchTimer = null;
  els.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFilters, 150);
  });
  [els.player, els.type, els.period, els.sort].forEach((el) => el.addEventListener("change", applyFilters));
  els.date.addEventListener("change", () => {
    dateMode = els.date.value;
    localStorage.setItem("dateFormat", dateMode);
    window.DartScoratorPreferences?.save("dateFormat", dateMode);
    renderKpis();
    renderTournaments();
    renderList();
  });

  // Start ---------------------------------------------------------------------
  async function load() {
    try {
      const response = await fetch("./php/gameHistory.php", { cache: "no-store" });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      data = json;
      renderKpis();
      renderStandings();
      renderTournaments();
      fillFilters();
      applyFilters();
    } catch (error) {
      els.loading.classList.add("d-none");
      els.error.textContent = `The games could not be loaded: ${error.message}`;
      els.error.classList.remove("d-none");
    }
  }

  load();
})();
