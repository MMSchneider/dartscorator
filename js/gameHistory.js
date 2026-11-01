// Game History page (gameStats.html): totals, standings and the list of all games with filters and per-game details.
// Data: php/gameHistory.php. A game can be e-mailed from its details (php/emailGameStats.php).
(function () {
  const PAGE_SIZE = 15;
  const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const $ = (id) => document.getElementById(id);
  const els = {
    error: $("history-error"), kpis: $("kpis"), standingsPanel: $("standings-panel"), standings: $("standings"),
    search: $("filter-search"), player: $("filter-player"), type: $("filter-type"), period: $("filter-period"),
    sort: $("filter-sort"), date: $("filter-date"), count: $("result-count"), loading: $("loading"), list: $("game-list"),
    empty: $("empty"), emptyTitle: $("empty-title"), emptyText: $("empty-text"), more: $("show-more"),
  };

  let data = null;
  let filtered = [];
  let shown = PAGE_SIZE;
  let dateMode = localStorage.getItem("dateFormat") || "german";

  const escapeHtml = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
      [t.games, "Games", t.first_ts ? `since ${dateParts(t.first_ts).day}` : ""],
      [t.players, "Players", ""],
      [fmtTotalTime(t.seconds), "Time at the board", ""],
      [num(t.darts), "Darts thrown", `Average ${num(t.average, 1)}`],
      [t.n180, "180s", t.highest ? `Highest round ${t.highest}` : ""],
      [r.best_average ? num(r.best_average.value, 1) : "-", "Best game average", r.best_average ? r.best_average.name : ""],
    ];
    els.kpis.innerHTML = tiles
      .map(([value, label, sub]) => `<div class="kpi"><div class="kpi-value">${escapeHtml(value)}</div><div class="kpi-label">${label}</div>${sub ? `<div class="kpi-sub">${escapeHtml(sub)}</div>` : ""}</div>`)
      .join("");
  }

  function renderStandings() {
    if (!data.standings.length) return;
    els.standingsPanel.hidden = false;
    const rows = data.standings
      .map((p, i) => {
        const form = p.form.map((r) => `<span class="form-box ${r === "W" ? "w" : ""}">${r}</span>`).join("");
        return `<tr><td class="name"><div class="nm"><span class="rank">${i + 1}.</span><span>${escapeHtml(p.name)}</span></div></td>
          <td class="num hide-sm">${p.games}</td><td class="num">${p.wins}</td><td class="num">${num(p.win_rate, 0)}%</td>
          <td class="num">${p.average ? num(p.average, 1) : "-"}</td><td class="num hide-sm">${p.best_avg ? num(p.best_avg, 1) : "-"}</td>
          <td class="num hide-sm">${p.n180}</td><td class="num hide-sm">${p.highest || "-"}</td><td class="hide-sm"><span class="form-boxes">${form}</span></td></tr>`;
      })
      .join("");
    els.standings.innerHTML = `<div class="table-wrap" style="overflow-x:auto"><table class="stat-table">
      <thead><tr><th>Player</th><th class="num hide-sm">Games</th><th class="num">Wins</th><th class="num">Win %</th><th class="num">Avg</th>
      <th class="num hide-sm">Best avg</th><th class="num hide-sm">180s</th><th class="num hide-sm">High</th><th class="hide-sm">Form</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  // Filters -------------------------------------------------------------------
  function fillFilters() {
    els.player.innerHTML = '<option value="">All players</option>' + data.standings.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("");
    const types = [...new Set(data.games.map((g) => g.type))].sort((a, b) => Number(a) - Number(b));
    els.type.innerHTML = '<option value="">All games</option>' + types.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");
    els.date.value = dateMode;
  }

  function periodStart(value) {
    const days = { "7d": 7, "30d": 30, "12m": 365 }[value];
    return days ? data.server_time - days * 86400 : 0;
  }

  function haystack(game) {
    const d = dateParts(game.end_ts);
    return [game.id, game.type, game.format, d.day, d.time, new Date(game.end_ts * 1000).toISOString().slice(0, 10), ...game.players.map((p) => p.name)].join(" ").toLowerCase();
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
  function gameHtml(game) {
    const d = dateParts(game.end_ts);
    const chips = game.players
      .map((p) => `<span class="chip ${p.id === game.winner_id ? "winner" : ""}">${p.id === game.winner_id ? '<i class="fas fa-trophy"></i>' : ""}<span class="chip-name">${escapeHtml(p.name)}</span><span class="chip-score">${score(game, p)}</span></span>`)
      .join("");
    const winner = game.players.find((p) => p.id === game.winner_id) || game.players[0];
    const format = game.sets > 1 ? `${game.format} ${game.sets} sets, ${game.legs} legs` : `${game.format} ${game.legs} leg${game.legs === 1 ? "" : "s"}`;
    return `<article class="game" data-id="${escapeHtml(game.id)}">
      <button type="button" class="game-row" aria-expanded="false">
        <div class="g-date"><b>${escapeHtml(d.day)}</b><small>${escapeHtml(d.time)} &middot; ${fmtDuration(game.duration)} min</small></div>
        <div class="g-players">${chips}</div>
        <div class="g-meta"><span class="type-badge">${escapeHtml(game.type)}</span><small>${escapeHtml(format)}</small></div>
        <div class="g-avg"><b>${winner ? num(winner.average, 1) : "-"}</b><small>${game.winner_id ? "winner avg" : "avg"}</small></div>
        <i class="fas fa-chevron-down chev"></i>
      </button>
      <div class="game-details" hidden></div>
    </article>`;
  }

  function detailsHtml(game) {
    const withSets = game.sets > 1;
    const rows = game.players
      .map(
        (p) => `<tr class="${p.id === game.winner_id ? "win" : ""}">
        <td class="name"><div class="nm">${p.id === game.winner_id ? '<i class="fas fa-trophy" style="color:#7ee7b9"></i>' : ""}<span>${escapeHtml(p.name)}</span></div></td>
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

  // Events --------------------------------------------------------------------
  els.list.addEventListener("click", async (event) => {
    const send = event.target.closest(".send-mail");
    const article = event.target.closest(".game");
    if (!article) return;
    const game = data.games.find((g) => g.id === article.dataset.id);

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

    if (event.target.closest(".game-row")) {
      const details = article.querySelector(".game-details");
      const open = details.hidden;
      if (open && !details.innerHTML) details.innerHTML = detailsHtml(game);
      details.hidden = !open;
      article.classList.toggle("open", open);
      article.querySelector(".game-row").setAttribute("aria-expanded", String(open));
    }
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
    renderKpis();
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
