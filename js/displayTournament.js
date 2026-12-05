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

// Display of a tournament (display.html?t=<id>[&board=<n>]):
//
//   ?t=1            all boards: slides in turn - the live scores of every board (a tile per board), bracket, standings (round robin, groups,
//                   Swiss), highlights and statistics; when the tournament is over first the podium.
//   ?t=1&board=2    one board: js/display.js draws the live game of this board. While the board has nothing to do, the same slides
//                   (without the boards) take over the screen between the games.
//
// Which slides, in which order and for how long: Settings > Display > Slides (php/display_slides.php). The address can override it:
//   &boards=40&bracket=12&standings=8&highlights=10&stats=12&final=15   seconds per slide (0 = skip it)
//   &view=boards|bracket|table|highlights|stats|final                   one slide only, no rotation (all boards)
//   &slides=off|idle|always                                             one board: slides never / between the games / always
//
// Data: php/tournament.php (draw, matches, statistics) every 3 seconds and, for all boards, php/live_state.php?tournament=<id> (long polling).
(function () {
  "use strict";

  const channel = window.DartScoratorChannel;
  const tid = channel.allBoards || channel.tournament;
  if (!tid) return;
  const boardNo = channel.board; // null: all boards
  const V = window.TournamentView;
  const esc = V.esc;
  const params = new URLSearchParams(location.search);
  const seconds = (name, fallback) => {
    const value = params.get(name);
    return value !== null && /^\d{1,4}$/.test(value) ? Number(value) : fallback;
  };
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const FORMAT = V.FORMAT;

  document.body.classList.add(boardNo ? "t-board" : "t-all");

  let data = null; // answer of php/tournament.php?action=get
  let live = { boards: {} }; // answer of php/live_state.php?tournament=
  let statuses = null; // match id -> status, to find what changed
  let view = null; // the view that is on screen (null: the scoreboard of the board itself)
  let stats = null; // answer of php/tournament.php?action=stats
  let statsVersion = null;
  let statsRequest = null;
  // the same defaults as the slide settings endpoint, used until the settings are loaded
  let config = {
    order: ["live", "bracket", "table", "highlights", "stats"],
    slides: { live: { on: true, seconds: 40 }, bracket: { on: true, seconds: 12 }, table: { on: true, seconds: 8 }, highlights: { on: true, seconds: 10 }, stats: { on: true, seconds: 12 }, final: { on: true, seconds: 15 } },
    board_mode: "idle",
  };
  const boardEventReaders = new Map();

  // ---------------------------------------------------------------- helpers
  function roundName(m) {
    if (m.round_name) return m.round_name;
    return m.stage === "3" ? "Third place" : `Round ${m.round}`;
  }
  const nameOf = (id) => {
    const p = data.players.find((x) => x.id === id);
    return p ? p.name : "?";
  };
  const rule = (g) =>
    g && g.type ? `${g.type} · ${g.format === "Best of" ? "Best of" : "First to"} ${g.legs} leg${g.legs > 1 ? "s" : ""}${g.sets > 1 ? `, ${g.sets} sets` : ""}` : "";
  const settingsRule = (s) => (s && s.gameType ? rule({ type: s.gameType, format: s.gameFormat, legs: s.numLegs, sets: s.numSets }) : "");

  // The next match of every board that has nothing to do: matches that were assigned to the board first, then the free ones in draw order
  function nextMatches() {
    const ready = data.matches
      .filter((m) => m.status === "ready")
      .sort((a, b) => a.round - b.round || (a.stage === "3") - (b.stage === "3") || a.slot - b.slot);
    const taken = new Set();
    const result = {};
    const busy = (n) => data.matches.some((m) => m.status === "running" && m.board === n);
    for (let n = 1; n <= data.tournament.boards; n++) {
      if (busy(n)) continue;
      const mine = ready.find((m) => m.board === n && !taken.has(m.id));
      if (mine) {
        taken.add(mine.id);
        result[n] = mine;
      }
    }
    for (let n = 1; n <= data.tournament.boards; n++) {
      if (busy(n) || result[n]) continue;
      const free = ready.find((m) => !m.board && !taken.has(m.id));
      if (free) {
        taken.add(free.id);
        result[n] = free;
      }
    }
    return result;
  }

  // ---------------------------------------------------------------- banner
  let bannerTimer = null;
  function banner(text, ms = 7000) {
    const el = $("banner");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => el.classList.remove("show"), ms);
  }

  // ---------------------------------------------------------------- top bar
  const SLIDE_LABEL = { live: "Live", bracket: "Bracket", table: "Standings", highlights: "Highlights", stats: "Statistics", final: "Result" };

  function renderTop() {
    const t = data.tournament;
    const chips = [
      ["", t.name],
      ...(boardNo ? [["Board", boardNo]] : []),
      ["", FORMAT[t.format] || t.format],
      ["Matches", `${t.progress.done}/${t.progress.total}`],
      ...(boardNo ? [] : [["Boards", t.boards]]),
    ];
    $("t-info").innerHTML = chips.map(([label, value]) => `<span class="chip">${label ? esc(label) + " " : ""}<b>${esc(value)}</b></span>`).join("");
  }

  function setInfo(html) {
    $("game-info").innerHTML = html;
    $("t-info").innerHTML = html;
  }

  // ---------------------------------------------------------------- tiles of the boards
  const TILE_W = 120;
  const TILE_H = 68;

  function boxes(player) {
    return player.throws
      .map((t) => {
        const text = t.text === 0 || t.text === "0" ? "0" : t.text || "";
        return `<span class="tt-box${t.busted ? " busted" : ""}">${esc(text)}</span>`;
      })
      .join("");
  }

  function liveTile(n, match, st) {
    const g = st.game || {};
    const showSets = Number(g.sets) > 1;
    const rows = st.players
      .map((p) => {
        const win = st.finished && st.winner === p.name;
        return `<div class="tt-row${p.active && !st.finished ? " active" : ""}${win ? " win" : ""}">
          <div class="tt-who">
            <div class="tt-name">${esc(p.name)}${p.started_leg ? '<i class="tt-dot"></i>' : ""}${win ? '<span class="tt-winner">WINNER</span>' : ""}</div>
            <div class="tt-sub">
              <span class="tt-boxes">${boxes(p)}</span>${p.finish && !st.finished ? `<span class="tt-fin">${esc(p.finish)}</span>` : ""}
              <span class="tt-avg">Ø ${Number(p.game_average).toFixed(1)}</span>
              ${p.nine_darter_on && !st.finished ? '<span class="tt-nine" role="img" aria-label="Nine-darter possible" title="Nine-darter possible">9</span>' : ""}
            </div>
          </div>
          <div class="tt-pips">${showSets ? `<span>SETS<b>${p.sets}</b></span>` : ""}<span>LEGS<b>${p.legs}</b></span></div>
          <div class="tt-score">${esc(p.score)}</div>
        </div>`;
      })
      .join("");
    return `<div class="tt-top"><span class="tt-board">BOARD ${n}</span><span class="tt-round">${esc(roundName(match))}</span><span class="tt-rule">${esc(rule(g))} · Leg ${esc(g.leg)}</span></div>${rows}`;
  }

  function idleTile(n, match, label) {
    const body = match
      ? `<div class="tt-label">${esc(label)}</div>
         <div class="tt-vs"><span>${esc(nameOf(match.p1_id))}</span><i>vs</i><span>${esc(nameOf(match.p2_id))}</span></div>
         <div class="tt-round">${esc(roundName(match))}${settingsRule(match.settings) ? ` · ${esc(settingsRule(match.settings))}` : ""}</div>`
      : `<div class="tt-label">${esc(label)}</div>`;
    return `<div class="tt-top"><span class="tt-board">BOARD ${n}</span></div><div class="tt-idle-body">${body}</div>`;
  }

  function tileHtml(n, upcoming) {
    const t = data.tournament;
    const running = data.matches.find((m) => m.status === "running" && m.board === n);
    if (running) {
      const st = live.boards[n];
      // the state of an older match stays in the file: it only counts for this match
      if (st && st.active && st.game_id === `T${tid}M${running.id}` && st.players && st.players.length) return liveTile(n, running, st);
      return idleTile(n, running, "Starting");
    }
    if (t.status === "setup") return idleTile(n, null, "Not started");
    if (t.status !== "running") return idleTile(n, null, "Finished");
    return idleTile(n, upcoming[n], upcoming[n] ? "Next match" : "Free");
  }

  const tileCache = {};
  function renderBoards() {
    const grid = $("tv-boards");
    const count = data.tournament.boards;
    const upcoming = nextMatches();
    if (grid.children.length !== count) {
      grid.innerHTML = Array.from({ length: count }, (_, i) => `<article class="tt" data-board="${i + 1}"></article>`).join("");
      Object.keys(tileCache).forEach((k) => delete tileCache[k]);
    }
    for (let n = 1; n <= count; n++) {
      const html = tileHtml(n, upcoming);
      const tile = grid.children[n - 1];
      if (tileCache[n] !== html) {
        tileCache[n] = html;
        tile.innerHTML = html;
      }
      const row = tile.querySelector(".tt-row.active");
      tile.classList.toggle("live", Boolean(tile.querySelector(".tt-row")));
      tile.classList.toggle("has-active", Boolean(row));
    }
    layoutBoards();
  }

  // As many columns as give the biggest tiles (the same idea as fitBoard in js/display.js)
  function layoutBoards() {
    const grid = $("tv-boards");
    const count = grid.children.length;
    if (!count) return;
    const style = getComputedStyle(grid);
    const gap = parseFloat(style.columnGap) || 0;
    const width = grid.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = grid.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (width <= 0 || height <= 0) return;
    let best = null;
    for (let cols = 1; cols <= count; cols++) {
      const rows = Math.ceil(count / cols);
      const scale = Math.min((width - gap * (cols - 1)) / cols / TILE_W, (height - gap * (rows - 1)) / rows / TILE_H);
      const score = scale * (count % cols === 0 ? 1.1 : 1);
      if (!best || score > best.score * 1.02) best = { cols, rows, scale, score };
    }
    grid.style.setProperty("--cols", best.cols);
    grid.style.setProperty("--rows", best.rows);
    grid.style.setProperty("--u", best.scale.toFixed(2) + "px");
  }

  // ---------------------------------------------------------------- bracket, table, podium
  function fitSvg(container) {
    const svg = container.querySelector("svg");
    if (!svg) return;
    const box = svg.viewBox.baseVal;
    const scale = Math.min(container.clientWidth / box.width, container.clientHeight / box.height);
    if (!(scale > 0)) return;
    svg.style.minWidth = "0";
    svg.style.maxWidth = "none";
    svg.style.width = `${Math.floor(box.width * scale)}px`;
    svg.style.height = `${Math.floor(box.height * scale)}px`;
  }

  function renderBracketView() {
    const el = $("tv-bracket");
    V.renderBracket(el, data);
    fitSvg(el);
  }

  function renderTableView() {
    const el = $("tv-table");
    const done = data.matches.filter((m) => m.status === "finished").sort((a, b) => b.id - a.id).slice(0, 5);
    const next = data.matches.filter((m) => m.status === "ready" || m.status === "running").slice(0, 5);
    const line = (m, withScore) =>
      `<li class="${m.winner_id === m.p1_id ? "p1" : m.winner_id === m.p2_id ? "p2" : ""}"><span>${esc(nameOf(m.p1_id))}</span><b>${withScore ? `${m.p1_legs ?? "-"} : ${m.p2_legs ?? "-"}` : m.status === "running" ? `Board ${m.board || "?"}` : "vs"}</b><span>${esc(nameOf(m.p2_id))}</span></li>`;
    el.innerHTML = `<div class="tv-table-grid"><div class="tv-standings${data.tournament.format === "groups_ko" ? " tv-groups" : ""}"></div>
      <aside class="tv-side">
        ${next.length ? `<h3>Next</h3><ul class="tv-matches">${next.map((m) => line(m, false)).join("")}</ul>` : ""}
        ${done.length ? `<h3>Results</h3><ul class="tv-matches">${done.map((m) => line(m, true)).join("")}</ul>` : ""}
      </aside></div>`;
    if (data.tournament.format === "groups_ko") V.renderGroups(el.querySelector(".tv-standings"), data);
    else V.renderStandings(el.querySelector(".tv-standings"), data);
  }

  const TROPHY =
    '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M20 6h24v4h10v8c0 8-6 14-14 15-2 4-5 6-8 7v8h8v6H24v-6h8v-8c-3-1-6-3-8-7-8-1-14-7-14-15v-8h10zM14 16v2c0 4 3 8 8 9V16zm36 0h-8v11c5-1 8-5 8-9z"/></svg>';

  function renderFinalView() {
    const el = $("tv-final");
    const ranked = data.players.filter((p) => p.final_rank !== null && p.final_rank <= 3).sort((a, b) => a.final_rank - b.final_rank);
    const first = ranked.find((p) => p.final_rank === 1);
    const places = ranked
      .filter((p) => p.final_rank > 1)
      .map((p) => `<div class="tv-place r${p.final_rank}"><span>${p.final_rank}.</span><b>${esc(p.name)}</b></div>`)
      .join("");
    el.innerHTML = `<div class="tv-final"><div class="tv-trophy">${TROPHY}</div>
      <div class="tv-kicker">${esc(data.tournament.name)}</div>
      <div class="tv-champion">${first ? esc(first.name) : "Finished"}</div>
      <div class="tv-sub">${first ? "Winner" : ""}</div><div class="tv-places">${places}</div></div>`;
  }

  // ---------------------------------------------------------------- highlights and statistics (cards and table: js/displaySlides.js)
  const Slides = window.DartScoratorSlides;

  // The statistics change when a match is finished (the tournament version): fetch them again only then
  function ensureStats() {
    if (stats && statsVersion === data.tournament.version) return Promise.resolve(stats);
    if (!statsRequest) {
      const version = data.tournament.version;
      statsRequest = fetch(`php/tournament.php?action=stats&id=${tid}`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error("stats"))))
        .then((json) => {
          stats = json;
          statsVersion = version;
          return stats;
        })
        .catch(() => stats)
        .finally(() => (statsRequest = null));
    }
    return statsRequest;
  }

  function renderHighlightsView() {
    Slides.cardsView($("tv-highlights"), { title: "Highlights", subtitle: data.tournament.name, cards: stats && stats.highlights ? stats.highlights : [] });
  }

  function renderStatsView() {
    const rows = (stats ? stats.players : [])
      .filter((p) => p.games > 0)
      .sort((a, b) => (b.average ?? 0) - (a.average ?? 0))
      .slice(0, 12);
    const top = Math.max(1, ...rows.map((p) => p.average || 0));
    const num = (value, digits = 0) => (value === null || value === undefined ? "–" : Number(value).toFixed(digits));
    Slides.tableView($("tv-stats"), {
      title: "Statistics",
      subtitle: data.tournament.name,
      columns: [{ label: "Average" }, { label: "Best", opt: true }, { label: "180s" }, { label: "High" }, { label: "Checkout", opt: true }, { label: "Legs" }, { label: "W–L", opt: true }],
      barColumn: 0,
      rows: rows.map((p) => ({
        name: p.name,
        bar: ((p.average || 0) / top) * 100,
        cells: [num(p.average, 1), num(p.best_avg, 1), p.n180, p.highest || "–", p.co_rate === null ? "–" : num(p.co_rate, 0) + "%", `${p.legs_won}–${p.legs_lost}`, `${p.wins}–${p.losses}`],
      })),
    });
  }

  // ---------------------------------------------------------------- slides and rotation
  // Settings: which slides, order and seconds (php/display_slides.php). A slide that makes no sense for the format or has no data is skipped.
  const VIEWS = ["boards", "bracket", "table", "highlights", "stats", "final"];
  const hasBracket = (format) => format !== "round_robin" && format !== "swiss";
  const hasTable = (format) => format === "round_robin" || format === "groups_ko" || format === "swiss";
  const SECONDS_PARAM = { live: "boards", bracket: "bracket", table: "standings", highlights: "highlights", stats: "stats", final: "final" };

  function secondsOf(key) {
    const fallback = config.slides[key] && config.slides[key].on ? config.slides[key].seconds : 0;
    return seconds(SECONDS_PARAM[key], fallback);
  }

  function slidesMode() {
    const given = params.get("slides");
    return ["off", "idle", "always"].includes(given) ? given : config.board_mode;
  }

  // [key, seconds] of the slides in turn; empty: nothing to rotate
  function sequence() {
    const t = data.tournament;
    const applies = { live: true, bracket: hasBracket(t.format), table: hasTable(t.format), highlights: true, stats: true };
    const first = hasTable(t.format) ? "table" : "bracket";
    if (boardNo) {
      const idle = document.body.classList.contains("is-idle");
      const mode = slidesMode();
      if (t.status === "setup" || t.status === "aborted" || mode === "off" || (mode === "idle" && !idle)) return [];
    } else {
      const pinned = params.get("view");
      if (pinned && VIEWS.includes(pinned)) {
        const key = pinned === "boards" ? "live" : pinned;
        return [[(key === "bracket" || key === "table") && !applies[key] ? first : key, 0]];
      }
      if (t.status === "setup" || t.status === "aborted") return [[first, 0]];
    }
    const ordered = config.order.filter((key) => applies[key] && secondsOf(key) > 0 && (t.status !== "finished" || key !== "live"));
    const list = ordered.map((key) => [key, secondsOf(key)]);
    if (t.status === "finished" && secondsOf("final") > 0) list.unshift(["final", secondsOf("final")]);
    if (!list.length) return boardNo ? [] : [[t.status === "finished" ? "final" : "live", 0]];
    return list;
  }

  async function available(key) {
    if (key !== "highlights" && key !== "stats") return true;
    await ensureStats();
    if (!stats) return false;
    return key === "highlights" ? stats.highlights.length > 0 : stats.players.some((p) => p.games > 0);
  }

  function renderView(name) {
    if (name === "boards") renderBoards();
    else if (name === "bracket") renderBracketView();
    else if (name === "table") renderTableView();
    else if (name === "highlights") renderHighlightsView();
    else if (name === "stats") renderStatsView();
    else if (name === "final") renderFinalView();
  }

  // The scoreboard of the board itself (view null) or a slide
  function show(key) {
    view = key === "live" ? (boardNo ? null : "boards") : key;
    document.body.classList.toggle("t-slide", Boolean(boardNo && view));
    VIEWS.forEach((v) => $(`tv-${v}`).classList.toggle("show", v === view));
    if (view) renderView(view);
  }

  const rotation = Slides.createRotation({ sequence, available, show, labels: SLIDE_LABEL, dots: $("tv-dots") });
  const startRotation = (forceFirst = false) => rotation.start(forceFirst);

  async function loadConfig() {
    try {
      const response = await window.DartScoratorApi.request("display-slides", { cache: "no-store" });
      if (!response.ok) return;
      const json = await response.json();
      if (JSON.stringify(json) !== JSON.stringify(config)) {
        config = json;
        if (data) startRotation();
      }
    } catch (error) {
      // the defaults stay
    }
  }

  // ---------------------------------------------------------------- what changed
  function announceChanges() {
    const next = {};
    data.matches.forEach((m) => (next[m.id] = m.status));
    if (statuses) {
      data.matches.forEach((m) => {
        if (statuses[m.id] === m.status) return;
        if (m.status === "finished" && m.winner_id !== null) {
          const loser = m.winner_id === m.p1_id ? m.p2_id : m.p1_id;
          const score = m.p1_legs !== null && m.p2_legs !== null ? ` ${Math.max(m.p1_legs, m.p2_legs)}:${Math.min(m.p1_legs, m.p2_legs)}` : "";
          banner(`${nameOf(m.winner_id)} beats ${nameOf(loser)}${score} · ${roundName(m)}`, 9000);
        } else if (m.status === "running" && m.board) {
          banner(`Board ${m.board}: ${nameOf(m.p1_id)} vs ${nameOf(m.p2_id)}`, 6000);
        }
      });
      // a match that starts or ends brings the boards back on screen
      const changed = data.matches.some((m) => statuses[m.id] !== m.status && (m.status === "running" || m.status === "finished"));
      if (changed && !boardNo && data.tournament.status === "running" && !params.get("view") && view !== "boards") startRotation(true);
    }
    statuses = next;
  }

  // 180s and won legs of the boards, as a banner
  const EVENT_TEXT = { score_180: "180!", leg_win: "wins the leg", set_win: "wins the set" };
  /** Read cues independently for each board and stop queued audio only for the board that changed scorer. */
  function announceLive() {
    Object.entries(live.boards).forEach(([n, st]) => {
      if (!boardEventReaders.has(n)) boardEventReaders.set(n, window.DartScoratorLiveEvents.create());
      const { events, sourceChanged } = boardEventReaders.get(n)(st, live.server_time);
      if (sourceChanged) window.DartScoratorDisplayAudio?.stop(n);
      events.forEach(e => {
        if (["sound", "commentary_sound"].includes(e.type)) window.DartScoratorDisplayAudio?.play(e, n);
        if (e.type === "commentary_stop") window.DartScoratorDisplayAudio?.stopCommentary(n);
        if (e.type === "audio_reset") window.DartScoratorDisplayAudio?.stop(n);
        if (EVENT_TEXT[e.type] && e.player) banner(`Board ${n} · ${e.player} ${EVENT_TEXT[e.type]}`, 5000);
      });
    });
  }

  // ---------------------------------------------------------------- one board: the waiting screen between the games
  function boardMode() {
    const t = data.tournament;
    const sub = document.querySelector("#idle .idle-sub");
    const title = document.querySelector("#idle .idle-title");
    if (title) title.textContent = t.name.toUpperCase();
    if (sub) {
      const running = data.matches.find((m) => m.status === "running" && m.board === boardNo);
      const upcoming = nextMatches()[boardNo];
      const winner = data.players.find((p) => p.final_rank === 1);
      if (t.status === "finished") sub.textContent = winner ? `Tournament finished · Winner: ${winner.name}` : "Tournament finished";
      else if (t.status === "setup") sub.textContent = "The tournament starts soon";
      else if (running) sub.textContent = `Board ${boardNo}: ${nameOf(running.p1_id)} vs ${nameOf(running.p2_id)}`;
      else if (upcoming) sub.textContent = `Next on board ${boardNo}: ${nameOf(upcoming.p1_id)} vs ${nameOf(upcoming.p2_id)} · ${roundName(upcoming)}`;
      else sub.textContent = `Board ${boardNo} is free`;
    }
  }

  // ---------------------------------------------------------------- loading
  function onData() {
    announceChanges();
    if (boardNo) boardMode();
    renderTop();
    startRotation();
    if (view === "highlights" || view === "stats") ensureStats().then(() => view && renderView(view));
    else if (view) renderView(view);
  }

  async function pollTournament() {
    for (;;) {
      try {
        const response = await fetch(`php/tournament.php?action=get&id=${tid}${data ? `&since=${data.tournament.version}` : ""}`, { cache: "no-store" });
        if (response.ok) {
          const json = await response.json();
          if (!json.unchanged) {
            data = json;
            onData();
          }
          $("link-dot").classList.add("ok");
        } else if (response.status === 404) {
          setInfo('<span class="chip"><b>This tournament does not exist (any more)</b></span>');
        }
      } catch (error) {
        $("link-dot").classList.remove("ok");
      }
      await sleep(3000);
    }
  }

  async function pollLive() {
    let version = -1;
    for (;;) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const response = await window.DartScoratorApi.request(`live-state?tournament=${tid}&since=${version}`, { signal: controller.signal, cache: "no-store" });
        const json = await response.json();
        if (json.version !== version) {
          version = json.version;
          live = json;
          // Establish the audio baseline even when the draw request is still in flight.
          announceLive();
          if (data && view === "boards") renderBoards();
        }
      } catch (error) {
        await sleep(2000);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  window.addEventListener("resize", () => {
    if (view === "boards") layoutBoards();
    if (view === "bracket") fitSvg($("tv-bracket"));
  });
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      if (view === "boards") layoutBoards();
      if (view === "bracket") fitSvg($("tv-bracket"));
    }).observe($("tv-stage"));
  }

  // On a board display the waiting screen (is-idle, set by js/display.js) decides whether slides may take over
  new MutationObserver(() => data && boardNo && startRotation()).observe(document.body, { attributes: true, attributeFilter: ["class"] });

  loadConfig();
  setInterval(loadConfig, 30000);
  pollTournament();
  if (!boardNo) pollLive();
})();
