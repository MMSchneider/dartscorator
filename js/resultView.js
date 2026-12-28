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

// The result of a won leg, set or game (replaces the three winner pop-ups): a view over the game area (the header stays)
// with the winner, the score, up to three highlights and a compact table of the players, and the buttons Undo and OK.
//   DartScoratorResult.build(gameData, type)   the data of the result ("leg" | "set" | "game"), taken at the moment of the win
//   DartScoratorResult.render(data)            show it (also after undo / redo / resume: the data is part of the saved state)
//   DartScoratorResult.hide() / setSave(state) "saving" | "saved" | "retry" for the game that is sent to the server
// Nothing scrolls: the sizes follow the height of the screen and the less important columns and highlights drop out on small screens.
(function () {
  "use strict";

  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const t = (source) => window.DartScoratorLanguage?.text(source) ?? source;
  const KIND = { leg: "Leg won", set: "Set won", game: "Game won", draw: "Leg drawn" };
  const NEXT = { leg: "Next leg", set: "Next set", game: "New game", draw: "Play again" };
  const fixed = (value, digits = 1) => (Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : "–");

  // Only the top-level camera display forwards actions. The game page owns local transitions.
  let remoteAction = null;
  let current = null;
  let saveState = "";

  // ---------------------------------------------------------------- data
  function lastVisit(player) {
    const card = player.playerCard && player.playerCard[player.playerCard.length - 1];
    if (!card || !card.throws) return { points: 0, darts: [] };
    const darts = [1, 2, 3].map((n) => card.throws[`throw${n}Text`]).filter((text) => text !== "" && text !== null && text !== undefined);
    return { points: card.roundSum || 0, darts: darts.map(String) };
  }

  // Connect Four: the same view with other columns and highlights (no averages, but fields and darts)
  function buildConnect(g, type) {
    const C = window.ConnectFour;
    const leg = g.connect;
    const draw = type === "draw";
    const winnerIndex = draw ? -1 : g.currentPlayerIndex;
    const winner = draw ? null : g.players[winnerIndex];
    const legLevel = type === "leg" || draw;
    const percent = (hits, darts) => (darts > 0 ? `${Math.round((hits / darts) * 100)}%` : "–");
    const fieldsOf = (p, i) => (legLevel ? leg.claims[i] : type === "set" ? p.c4SetClaims || 0 : p.c4Claims || 0);
    const dartsOf = (p, i) => (legLevel ? leg.darts[i] : type === "set" ? p.setThrows || 0 : p.gameThrows || 0);
    const rows = g.players.map((p, i) => ({
      name: p.name,
      winner: i === winnerIndex,
      score: legLevel ? p.numberOfLegsWon || 0 : p.numberOfSetsWon || 0,
      fields: fieldsOf(p, i),
      darts: dartsOf(p, i),
      rate: percent(fieldsOf(p, i), dartsOf(p, i)),
    }));
    const line = draw ? null : C.describeLine(leg);
    const highlights = [];
    if (draw) {
      highlights.push({ icon: "fa-handshake", title: "Draw", text: leg.owners.every((owner) => owner !== null) ? `All ${leg.cells.length} fields are taken without four in a row` : "No four in a row is possible any more" });
      highlights.push({ icon: "fa-rotate", title: "Replay", text: "New matrix, the other player starts" });
    } else if (type === "game") {
      highlights.push({ icon: "fa-bullseye", title: "Game", text: `${winner.gameThrows || 0} darts · ${winner.c4Claims || 0} fields` });
    } else {
      if (line) highlights.push({ icon: "fa-border-all", title: "Four in a row", text: line.text });
      if (type === "leg") highlights.push({ icon: "fa-bullseye", title: "Darts", text: `${leg.darts[winnerIndex]} darts · ${leg.claims[winnerIndex]} fields` });
      else highlights.push({ icon: "fa-bullseye", title: "Set", text: `${winner.setThrows || 0} darts · ${winner.c4SetClaims || 0} fields` });
    }
    if (type === "set") highlights.push({ icon: "fa-flag-checkered", title: "Legs in the set", text: g.players.map((p) => `${p.name} ${p.numberOfLegsWon || 0}`).join(" · ") });
    else if (type === "game") {
      const best = [...rows].sort((a, b) => parseInt(b.rate) - parseInt(a.rate))[0];
      if (best && best.rate !== "–") highlights.push({ icon: "fa-crosshairs", title: "Best hit rate", text: `${best.name} · ${best.rate}` });
    } else highlights.push({ icon: "fa-table-cells", title: "Fields", text: g.players.map((p, i) => `${p.name} ${leg.claims[i]}`).join(" · ") });
    const c = g.connectConfig;
    const matrix = `Connect Four ${c.rows}×${c.columns}`;
    const sets = g.numSets > 1;
    const context = legLevel
      ? [draw ? `Leg ${g.currentLeg} · replay` : `Leg ${g.currentLeg}`, sets ? `Set ${g.currentSet}` : "", matrix].filter(Boolean).join(" · ")
      : type === "set"
      ? [`Set ${g.currentSet}`, matrix].join(" · ")
      : [matrix, `${g.gameFormat} ${g.numSets > 1 ? `${g.numSets} sets` : `${g.numLegs} legs`}`].join(" · ");
    return {
      type,
      kicker: KIND[type],
      winner: draw ? "No winner" : winner.name,
      context,
      scoreLabel: legLevel ? "Legs" : "Sets",
      score: g.players.map((p, i) => ({ name: p.name, value: legLevel ? p.numberOfLegsWon || 0 : p.numberOfSetsWon || 0, winner: i === winnerIndex })),
      highlights: highlights.slice(0, 2),
      // the matrix as it ended (the winning four in gold): the playing field is covered by this view
      board: { rows: leg.rows, columns: leg.columns, labels: leg.cells.map((cell) => C.fieldLabel(cell, g.connectConfig)), owners: leg.owners, winLine: leg.winLine || [] },
      rows,
      sets,
      columns: [
        { label: "Player" },
        { label: legLevel ? "Legs" : "Sets", key: "score", cls: "c-sets" },
        { label: "Fields", key: "fields" },
        { label: "Darts", key: "darts", cls: "c-opt2" },
        { label: "Hit rate", key: "rate", cls: "c-opt1" },
      ],
    };
  }

  // Cricket: marks, points and marks per round instead of averages
  function buildCricket(g, type) {
    const K = window.Cricket;
    const leg = g.cricket;
    const variant = g.cricketConfig.variant;
    const scoring = variant !== "noscore";
    const winnerIndex = g.currentPlayerIndex;
    const winner = g.players[winnerIndex];
    const legLevel = type === "leg";
    const per = (marks, darts) => {
      const value = K.marksPerRound(marks, darts);
      return value === null ? "–" : value.toFixed(2);
    };
    const marksOf = (p, i) => (legLevel ? leg.totalMarks[i] : type === "set" ? p.crSetMarks || 0 : p.crMarks || 0);
    const dartsOf = (p, i) => (legLevel ? leg.darts[i] : type === "set" ? p.setThrows || 0 : p.gameThrows || 0);
    const pointsOf = (p, i) => (legLevel ? leg.points[i] : type === "set" ? p.crSetPoints || 0 : p.crPoints || 0);
    const rows = g.players.map((p, i) => ({
      name: p.name,
      winner: i === winnerIndex,
      score: legLevel ? p.numberOfLegsWon || 0 : p.numberOfSetsWon || 0,
      points: pointsOf(p, i),
      marks: marksOf(p, i),
      mpr: per(marksOf(p, i), dartsOf(p, i)),
      darts: dartsOf(p, i),
    }));
    const highlights = [];
    const w = rows[winnerIndex];
    if (legLevel) {
      highlights.push({ icon: "fa-flag-checkered", title: "Closed everything", text: `${w.darts} darts · ${leg.round} round${leg.round === 1 ? "" : "s"}` });
      highlights.push({ icon: "fa-crosshairs", title: "Marks per round", text: `${w.name} · ${w.mpr}` });
    } else {
      highlights.push({ icon: "fa-bullseye", title: type === "set" ? "Set" : "Game", text: `${w.darts} darts · ${w.marks} marks` });
      const best = [...rows].sort((a, b) => parseFloat(b.mpr) - parseFloat(a.mpr))[0];
      if (best && best.mpr !== "–") highlights.push({ icon: "fa-crosshairs", title: "Best marks per round", text: `${best.name} · ${best.mpr}` });
    }
    if (type === "set") highlights.push({ icon: "fa-flag-checkered", title: "Legs in the set", text: g.players.map((p) => `${p.name} ${p.numberOfLegsWon || 0}`).join(" · ") });
    const sets = g.numSets > 1;
    const name = `Cricket ${K.VARIANTS[variant].label}`;
    const context = legLevel
      ? [`Leg ${g.currentLeg}`, sets ? `Set ${g.currentSet}` : "", name].filter(Boolean).join(" · ")
      : type === "set"
      ? [`Set ${g.currentSet}`, name].join(" · ")
      : [name, `${g.gameFormat} ${g.numSets > 1 ? `${g.numSets} sets` : `${g.numLegs} legs`}`].join(" · ");
    return {
      type,
      kicker: KIND[type],
      winner: winner.name,
      context,
      scoreLabel: legLevel ? "Legs" : "Sets",
      score: g.players.map((p, i) => ({ name: p.name, value: legLevel ? p.numberOfLegsWon || 0 : p.numberOfSetsWon || 0, winner: i === winnerIndex })),
      highlights: highlights.slice(0, 2),
      rows,
      sets,
      columns: [
        { label: "Player" },
        { label: legLevel ? "Legs" : "Sets", key: "score", cls: "c-sets" },
        ...(scoring ? [{ label: "Points", key: "points" }] : []),
        { label: "Marks", key: "marks", cls: "c-opt2" },
        { label: "MPR", key: "mpr" },
        { label: "Darts", key: "darts", cls: "c-opt1" },
      ],
    };
  }

  function buildAround(g, type) {
    const leg = g.around;
    const legLevel = type === "leg";
    const winnerIndex = g.currentPlayerIndex;
    const winner = g.players[winnerIndex];
    const scoreByLegs = legLevel || Number(g.numSets) === 1;
    const scoreLabel = scoreByLegs ? "Legs" : "Sets";
    const rows = g.players.map((player, index) => {
      const targets = legLevel ? leg.progress[index] : type === "set" ? player.totalSetPoints : player.playerStats.currentTotalGamePoints;
      const darts = legLevel ? player.legThrows : type === "set" ? player.setThrows : player.gameThrows;
      return {
        name: player.name,
        winner: index === winnerIndex,
        score: scoreByLegs ? player.numberOfLegsWon : player.numberOfSetsWon,
        targets: legLevel ? `${targets}/${leg.numbers.length}` : targets,
        darts,
        accuracy: darts ? `${Math.round(100 * targets / darts)}%` : "–",
      };
    });
    const context = ["Around the World", AroundWorld.directionLabel(g.aroundConfig), g.checkoutRule];
    if (legLevel) context.push(`Leg ${g.currentLeg}`);
    else if (type === "set") context.push(`Set ${g.currentSet}`);
    return {
      type,
      kicker: KIND[type],
      winner: winner.name,
      context: context.join(" · "),
      scoreLabel,
      score: rows.map((row) => ({ name: row.name, value: row.score, winner: row.winner })),
      rows,
      sets: g.numSets > 1,
      highlights: [{ icon: "fa-bullseye", title: "Winning leg", text: `${leg.numbers.length} targets in ${winner.legThrows} darts` }],
      columns: [
        { label: "Player" },
        { label: scoreLabel, key: "score", cls: "c-sets" },
        { label: "Targets", key: "targets" },
        { label: "Darts", key: "darts" },
        { label: "Hit rate", key: "accuracy", cls: "c-opt1" },
      ],
    };
  }

  const ACHIEVEMENT = {
    gambler: ["fa-dice", "The Gambler", "Kept going with a big pot again and again"],
    banker: ["fa-coins", "The Banker", "Banked five times and never lost a pot"],
    thief: ["fa-user-secret", "The Thief", "Stole 15 points or more"],
    jailbird: ["fa-gavel", "Jailbird", "Went to prison twice"],
    iceCold: ["fa-snowflake", "Ice Cold", "Froze a pot of 15 or more"],
    lucky: ["fa-star", "The Lucky One", "Three good cards in one turn"],
    arcade: ["fa-gamepad", "Arcade Champion", "Won three minigames"],
    unbeaten: ["fa-shield-halved", "Unbeaten", "Won every minigame played"],
    ropeMaster: ["fa-link", "Rope Master", "Won Tug of War and Power Pull"],
    bossSlayer: ["fa-dragon", "Boss Slayer", "Helped defeat the boss"],
    treasureCollector: ["fa-gem", "Treasure Collector", "Won Gold Rush"],
  };

  // Minigame Arcade: points, minigames won and played
  function buildArcade(g) {
    const r = g.royale;
    const winners = r.winners;
    const rows = g.players.map((p, i) => {
      const s = p.royale || window.Royale.playerReport(r, i);
      return { name: p.name, winner: winners.includes(i), points: s.banked, won: s.minigamesWon, lost: s.minigamesLost,
        draws: s.minigamesDrawn, played: s.minigames, accuracy: s.minigameDarts ? `${Math.round(100 * s.minigameAccuracy)}%` : "–" };
    });
    const best = [...g.players.keys()].sort((a, b) => (r.players[b].stats.minigamesWon - r.players[a].stats.minigamesWon))[0];
    const highlights = [];
    if (best !== undefined && r.players[best].stats.minigamesWon > 0) highlights.push({ icon: "fa-gamepad", title: "Most minigames won", text: `${g.players[best].name} · ${r.players[best].stats.minigamesWon}` });
    g.players.forEach((p, i) => {
      const earned = (p.royale || window.Royale.playerReport(r, i)).achievements || [];
      earned.forEach((id) => {
        const info = ACHIEVEMENT[id];
        if (info && highlights.length < 3) highlights.push({ icon: info[0], title: info[1], text: p.name });
      });
    });
    const c = r.config;
    return {
      type: "game",
      kicker: KIND.game,
      winner: winners.map((i) => g.players[i].name).join(" & "),
      context: ["Minigame Arcade", c.arcade.mode === "tournament" ? "Random tournament" : (window.Minigames.get(c.arcade.game) || { name: "" }).name, r.round > 1 ? `${r.round} minigames` : ""].filter(Boolean).join(" · "),
      scoreLabel: "Points",
      score: rows.map((row) => ({ name: row.name, value: row.points, winner: row.winner })),
      highlights,
      rows,
      sets: false,
      columns: [{ label: "Player" }, { label: "Points", key: "points" }, { label: "Played", key: "played" },
        { label: "Won", key: "won" }, { label: "Lost", key: "lost", cls: "c-opt1" }, { label: "Draws", key: "draws", cls: "c-opt1" },
        { label: "Scoring darts", key: "accuracy", cls: "c-opt2" }],
    };
  }

  // Dart Royale: points, hit rate, busts and the risk index; the achievements of the game as highlights
  function buildRoyale(g) {
    const r = g.royale;
    const winners = r.winners;
    const percent = (value) => `${Math.round(100 * value)}%`;
    const rows = g.players.map((p, i) => {
      const s = p.royale || window.Royale.playerReport(r, i);
      return { name: p.name, winner: winners.includes(i), points: s.banked, accuracy: percent(s.targetAccuracy), busts: s.busts, risk: percent(s.riskIndex), pot: s.highestPot };
    });
    const highlights = [];
    const best = [...rows].sort((a, b) => b.pot - a.pot)[0];
    if (best && best.pot > 0) highlights.push({ icon: "fa-coins", title: "Highest pot", text: `${best.name} · ${best.pot}` });
    g.players.forEach((p, i) => {
      const earned = (p.royale || window.Royale.playerReport(r, i)).achievements || [];
      earned.forEach((id) => {
        const info = ACHIEVEMENT[id];
        if (info && highlights.length < 3) highlights.push({ icon: info[0], title: info[1], text: p.name });
      });
    });
    const c = r.config;
    const limit = c.mode === "target" ? `First to ${c.target}` : c.mode === "survival" ? `Survival ${c.lives} lives` : `${c.rounds} rounds`;
    return {
      type: "game",
      kicker: KIND.game,
      winner: winners.map((i) => g.players[i].name).join(" & "),
      context: ["Dart Royale", g.presetLabel(), limit, ...(c.mode === "rounds" ? [] : [`${r.round} rounds`])].join(" · "),
      scoreLabel: "Points",
      score: rows.map((row) => ({ name: row.name, value: row.points, winner: row.winner })),
      highlights: highlights.slice(0, 2),
      rows,
      sets: false,
      columns: [
        { label: "Player" },
        { label: "Points", key: "points" },
        { label: "Hit rate", key: "accuracy", cls: "c-opt2" },
        { label: "Busts", key: "busts", cls: "c-opt1" },
        { label: "Risk", key: "risk", cls: "c-opt1" },
      ],
    };
  }

  /** Keep each player's segment counts in the result snapshot, never the full dart history. */
  function build(g, type) {
    const data = buildSummary(g, type);
    data.rows.forEach((row, i) => {
      row.heatmap = window.DartHeatmap.counts(g.players[i], g, type, i);
    });
    return data;
  }

  /** Select the appropriate result columns and highlights for this game mode. */
  function buildSummary(g, type) {
    if (g.gameType === "royale") return buildRoyale(g);
    if (g.gameType === "arcade") return buildArcade(g);
    if (g.gameType === "connect4") return buildConnect(g, type);
    if (g.gameType === "cricket") return buildCricket(g, type);
    if (g.gameType === "around") return buildAround(g, type);
    const winner = g.currentPlayer;
    const visit = lastVisit(winner);
    const sets = g.numSets > 1;
    const cardsOfLeg = g.players.flatMap((p) => (p.playerCard || []).map((card) => ({ name: p.name, points: card.roundSum || 0 })));
    const bestRound = cardsOfLeg.reduce((best, c) => (c.points > best.points ? c : best), { name: "", points: 0 });
    const n180Leg = cardsOfLeg.filter((c) => c.points === 180).length;
    const closest = g.players.filter((p) => p !== winner).reduce((a, b) => (a === null || b.score < a.score ? b : a), null);

    const coText = (p) => (p.checkoutOpportunities > 0 ? `${Math.round((p.successfulCheckouts / p.checkoutOpportunities) * 100)}%` : "–");
    const rows = g.players.map((p) => ({
      name: p.name,
      winner: p === winner,
      sets: p.numberOfSetsWon || 0,
      legs: p.numberOfLegsWon || 0,
      legAvg: fixed(p.legAverage),
      setAvg: fixed(p.setAverage),
      gameAvg: fixed(p.gameAverage),
      darts: p.legThrows || 0,
      gameDarts: p.gameThrows || 0,
      high: p.highestTotal || 0,
      n180: p.numberOf180s || 0,
      checkout: coText(p),
    }));

    const highlights = [];
    if (visit.points > 0) highlights.push({ icon: "fa-bullseye", title: "Checkout", text: `${visit.points}${visit.darts.length ? ` · ${visit.darts.join(" ")}` : ""}` });
    if (type === "leg") {
      highlights.push({ icon: "fa-gauge-high", title: "Leg", text: `${winner.legThrows} darts · average ${fixed(winner.legAverage)}` });
      if (n180Leg > 0) highlights.push({ icon: "fa-fire", title: "180!", text: `${n180Leg} x 180 in this leg` });
      else if (bestRound.points >= 100) highlights.push({ icon: "fa-star", title: "Highest round", text: `${bestRound.name} · ${bestRound.points}` });
      if (closest && closest.score < g.initialScore) highlights.push({ icon: "fa-flag", title: "Closest", text: `${closest.name} was on ${closest.score}` });
    } else if (type === "set") {
      highlights.push({ icon: "fa-gauge-high", title: "Set", text: `average ${fixed(winner.setAverage)} · ${winner.setThrows || 0} darts` });
      const high = [...g.players].sort((a, b) => b.highestTotal - a.highestTotal)[0];
      if (high && high.highestTotal > 0) highlights.push({ icon: "fa-star", title: "Highest round", text: `${high.name} · ${high.highestTotal}` });
      const legs = g.players.map((p) => `${p.name} ${p.numberOfLegsWon || 0}`).join(" · ");
      highlights.push({ icon: "fa-flag-checkered", title: "Legs in the set", text: legs });
    } else {
      highlights.push({ icon: "fa-gauge-high", title: "Game", text: `average ${fixed(winner.gameAverage)} · ${winner.gameThrows || 0} darts` });
      const high = [...g.players].sort((a, b) => b.highestTotal - a.highestTotal)[0];
      if (high && high.highestTotal > 0) highlights.push({ icon: "fa-star", title: "Highest round", text: `${high.name} · ${high.highestTotal}` });
      const most180 = [...g.players].sort((a, b) => b.numberOf180s - a.numberOf180s)[0];
      if (most180 && most180.numberOf180s > 0) highlights.push({ icon: "fa-fire", title: "180s", text: `${most180.name} · ${most180.numberOf180s}` });
      else {
        const co = g.players.filter((p) => p.checkoutOpportunities > 0).sort((a, b) => b.successfulCheckouts / b.checkoutOpportunities - a.successfulCheckouts / a.checkoutOpportunities)[0];
        if (co) highlights.push({ icon: "fa-crosshairs", title: "Checkout rate", text: `${co.name} · ${co.successfulCheckouts}/${co.checkoutOpportunities}` });
      }
    }

    const context =
      type === "leg"
        ? [`Leg ${g.currentLeg}`, sets ? `Set ${g.currentSet}` : "", g.gameType].filter(Boolean).join(" · ")
        : type === "set"
        ? [`Set ${g.currentSet}`, g.gameType].filter(Boolean).join(" · ")
        : [g.gameType, `${g.gameFormat} ${g.numSets > 1 ? `${g.numSets} sets` : `${g.numLegs} legs`}`].join(" · ");

    // the score of what was just won: legs in the set, sets in the set / game
    const scoreLabel = type === "leg" ? "Legs" : "Sets";
    return {
      type,
      kicker: KIND[type],
      winner: winner.name,
      context,
      scoreLabel,
      score: g.players.map((p) => ({ name: p.name, value: type === "leg" ? p.numberOfLegsWon || 0 : p.numberOfSetsWon || 0, winner: p === winner })),
      highlights: highlights.slice(0, 3),
      rows,
      sets,
    };
  }

  // ---------------------------------------------------------------- view
  function root() {
    return document.getElementById("resultView");
  }

  // the view starts below the header
  function position() {
    const el = root();
    if (!el) return;
    const header = document.querySelector(".title-card") || document.querySelector(".title-content");
    const scale = (window.DartScoratorUIScale?.get() || 100) / 100;
    const top = header ? Math.max(0, Math.round(header.getBoundingClientRect().bottom / scale + 8)) : 0;
    el.style.setProperty("--rv-top", `${top}px`);
  }

  // The columns of the table: the games with a score use the default, Connect Four brings its own (data.columns)
  function tableHead(data) {
    if (data.columns) return data.columns.map((c) => `<th${c.cls ? ` class="${c.cls}"` : ""}>${esc(c.label)}</th>`).join("");
    return `<th>Player</th><th class="c-sets">${data.type === "leg" ? "Legs" : "Sets"}</th><th>Leg Ø</th>${data.sets ? '<th class="c-opt1">Set Ø</th>' : ""}<th>Game Ø</th><th class="c-opt2">Darts</th><th class="c-opt1">Highest</th><th class="c-opt1">180s</th><th class="c-opt2">Checkout</th>`;
  }

  function tableRow(data, r) {
    const name = `<td class="rv-name">${r.winner ? '<i class="fas fa-crown"></i>' : ""}${esc(r.name)}</td>`;
    const cells = data.columns
      ? data.columns.slice(1).map((c) => `<td${c.cls ? ` class="${c.cls}"` : ""}>${esc(r[c.key])}</td>`).join("")
      : `<td class="c-sets">${data.type === "leg" ? r.legs : r.sets}</td><td>${r.legAvg}</td>${data.sets ? `<td class="c-opt1">${r.setAvg}</td>` : ""}<td>${r.gameAvg}</td><td class="c-opt2">${data.type === "game" ? r.gameDarts : r.darts}</td><td class="c-opt1">${r.high}</td><td class="c-opt1">${r.n180}</td><td class="c-opt2">${r.checkout}</td>`;
    return `<tr class="${r.winner ? "win" : ""}">${name}${cells}</tr>`;
  }

  // Connect Four: the final matrix (the same classes as the playing field, css/connectFour.css)
  function boardCard(board) {
    if (!board) return "";
    const win = new Set(board.winLine);
    const cells = board.labels
      .map((label, i) => `<div class="c4-cell${board.owners[i] !== null ? " is-owned" : ""}${win.has(i) ? " is-win" : ""}"${board.owners[i] !== null ? ` data-owner="${board.owners[i]}"` : ""}><span class="c4-label">${esc(label)}</span></div>`)
      .join("");
    return `<article class="rv-board-card" aria-label="The matrix"><div class="c4-stage"><div class="c4-board" style="--cols:${board.columns};--rows:${board.rows}">${cells}</div></div></article>`;
  }

  /** Render only the X01 fields from the published result. Never accept remote markup,
   * arbitrary table definitions, board HTML or icon class names on the display. */
  function renderLive(result, action) {
    if (!result || !["leg", "set", "game"].includes(result.type) ||
        ![result.rows, result.score, result.highlights].every(items =>
          Array.isArray(items) && items.every(item => item && typeof item === "object"))) {
      if (remoteAction) hide();
      return;
    }
    const { type, winner, context, sets } = result;
    const rows = result.rows.map(row => ({
      name: row.name, winner: !!row.winner, heatmap: Array.isArray(row.heatmap) ? row.heatmap : [],
      ...Object.fromEntries(["sets", "legs", "legAvg", "setAvg", "gameAvg", "darts", "gameDarts", "high", "n180", "checkout"]
        .map(key => [key, esc(row[key])])),
    }));
    const score = result.score.map(item => ({ name: item.name, winner: !!item.winner, value: esc(item.value) }));
    const highlights = result.highlights.slice(0, 3).map(item => ({ title: item.title, text: item.text, icon: "fa-star" }));
    remoteAction = action;
    render({ type, winner, context, sets, rows, score, highlights,
      choice: ["1","2"].includes(result.choice) ? result.choice : null,
      tournament: result.tournament === true, saving: result.saving === true, retry: result.retry === true, kicker: KIND[type], scoreLabel: type === "leg" ? "Legs" : "Sets" });
    // Camera displays work offline without the scoring page's icon font.
    root().querySelector(".rv-trophy").textContent = type === "game" ? "🏆" : type === "set" ? "🏅" : "🏁";
    root().querySelectorAll(".rv-h-icon").forEach(icon => { icon.textContent = "★"; });
  }

  /** Draw the common result dialog from a local game or a normalized broadcast result. */
  function render(data) {
    const el = root();
    if (!el || !data) return;
    current = data;
    const final = data.type === "game";
    const match = remoteAction ? data.tournament : window.DartScoratorMatchMode?.active;
    const okLabel = final ? match ? "Save and return to board" : "Confirm" : NEXT[data.type];
    const choose = final && !match;
    const heat = data.rows.some(row => row.heatmap?.length);
    el.dataset.type = data.type;
    el.dataset.many = data.rows.length > 2 ? "1" : "0";
    el.style.setProperty("--rv-rows", data.rows.length);
    el.innerHTML = `<div class="rv-card">
      <header class="rv-hero">
        <div class="rv-trophy"><i class="fas ${data.type === "game" ? "fa-trophy" : data.type === "set" ? "fa-medal" : data.type === "draw" ? "fa-handshake" : "fa-flag-checkered"}"></i></div>
        <div class="rv-hero-text">
          <div class="rv-kicker">${esc(t(data.kicker))}</div>
          <h2 class="rv-winner">${esc(data.winner)}</h2>
          <div class="rv-context">${esc(data.context)}</div>
        </div>
        <div class="rv-score" aria-label="${esc(t(data.scoreLabel))}">
          ${data.score.map((s) => `<div class="rv-pill${s.winner ? " win" : ""}"><span>${esc(s.name)}</span><b>${s.value}</b></div>`).join("")}
          <div class="rv-score-label">${esc(t(data.scoreLabel))}</div>
        </div>
      </header>
      <div class="rv-body${data.board ? " has-board" : ""}${heat ? " has-heat" : ""}">
        ${heat ? '<aside class="rv-heat" aria-label="Throw heatmap"></aside>' : ""}
        <div class="rv-highlights${data.board ? " has-board" : ""}">${boardCard(data.board)}${data.highlights
          .map((h, i) => `<article class="rv-card-h" style="--i:${i}"><div class="rv-h-icon"><i class="fas ${h.icon}"></i></div><div><strong>${esc(t(h.title))}</strong><span>${esc(h.text)}</span></div></article>`)
          .join("")}</div>
        <div class="rv-table-wrap"><table class="rv-table"><thead><tr>${tableHead(data)}</tr></thead><tbody>${data.rows.map((r) => tableRow(data, r)).join("")}</tbody></table></div>
      </div>
      <footer class="rv-actions${final ? " rv-final" : ""}">
        ${choose ? `<button type="button" class="rv-btn rv-choice" data-finish="1" aria-pressed="false"><b>1</b>${esc(t("New game"))}</button>
        <button type="button" class="rv-btn rv-choice" data-finish="2" aria-pressed="false"><b>2</b>${esc(t("Main menu"))}</button>` : ""}
        <span class="rv-save" id="rv-save" role="status" tabindex="-1"></span>
        <button type="button" class="rv-btn rv-undo" id="rv-undo"><i class="fas fa-rotate-left"></i>${esc(t("Undo"))}</button>
        <button type="button" class="rv-btn rv-ok" id="rv-ok" ${choose ? "disabled" : ""} aria-describedby="rv-save">${esc(t(okLabel))}<small>OK</small></button>
      </footer>
    </div>`;
    if (heat) window.DartHeatmap.result(el.querySelector(".rv-heat"), data.rows);
    position();
    el.hidden = false;
    document.body.classList.add("rv-open");
    if (final) {
      selection(data.choice);
      if (data.saving || data.retry) setSave(data.retry ? "retry" : "saving");
    } else setSave("");
    const focus = el.querySelector("#rv-ok:enabled") || el.querySelector("#rv-save");
    focus?.focus({ preventScroll: true });
  }

  /** Selection never saves. Keep the warning visible until the separate OK action. */
  function selection(key) {
    const choices = root().querySelectorAll(".rv-choice");
    for (const button of choices) button.setAttribute("aria-pressed", String(button.dataset.finish === key));
    const ok = document.getElementById("rv-ok");
    ok.disabled = !!choices.length && !key;
    const message = !choices.length ? "OK saves this match. You cannot undo afterwards."
      : key === "1" ? "OK saves and starts a new game with the same players and settings. You cannot undo afterwards."
      : key === "2" ? "OK saves and returns to the main menu. You cannot undo afterwards."
      : "Choose 1 or 2, then press OK to save. You can still undo.";
    document.getElementById("rv-save").textContent = t(message);
    if (key) ok.focus({ preventScroll: true });
  }

  /** Route local and mirrored display choices through the scorer. */
  function choose(key) {
    if (current?.type !== "game" || !root().querySelector(".rv-choice:enabled")) return;
    // A repeated remote selection has no new live-state token to release the input lock.
    if (remoteAction) {
      if (current.choice !== key) remoteAction(key);
    } else gameData.chooseFinish(key);
  }

  function hide() {
    const el = root();
    current = null;
    remoteAction = null;
    saveState = "";
    if (!el) return;
    el.hidden = true;
    el.innerHTML = "";
    document.body.classList.remove("rv-open");
  }

  const SAVE_TEXT = {
    saving: ["saving", "Saving the game..."],
    saved: ["saved", "Game saved"],
    retry: ["retry", "Save unconfirmed. Press OK to retry. Undo is no longer available."],
  };
  /** After OK the only permitted action is retrying an unconfirmed save. */
  function setSave(state) {
    saveState = state || "";
    const el = document.getElementById("rv-save");
    if (!el) return;
    if (current?.type === "game" && saveState) {
      for (const button of root().querySelectorAll(".rv-btn")) button.disabled = true;
      if (saveState === "retry") document.getElementById("rv-ok").disabled = false;
    }
    const [kind, text] = SAVE_TEXT[saveState] || ["", ""];
    el.dataset.state = kind;
    el.textContent = t(text);
  }

  /** Advance a leg or set immediately. Confirm a final result only after the required choice. */
  function ok() {
    if (document.getElementById("rv-ok")?.disabled) return;
    if (remoteAction) return remoteAction("R");
    const type = typeof gameData !== "undefined" && gameData ? gameData.pendingWin : null;
    if (type === "leg" || type === "draw") startNewLeg();
    else if (type === "set") startNewSet();
    else if (type === "game") return gameData.confirmFinish();
  }

  document.addEventListener("click", (event) => {
    const option = event.target.closest("[data-finish]");
    if (option) choose(option.dataset.finish);
    else if (event.target.closest("#rv-ok")) ok();
    else if (event.target.closest("#rv-undo") && remoteAction) remoteAction("Q");
    else if (event.target.closest("#rv-undo") && typeof gameData !== "undefined" && gameData) gameData.undo();
  });
  document.addEventListener("keydown", event => {
    if (current?.type !== "game" || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
        event.target.closest("input, textarea, select, [contenteditable]")) return;
    const key = event.key.toUpperCase();
    if (key === "1" || key === "2") {
      event.preventDefault();
      if (!event.repeat) choose(key);
    } else if (key === "U") {
      event.preventDefault();
      if (!event.repeat) document.getElementById("rv-undo")?.click();
    } else if (key === "ENTER" && (event.repeat || !event.target.closest("button"))) {
      event.preventDefault();
      if (!event.repeat) ok();
    }
  });
  window.addEventListener("resize", () => root() && !root().hidden && position());

  window.DartScoratorResult = { build, render, renderLive, hide, setSave, selection, ok, visible: () => Boolean(root() && !root().hidden), data: () => current };
})();
