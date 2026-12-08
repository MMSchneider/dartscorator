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

// Game report page (gameCompletionStats.html). Data: php/gameReportData.php, e-mail: php/emailGameStats.php.
(function () {
  const COLORS = ["#4c9aff", "#34c98b", "#f5a623", "#a78bfa", "#ff5d6c", "#2dbed2"];
  const ICONS = {
    trophy: "fa-trophy", up: "fa-arrow-trend-up", down: "fa-arrow-trend-down", star: "fa-star", bullseye: "fa-bullseye",
    target: "fa-crosshairs", versus: "fa-people-arrows", fire: "fa-fire", flag: "fa-flag-checkered", clock: "fa-clock",
  };
  const $ = (id) => document.getElementById(id);

  let data = null;

  const escapeHtml = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n, d = 0) => Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const pad = (n) => String(n).padStart(2, "0");
  const fmtDateTime = (ts) =>
    new Date(ts * 1000).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const fmtDate = (ts) => new Date(ts * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const fmtDuration = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`);
  const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const colorOf = (id) => COLORS[Math.max(0, data.players.findIndex((p) => p.id === id)) % COLORS.length];
  const icon = (name) => `<i class="fas ${ICONS[name] || "fa-circle-info"}"></i>`;
  const formBoxes = (form) => `<span class="form-boxes">${form.map((r) => `<span class="form-box ${r === "W" ? "w" : ""}">${r}</span>`).join("")}</span>`;
  const ordinal = (n) => {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };
  const delta = (value, d = 1, unit = "") => {
    if (Math.abs(value) < Math.pow(10, -d) / 2) return `<span class="delta">=</span>`;
    return value > 0
      ? `<span class="trend-up"><i class="fas fa-arrow-up"></i>${num(value, d)}${unit}</span>`
      : `<span class="trend-down"><i class="fas fa-arrow-down"></i>${num(Math.abs(value), d)}${unit}</span>`;
  };

  // Loading -------------------------------------------------------------------
  async function load() {
    const gameId = new URLSearchParams(location.search).get("gameId");
    try {
      const response = await fetch(`./php/gameReportData.php${gameId ? `?gameId=${encodeURIComponent(gameId)}` : ""}`, { cache: "no-store" });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      data = json;
      history.replaceState(null, "", `?gameId=${encodeURIComponent(data.game.id)}`);
      renderAll();
      $("content").hidden = false;
    } catch (error) {
      $("gr-error").textContent = `The game could not be loaded: ${error.message}`;
      $("gr-error").classList.remove("d-none");
      $("gr-mail").disabled = true;
    }
    $("loading").classList.add("d-none");
  }

  function renderAll() {
    if (["cricket", "around"].includes(data.game.type)) {
      renderTargetReport();
      renderNav();
      return;
    }
    renderResult();
    renderHeroes();
    renderHighlights();
    renderNumbers();
    renderCompare();
    renderUsual();
    renderScoring();
    renderTrend();
    renderH2H();
    renderStanding();
    renderNav();
  }

  function renderTargetReport() {
    const g = data.game;
    const around = g.type === "around";
    const name = around ? "Around the World" : "Cricket";
    const rules = around ? `${g.direction} · ${g.finish}` : g.variant;
    const winner = data.players.find((p) => p.won);
    const scoreOf = (p) => g.sets > 1 ? p.sets_won : p.legs_won;
    $("result").innerHTML = `<div class="result-head"><div class="result-trophy"><i class="fas fa-trophy"></i></div>
      <div><div class="result-title">${winner ? escapeHtml(winner.name) + " wins" : `${name} game`}</div>
      <div class="result-sub">${name} · ${escapeHtml(rules)} · ${fmtDateTime(g.end_ts)}</div></div>
      <div class="result-id">Game ${data.nav.number} of ${data.nav.total}<small>${escapeHtml(g.id)}</small></div></div>
      <div class="scoreboard">${data.players.map((p) => `<div class="score-card ${p.won ? "winner" : ""}" style="--pc:${colorOf(p.id)}"><div class="score-name">${escapeHtml(p.name)}</div><div class="score-value">${scoreOf(p)}</div><div class="score-label">${g.sets > 1 ? "sets" : "legs"}</div></div>`).join('<div class="score-sep">:</div>')}</div>`;
    $("numbers").innerHTML = [
      [fmtDuration(g.duration), "Duration"], [g.legs_total, "Legs played"], [g.darts_total, "Darts entered"],
    ].map(([v, label]) => `<div class="kpi"><div class="kpi-value">${escapeHtml(v)}</div><div class="kpi-label">${label}</div></div>`).join("");
    const targets = [20, 19, 18, 17, 16, 15, 25];
    const rows = around ? [
      ["Targets hit", (p) => p.hits], ["Darts thrown", (p) => p.darts],
      ["Hit rate", (p) => p.darts ? `${num(100 * p.hits / p.darts, 1)}%` : "–"],
      ["Legs won", (p) => p.legs_won], ...(g.sets > 1 ? [["Sets won", (p) => p.sets_won]] : []),
    ] : [
      ["Marks per round", (p) => num(p.mpr, 2)], ["Marks", (p) => p.marks],
      ...(g.variant === "No score" ? [] : [["Points", (p) => p.points]]),
      ["Darts entered", (p) => p.darts], ["Legs won", (p) => p.legs_won],
      ...(g.sets > 1 ? [["Sets won", (p) => p.sets_won]] : []),
      ...targets.map((target) => [target === 25 ? "Bull hits" : `${target} hits`, (p) => p.target_hits_available ? p.target_hits[target] || 0 : "–"]),
    ];
    const description = around ? "Each hit on the current target advances one step." : "Target hits count singles, doubles and triples once each. Misses are omitted from target counts.";
    $("compare").innerHTML = `<div class="muted-note">${description}</div>
      <div class="compare-wrap"><table class="stat-table compare-table"><thead><tr><th>Metric</th>${data.players.map((p) => `<th class="num" style="--pc:${colorOf(p.id)}">${escapeHtml(p.name)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(([label, value]) => `<tr><td class="name">${escapeHtml(label)}</td>${data.players.map((p) => `<td class="num">${escapeHtml(value(p))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    for (const id of ["heroes", "highlights", "versus-usual", "scoring", "trend", "h2h", "standing"]) {
      const element = $(id);
      if (element) element.closest("section").hidden = true;
    }
    const comparisonHeading = $("compare").closest("section").querySelector("h2");
    if (comparisonHeading) comparisonHeading.textContent = `${name} statistics`;
    const comparisonHint = $("compare").closest("section").querySelector(".panel-hint-inline");
    if (comparisonHint) comparisonHint.textContent = around ? "Totals across all legs." : "Hits on 15–20 and Bull; no individual darts.";
  }

  // Result banner -------------------------------------------------------------
  function renderResult() {
    const g = data.game;
    const winner = data.players.find((p) => p.id === g.winner_id);
    const useSets = g.sets > 1;
    const scoreOf = (p) => (useSets ? p.sets_won : p.legs_won);
    const opponents = data.players.filter((p) => p !== winner);
    let title = "Game finished";
    let sub = "";
    if (winner) {
      title = `${escapeHtml(winner.name)} wins`;
      const second = data.players.find((p) => p !== winner);
      sub = data.players.length === 2 && second && scoreOf(winner) > scoreOf(second)
        ? `${scoreOf(winner)} ${useSets ? "sets" : "legs"} to ${scoreOf(second)} against ${escapeHtml(second.name)}`
        : data.players.length === 2 && second
          ? `against ${escapeHtml(second.name)}`
          : `against ${opponents.length} opponent${opponents.length === 1 ? "" : "s"}`;
    }
    const scores = data.players
      .map((p) => `<div class="score-card ${p.won ? "winner" : ""}" style="--pc:${colorOf(p.id)}">
          <div class="score-name">${p.won ? '<i class="fas fa-trophy"></i>' : ""}<span>${escapeHtml(p.name)}</span></div>
          <div class="score-value">${scoreOf(p)}</div>
          <div class="score-label">${useSets ? "sets" : "legs"}${useSets ? ` &middot; ${p.legs_won} legs` : ""}</div></div>`)
      .join('<div class="score-sep">:</div>');
    const meta = [
      ["fa-bullseye", g.type],
      ["fa-flag-checkered", `${g.format} &middot; ${g.sets} set${g.sets === 1 ? "" : "s"} &middot; ${g.legs} leg${g.legs === 1 ? "" : "s"}`],
      ["fa-right-to-bracket", `Check-in: ${escapeHtml(g.checkin)}`],
      ["fa-right-from-bracket", `Check-out: ${escapeHtml(g.checkout)}`],
      ...(g.duration > 0 ? [["fa-clock", `${fmtDuration(g.duration)} min`]] : []),
      ["fa-calendar", fmtDateTime(g.end_ts)],
    ]
      .map(([ic, text]) => `<span class="meta-chip"><i class="fas ${ic}"></i>${text}</span>`)
      .join("");
    $("result").innerHTML = `<div class="result-head">
        <div class="result-trophy"><i class="fas ${winner ? "fa-trophy" : "fa-flag-checkered"}"></i></div>
        <div><div class="result-title">${title}</div><div class="result-sub">${sub}</div></div>
        <div class="result-id">Game ${data.nav.number} of ${data.nav.total}<small>${escapeHtml(g.id)}</small></div></div>
      <div class="scoreboard">${scores}</div>
      <div class="meta-row">${meta}</div>`;
  }

  // Player cards --------------------------------------------------------------
  function renderHeroes() {
    $("heroes").innerHTML = data.players
      .map((p) => {
        const diff = p.prev && p.prev.games >= 1 && p.darts >= 9 && p.prev.average > 0 ? delta(p.average - p.prev.average, 1) : "";
        const badge = p.won
          ? '<span class="badge-streak"><i class="fas fa-trophy me-1"></i>Winner</span>'
          : `<span class="badge-place">${ordinal(p.rank)} place</span>`;
        return `<article class="hero" style="--pc:${colorOf(p.id)}">
          <div class="hero-top"><div class="avatar">${escapeHtml(initials(p.name))}</div>
            <div style="min-width:0"><div class="hero-name">${escapeHtml(p.name)}</div>
            <div class="hero-sub">${p.total ? `${p.total.games} game${p.total.games === 1 ? "" : "s"} in total` : ""}</div></div></div>
          <div class="hero-stats">
            <div><b>${p.darts ? num(p.average, 1) : "-"} ${diff}</b><span>3-dart avg</span></div>
            <div><b>${p.highest || "-"}</b><span>Highest</span></div>
            <div><b>${p.co_opps ? num(p.co_rate, 0) + "%" : "-"}</b><span>Checkout</span></div>
            <div><b>${p.n180}</b><span>180s</span></div>
          </div>
          <div class="hero-form">${p.total ? formBoxes(p.total.form) : ""}${badge}</div>
        </article>`;
      })
      .join("");
  }

  function renderHighlights() {
    const items = data.insights.length
      ? data.insights.map((i) => `<div class="insight">${icon(i.icon)}<span>${escapeHtml(i.text)}</span></div>`).join("")
      : '<div class="muted-note">No special highlights in this game.</div>';
    const half = Math.ceil(data.insights.length / 2);
    const split = data.insights.length >= 6;
    const column = (list) => `<div class="subcard" style="--pc:#4c9aff">${list}</div>`;
    if (split) {
      const html = data.insights.map((i) => `<div class="insight">${icon(i.icon)}<span>${escapeHtml(i.text)}</span></div>`);
      $("highlights").innerHTML = column(html.slice(0, half).join("")) + column(html.slice(half).join(""));
    } else {
      $("highlights").innerHTML = column(items);
    }
  }

  // The game in numbers -------------------------------------------------------
  function renderNumbers() {
    const g = data.game;
    let durationSub = "";
    if (data.avg_duration && data.similar_games >= 3 && g.duration > 0) {
      const diff = ((g.duration - data.avg_duration) / data.avg_duration) * 100;
      durationSub = Math.abs(diff) < 10 ? `about average (${fmtDuration(data.avg_duration)})` : `${num(Math.abs(diff), 0)}% ${diff > 0 ? "longer" : "shorter"} than usual`;
    }
    const best = data.players.reduce((a, b) => (b.highest > a.highest ? b : a), data.players[0]);
    const tiles = [
      [g.duration ? fmtDuration(g.duration) : "-", "Duration", durationSub],
      [num(g.darts_total), "Darts thrown", `${num(g.darts_total / 3, 0)} rounds`],
      [g.legs_total, "Legs played", g.sets > 1 ? `${g.sets} sets` : ""],
      [g.darts_total ? num(g.average, 1) : "-", "Game average", "all players"],
      [g.n180, "180s", g.n180 ? "" : "none this time"],
      [g.highest || "-", "Highest round", g.highest ? best.name : ""],
    ];
    $("numbers").innerHTML = tiles
      .map(([value, label, sub]) => `<div class="kpi"><div class="kpi-value">${escapeHtml(value)}</div><div class="kpi-label">${label}</div>${sub ? `<div class="kpi-sub">${escapeHtml(sub)}</div>` : ""}</div>`)
      .join("");
  }

  // Comparison ----------------------------------------------------------------
  function renderCompare() {
    const P = data.players;
    const g = data.game;
    const rows = [
      ["Result", (p) => (p.won ? 1 : 0), (v, p) => (v ? '<i class="fas fa-trophy text-warning me-1"></i>Winner' : ordinal(p.rank)), "max"],
      ...(g.sets > 1 ? [["Sets won - lost", (p) => p.sets_won, (v, p) => `${p.sets_won} - ${p.sets_lost}`, "max"]] : []),
      ["Legs won - lost", (p) => p.legs_won, (v, p) => `${p.legs_won} - ${p.legs_lost}`, "max"],
      ["3-dart average", (p) => (p.darts ? p.average : null), (v) => num(v, 1), "max"],
      ["Highest round", (p) => p.highest, (v) => v, "max"],
      ["180s", (p) => p.n180, (v) => v, "max"],
      ["Rounds of 100+", (p) => p.n100, (v) => v, "max"],
      ["Rounds of 60+", (p) => p.n60, (v) => v, "max"],
      ["Checkout rate", (p) => (p.co_opps ? p.co_rate : null), (v, p) => `${num(v, 0)}% <small class="text-muted">(${p.co_hits}/${p.co_opps})</small>`, "max"],
      ["Darts thrown", (p) => p.darts, (v) => num(v), null],
      ["Points scored", (p) => p.points, (v) => num(v), null],
    ];
    const head = `<tr><th>&nbsp;</th>${P.map((p) => `<th class="num" style="--pc:${colorOf(p.id)}"><span class="swatch"></span>${escapeHtml(p.name)}</th>`).join("")}</tr>`;
    const body = rows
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
    $("compare").innerHTML = `<div class="compare-wrap"><table class="stat-table compare-table"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }

  // Compared with the history before the game ---------------------------------
  function renderUsual() {
    $("versus-usual").innerHTML = data.players
      .map((p) => {
        const prev = p.prev;
        let body;
        if (!prev || prev.games < 1) {
          body = '<div class="muted-note">This was the first recorded game of the player, so there is nothing to compare with yet.</div>';
        } else {
          const line = (label, now, before, d, better) => {
            if (now === null || before === null || before === undefined || Number.isNaN(now)) return "";
            const diff = now - before;
            return `<tr><td>${label}</td><td class="num"><b>${num(now, d)}</b></td><td class="num muted">${num(before, d)}</td><td class="num">${better === false ? "" : delta(diff, d)}</td></tr>`;
          };
          body = `<table class="mini-table usual"><thead><tr><th></th><th class="num">This game</th><th class="num">Before</th><th class="num">+/-</th></tr></thead><tbody>
            ${p.darts >= 9 && prev.average > 0 ? line("3-dart avg", p.average, prev.average, 1) : ""}
            ${p.highest ? line("Highest", p.highest, prev.highest, 0) : ""}
            ${p.co_opps && prev.co_opps ? line("Checkout %", p.co_rate, prev.co_rate, 0) : ""}
            ${line("Win rate %", p.total.win_rate, prev.win_rate, 1)}
            </tbody></table>
            <div class="muted-note usual-note">Before = ${prev.games} earlier game${prev.games === 1 ? "" : "s"}; best average then ${num(prev.best_avg, 1)}${p.darts >= 9 && p.average > prev.best_avg && prev.best_avg > 0 ? ' <span class="badge-streak">new best</span>' : ""}.</div>`;
        }
        return `<div class="subcard" style="--pc:${colorOf(p.id)}"><div class="subcard-title"><span class="swatch"></span>${escapeHtml(p.name)}</div>${body}</div>`;
      })
      .join("");
  }

  // Scoring profile -----------------------------------------------------------
  function renderScoring() {
    const rows = data.players
      .map((p) => {
        const d = p.distribution;
        const total = Math.max(1, d.rounds);
        const seg = (cls, value, label) => `<i class="${cls}" style="width:${(value / total) * 100}%" title="${label}: ${value} (${num((value / total) * 100, 1)}%)"></i>`;
        return `<div class="stack-row"><div class="stack-name" style="color:${colorOf(p.id)}">${escapeHtml(p.name)}</div>
          <div class="stack">${seg("s180", d.r180, "180")}${seg("s100", d.r100, "100-179")}${seg("s60", d.r60, "60-99")}${seg("srest", d.rest, "Under 60")}</div>
          <div class="stack-figures"><span><b>${d.r180}</b> x 180</span><span><b>${d.r100}</b> x 100-179</span><span><b>${d.r60}</b> x 60-99</span><span><b>${d.rest}</b> under 60</span><span>of <b>${num(d.rounds)}</b> rounds</span></div></div>`;
      })
      .join("");
    $("scoring").innerHTML = `${rows}<div class="stack-legend"><span style="--k:#f5a623">180</span><span style="--k:#a78bfa">100-179</span><span style="--k:#4c9aff">60-99</span><span style="--k:#3a4558">Under 60</span></div>`;
  }

  // Trend chart ---------------------------------------------------------------
  function renderTrend() {
    const box = $("trend");
    const series = data.players.map((p) => ({ p, color: colorOf(p.id), pts: p.series })).filter((s) => s.pts.length);
    $("trend-legend").innerHTML = data.players.map((p) => `<span style="--pc:${colorOf(p.id)}"><i class="swatch"></i>${escapeHtml(p.name)}</span>`).join("");
    if (!series.length) {
      box.innerHTML = '<div class="muted-note">Not enough darts thrown to show an average.</div>';
      return;
    }
    const W = Math.max(280, box.clientWidth || 600);
    const H = W < 520 ? 240 : 300;
    const m = { l: 44, r: 14, t: 14, b: 30 };
    const all = series.flatMap((s) => s.pts);
    const values = all.map((x) => x.avg);
    const minV = Math.max(0, Math.floor((Math.min(...values) - 5) / 10) * 10);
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
    const hits = [];
    series.forEach((s) => {
      svg += `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${s.pts.map((pt) => `${x(pt.ts)},${y(pt.avg)}`).join(" ")}"/>`;
      s.pts.forEach((pt) => {
        svg += `<circle cx="${x(pt.ts)}" cy="${y(pt.avg)}" r="4.5" fill="${pt.won ? s.color : "#171b22"}" stroke="${s.color}" stroke-width="2"/>`;
        if (pt.current) svg += `<circle cx="${x(pt.ts)}" cy="${y(pt.avg)}" r="9" fill="none" stroke="#fff" stroke-width="2"/>`;
        hits.push({ cx: x(pt.ts), cy: y(pt.avg), s, pt });
      });
    });
    svg += '<circle id="trend-focus" r="9" fill="none" stroke="#fff" stroke-width="2" opacity="0"/>';
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Average over the last games">${svg}</svg><div class="chart-tip" hidden></div>`;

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
      tip.innerHTML = `<b style="color:${best.s.color}">${num(best.pt.avg, 1)}</b> ${escapeHtml(best.s.p.name)}<br>${fmtDate(best.pt.ts)} &middot; ${escapeHtml(best.pt.type)}<br>${best.pt.won ? "Won" : "Lost"}${best.pt.current ? " &middot; this game" : ""}`;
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
  let resizeTimer = null;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => data && !["cricket", "around"].includes(data.game.type) && renderTrend(), 120);
  }).observe($("trend"));

  // Head to head --------------------------------------------------------------
  function renderH2H() {
    $("h2h-panel").hidden = data.pairs.length === 0;
    const byId = Object.fromEntries(data.players.map((p) => [p.id, p]));
    $("h2h").innerHTML = data.pairs
      .map((pair) => {
        const a = byId[pair.a];
        const b = byId[pair.b];
        const decided = pair.a_wins + pair.b_wins;
        const share = decided ? (pair.a_wins / decided) * 100 : 50;
        const lead = pair.a_wins === pair.b_wins ? "Level" : `${escapeHtml((pair.a_wins > pair.b_wins ? a : b).name)} leads`;
        return `<div class="subcard h2h-card">
          <div class="h2h-names"><span style="color:${colorOf(a.id)}">${escapeHtml(a.name)}</span><span style="color:${colorOf(b.id)}">${escapeHtml(b.name)}</span></div>
          <div class="h2h-score"><b>${pair.a_wins}</b><span>:</span><b>${pair.b_wins}</b></div>
          <div class="h2h-bar"><i style="width:${share}%;background:${colorOf(a.id)}"></i><i style="width:${100 - share}%;background:${colorOf(b.id)}"></i></div>
          <div class="muted-note">${lead} &middot; ${pair.games} game${pair.games === 1 ? "" : "s"} together</div></div>`;
      })
      .join("");
  }

  // Standing ------------------------------------------------------------------
  function renderStanding() {
    const rows = [...data.players]
      .filter((p) => p.total)
      .sort((a, b) => a.total.standing - b.total.standing)
      .map((p) => {
        const t = p.total;
        const streak = t.streak.length >= 2 ? `<span class="badge-streak">${t.streak.type === "W" ? "<i class=\"fas fa-fire me-1\"></i>" : ""}${t.streak.length}${t.streak.type}</span>` : "";
        return `<tr><td class="name"><span class="nm"><span class="rank">${t.standing}</span><a style="color:${colorOf(p.id)}" href="playerStats.html?players=${p.id}">${escapeHtml(p.name)}</a></span></td>
          <td class="num">${t.games}</td><td class="num">${t.wins}</td><td class="num">${num(t.win_rate, 0)}%</td>
          <td class="num">${num(t.average, 1)}</td><td class="num hide-sm">${num(t.best_avg, 1)}</td>
          <td class="num hide-sm">${t.highest}</td><td class="num hide-sm">${t.n180}</td><td>${formBoxes(t.form)} ${streak}</td></tr>`;
      })
      .join("");
    const ids = data.players.map((p) => p.id).join(",");
    $("standing").innerHTML = `<div class="compare-wrap"><table class="stat-table"><thead><tr><th>Player</th><th class="num">Games</th><th class="num">Wins</th><th class="num">Win %</th>
      <th class="num">Avg</th><th class="num hide-sm">Best avg</th><th class="num hide-sm">Highest</th><th class="num hide-sm">180s</th><th>Form</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="standing-link"><a href="playerStats.html?players=${ids}" class="btn btn-sm btn-outline-primary"><i class="fas fa-chart-line me-2"></i>Compare these players in detail</a></div>`;
  }

  // Previous / next game ------------------------------------------------------
  function renderNav() {
    const link = (el, id) => {
      if (id) {
        el.href = `gameCompletionStats.html?gameId=${encodeURIComponent(id)}`;
        el.classList.remove("disabled");
        el.removeAttribute("aria-disabled");
      } else {
        el.removeAttribute("href");
        el.classList.add("disabled");
        el.setAttribute("aria-disabled", "true");
      }
    };
    link($("nav-prev"), data.nav.prev);
    link($("nav-next"), data.nav.next);
    $("nav-pos").textContent = `Game ${data.nav.number} of ${data.nav.total}`;
  }

  // E-mail --------------------------------------------------------------------
  $("gr-mail").addEventListener("click", async () => {
    const status = $("gr-mail-status");
    const button = $("gr-mail");
    button.disabled = true;
    status.innerHTML = '<div class="alert alert-secondary"><span class="spinner-border spinner-border-sm me-2"></span>Sending the e-mail...</div>';
    try {
      const response = await fetch("./php/emailGameStats.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId: data.game.id }),
      });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      status.innerHTML = `<div class="alert alert-success"><i class="fas fa-circle-check me-2"></i>Sent to ${json.recipients} recipient${json.recipients === 1 ? "" : "s"}: the administrator, and the players of this game that have an e-mail address (blind copy).</div>`;
    } catch (error) {
      status.innerHTML = `<div class="alert alert-danger"><strong>Not sent:</strong> ${escapeHtml(error.message)}</div>`;
    }
    button.disabled = false;
    setTimeout(() => (status.innerHTML = ""), 12000);
  });

  load();
})();
