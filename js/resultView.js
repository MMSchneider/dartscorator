// The result of a won leg, set or game (replaces the three winner pop-ups): a view over the game area (the header stays)
// with the winner, the score, up to three highlights and a compact table of the players, and the buttons Undo and OK.
//   DartScoratorResult.build(gameData, type)   the data of the result ("leg" | "set" | "game"), taken at the moment of the win
//   DartScoratorResult.render(data)            show it (also after undo / redo / resume: the data is part of the saved state)
//   DartScoratorResult.hide() / setSave(state) "saving" | "saved" | "retry" for the game that is sent to the server
// Nothing scrolls: the sizes follow the height of the screen and the less important columns and highlights drop out on small screens.
(function () {
  "use strict";

  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const KIND = { leg: "Leg won", set: "Set won", game: "Game won" };
  const NEXT = { leg: "Next leg", set: "Next set", game: "New game" };
  const fixed = (value, digits = 1) => (Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : "–");

  let current = null;
  let saveState = "";

  // ---------------------------------------------------------------- data
  function lastVisit(player) {
    const card = player.playerCard && player.playerCard[player.playerCard.length - 1];
    if (!card || !card.throws) return { points: 0, darts: [] };
    const darts = [1, 2, 3].map((n) => card.throws[`throw${n}Text`]).filter((text) => text !== "" && text !== null && text !== undefined);
    return { points: card.roundSum || 0, darts: darts.map(String) };
  }

  function build(g, type) {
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
    const top = header ? Math.max(0, Math.round(header.getBoundingClientRect().bottom + 8)) : 0;
    el.style.setProperty("--rv-top", `${top}px`);
  }

  function render(data) {
    const el = root();
    if (!el || !data) return;
    current = data;
    const match = window.DartScoratorMatchMode && window.DartScoratorMatchMode.active;
    const okLabel = data.type === "game" && match ? "Back to board" : NEXT[data.type];
    // a finished game is saved on the server (and moves the winner of a tournament match on): it cannot be undone
    const canUndo = data.type !== "game";
    el.dataset.type = data.type;
    el.dataset.many = data.rows.length > 2 ? "1" : "0";
    el.style.setProperty("--rv-rows", data.rows.length);
    el.innerHTML = `<div class="rv-card">
      <header class="rv-hero">
        <div class="rv-trophy"><i class="fas ${data.type === "game" ? "fa-trophy" : data.type === "set" ? "fa-medal" : "fa-flag-checkered"}"></i></div>
        <div class="rv-hero-text">
          <div class="rv-kicker">${esc(data.kicker)}</div>
          <h2 class="rv-winner">${esc(data.winner)}</h2>
          <div class="rv-context">${esc(data.context)}</div>
        </div>
        <div class="rv-score" aria-label="${esc(data.scoreLabel)}">
          ${data.score.map((s) => `<div class="rv-pill${s.winner ? " win" : ""}"><span>${esc(s.name)}</span><b>${s.value}</b></div>`).join("")}
          <div class="rv-score-label">${esc(data.scoreLabel)}</div>
        </div>
      </header>
      <div class="rv-body">
        <div class="rv-highlights">${data.highlights
          .map((h, i) => `<article class="rv-card-h" style="--i:${i}"><div class="rv-h-icon"><i class="fas ${h.icon}"></i></div><div><strong>${esc(h.title)}</strong><span>${esc(h.text)}</span></div></article>`)
          .join("")}</div>
        <div class="rv-table-wrap"><table class="rv-table"><thead><tr>
          <th>Player</th><th class="c-sets">${data.type === "leg" ? "Legs" : "Sets"}</th><th>Leg Ø</th>${data.sets ? '<th class="c-opt1">Set Ø</th>' : ""}<th>Game Ø</th><th class="c-opt2">Darts</th><th class="c-opt1">Highest</th><th class="c-opt1">180s</th><th class="c-opt2">Checkout</th>
        </tr></thead><tbody>${data.rows
          .map(
            (r) => `<tr class="${r.winner ? "win" : ""}"><td class="rv-name">${r.winner ? '<i class="fas fa-crown"></i>' : ""}${esc(r.name)}</td><td class="c-sets">${data.type === "leg" ? r.legs : r.sets}</td><td>${r.legAvg}</td>${data.sets ? `<td class="c-opt1">${r.setAvg}</td>` : ""}<td>${r.gameAvg}</td><td class="c-opt2">${data.type === "game" ? r.gameDarts : r.darts}</td><td class="c-opt1">${r.high}</td><td class="c-opt1">${r.n180}</td><td class="c-opt2">${r.checkout}</td></tr>`
          )
          .join("")}</tbody></table></div>
      </div>
      <footer class="rv-actions">
        <span class="rv-save" id="rv-save" role="status"></span>
        ${canUndo ? '<button type="button" class="rv-btn rv-undo" id="rv-undo"><i class="fas fa-rotate-left"></i>Undo</button>' : ""}
        <button type="button" class="rv-btn rv-ok" id="rv-ok">${data.type === "game" && match ? '<i class="fas fa-trophy"></i>' : '<i class="fas fa-check"></i>'}${esc(okLabel)}<small>OK</small></button>
      </footer>
    </div>`;
    position();
    el.hidden = false;
    document.body.classList.add("rv-open");
    setSave(saveState);
    const ok = document.getElementById("rv-ok");
    if (ok) ok.focus({ preventScroll: true });
  }

  function hide() {
    const el = root();
    current = null;
    saveState = "";
    if (!el) return;
    el.hidden = true;
    el.innerHTML = "";
    document.body.classList.remove("rv-open");
  }

  const SAVE_TEXT = {
    saving: ["saving", "Saving the game..."],
    saved: ["saved", "Game saved"],
    retry: ["retry", "Not saved yet - it is sent again automatically"],
  };
  function setSave(state) {
    saveState = state || "";
    const el = document.getElementById("rv-save");
    if (!el) return;
    const [kind, text] = SAVE_TEXT[saveState] || ["", ""];
    el.dataset.state = kind;
    el.textContent = text;
  }

  // OK = the next leg / set / a new game; Undo = back to before the winning dart
  function ok() {
    const type = typeof gameData !== "undefined" && gameData ? gameData.pendingWin : null;
    if (type === "leg") startNewLeg();
    else if (type === "set") startNewSet();
    else if (type === "game") startNewGame();
  }

  document.addEventListener("click", (event) => {
    if (event.target.closest("#rv-ok")) ok();
    else if (event.target.closest("#rv-undo") && typeof gameData !== "undefined" && gameData) gameData.undo();
  });
  window.addEventListener("resize", () => root() && !root().hidden && position());

  window.DartScoratorResult = { build, render, hide, setSave, ok, visible: () => Boolean(root() && !root().hidden), data: () => current };
})();
