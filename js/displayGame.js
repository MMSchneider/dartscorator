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

// Slides of the display of a single game (display.html, no tournament): the scoreboard (js/display.js) is one slide, the others
// are the highlights and statistics of the running game, the head to head of its players and the records of the club.
// Which slides, in which order and for how long: Settings > Display > Slides (php/display_slides.php, "game" profile).
//   &live=60&highlights=10&stats=12&versus=10&records=10   seconds per slide (0 = skip it)
//   &view=dual|highlights|stats|versus|records                   one slide only
//   &slides=off|idle|always                                 never / only while no game is running / always
(function () {
  "use strict";

  const channel = window.DartScoratorChannel;
  if (channel.tournament || channel.allBoards) return; // the displays of a tournament: js/displayTournament.js
  const Slides = window.DartScoratorSlides;
  const esc = Slides.esc;
  const params = new URLSearchParams(location.search);
  const $ = (id) => document.getElementById(id);
  const VIEWS = ["dual", "highlights", "stats", "versus", "records"];
  const LABEL = { dual: "Board + player", live: "Scoreboard", highlights: "Highlights", stats: "Statistics", versus: "Head to head", records: "Records" };
  const RECORDS_URL = "php/display_records.php";
  const RECORDS_MAX_AGE = 45000;

  // the same defaults as the slide settings endpoint, used until the settings are loaded
  let config = {
    order: ["live", "highlights", "stats", "versus", "records", "dual"],
    slides: { dual: { on: false, seconds: 20 }, live: { on: true, seconds: 60 }, highlights: { on: true, seconds: 10 }, stats: { on: true, seconds: 12 }, versus: { on: true, seconds: 10 }, records: { on: true, seconds: 10 } },
    mode: "always",
  };
  let ready = false; // the first state of the game (or "no game") has arrived
  let view = null; // the slide on screen (null: the scoreboard / waiting screen)
  let records = null;
  let recordsKey = "";
  let recordsAt = 0;
  let recordsRequest = null;

  const live = () => (window.DartScoratorLiveState ? window.DartScoratorLiveState() : null);
  const num = (value, digits = 0) => (value === null || value === undefined || Number.isNaN(Number(value)) ? "–" : Number(value).toFixed(digits));
  const seconds = (name, fallback) => {
    const value = params.get(name);
    return value !== null && /^\d{1,4}$/.test(value) ? Number(value) : fallback;
  };

  // ---------------------------------------------------------------- highlights of the running game
  function highlights(state) {
    const P = state && !state.finished ? state.players || [] : [];
    const cards = [];
    const best = (list, key) => list.reduce((a, b) => (b[key] > a[key] ? b : a), list[0]);
    const played = P.filter((p) => p.game_average > 0);
    if (played.length) {
      const p = best(played, "game_average");
      cards.push({ icon: "star", title: "Best average", text: `${p.name} averages ${num(p.game_average, 1)}` });
    }
    const high = P.filter((p) => p.highest > 0);
    if (high.length) {
      const p = best(high, "highest");
      cards.push({ icon: "bullseye", title: "Highest round", text: `${p.name} scored ${p.highest} in one round` });
    }
    const n180 = P.filter((p) => p.n180 > 0);
    if (n180.length) {
      const p = best(n180, "n180");
      cards.push({ icon: "fire", title: n180.reduce((s, x) => s + x.n180, 0) > 1 ? "180s" : "180", text: `${p.name} threw ${p.n180} x 180${p.n180 === 1 ? "" : "s"}` });
    } else {
      const n140 = P.filter((p) => p.n140 > 0);
      if (n140.length) {
        const p = best(n140, "n140");
        cards.push({ icon: "fire", title: "140+", text: `${p.name} threw ${p.n140} round${p.n140 === 1 ? "" : "s"} of 140 or more` });
      }
    }
    const co = P.filter((p) => p.checkout_opportunities >= 2);
    if (co.length) {
      const p = best(co, "checkout_quote");
      cards.push({ icon: "target", title: "Best checkout rate", text: `${p.name} hit ${p.checkouts}/${p.checkout_opportunities} (${Math.round(p.checkout_quote)}%)` });
    }
    if (P.some((p) => p.legs > 0 || p.sets > 0)) {
      const sorted = [...P].sort((a, b) => b.sets - a.sets || b.legs - a.legs);
      const [a, b] = sorted;
      const g = state.game || {};
      if (a && b && (a.sets !== b.sets || a.legs !== b.legs)) {
        cards.push({ icon: "trophy", title: g.sets > 1 ? "In the lead" : "Leg lead", text: g.sets > 1 ? `${a.name} leads ${a.sets}:${b.sets} in sets, ${a.legs}:${b.legs} in legs` : `${a.name} leads ${a.legs}:${b.legs} in legs` });
      }
    }
    if (P.length) {
      const closest = P.reduce((a, b) => (b.score < a.score ? b : a), P[0]);
      if (closest.score <= 170 && closest.score < Math.max(...P.map((p) => p.score))) {
        cards.push({ icon: "flag", title: "Closest to the finish", text: `${closest.name} is on ${closest.score}${closest.finish ? ` · ${closest.finish.replace(/,/g, " ")}` : ""}` });
      }
    }
    return cards.slice(0, 6);
  }

  function renderHighlights() {
    const state = live();
    Slides.cardsView($("tv-highlights"), { title: "Highlights", subtitle: gameSubtitle(state), cards: highlights(state) });
  }

  function gameSubtitle(state) {
    if (!state || !state.game) return "";
    const g = state.game;
    return [g.type, g.sets > 1 ? `${g.sets} sets / ${g.legs} legs` : `${g.legs} leg${g.legs > 1 ? "s" : ""}`, `Leg ${g.leg}`].filter(Boolean).join(" · ");
  }

  // ---------------------------------------------------------------- statistics of the running game
  function renderStats() {
    const state = live();
    const P = state ? [...(state.players || [])] : [];
    P.sort((a, b) => b.sets - a.sets || b.legs - a.legs || b.game_average - a.game_average);
    const top = Math.max(1, ...P.map((p) => p.game_average || 0));
    const sets = state && state.game && state.game.sets > 1;
    Slides.tableView($("tv-stats"), {
      title: "Statistics",
      subtitle: gameSubtitle(state),
      columns: [{ label: "Score" }, { label: "Average" }, { label: "Leg Ø", opt: true }, { label: "180s" }, { label: "High" }, { label: "Checkout", opt: true }, ...(sets ? [{ label: "Sets" }] : []), { label: "Legs" }],
      barColumn: 1,
      rows: P.map((p) => ({
        name: p.name,
        bar: ((p.game_average || 0) / top) * 100,
        cells: [p.score, num(p.game_average, 1), num(p.leg_average, 1), p.n180, p.highest || "–", p.checkout_opportunities ? `${Math.round(p.checkout_quote)}%` : "–", ...(sets ? [p.sets] : []), p.legs],
      })),
    });
  }

  // ---------------------------------------------------------------- head to head and records of the club (php/display_records.php)
  function ensureRecords() {
    const state = live();
    const names = state && !state.finished ? (state.players || []).map((p) => p.name).join(",") : "";
    if (records && recordsKey === names && Date.now() - recordsAt < RECORDS_MAX_AGE) return Promise.resolve(records);
    if (!recordsRequest) {
      recordsRequest = fetch(`${RECORDS_URL}${names ? `?names=${encodeURIComponent(names)}` : ""}`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error("records"))))
        .then((json) => {
          records = json;
          recordsKey = names;
          recordsAt = Date.now();
          return records;
        })
        .catch(() => records)
        .finally(() => (recordsRequest = null));
    }
    return recordsRequest;
  }

  function renderVersus() {
    const el = $("tv-versus");
    const players = records ? records.players : [];
    const byId = Object.fromEntries(players.map((p) => [p.id, p]));
    const form = (p) => `<span class="tv-form">${(p.form || []).map((r) => `<i class="${r === "W" ? "w" : "l"}">${r}</i>`).join("")}</span>`;
    const streak = (p) => (p.streak && p.streak.length > 1 ? `${p.streak.length} ${p.streak.type === "W" ? "wins" : "defeats"} in a row` : "");
    const card = (p) => `<article class="tv-player">
        <h3>${esc(p.name)}</h3>
        <div class="tv-rank">${p.rank ? `No. ${p.rank} of ${p.players_total}` : "No games yet"}</div>
        <dl><div><dt>Games</dt><dd>${p.games}</dd></div><div><dt>Wins</dt><dd>${p.wins}${p.games ? ` <small>${Math.round(p.win_rate)}%</small>` : ""}</dd></div>
        <div><dt>Average</dt><dd>${p.games ? num(p.average, 1) : "–"}</dd></div><div><dt>Best</dt><dd>${p.games ? num(p.best_avg, 1) : "–"}</dd></div></dl>
        ${form(p)}<div class="tv-streak">${esc(streak(p))}</div></article>`;
    const pairs = (records ? records.pairs : [])
      .map((x) => {
        const a = byId[x.a];
        const b = byId[x.b];
        return a && b ? `<li><span class="${x.a_wins > x.b_wins ? "lead" : ""}">${esc(a.name)}</span><b>${x.a_wins} : ${x.b_wins}</b><span class="${x.b_wins > x.a_wins ? "lead" : ""}">${esc(b.name)}</span><small>${x.games} game${x.games > 1 ? "s" : ""}</small></li>` : "";
      })
      .join("");
    el.innerHTML = `<div class="tv-head"><h2>Head to head</h2><span>${esc(players.map((p) => p.name).join(" · "))}</span></div>
      <div class="tv-players" data-count="${players.length}">${players.map(card).join("")}</div>
      ${pairs ? `<ul class="tv-h2h">${pairs}</ul>` : ""}`;
  }

  const duration = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);
  function renderRecords() {
    const r = records ? records.records : {};
    const date = (ts) => (ts ? ` · ${new Date(ts * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}` : "");
    const cards = [];
    if (r.best_average) cards.push({ icon: "star", title: "Best average", text: `${r.best_average.name} · ${num(r.best_average.value, 1)}${date(r.best_average.ts)}` });
    if (r.highest_round) cards.push({ icon: "bullseye", title: "Highest round", text: `${r.highest_round.name} · ${r.highest_round.value}${date(r.highest_round.ts)}` });
    if (r.most_180s) cards.push({ icon: "fire", title: "Most 180s in a game", text: `${r.most_180s.name} · ${r.most_180s.value}${date(r.most_180s.ts)}` });
    if (r.best_checkout) cards.push({ icon: "target", title: "Best checkout rate", text: `${r.best_checkout.name} · ${Math.round(r.best_checkout.value)}%${date(r.best_checkout.ts)}` });
    if (r.most_wins) cards.push({ icon: "trophy", title: "Most wins", text: `${r.most_wins.name} · ${r.most_wins.value} games` });
    if (r.shortest_game) cards.push({ icon: "bolt", title: "Shortest game", text: `${(r.shortest_game.names || []).join(" · ")} · ${duration(r.shortest_game.value)}` });
    const club = records ? records.club : null;
    Slides.cardsView($("tv-records"), { title: "Records", subtitle: club ? `${club.games} games · ${club.players} players` : "", cards });
  }

  // ---------------------------------------------------------------- slides and rotation
  function secondsOf(key) {
    const fallback = config.slides[key] && config.slides[key].on ? config.slides[key].seconds : 0;
    return seconds(key, fallback);
  }

  function mode() {
    const given = params.get("slides");
    return ["off", "idle", "always"].includes(given) ? given : config.mode;
  }

  function sequence() {
    if (params.get("view") === "dual") return [["dual", 0]];
    if (!ready) return [];
    const pinned = params.get("view");
    if (pinned && VIEWS.includes(pinned)) return [[pinned, 0]];
    const state = live();
    const idle = document.body.classList.contains("is-idle");
    // A pending decision must stay visible until the scorer acknowledges it.
    if (state && (state.bull_off || state.result) && config.slides.dual?.on &&
        (mode() === "camera" || view === "dual")) return [["dual", 0]];
    // the winner of a game is celebrated on the scoreboard; the slides are about darts scores, Connect Four and Cricket stay on their boards
    if (state && (state.finished || state.connect || state.cricket || state.around || state.royale)) return [];
    const m = mode();
    if (m === "off" || (m === "idle" && !idle)) return [];
    const list = config.order.filter((key) => secondsOf(key) > 0 &&
      (key !== "dual" || (config.slides.dual.on && !idle && state?.active))).map((key) => [key, secondsOf(key)]);
    if (m === "camera" && !idle && config.slides.dual?.on) {
      const main = list.find(([key]) => key === "dual");
      if (main) {
        // Keep cutaways shorter than the camera interval, including the 60-second scoreboard.
        const limit = Math.max(1, Math.floor(main[1] / 2));
        return [main, ...list.filter(([key]) => key !== "dual").map(([key, time]) => [key, Math.min(time, limit)])];
      }
    }
    // the scoreboard alone is no rotation
    return list.filter(([key]) => key !== "live").length ? list : [];
  }

  async function available(key) {
    const state = live();
    if (key === "highlights") return highlights(state).length > 0;
    if (key === "stats") return Boolean(state && state.players && state.players.length && state.players.some((p) => p.game_average > 0 || p.darts > 0));
    if (key === "versus") {
      await ensureRecords();
      return Boolean(records && records.players.some((p) => p.games > 0));
    }
    if (key === "records") {
      await ensureRecords();
      return Boolean(records && records.records && Object.keys(records.records).length);
    }
    return true;
  }

  function renderView(name) {
    if (name === "highlights") renderHighlights();
    else if (name === "stats") renderStats();
    else if (name === "versus") renderVersus();
    else if (name === "records") renderRecords();
  }

  function renderInfo() {
    const state = live();
    const chips = state && state.game
      ? [state.game.type, state.game.sets > 1 ? `${state.game.sets} sets / ${state.game.legs} legs` : `${state.game.legs} leg${state.game.legs > 1 ? "s" : ""}`, state.game.set > 1 || state.game.sets > 1 ? `Set ${state.game.set}` : "", `Leg ${state.game.leg}`].filter(Boolean)
      : ["Dart Scorator"];
    $("t-info").innerHTML = chips.map((c) => `<span class="chip"><b>${esc(c)}</b></span>`).join("");
  }

  /** Keep the camera streams open only while their slide is on screen. */
  function showCamera(visible) {
    document.body.classList.toggle("camera-visible", visible);
    window.dispatchEvent(new CustomEvent("camera-view"));
    const current = $("tv-dual");
    if (!visible) {
      current?.remove();
    } else if (!current) {
      const frame = document.createElement("iframe");
      frame.id = "tv-dual";
      frame.title = LABEL.dual;
      frame.src = "dual-camera.html" + channel.param("?");
      document.body.append(frame);
    }
  }

  function show(key) {
    showCamera(key === "dual");
    view = key === "live" ? null : key;
    document.body.classList.toggle("g-slide", Boolean(view));
    document.querySelectorAll(".tv-view").forEach((el) => el.classList.toggle("show", el.id === `tv-${view}`));
    if (view) {
      renderInfo();
      renderView(view);
    }
  }

  const rotation = Slides.createRotation({ sequence, available, show, primary: () => mode() === "camera" && !params.has("view") ? "dual" : null, labels: LABEL, dots: $("tv-dots") });

  async function loadConfig() {
    try {
      const response = await window.DartScoratorApi.request("display-slides", { cache: "no-store" });
      if (!response.ok) return;
      const json = (await response.json()).game;
      if (json && JSON.stringify(json) !== JSON.stringify(config)) {
        config = json;
        rotation.start();
      }
    } catch (error) {
      // the defaults stay
    }
  }

  // every new state of the game: the info, the slide on screen, and who is in the rotation (a game starts or ends)
  window.addEventListener("dart-state", () => {
    ready = true;
    renderInfo();
    if (view === "highlights" || view === "stats") renderView(view);
    rotation.start();
  });

  if (params.get("view") === "dual") rotation.start();
  loadConfig();
  setInterval(loadConfig, 30000);
})();
