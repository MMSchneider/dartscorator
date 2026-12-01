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

// Tournament tab of the start page: list of tournaments and the setup wizard (modal):
//   1 Basics  2 Players and seeding  3 Tournament match rules per round  4 Review (bracket preview) -> create
// The draw itself is made by the server (php/tournament.php, action "preview" / "create"), so what is shown is what is created.
(function () {
  "use strict";

  const V = window.TournamentView;
  const esc = V.esc;
  const API = "./php/tournament.php";
  const STEPS = ["Basics", "Players", "Match rules", "Review"];
  const LIMITS = { single_elim: [2, 32], round_robin: [3, 12], double_elim: [4, 32], groups_ko: [6, 32], swiss: [4, 32] };
  const FORMAT = V.FORMAT;
  const FORMAT_HELP =
    "Single elimination: whoever loses is out. Double elimination: out after the second defeat, with a losers bracket and a grand final. Round robin: everybody plays everybody. Groups + knock-out: groups play round robin, the best move into a knock-out round. Swiss system: a fixed number of rounds, every round pairs players with the same number of points.";
  // the number of groups that is used when "automatic" is chosen (same rule as the server: about four players each)
  const defaultGroups = (n) => Math.max(2, Math.min(8, Math.round(n / 4)));
  // Swiss rounds: ceil(log2(n)), at least 2, at most 9 and n - 1 (the same rule as the server)
  const defaultSwissRounds = (n) => Math.max(2, Math.min(9, n - 1, Math.ceil(Math.log2(Math.max(n, 2)))));
  const PAIRING = { both: "QR code and board chooser", qr: "QR code only", chooser: "Board chooser only" };
  const SEEDING = { random: "Random", average: "By average", manual: "Manual" };
  const STATUS_TEXT = { setup: "Not started", running: "Running", finished: "Finished", aborted: "Aborted" };
  const DEFAULT_MATCH_SETTINGS = Object.freeze({
    gameType: "501",
    gameFormat: "First to",
    numSets: 1,
    numLegs: 3,
    checkinRule: "Straight",
    checkoutRule: "Double",
  });

  const $ = (id) => document.getElementById(id);
  let state = null;
  let allPlayers = null;
  let modal = null;
  let busy = false;
  let saved = false;

  // ---------- helpers ----------
  async function api(body, admin) {
    const headers = { "Content-Type": "application/json" };
    if (admin) headers["X-Admin-Token"] = adminToken(admin);
    const response = await fetch(API + (body ? "" : "?action=list"), body ? { method: "POST", headers, body: JSON.stringify(body) } : { cache: "no-store" });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(response.status === 401 ? "The admin session ran out. Open the tournament, unlock the admin functions and press Edit again." : json.error || `Server error ${response.status}`);
    return json;
  }

  // the admin token of the tournament page (session storage), see js/tournament.js
  function adminToken(id) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(`dartscorator.tournament.${id}.token`) || "null");
      return saved && saved.expires > Date.now() ? saved.token : "";
    } catch (error) {
      return "";
    }
  }

  const options = (values, current) =>
    values.map(([value, label]) => `<option value="${esc(value)}"${String(value) === String(current) ? " selected" : ""}>${esc(label)}</option>`).join("");
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, from + i]);

  const info = (title, text) =>
    `<button type="button" class="info-btn" aria-label="About ${esc(title)}" data-info-title="${esc(title)}" data-info="${esc(text)}"><i class="fas fa-circle-info"></i></button>`;
  const label = (forId, text, title, hint) =>
    `<div class="setting-label"><label for="${forId}" class="form-label">${esc(text)}</label>${hint ? info(title || text, hint) : ""}</div>`;

  // Tournament rules are deliberately independent from the normal Match tab.
  // Return a fresh object because individual rounds are edited in place.
  const defaultMatchSettings = () => ({ ...DEFAULT_MATCH_SETTINGS });

  // Best of needs odd numbers
  function fixBestOf(s) {
    if (s.gameFormat === "Best of") {
      if (s.numSets % 2 === 0) s.numSets = Math.min(21, s.numSets + 1);
      if (s.numLegs % 2 === 0) s.numLegs = Math.min(21, s.numLegs + 1);
    }
    return s;
  }

  function freshState() {
    return {
      editId: null,
      step: 0,
      name: "",
      format: "single_elim",
      boards: 1,
      thirdPlace: "0",
      pointsWin: 2,
      doubleRound: "0",
      groups: "0",
      advance: "2",
      reset: "0",
      swissRounds: "0",
      pairing: "both",
      pin: "",
      pin2: "",
      selected: [],
      seeding: "random",
      order: [],
      ms: { default: defaultMatchSettings(), rounds: {} },
      preview: null,
      search: "",
    };
  }

  // The wizard filled with a tournament that is not started yet (everything that is needed is in its settings)
  function stateFrom(data) {
    const t = data.tournament;
    const s = t.settings || {};
    const ms = s.match_settings || {};
    const state = freshState();
    const players = [...data.players].sort((a, b) => a.seed - b.seed).map((p) => ({ id: p.id, name: p.name, average: p.average || 0, games: 0, guest: p.guest }));
    return Object.assign(state, {
      editId: t.id,
      name: t.name,
      format: t.format,
      boards: t.boards,
      pairing: t.keypad_pairing,
      thirdPlace: s.third_place ? "1" : "0",
      pointsWin: s.points_win || 2,
      doubleRound: s.double_round ? "1" : "0",
      groups: String(s.groups || 0),
      advance: String(s.advance || 2),
      reset: s.grand_final_reset === false ? "0" : "1",
      swissRounds: String(s.swiss_rounds || 0),
      seeding: s.seeding || "manual",
      selected: players,
      order: [...players],
      ms: { default: { ...defaultMatchSettings(), ...(ms.default || {}) }, rounds: JSON.parse(JSON.stringify(ms.rounds || {})) },
    });
  }

  function showError(text) {
    const box = $("tw-error");
    if (!box) return;
    box.textContent = text || "";
    box.classList.toggle("d-none", !text);
  }

  // ---------- players ----------
  async function loadPlayers() {
    if (allPlayers) return;
    try {
      const rows = await (await fetch("./php/players.php", { cache: "no-store" })).json();
      allPlayers = rows.map((p) => ({ id: Number(p.id), name: p.name, average: Number(p.allTimeAverage) || 0, games: Number(p.allTimeGamesPlayed) || 0 }));
    } catch (error) {
      allPlayers = [];
    }
  }

  const refKey = (ref) => (ref.id ? `p${ref.id}` : `g${ref.name.toLowerCase()}`);

  // keeps the order list in line with the selection, and sorts it when the seeding is "by average"
  function syncOrder() {
    const keep = state.order.filter((r) => state.selected.some((s) => refKey(s) === refKey(r)));
    state.selected.forEach((s) => {
      if (!keep.some((r) => refKey(r) === refKey(s))) keep.push(s);
    });
    state.order = keep;
    if (state.seeding === "average") state.order.sort((a, b) => (b.average || 0) - (a.average || 0));
  }

  function shuffle() {
    for (let i = state.order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [state.order[i], state.order[j]] = [state.order[j], state.order[i]];
    }
  }

  // ---------- steps ----------
  function stepsHtml() {
    return STEPS.map(
      (name, i) => `<li class="${i === state.step ? "active" : i < state.step ? "done" : ""}"><span class="n">${i < state.step ? '<i class="fas fa-check"></i>' : i + 1}</span><span class="t">${name}</span></li>`
    ).join("");
  }

  // The options that belong to the chosen format
  function formatOptionsHtml() {
    const s = state;
    const third = `<div class="setting">
        ${label("tw-third", "Third place match", "Third place match", "The two losing semi finalists play for third place.")}
        <select id="tw-third" class="form-select" data-bind="thirdPlace">${options([["0", "No"], ["1", "Yes"]], s.thirdPlace)}</select>
      </div>`;
    const points = `<div class="setting">
        ${label("tw-points", "Points per win", "Points per win", "The table is ordered by points, then leg difference, legs won, the games against each other and the average.")}
        <select id="tw-points" class="form-select" data-bind="pointsWin">${options(range(1, 5), s.pointsWin)}</select>
      </div>`;
    if (s.format === "single_elim") return third;
    if (s.format === "double_elim") {
      return `<div class="setting">
        ${label("tw-reset", "Grand final", "Grand final", "The winner of the winners bracket has not lost yet. With a bracket reset the player from the losers bracket gets a second chance: if he wins the grand final, a second final decides. Without it one grand final decides.")}
        <select id="tw-reset" class="form-select" data-bind="reset">${options([["0", "One grand final"], ["1", "With bracket reset"]], s.reset)}</select>
      </div>`;
    }
    if (s.format === "groups_ko") {
      return `<div class="setting">
          ${label("tw-groups", "Groups", "Groups", "How many groups the players are split into (3 to 5 players in each). The best seeds are spread over the groups. Automatic: about four players per group.")}
          <select id="tw-groups" class="form-select" data-bind="groups">${options([["0", "Automatic"], ...range(2, 8).map(([v]) => [String(v), `${v} groups`])], s.groups)}</select>
        </div>
        <div class="setting">
          ${label("tw-advance", "Move on", "Move on", "How many players of every group move into the knock-out round.")}
          <select id="tw-advance" class="form-select" data-bind="advance">${options([["1", "The winner of each group"], ["2", "The best two of each group"]], s.advance)}</select>
        </div>
        ${third}${points}`;
    }
    if (s.format === "swiss") {
      return `<div class="setting">
          ${label("tw-swiss", "Rounds", "Rounds", "How many rounds are played. Everybody plays every round (with an odd number of players one has a bye). Automatic: enough rounds to find a clear winner. Every round pairs players with the same number of points, nobody meets twice if it can be avoided.")}
          <select id="tw-swiss" class="form-select" data-bind="swissRounds">${options([["0", "Automatic"], ...range(2, 9).map(([v]) => [String(v), `${v} rounds`])], s.swissRounds)}</select>
        </div>${points}`;
    }
    return `${points}
      <div class="setting">
        ${label("tw-double", "Rounds", "Rounds", "With two rounds every pair plays twice, with swapped sides.")}
        <select id="tw-double" class="form-select" data-bind="doubleRound">${options([["0", "Every pair plays once"], ["1", "Every pair plays twice"]], s.doubleRound)}</select>
      </div>`;
  }

  function basicsHtml() {
    const s = state;
    return `
      <div class="tw-grid">
        <div class="setting full">
          ${label("tw-name", "Name")}
          <input id="tw-name" class="form-control" data-bind="name" maxlength="100" placeholder="e.g. Friday night cup" value="${esc(s.name)}" autocomplete="off" />
        </div>
        <div class="setting full">
          ${label("tw-format", "Format", "Format", FORMAT_HELP)}
          <div class="segmented" id="tw-format" role="radiogroup">
            ${Object.entries(FORMAT)
              .map(([v, t]) => `<input class="btn-check" type="radio" name="tw-format" id="tw-f-${v}" value="${v}" data-bind="format" ${s.format === v ? "checked" : ""}><label class="btn btn-outline-primary" for="tw-f-${v}">${t}</label>`)
              .join("")}
          </div>
        </div>
        <div class="setting">
          ${label("tw-boards", "Boards", "Boards", "How many dartboards are played at the same time (1 to 4). Every board gets its own scoring page, keypad and display.")}
          <div class="segmented" id="tw-boards" role="radiogroup">
            ${[1, 2, 3, 4].map((n) => `<input class="btn-check" type="radio" name="tw-boards" id="tw-b-${n}" value="${n}" data-bind="boards" ${s.boards === n ? "checked" : ""}><label class="btn btn-outline-primary" for="tw-b-${n}">${n}</label>`).join("")}
          </div>
        </div>
        ${formatOptionsHtml()}
        <div class="setting">
          ${label("tw-pairing", "Keypad pairing", "Keypad pairing", "How phones and tablets are connected to a board as keypad: by scanning the QR code of the board, by choosing the board on the keypad, or both.")}
          <select id="tw-pairing" class="form-select" data-bind="pairing">${options(Object.entries(PAIRING), s.pairing)}</select>
        </div>
        <div class="setting">
          ${label("tw-pin", s.editId ? "New admin PIN (optional)" : "Admin PIN", "Admin PIN", "Only with this PIN the tournament can be changed (start, abort, delete, enter or correct results). 4 to 8 digits. Playing and watching need no PIN.")}
          <input id="tw-pin" class="form-control" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" data-bind="pin" value="${esc(s.pin)}" placeholder="${s.editId ? "empty = keep the PIN" : "4 to 8 digits"}" />
        </div>
        <div class="setting">
          ${label("tw-pin2", "Repeat PIN")}
          <input id="tw-pin2" class="form-control" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" data-bind="pin2" value="${esc(s.pin2)}" />
        </div>
      </div>`;
  }

  function playersHtml() {
    const [min, max] = LIMITS[state.format];
    const n = state.selected.length;
    const q = state.search.trim().toLowerCase();
    const guests = state.selected.filter((s) => !s.id || s.guest);
    const list = (allPlayers || []).filter((p) => p.name.toLowerCase().includes(q));
    const full = n >= max;
    const item = (ref, on, extra = "") =>
      `<button type="button" class="tw-pick-item${on ? " on" : ""}" data-toggle="${esc(refKey(ref))}" ${!on && full ? "disabled" : ""}>
         <span><strong>${esc(ref.name)}</strong><small>${ref.id && !ref.guest ? (ref.games ? `Ø ${ref.average.toFixed(1)} · ${ref.games} games` : "No games yet") : "Guest"}</small></span>
         <span class="tick"><i class="fas fa-check"></i></span></button>`;
    const seeds = state.order
      .map(
        (r, i) => `<li class="tw-seed" data-index="${i}" ${state.seeding === "manual" ? 'draggable="true"' : ""}>
          <span class="no">${i + 1}</span><span class="name">${esc(r.name)} ${r.id && !r.guest ? "" : '<span class="guest">guest</span>'}</span>
          ${
            state.seeding === "manual"
              ? `<button type="button" class="btn btn-light btn-sm" data-move="-1" data-index="${i}" aria-label="Move up" ${i === 0 ? "disabled" : ""}><i class="fas fa-arrow-up"></i></button>
                 <button type="button" class="btn btn-light btn-sm" data-move="1" data-index="${i}" aria-label="Move down" ${i === n - 1 ? "disabled" : ""}><i class="fas fa-arrow-down"></i></button>`
              : ""
          }
        </li>`
      )
      .join("");

    return `
      <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
        <span class="tw-count ${n >= min && n <= max ? "ok" : ""}"><i class="fas fa-users"></i>${n} selected</span>
        <span class="text-muted small">${min} to ${max} players</span>
        <button type="button" class="btn btn-sm btn-outline-secondary ms-auto" data-clear ${n ? "" : "disabled"}>Clear</button>
      </div>
      <div class="tw-two">
        <div>
          <input type="search" id="tw-search" class="form-control mb-2" placeholder="Search player" value="${esc(state.search)}" autocomplete="off" aria-label="Search player" />
          <div class="tw-pick">
            ${guests.map((g) => item(g, true)).join("")}
            ${list.map((p) => item(p, state.selected.some((s) => s.id === p.id))).join("") || (allPlayers && allPlayers.length === 0 ? '<div class="text-muted p-2">No players yet. Add a guest below.</div>' : '<div class="text-muted p-2">No player found.</div>')}
          </div>
          <div class="input-group mt-3">
            <input type="text" id="tw-guest" class="form-control" placeholder="Add a guest (name)" maxlength="60" autocomplete="off" aria-label="Guest name" />
            <button type="button" class="btn btn-success" data-add-guest ${full ? "disabled" : ""}><i class="fas fa-user-plus me-2"></i>Add guest</button>
          </div>
        </div>
        <div>
          <div class="setting mb-2">
            ${label("tw-seeding", "Seeding", "Seeding", "The order decides who meets whom. Seed 1 is the strongest: in a knock-out the best seeds get the byes and meet as late as possible. Random: shuffled. By average: best all-time average first. Manual: you decide.")}
            <div class="d-flex gap-2">
              <select id="tw-seeding" class="form-select" data-bind="seeding">${options(Object.entries(SEEDING), state.seeding)}</select>
              ${state.seeding === "random" ? '<button type="button" class="btn btn-outline-primary" data-shuffle title="Shuffle again" aria-label="Shuffle again"><i class="fas fa-shuffle"></i></button>' : ""}
            </div>
          </div>
          ${n ? `<ol class="tw-seeds" id="tw-seeds">${seeds}</ol>` : '<div class="text-muted p-3 text-center">Select the players on the left.</div>'}
        </div>
      </div>`;
  }

  function roundBlock(title, key, s, copyButtons) {
    const sel = (name, opts) => `<select class="form-select" data-round="${key}" data-key="${name}" aria-label="${name}">${options(opts, s[name])}</select>`;
    const checkin = [["Straight", "Straight — enforced"], ["Double", "Double — manual"], ["Bulls", "Bulls — manual"]];
    const checkout = [["Straight", "Straight — enforced"], ["Double", "Double — enforced"], ["Bulls", "Bulls — manual"]];
    return `
      <div class="tw-round">
        <div class="tw-round-head"><strong>${esc(title)}</strong>${copyButtons}</div>
        <div class="tw-round-grid">
          <div><label>Game</label>${sel("gameType", [["301", "301"], ["501", "501"], ["701", "701"]])}</div>
          <div><label>Format</label>${sel("gameFormat", [["First to", "First to"], ["Best of", "Best of"]])}</div>
          <div><label>Sets</label>${sel("numSets", range(1, 21))}</div>
          <div><label>Legs</label>${sel("numLegs", range(1, 21))}</div>
          <div class="tw-rule-setting"><label>Check-in</label>${sel("checkinRule", checkin)}</div>
          <div class="tw-rule-setting"><label>Check-out</label>${sel("checkoutRule", checkout)}</div>
        </div>
      </div>`;
  }

  function matchesHtml() {
    const p = state.preview;
    if (!p) return '<div class="t-empty"><i class="fas fa-spinner fa-spin me-2"></i>Preparing the draw...</div>';
    const independent = '<div class="rule-support is-enforced tw-rule-support" role="note"><i class="fas fa-trophy" aria-hidden="true"></i><span><strong>Tournament rules:</strong> These settings apply only to this tournament and do not use or change the normal Match tab.</span></div>';
    const support = '<div class="rule-support is-manual tw-rule-support" role="note"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i><span><strong>Rule support:</strong> Double in, Bulls in and Bulls out must be judged manually. Enforced options are marked in every round.</span></div>';
    if (state.format === "round_robin") {
      return `${independent}<p class="text-muted">Every match of the round robin uses these settings.</p>${support}${roundBlock("All matches", "default", state.ms.default, "")}`;
    }
    const rounds = p.setting_rounds || [];
    const hint = {
      single_elim: "Longer matches in the later rounds? Set them here. The third place match uses the settings of the final.",
      double_elim: "Longer matches in the later rounds? Set them here. The bracket reset uses the settings of the grand final.",
      groups_ko: "The games of the groups can be short, the knock-out rounds longer. The third place match uses the settings of the final.",
      swiss: "Every round can have its own settings, for example longer matches in the last round.",
    }[state.format];
    return `${independent}<p class="text-muted">${hint}</p>${support}
      <div class="tw-rounds">${rounds
        .map((r, i) => {
          const buttons =
            `<span class="d-flex gap-2">` +
            (i < rounds.length - 1 ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-copy="${esc(r.key)}" title="Use these settings for all following rounds">Copy to later rounds</button>` : "") +
            (i === 0 ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-copy-all="${esc(r.key)}" title="Use these settings for all rounds">Apply to all</button>` : "") +
            `</span>`;
          return roundBlock(r.name, r.key, state.ms.rounds[r.key] || state.ms.default, buttons);
        })
        .join("")}</div>`;
  }

  // Number of groups of the draw (the choice, or the automatic number for the selected players)
  const groupCount = () => (Number(state.groups) > 0 ? Number(state.groups) : defaultGroups(state.selected.length));
  const swissRounds = () => (Number(state.swissRounds) > 0 ? Number(state.swissRounds) : defaultSwissRounds(state.selected.length));

  function formatSummary() {
    const s = state;
    if (s.format === "swiss") return `${FORMAT[s.format]}: ${swissRounds()} rounds`;
    if (s.format === "round_robin" && s.doubleRound === "1") return `${FORMAT[s.format]} (two rounds)`;
    if (s.format === "groups_ko") return `${FORMAT[s.format]}: ${groupCount()} groups, ${s.advance === "1" ? "winners" : "best two"} move on`;
    if (s.format === "double_elim") return `${FORMAT[s.format]}${s.reset === "1" ? " with bracket reset" : ""}`;
    return FORMAT[s.format];
  }

  function reviewHtml() {
    const p = state.preview;
    if (!p) return '<div class="t-empty"><i class="fas fa-spinner fa-spin me-2"></i>Preparing the draw...</div>';
    const tile = (k, v) => `<div><small>${k}</small>${esc(v)}</div>`;
    const ruleSets = state.format === "round_robin" ? [state.ms.default] : (p.setting_rounds || []).map((r) => state.ms.rounds[r.key] || state.ms.default);
    const rules = ruleSets[0] || state.ms.default;
    const varies = new Set(ruleSets.map((s) => JSON.stringify(s))).size > 1;
    const matchSummary = `${rules.gameType} · ${rules.gameFormat} ${rules.numSets} set${rules.numSets === 1 ? "" : "s"} / ${rules.numLegs} leg${rules.numLegs === 1 ? "" : "s"} · ${rules.checkinRule} in / ${rules.checkoutRule} out${varies ? " · varies by round" : ""}`;
    return `
      <div class="tw-review">
        <div class="tw-summary">
          ${tile("Name", state.name)}
          ${tile("Format", formatSummary())}
          ${tile("Players", `${state.order.length} · seeding ${SEEDING[state.seeding].toLowerCase()}`)}
          ${tile("Boards", state.boards)}
          ${tile("Match rules", matchSummary)}
          ${tile("Keypad pairing", PAIRING[state.pairing])}
          ${tile("Admin PIN", state.editId && !state.pin ? "unchanged" : "•".repeat(state.pin.length))}
        </div>
        <div id="tw-preview"></div>
      </div>`;
  }

  // ---------- rendering ----------
  function render() {
    $("tw-steps").innerHTML = stepsHtml();
    const body = $("tw-body");
    body.innerHTML = [basicsHtml, playersHtml, matchesHtml, reviewHtml][state.step]();
    $("tw-back").hidden = state.step === 0;
    const last = state.step === STEPS.length - 1;
    $("tw-next").innerHTML = last ? (state.editId ? '<i class="fas fa-floppy-disk me-2"></i>Save changes' : '<i class="fas fa-flag-checkered me-2"></i>Create tournament') : 'Next<i class="fas fa-arrow-right ms-2"></i>';
    $("tw-next").disabled = busy;
    if (window.initInfoButtons) window.initInfoButtons(body);
    if (state.step === 3 && state.preview) {
      const target = $("tw-preview");
      if (state.format === "single_elim" || state.format === "double_elim") {
        target.innerHTML = '<div class="tb-scroll"></div>';
        V.renderBracket(target.firstChild, state.preview);
      } else if (state.format === "groups_ko") {
        target.innerHTML = '<div id="tw-groups-preview"></div><h3 class="tw-sub">Knockout</h3><div class="tb-scroll" id="tw-ko-preview"></div>';
        V.renderGroups($("tw-groups-preview"), state.preview);
        V.renderBracket($("tw-ko-preview"), state.preview);
      } else {
        V.renderMatchList(target, state.preview);
      }
    }
  }

  // ---------- server ----------
  function requestBody() {
    const ms =
      state.format === "round_robin"
        ? { default: state.ms.default, rounds: {} }
        : { default: state.ms.default, rounds: state.ms.rounds };
    const body = {
      name: state.name.trim(),
      format: state.format,
      boards: state.boards,
      keypad_pairing: state.pairing,
      third_place: state.thirdPlace === "1",
      points_win: Number(state.pointsWin),
      double_round: state.doubleRound === "1",
      grand_final_reset: state.reset === "1",
      seeding: state.seeding,
      players: state.order.map((r) => (r.id ? { id: r.id } : { guest: r.name, email: r.email || "" })),
      match_settings: ms,
    };
    if (state.format === "groups_ko") {
      body.groups = groupCount();
      body.advance = Number(state.advance);
    }
    if (state.format === "swiss") body.swiss_rounds = swissRounds();
    return body;
  }

  async function loadPreview() {
    state.preview = null;
    render();
    try {
      state.preview = await api({ action: "preview", ...requestBody() });
      // one entry per block of settings, filled with the default so every round can be changed on its own
      (state.preview.setting_rounds || []).forEach((r) => {
        if (!state.ms.rounds[r.key]) state.ms.rounds[r.key] = { ...state.ms.default };
      });
      // the settings may have changed in the meantime: preview again with the filled rounds
      state.preview = await api({ action: "preview", ...requestBody() });
      showError("");
    } catch (error) {
      state.step = Math.min(state.step, 1);
      showError(error.message);
      state.preview = null;
    }
    render();
  }

  // ---------- navigation ----------
  function validate() {
    const s = state;
    if (s.step === 0) {
      if (!s.name.trim()) return "Please enter a name.";
      if (!(s.editId && !s.pin) && !/^\d{4,8}$/.test(s.pin)) return "The admin PIN needs 4 to 8 digits.";
      if (s.pin !== s.pin2) return "The two PINs are not the same.";
    }
    if (s.step === 1) {
      const [min, max] = LIMITS[s.format];
      const n = s.selected.length;
      if (n < min || n > max) return `${FORMAT[s.format]} needs ${min} to ${max} players (${n} selected).`;
      if (s.format === "groups_ko") {
        const g = groupCount();
        if (n < g * 3 || n > g * 5) return `${n} players do not fit into ${g} groups of 3 to 5. Choose another number of groups in the basics.`;
      }
      if (s.format === "swiss" && swissRounds() > n - 1) return `${n} players can play at most ${n - 1} rounds. Choose fewer rounds in the basics.`;
    }
    return "";
  }

  async function next() {
    if (busy) return;
    const problem = validate();
    if (problem) return showError(problem);
    showError("");
    if (state.step === STEPS.length - 1) return save();
    state.step++;
    if (state.step === 1) {
      await loadPlayers();
      render();
    } else if (state.step === 2 || state.step === 3) {
      if (state.step === 2) {
        syncOrder();
        await loadPreview();
      } else {
        await loadPreview();
      }
    } else render();
    $("tw-body").scrollTop = 0;
  }

  function back() {
    if (state.step === 0) return;
    state.step--;
    showError("");
    render();
  }

  async function save() {
    busy = true;
    render();
    try {
      const editing = state.editId;
      const result = editing
        ? await api({ action: "update", id: editing, new_pin: state.pin, ...requestBody() }, editing)
        : await api({ action: "create", pin: state.pin, ...requestBody() });
      saved = true;
      // the creator is the admin: no PIN prompt on the tournament page
      sessionStorage.setItem(`dartscorator.tournament.${result.tournament.id}.token`, JSON.stringify({ token: result.token, expires: Date.now() + 29 * 60 * 1000 }));
      location.href = `tournament.html?id=${result.tournament.id}`;
    } catch (error) {
      busy = false;
      showError(error.message);
      render();
    }
  }

  // ---------- events ----------
  function onBind(event) {
    const el = event.target.closest("[data-bind]");
    if (!el) return;
    const key = el.dataset.bind;
    let value = el.value;
    if (key === "boards" || key === "pointsWin") value = Number(value);
    state[key] = value;
    if (key === "format") {
      // another format has other limits and other match settings
      if (state.selected.length > LIMITS[value][1]) state.selected = state.selected.slice(0, LIMITS[value][1]);
      state.ms.rounds = {};
      render();
    } else if (key === "seeding") {
      if (value === "random") shuffle();
      syncOrder();
      render();
    }
  }

  function onBody(event) {
    const t = event.target;
    const toggle = t.closest("[data-toggle]");
    if (toggle) {
      const key = toggle.dataset.toggle;
      const at = state.selected.findIndex((r) => refKey(r) === key);
      if (at >= 0) state.selected.splice(at, 1);
      else {
        const p = (allPlayers || []).find((x) => refKey(x) === key);
        if (p && state.selected.length < LIMITS[state.format][1]) state.selected.push(p);
      }
      syncOrder();
      return render();
    }
    if (t.closest("[data-clear]")) {
      state.selected = [];
      state.order = [];
      return render();
    }
    if (t.closest("[data-shuffle]")) {
      shuffle();
      return render();
    }
    if (t.closest("[data-add-guest]")) return addGuest();
    const move = t.closest("[data-move]");
    if (move) {
      const i = Number(move.dataset.index);
      const j = i + Number(move.dataset.move);
      if (j >= 0 && j < state.order.length) {
        [state.order[i], state.order[j]] = [state.order[j], state.order[i]];
        render();
      }
      return;
    }
    const copy = t.closest("[data-copy]");
    if (copy) {
      // from this block on, in the order of the blocks
      const keys = (state.preview ? state.preview.setting_rounds : []).map((r) => r.key);
      const from = keys.indexOf(copy.dataset.copy);
      keys.slice(from + 1).forEach((k) => (state.ms.rounds[k] = { ...state.ms.rounds[copy.dataset.copy] }));
      return render();
    }
    const all = t.closest("[data-copy-all]");
    if (all) {
      const from = state.ms.rounds[all.dataset.copyAll];
      Object.keys(state.ms.rounds).forEach((r) => (state.ms.rounds[r] = { ...from }));
      return render();
    }
  }

  function addGuest() {
    const input = $("tw-guest");
    const name = input.value.trim();
    if (!name) return;
    const dup = state.selected.some((s) => s.name.toLowerCase() === name.toLowerCase()) || (allPlayers || []).some((p) => p.name.toLowerCase() === name.toLowerCase());
    if (dup) return showError(`"${name}" exists already. Pick the player from the list or use another name.`);
    if (state.selected.length >= LIMITS[state.format][1]) return;
    showError("");
    state.selected.push({ name, average: 0, games: 0 });
    syncOrder();
    render();
    $("tw-guest").focus();
  }

  function onRoundChange(event) {
    const el = event.target.closest("[data-round]");
    if (!el) return;
    const target = el.dataset.round === "default" ? state.ms.default : state.ms.rounds[el.dataset.round];
    const key = el.dataset.key;
    target[key] = key === "numSets" || key === "numLegs" ? Number(el.value) : el.value;
    fixBestOf(target);
    render();
  }

  // drag and drop of the seeding list (manual seeding)
  let dragIndex = null;
  function onDrag(event) {
    const li = event.target.closest(".tw-seed");
    if (event.type === "dragstart" && li) {
      dragIndex = Number(li.dataset.index);
      li.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
    } else if (event.type === "dragover" && li) {
      event.preventDefault();
    } else if (event.type === "drop" && li && dragIndex !== null) {
      event.preventDefault();
      const to = Number(li.dataset.index);
      const [moved] = state.order.splice(dragIndex, 1);
      state.order.splice(to, 0, moved);
      dragIndex = null;
      render();
    } else if (event.type === "dragend") {
      dragIndex = null;
      render();
    }
  }

  function open(data) {
    state = data && data.tournament ? stateFrom(data) : freshState();
    $("tournamentModalLabel").innerHTML = `<i class="fas fa-trophy me-2"></i>${state.editId ? "Edit tournament" : "New tournament"}`;
    showError("");
    busy = false;
    saved = false;
    render();
    modal.show();
  }

  // ?edit=ID (from the tournament page): the wizard with this tournament, if it is not started yet
  async function openEdit(id) {
    const back = () => (location.href = `tournament.html?id=${id}`);
    try {
      const response = await fetch(`${API}?action=get&id=${id}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Tournament not found");
      if (data.tournament.status !== "setup") throw new Error("Only a tournament that is not started yet can be changed.");
      if (!adminToken(id)) throw new Error("Unlock the admin functions on the tournament page first.");
      history.replaceState(null, "", `index.html?edit=${id}#tournament`);
      open(data);
    } catch (error) {
      await window.DartScoratorMessages.notice(error.message);
      back();
    }
  }

  // ---------- list in the tab ----------
  async function loadList() {
    const box = $("tournament-tab");
    if (!box) return;
    box.innerHTML = `
      <div class="panel-head">
        <div><h2 class="panel-title">Tournaments</h2><div class="panel-hint mb-0">Knock-out or round robin, up to 4 boards.</div></div>
        <button type="button" class="btn btn-success" id="tt-new"><i class="fas fa-plus me-2"></i>New tournament</button>
      </div>
      <div id="tt-list" class="tt-list"><div class="text-muted">Loading...</div></div>
      <div id="tt-hall"></div>`;
    loadHall();
    $("tt-new").addEventListener("click", () => open());
    try {
      const { tournaments } = await api();
      $("tt-list").innerHTML = tournaments.length
        ? tournaments
            .map(
              (t) => `<a class="tt-item" href="tournament.html?id=${t.id}">
                <div class="info"><strong>${esc(t.name)}</strong>
                  <small>${esc(FORMAT[t.format] || t.format)} · ${t.players} players · ${t.done}/${t.total} matches${t.winner ? ` · <i class="fas fa-trophy" style="color:var(--gold)"></i> ${esc(t.winner)}` : ""}</small></div>
                <span class="t-badge ${t.status}">${esc(STATUS_TEXT[t.status] || t.status)}</span><i class="fas fa-chevron-right text-muted"></i></a>`
            )
            .join("")
        : `<div class="t-empty"><i class="fas fa-trophy fa-2x mb-3 d-block"></i>No tournament yet.<br>Create one to play a knock-out or a league.</div>`;
    } catch (error) {
      $("tt-list").innerHTML = `<div class="text-danger">Could not load the tournaments: ${esc(error.message)}</div>`;
    }
  }

  // ---------- hall of fame ----------
  async function loadHall() {
    const box = $("tt-hall");
    if (!box) return;
    try {
      const response = await fetch("./php/tournament.php?action=hall", { cache: "no-store" });
      if (!response.ok) return;
      const hall = await response.json();
      if (!hall.tournaments.length) {
        box.innerHTML = "";
        return;
      }
      const date = (value) => (value ? new Date(value.replace(" ", "T")).toLocaleDateString([], { dateStyle: "medium" }) : "");
      const table = hall.players
        .filter((p) => p.played > 0)
        .slice(0, 10)
        .map(
          (p, i) => `<tr><td class="num">${i + 1}</td><td>${esc(p.name)}</td><td class="num"><b>${p.titles}</b></td><td class="num">${p.finals}</td><td class="num">${p.podiums}</td><td class="num">${p.played}</td></tr>`
        )
        .join("");
      const winners = hall.tournaments
        .slice(0, 6)
        .map((t) => {
          const first = t.podium.find((p) => p.rank === 1);
          const others = t.podium.filter((p) => p.rank > 1);
          return `<a class="hf-item" href="tournament.html?id=${t.id}"><i class="fas fa-trophy" style="color:var(--gold)"></i>
            <div class="hf-text"><strong>${esc(first ? first.name : "-")}</strong><small>${esc(t.name)} · ${esc(date(t.finished_at))}${others.length ? ` · ${others.map((p) => `${p.rank}. ${esc(p.name)}`).join(", ")}` : ""}</small></div></a>`;
        })
        .join("");
      box.innerHTML = `
        <div class="panel-head mt-4"><div><h2 class="panel-title"><i class="fas fa-medal me-2" style="color:var(--gold)"></i>Hall of fame</h2><div class="panel-hint mb-0">Winners of the finished tournaments.</div></div></div>
        <div class="hf-grid">
          <div class="hf-list">${winners}</div>
          <div class="tb-scroll"><table class="hf-table"><thead><tr><th class="num">#</th><th>Player</th><th class="num" title="Titles">&#127942;</th><th class="num">Finals</th><th class="num">Podiums</th><th class="num">Played</th></tr></thead><tbody>${table}</tbody></table></div>
        </div>`;
    } catch (error) {
      // the hall of fame is a nice to have
    }
  }
  function init() {
    if (!$("tournament-tab") || !$("tournamentModal")) return;
    modal = bootstrap.Modal.getOrCreateInstance($("tournamentModal"));
    const body = $("tw-body");
    body.addEventListener("input", (e) => {
      if (e.target.id === "tw-search") {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const search = $("tw-search");
        search.focus();
        search.setSelectionRange(pos, pos);
      } else if (e.target.matches("[data-bind]") && e.target.tagName === "INPUT" && e.target.type !== "radio") {
        onBind(e);
      }
    });
    body.addEventListener("change", (e) => {
      if (e.target.matches("[data-bind]") && (e.target.tagName === "SELECT" || e.target.type === "radio")) onBind(e);
      onRoundChange(e);
    });
    body.addEventListener("click", onBody);
    body.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.id === "tw-guest") {
        e.preventDefault();
        addGuest();
      }
    });
    ["dragstart", "dragover", "drop", "dragend"].forEach((type) => body.addEventListener(type, onDrag));
    // cancelling a change goes back to the tournament
    $("tournamentModal").addEventListener("hidden.bs.modal", () => {
      if (state && state.editId && !saved) location.href = `tournament.html?id=${state.editId}`;
    });
    $("tw-next").addEventListener("click", next);
    $("tw-back").addEventListener("click", back);

    loadList();
    // the list is refreshed whenever the tab is shown
    $("tab-tournament").addEventListener("shown.bs.tab", loadList);
    if (location.hash === "#tournament") bootstrap.Tab.getOrCreateInstance($("tab-tournament")).show();
    const editId = Number(new URLSearchParams(location.search).get("edit"));
    if (editId > 0) openEdit(editId);
  }

  // Pure state helpers are exported only for the Node regression test. The
  // browser continues to use the wizard through its UI.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { defaultMatchSettings, freshState };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
