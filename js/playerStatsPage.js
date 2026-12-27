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

// Player Statistics page (playerStats.html). Data: php/playerStatsData.php, e-mail: php/emailPlayerStats.php.
(function () {
  const COLORS = ["#4c9aff", "#34c98b", "#f5a623", "#a78bfa", "#ff5d6c", "#2dbed2"];
  const ICONS = {
    trophy: "fa-trophy", up: "fa-arrow-trend-up", down: "fa-arrow-trend-down", star: "fa-star", bullseye: "fa-bullseye",
    target: "fa-crosshairs", versus: "fa-people-arrows", fire: "fa-fire", flag: "fa-flag-checkered", clock: "fa-clock",
  };
  const $ = (id) => document.getElementById(id);

  let data = null;
  let players = null; // ids shown; null = let the server decide (selected players)
  let period = "all";

  const escapeHtml = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  /** Keep the comparison period when opening an individual profile. */
  function playerLink(p) {
    if (!p.id || (data.selected.length === 1 && data.selected[0] === p.id)) return escapeHtml(p.name);
    return `<a class="player-link" href="playerStats.html?playerId=${encodeURIComponent(p.id)}&amp;period=${period}">${escapeHtml(p.name)}</a>`;
  }

  /** Escape the surrounding note and link only the named opponent. */
  function insightText(note) {
    const other = note.opponent;
    const start = other ? note.text.lastIndexOf(other.name) : -1;
    if (start < 0) return escapeHtml(note.text);
    return escapeHtml(note.text.slice(0, start)) + playerLink(other) + escapeHtml(note.text.slice(start + other.name.length));
  }

  const num = (n, d = 0) => Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const pad = (n) => String(n).padStart(2, "0");
  const fmtDate = (ts) => new Date(ts * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const fmtDuration = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`);
  const fmtTime = (s) => (s >= 3600 ? num(s / 3600, 1) + " h" : Math.round(s / 60) + " min");
  const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const colorAt = (index) => COLORS[index % COLORS.length];
  const colorOf = (id) => colorAt(Math.max(0, data.selected.indexOf(id)));
  const icon = (name) => `<i class="fas ${ICONS[name] || "fa-circle-info"}"></i>`;
  const formBoxes = (form) => `<span class="form-boxes">${form.map((r) => `<span class="form-box ${r === "W" ? "w" : ""}">${r}</span>`).join("")}</span>`;

  // Loading -------------------------------------------------------------------
  async function load() {
    $("loading").classList.remove("d-none");
    try {
      const query = new URLSearchParams({ period });
      if (players) query.set("players", players.join(","));
      const response = await fetch(`./php/playerStatsData.php?${query}`, { cache: "no-store" });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      data = json;
      players = data.selected;
      period = data.period;
      history.replaceState(null, "", `?players=${players.join(",")}&period=${period}`);
      $("ps-error").classList.add("d-none");
      renderAll();
    } catch (error) {
      $("ps-error").textContent = `The statistics could not be loaded: ${error.message}`;
      $("ps-error").classList.remove("d-none");
    }
    $("loading").classList.add("d-none");
  }

  /** Keep lifetime counts available when a selected period contains no games. */
  function renderAll() {
    renderControls();
    const none = data.profiles.length === 0;
    renderFieldCharts();
    $("content").classList.toggle("lifetime-only", none);
    $("content").hidden = none && $("field-panel").hidden;
    $("empty").classList.toggle("d-none", !none);
    if (none) {
      $("empty-title").textContent = "No games to show";
      $("empty-text").textContent = data.selected.length
        ? "The chosen players have no finished games in this period."
        : "Choose at least one player above.";
      return;
    }
    renderHeroes();
    renderHighlights();
    renderTrend();
    renderCompare();
    renderHeatmaps();
    renderScoring();
    renderSignatures();
    renderByType();
    renderActivity();
    renderH2H();
    renderRecords();
    renderTournaments();
    renderRecent();
  }

  // Controls ------------------------------------------------------------------
  function renderControls() {
    $("player-chips").innerHTML = data.all_players
      .map((p) => {
        const on = data.selected.includes(p.id);
        const style = on ? `style="--pc:${colorOf(p.id)}"` : "";
        return `<button type="button" class="pchip ${on ? "on" : ""}" data-id="${p.id}" aria-pressed="${on}" ${style}><span class="swatch"></span>${escapeHtml(p.name)}<small>${p.games}</small></button>`;
      })
      .join("");
    $("period").innerHTML = Object.entries(data.periods).map(([value, label]) => `<option value="${value}" ${value === data.period ? "selected" : ""}>${escapeHtml(label)}</option>`).join("");
  }

  $("player-chips").addEventListener("click", (event) => {
    const chip = event.target.closest(".pchip");
    if (!chip) return;
    const id = Number(chip.dataset.id);
    const next = players.includes(id) ? players.filter((p) => p !== id) : [...players, id];
    if (next.length === 0) return; // keep at least one player
    players = next;
    load();
  });
  $("period").addEventListener("change", () => {
    period = $("period").value;
    load();
  });

  // Player cards --------------------------------------------------------------
  function renderHeroes() {
    $("heroes").innerHTML = data.profiles
      .map((p) => {
        const trend = p.trend === null ? "" : p.trend >= 0 ? ` <span class="trend-up"><i class="fas fa-arrow-up"></i>${num(p.trend, 1)}</span>` : ` <span class="trend-down"><i class="fas fa-arrow-down"></i>${num(Math.abs(p.trend), 1)}</span>`;
        const streak = p.streak.type === "W" && p.streak.length >= 2 ? `<span class="badge-streak"><i class="fas fa-fire me-1"></i>${p.streak.length} wins in a row</span>` : "";
        return `<article class="hero" style="--pc:${colorOf(p.id)}">
          <div class="hero-top"><div class="avatar">${escapeHtml(initials(p.name))}</div>
            <div style="min-width:0"><div class="hero-name">${playerLink(p)}</div>
            <div class="hero-sub">#${p.rank} of ${p.players_total} &middot; ${p.games} game${p.games === 1 ? "" : "s"}</div></div></div>
          <div class="hero-stats">
            <div><b>${p.darts ? num(p.average, 1) : "-"}${trend}</b><span>3-dart avg</span></div>
            <div><b>${num(p.win_rate, 0)}%</b><span>Win rate</span></div>
            <div><b>${p.wins}-${p.losses}</b><span>Won-lost</span></div>
            <div><b>${p.highest || "-"}</b><span>Highest</span></div>
          </div>
          <div class="hero-form">${formBoxes(p.form)}${streak}</div>
        </article>`;
      })
      .join("");
  }

  function renderHighlights() {
    $("highlights").innerHTML = data.profiles
      .map((p) => {
        const items = p.insights.length
          ? p.insights.map((i) => `<div class="insight">${icon(i.icon)}<span>${insightText(i)}</span></div>`).join("")
          : '<div class="muted-note">Play a few more games to see highlights.</div>';
        return `<div class="subcard" style="--pc:${colorOf(p.id)}"><div class="subcard-title"><span class="swatch"></span>${playerLink(p)}</div>${items}</div>`;
      })
      .join("");
  }

  // Trend chart ---------------------------------------------------------------
  function renderTrend() {
    const box = $("trend");
    const windowN = Number($("trend-window").value);
    const series = data.profiles.map((p) => ({ p, color: colorOf(p.id), pts: p.series.slice(-windowN) })).filter((s) => s.pts.length);
    $("trend-legend").innerHTML = data.profiles.map((p) => `<span style="--pc:${colorOf(p.id)}"><i class="swatch"></i>${playerLink(p)}</span>`).join("");
    if (!series.length) {
      box.innerHTML = '<div class="muted-note">Not enough games yet.</div>';
      return;
    }
    const W = Math.max(280, box.clientWidth || 600);
    const H = W < 520 ? 240 : 300;
    const m = { l: 44, r: 14, t: 14, b: 30 };
    const all = series.flatMap((s) => s.pts);
    const values = all.map((x) => x.avg);
    let minV = Math.max(0, Math.floor((Math.min(...values) - 5) / 10) * 10);
    let maxV = Math.ceil((Math.max(...values) + 5) / 10) * 10;
    if (maxV - minV < 20) maxV = minV + 20;
    const minT = Math.min(...all.map((x) => x.ts));
    const maxT = Math.max(...all.map((x) => x.ts));
    const x = (t) => (maxT === minT ? m.l + (W - m.l - m.r) / 2 : m.l + ((t - minT) / (maxT - minT)) * (W - m.l - m.r));
    const y = (v) => m.t + (H - m.t - m.b) * (1 - (v - minV) / (maxV - minV));

    const step = maxV - minV <= 40 ? 10 : 20;
    let svg = "";
    for (let v = minV; v <= maxV; v += step) {
      svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="#2a303b" stroke-width="1"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end" fill="#9aa4b2" font-size="12">${v}</text>`;
    }
    const ticks = maxT === minT ? [minT] : [minT, minT + (maxT - minT) / 2, maxT];
    ticks.forEach((t, i) => {
      const anchor = ticks.length === 1 ? "middle" : i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle";
      const label = new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: maxT - minT > 86400 * 200 ? "2-digit" : undefined });
      svg += `<text x="${x(t)}" y="${H - 8}" text-anchor="${anchor}" fill="#9aa4b2" font-size="12">${label}</text>`;
    });
    if (series.length === 1) {
      svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(series[0].p.average)}" y2="${y(series[0].p.average)}" stroke="${series[0].color}" stroke-dasharray="5 5" stroke-opacity=".55"/>`;
    }
    const hits = [];
    series.forEach((s) => {
      svg += `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${s.pts.map((pt) => `${x(pt.ts)},${y(pt.avg)}`).join(" ")}"/>`;
      s.pts.forEach((pt) => {
        svg += `<circle cx="${x(pt.ts)}" cy="${y(pt.avg)}" r="4.5" fill="${pt.won ? s.color : "#171b22"}" stroke="${s.color}" stroke-width="2"/>`;
        hits.push({ cx: x(pt.ts), cy: y(pt.avg), s, pt });
      });
    });
    svg += '<circle id="trend-focus" r="9" fill="none" stroke="#fff" stroke-width="2" opacity="0"/>';
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Average per game">${svg}</svg><div class="chart-tip" hidden></div>`;

    const tip = box.querySelector(".chart-tip");
    const focus = box.querySelector("#trend-focus");
    const svgEl = box.querySelector("svg");
    const move = (event) => {
      const rect = svgEl.getBoundingClientRect();
      const px = ((event.clientX - rect.left) / rect.width) * W;
      const py = ((event.clientY - rect.top) / rect.height) * H;
      let best = null;
      let bestD = 30 * 30;
      hits.forEach((h) => {
        const d = (h.cx - px) ** 2 + (h.cy - py) ** 2;
        if (d < bestD) {
          bestD = d;
          best = h;
        }
      });
      if (!best) {
        tip.hidden = true;
        focus.setAttribute("opacity", "0");
        return;
      }
      focus.setAttribute("cx", best.cx);
      focus.setAttribute("cy", best.cy);
      focus.setAttribute("opacity", "1");
      tip.innerHTML = `<b style="color:${best.s.color}">${num(best.pt.avg, 1)}</b> ${escapeHtml(best.s.p.name)}<br>${fmtDate(best.pt.ts)} &middot; ${escapeHtml(best.pt.type)}<br>${best.pt.won ? "Won" : "Lost"}${best.pt.opponents.length ? " vs " + escapeHtml(best.pt.opponents.join(", ")) : ""}`;
      tip.hidden = false;
      const left = Math.min(Math.max(8, (best.cx / W) * rect.width - 90), rect.width - tip.offsetWidth - 8);
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(0, (best.cy / H) * rect.height - tip.offsetHeight - 14)}px`;
    };
    svgEl.addEventListener("pointermove", move);
    svgEl.addEventListener("pointerdown", move);
    svgEl.addEventListener("pointerleave", () => {
      tip.hidden = true;
      focus.setAttribute("opacity", "0");
    });
  }
  $("trend-window").addEventListener("change", () => data && renderTrend());
  let resizeTimer = null;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => data && data.profiles.length && renderTrend(), 120);
  }).observe($("trend"));

  // Comparison ----------------------------------------------------------------
  /** Compare each rule independently, leaving missing samples unranked. */
  function renderCompare() {
    const P = data.profiles;
    const rules = [["single", "Single out"], ["double", "Double out"]];
    const sections = [
      ["Results", [
        ["Rank", (p) => p.rank, (v, p) => `#${v} of ${p.players_total}`, "min"],
        ["Games played", (p) => p.games, (v) => num(v), null],
        ["Wins", (p) => p.wins, (v) => num(v), "max"],
        ["Win rate", (p) => p.win_rate, (v) => num(v, 0) + "%", "max"],
        ["Best winning streak", (p) => p.best_streak, (v) => v + (v === 1 ? " game" : " games"), "max"],
        ["Time at the board", (p) => p.seconds, (v) => fmtTime(v), null],
      ]],
      ["Averages", [
        ["3-dart average", (p) => (p.darts ? p.average : null), (v) => num(v, 1), "max"],
        ...rules.map(([key, label]) => [label + " average", (p) => p.by_out?.[key].average, (v) => num(v, 1), "max"]),
        ["Last 5 games", (p) => p.recent_avg, (v) => num(v, 1), "max"],
        ["Best game", (p) => (p.best_avg ? p.best_avg : null), (v) => num(v, 1), "max"],
        ["Darts per leg", (p) => p.darts_per_leg, (v) => num(v, 1), "min"],
      ]],
      ["Scoring", [
        ["Highest round", (p) => p.highest, (v) => v, "max"],
        ["180s", (p) => p.n180, (v) => v, "max"],
        ["Rounds of 100+", (p) => p.n100, (v) => v, "max"],
        ["Rounds of 60+", (p) => p.n60, (v) => v, "max"],
        ["60+ share of rounds", (p) => (p.darts ? p.rate60 : null), (v) => num(v, 0) + "%", "max"],
        ["Darts thrown", (p) => p.darts, (v) => num(v), null],
        ["Points scored", (p) => p.points, (v) => num(v), null],
      ]],
      ["Checkouts and legs", [
        ["Checkout rate", (p) => (p.co_opps ? p.co_rate : null), (v, p) => `${num(v, 0)}% <small class="text-muted">(${p.co_hits}/${p.co_opps})</small>`, "max"],
        ...rules.map(([key, label]) => [
          label + " checkout rate", (p) => p.by_out?.[key].co_rate,
          (v, p) => {
            const stats = p.by_out[key];
            return `${num(v, 0)}% <small class="text-muted">(${stats.co_hits}/${stats.co_opps})</small>`;
          }, "max",
        ]),
        ["Legs won - lost", (p) => p.legs_won - p.legs_lost, (v, p) => `${p.legs_won} - ${p.legs_lost}`, "max"],
        ["Sets won - lost", (p) => (p.sets_won + p.sets_lost ? p.sets_won - p.sets_lost : null), (v, p) => `${p.sets_won} - ${p.sets_lost}`, "max"],
      ]],
    ];
    const head = `<tr><th>&nbsp;</th>${P.map((p) => `<th class="num" style="--pc:${colorOf(p.id)}"><span class="swatch"></span>${playerLink(p)}</th>`).join("")}</tr>`;
    const body = sections
      .map(([title, rows]) => {
        const html = rows
          .map(([label, value, format, better]) => {
            const values = P.map(value);
            const numeric = values.filter((v) => v !== null && v !== undefined && !Number.isNaN(v));
            let best = null;
            if (P.length > 1 && better && numeric.length > 1 && new Set(numeric).size > 1) best = better === "max" ? Math.max(...numeric) : Math.min(...numeric);
            const cells = P.map((p, i) => {
              const v = values[i];
              const text = v === null || v === undefined || Number.isNaN(v) ? "-" : format(v, p);
              return `<td class="num ${best !== null && v === best ? "best" : ""}">${text}</td>`;
            }).join("");
            return `<tr><td class="name">${label}</td>${cells}</tr>`;
          })
          .join("");
        return `<tr><td class="sec" colspan="${P.length + 1}">${title}</td></tr>${html}`;
      })
      .join("");
    $("compare").innerHTML = `<div class="compare-wrap"><table class="stat-table compare-table"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }

  // Scoring profile -----------------------------------------------------------
  /** Reuse the result board for every selected profile, including untracked historical games. */
  function renderHeatmaps() {
    const grid = $("player-heatmaps");
    grid.replaceChildren();
    for (const player of data.profiles) {
      const card = document.createElement("article");
      card.className = "subcard";
      card.style.setProperty("--pc", colorOf(player.id));
      card.innerHTML = `<div class="subcard-title"><span class="swatch"></span>${playerLink(player)}</div>
        <div class="dart-heatmap"></div>`;
      window.DartHeatmap.draw(card.lastElementChild, player.heatmap);
      grid.append(card);
    }
  }

  /** Render the same field chart as the email, with optional sorting and accessible counts. */
  function renderFieldCharts() {
    const grid = $("field-charts");
    grid.replaceChildren();
    $("field-panel").hidden = !data.field_hits?.length;
    const t = source => window.DartScoratorLanguage?.text(source) ?? source;
    for (const player of data.field_hits || []) {
      const chart = window.DartHeatmap.fieldChart(player.bins, $("field-sort").value === "hits");
      const card = document.createElement("article");
      card.className = "subcard";
      card.style.setProperty("--pc", colorOf(player.id));
      card.innerHTML = `<div class="subcard-title"><span class="swatch"></span>${playerLink(player)}</div>
        <div class="field-summary">${num(chart.total - chart.misses)} ${escapeHtml(t("hits"))} · ${escapeHtml(t("Misses"))} ${num(chart.misses)}</div>
        ${chart.svg}`;
      const svg = card.querySelector("svg");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", chart.rows.map(row =>
        `${row.field} · ${row.sum} · S ${row.counts[0]} D ${row.counts[1]} T ${row.counts[2]}`).join(", "));
      grid.append(card);
    }
  }
  $("field-sort").addEventListener("change", renderFieldCharts);

  function renderScoring() {
    const rows = data.profiles
      .map((p) => {
        const d = p.distribution;
        const total = Math.max(1, d.rounds);
        const seg = (cls, value, label) => `<i class="${cls}" style="width:${(value / total) * 100}%" title="${label}: ${value} (${num((value / total) * 100, 1)}%)"></i>`;
        return `<div class="stack-row"><div class="stack-name" style="color:${colorOf(p.id)}">${playerLink(p)}</div>
          <div class="stack">${seg("s180", d.r180, "180")}${seg("s100", d.r100, "100-179")}${seg("s60", d.r60, "60-99")}${seg("srest", d.rest, "Under 60")}</div>
          <div class="stack-figures"><span><b>${d.r180}</b> x 180</span><span><b>${d.r100}</b> x 100-179</span><span><b>${d.r60}</b> x 60-99</span><span><b>${d.rest}</b> under 60</span><span>of <b>${num(d.rounds)}</b> rounds</span></div></div>`;
      })
      .join("");
    $("scoring").innerHTML = `${rows}<div class="stack-legend"><span style="--k:#f5a623">180</span><span style="--k:#a78bfa">100-179</span><span style="--k:#4c9aff">60-99</span><span style="--k:#3a4558">Under 60</span></div>`;
  }

  // By game, activity ---------------------------------------------------------
  /** Distinguish untracked combinations from zero hits. Total scores include older games. */
  function renderSignatures() {
    $("signature-visits").innerHTML = data.profiles.map(p => {
      const v = p.signature_visits;
      const rows = [
        ["Classic (26)", "5 · 20 · 1", v?.classic],
        ["Shanghai", "20 · D20 · T20", v?.shanghai],
        ["Champagne", "Bull · Bull · D16", v?.champagne],
        ["Big Fish", "T20 · T20 · Bull", v?.big_fish],
      ].map(([label, darts, count]) => `<tr><td><b>${label}</b></td><td>${darts}</td><td><b>${count ?? "—"}</b></td></tr>`).join("");
      return `<div class="subcard" style="--pc:${colorOf(p.id)}">
        <div class="subcard-title"><span class="swatch"></span>${playerLink(p)}</div>
        <table class="mini-table"><tbody>${rows}</tbody></table>
        <div class="muted-note"><span>Games with combination tracking</span> ${v?.tracked ?? 0} / ${p.games}</div>
        <div class="mt-2"><span>All games in period</span> · <b>${p.n140}</b> × 140 · <b>${p.n180}</b> × 180</div>
      </div>`;
    }).join("");
  }

  /** Group X01 results by starting score for each player. */
  function renderByType() {
    $("by-type").innerHTML = data.profiles
      .map((p) => {
        const rows = p.by_type
          .map((t) => `<tr><td><b>${escapeHtml(t.type)}</b></td><td>${t.games} game${t.games === 1 ? "" : "s"}</td>
            <td><span class="rate-bar"><i style="width:${t.win_rate}%"></i></span>${num(t.win_rate, 0)}%</td><td>${t.darts ? num(t.average, 1) : "-"}</td></tr>`)
          .join("");
        return `<div class="subcard" style="--pc:${colorOf(p.id)}"><div class="subcard-title"><span class="swatch"></span>${playerLink(p)}</div>
          <table class="mini-table"><tbody>${rows}</tbody></table></div>`;
      })
      .join("");
  }

  function renderActivity() {
    const max = Math.max(1, ...data.activity.map((m) => m.games));
    $("activity").innerHTML = data.activity
      .map((m, i) => {
        const showYear = i === 0 || m.label === "Jan";
        return `<div class="month" title="${m.label} ${m.year}: ${m.games} games"><b>${m.games || ""}</b><div class="bar ${m.games ? "" : "zero"}" style="height:${m.games ? Math.max(4, (m.games / max) * 78) : 0}%"></div><span>${m.label}${showYear ? `<br>${String(m.year).slice(-2)}` : ""}</span></div>`;
      })
      .join("");
  }

  // Head to head, records, recent games ---------------------------------------
  function renderH2H() {
    const P = data.profiles;
    if (P.length > 1) {
      const find = (a, b) => data.pairs.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
      const head = `<tr><th>&nbsp;</th>${P.map((p) => `<th class="num" style="--pc:${colorOf(p.id)}"><span style="color:${colorOf(p.id)}">${playerLink(p)}</span></th>`).join("")}</tr>`;
      const rows = P.map((a) => {
        const cells = P.map((b) => {
          if (a.id === b.id) return '<td class="num text-muted">-</td>';
          const pair = find(a.id, b.id);
          if (!pair) return '<td class="num text-muted">&middot;</td>';
          const wins = pair.a === a.id ? pair.a_wins : pair.b_wins;
          const losses = pair.a === a.id ? pair.b_wins : pair.a_wins;
          return `<td class="num ${wins > losses ? "h2h-win" : ""}">${wins} - ${losses}</td>`;
        }).join("");
        return `<tr><td class="name" style="color:${colorOf(a.id)}">${playerLink(a)}</td>${cells}</tr>`;
      }).join("");
      $("h2h-matrix").innerHTML = `<div class="muted-note" style="margin-bottom:.6rem">Wins - losses of the player in the row against the player in the column.</div><div class="compare-wrap"><table class="stat-table"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
    } else {
      $("h2h-matrix").innerHTML = "";
    }
    $("opponents").innerHTML = P.map((p) => {
      const rows = p.opponents.slice(0, 6)
        .map((o) => `<tr><td><b>${playerLink(o)}</b></td><td>${o.wins} - ${o.losses}</td><td><span class="rate-bar"><i style="width:${o.win_rate}%"></i></span>${num(o.win_rate, 0)}%</td></tr>`)
        .join("");
      return `<div class="subcard" style="--pc:${colorOf(p.id)}"><div class="subcard-title"><span class="swatch"></span>${playerLink(p)} against</div>
        ${rows ? `<table class="mini-table"><tbody>${rows}</tbody></table>` : '<div class="muted-note">No games against other players yet.</div>'}</div>`;
    }).join("");
  }

  function renderRecords() {
    $("records").innerHTML = data.profiles
      .map((p) => {
        const r = p.records;
        const line = (ic, label, rec, format) => {
          if (!rec) return "";
          const sub = `${fmtDate(rec.ts)}${rec.opponents && rec.opponents.length ? " &middot; vs " + rec.opponents.map((name, i) => playerLink({ name, id: rec.opponent_ids?.[i] })).join(", ") : ""}`;
          return `<div class="record"><i class="fas ${ic}"></i><div class="record-label">${label}<small>${sub}</small></div><div class="record-value">${format(rec.value)}</div></div>`;
        };
        const streak = p.best_streak >= 2 ? `<div class="record"><i class="fas fa-fire"></i><div class="record-label">Longest winning streak</div><div class="record-value">${p.best_streak}</div></div>` : "";
        return `<div class="subcard" style="--pc:${colorOf(p.id)}"><div class="subcard-title"><span class="swatch"></span>${playerLink(p)}</div>
          ${line("fa-star", "Best game average", r.best_average, (v) => num(v, 1))}
          ${line("fa-bullseye", "Highest round", r.highest_round, (v) => v)}
          ${line("fa-crosshairs", "Most 180s in a game", r.most_180s, (v) => v)}
          ${line("fa-flag-checkered", "Best checkout rate", r.best_checkout, (v) => num(v, 0) + "%")}
          ${streak}</div>`;
      })
      .join("");
  }

  // Titles, finals and the last tournaments of the shown players (only those who took part in a finished tournament)
  function renderTournaments() {
    const records = data.tournaments || {};
    const cards = data.profiles
      .filter((p) => records[p.id] && records[p.id].played > 0)
      .map((p) => {
        const r = records[p.id];
        const place = (rank) => (rank === null ? "-" : rank === 1 ? "Winner" : rank === 2 ? "Runner-up" : `${rank}. place`);
        const recent = r.recent
          .map((t) => `<a class="record" href="tournament.html?id=${t.id}"><i class="fas ${t.rank === 1 ? "fa-trophy" : "fa-medal"}"></i><div class="record-label">${escapeHtml(t.name)}<small>${fmtDate(Date.parse(String(t.finished_at).replace(" ", "T")) / 1000)} &middot; ${t.players} players</small></div><div class="record-value">${place(t.rank)}</div></a>`)
          .join("");
        return `<div class="subcard" style="--pc:${colorOf(p.id)}"><div class="subcard-title"><span class="swatch"></span>${playerLink(p)}</div>
          <div class="hero-stats">
            <div><b>${r.titles}</b><span>Titles</span></div>
            <div><b>${r.finals}</b><span>Finals</span></div>
            <div><b>${r.podiums}</b><span>Podiums</span></div>
            <div><b>${r.played}</b><span>Played</span></div>
          </div>
          <div class="muted-note" style="margin:.5rem 0">Matches won - lost: ${r.wins} - ${r.losses}${r.best_rank !== null ? ` &middot; best place: ${r.best_rank}.` : ""}</div>
          ${recent}</div>`;
      })
      .join("");
    $("tournaments-panel").hidden = !cards;
    $("tournaments").innerHTML = cards;
  }

  function renderRecent() {
    $("recent").innerHTML = data.recent.length
      ? data.recent
          .map((g) => {
            const chips = g.players
              .map((p) => {
                const mine = data.selected.includes(p.id);
                return `<span class="chip ${p.won ? "winner" : ""}" ${mine ? `style="border-color:${colorOf(p.id)}"` : ""}>${p.won ? '<i class="fas fa-trophy"></i>' : ""}<span class="chip-name">${playerLink(p)}</span><span class="chip-score">${p.score}</span></span>`;
              })
              .join("");
            return `<div class="recent-row"><div class="g-date"><b>${fmtDate(g.end_ts)}</b><small>${fmtDuration(g.duration)} min</small></div>
              <div class="g-players">${chips}</div><div class="rt"><span class="type-badge">${escapeHtml(g.type)}</span></div></div>`;
          })
          .join("")
      : '<div class="muted-note">No games in this period.</div>';
  }

  // E-mail --------------------------------------------------------------------
  $("ps-mail").addEventListener("click", async () => {
    const status = $("ps-mail-status");
    const button = $("ps-mail");
    button.disabled = true;
    status.innerHTML = '<div class="alert alert-secondary mb-0"><span class="spinner-border spinner-border-sm me-2"></span>Sending the e-mail...</div>';
    try {
      const response = await fetch("./php/emailPlayerStats.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ players, period }),
      });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      status.innerHTML = `<div class="alert alert-success mb-0"><i class="fas fa-circle-check me-2"></i>Sent to ${json.recipients} recipient${json.recipients === 1 ? "" : "s"}: the administrator, and the chosen players that have an e-mail address (blind copy).</div>`;
    } catch (error) {
      status.innerHTML = `<div class="alert alert-danger mb-0"><strong>Not sent:</strong> ${escapeHtml(error.message)}</div>`;
    }
    button.disabled = false;
    setTimeout(() => (status.innerHTML = ""), 12000);
  });

  // Start ---------------------------------------------------------------------
  const params = new URLSearchParams(location.search);
  const fromUrl = (params.get("players") || params.get("playerId") || "").split(",").map(Number).filter(Boolean);
  if (fromUrl.length) players = fromUrl;
  if (["all", "12m", "30d"].includes(params.get("period"))) period = params.get("period");
  load();
})();
