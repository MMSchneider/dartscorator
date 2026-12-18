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

// Beamer display: shows the live state of the running game (published by game.html through
// the live-state API). Keyboard input is handled separately by displayKeyboard.js.
(function () {
  "use strict";
  const t = (source, values) => window.DartScoratorLanguage?.text(source, values) ?? source;

  const channel = window.DartScoratorChannel;
  // the display of all boards of a tournament is drawn by js/displayTournament.js
  if (channel.allBoards) return;
  const STALE_SECONDS = 6 * 3600;

  const board = document.getElementById("board");
  const gameInfo = document.getElementById("game-info");
  const banner = document.getElementById("banner");
  const overlay = document.getElementById("overlay");
  const linkDot = document.getElementById("link-dot");

  let state = null;
  // the slides of the display (js/displayGame.js) read the running game from here
  window.DartScoratorLiveState = () => state;
  let version = -1;
  const readLiveEvents = window.DartScoratorLiveEvents.create();
  let gameId = null;
  let cards = [];

  const esc = (text) =>
    String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- clock ---------- */
  function tickClock() {
    const text = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    document.getElementById("clock").textContent = text;
    document.getElementById("idle-clock").textContent = text;
  }
  tickClock();
  setInterval(tickClock, 1000);

  /** Refresh the board from its last received version and recover after an interrupted request. */
  async function poll() {
    for (;;) {
      try {
        const data = await window.DartScoratorApi.requestJson(`live-state?since=${version}${channel.param("&")}`, 20000);
        linkDot.classList.add("ok");
        if (data.version !== version) {
          version = data.version;
          handleState(data);
        }
      } catch (error) {
        linkDot.classList.remove("ok");
        await window.DartScoratorApi.waitForReconnect(2000);
      }
    }
  }

  function setIdle(idle) {
    document.body.classList.toggle("is-idle", idle);
  }

  function handleState(data) {
    const stale = data.updated_at && data.server_time - data.updated_at > STALE_SECONDS;
    if (!data.active || !data.players || data.players.length === 0 || stale) {
      state = null;
      closeWinner(); // the game page was left: the winner must not cover the waiting screen
      setIdle(true);
      window.dispatchEvent(new CustomEvent("dart-state"));
      return;
    }
    if (document.body.classList.contains("is-idle")) {
      // coming from the waiting screen: restart the ticker with the facts of this game
      ticker.reset();
    }
    setIdle(false);

    const newGame = data.game_id !== gameId || data.players.length !== cards.length;
    gameId = data.game_id;
    state = data;

    renderInfo(data);
    if (newGame) buildCards(data);
    updateCards(data);
    fitBoard();
    handleEvents(data);
    handleFinished(data);
    window.dispatchEvent(new CustomEvent("dart-state"));
  }

  /* ---------- top bar ---------- */
  function renderInfo(data) {
    const g = data.game;
    const tournament = data.tournament;
    const chips = [
      ...(tournament ? [["", tournament.name], ["", tournament.round_name]] : []),
      ["", t(g.type)],
      // Dart Royale has rounds of its own: no sets and legs
      ...(data.royale ? [] : [["", `${t(g.format)} ${g.sets} ${t(g.sets > 1 ? "sets" : "set")} / ${g.legs} ${t(g.legs > 1 ? "legs" : "leg")}`]]),
      ...(data.around ? [["", t(g.checkin)], ["", t(g.checkout)]] : data.cricket || data.royale ? [["", t(g.checkin)]] : [["In", t(g.checkin)], ["Out", t(g.checkout)]]),
      ...(data.royale ? [] : [["Set", g.set], ["Leg", g.leg]]),
      ["Round", g.round],
    ];
    gameInfo.innerHTML = chips
      .filter(([, value]) => value !== undefined && value !== "")
      .map(([label, value]) => `<span class="chip">${label ? esc(t(label)) : ""} <b>${esc(value)}</b></span>`)
      .join("");
  }

  /* ---------- player cards ---------- */
  function buildCards(data) {
    board.innerHTML = "";
    cards = data.players.map((_, index) => {
      const el = document.createElement("div");
      el.className = "dcard";
      el.dataset.p = index; // the colour of the player (css/display.css)
      el.innerHTML = `
        <div class="dc-head">
          <div class="dc-name"></div>
          <div class="dc-pips"><span>${esc(t("SETS"))}<b data-f="sets">0</b></span><span>${esc(t("LEGS"))}<b data-f="legs">0</b></span></div>
        </div>
        <div class="dc-score">
          <div class="dc-score-value" data-f="score">0</div>
          <div class="dc-score-details">
            <div class="dc-round" data-f="round">0</div>
            <span class="dc-nine" role="img" aria-label="${esc(t("Nine-darter possible"))}" title="${esc(t("Nine-darter possible"))}" hidden>9</span>
          </div>
        </div>
        <div class="dc-throws">
          <div class="dc-boxes"><div class="dc-box"></div><div class="dc-box"></div><div class="dc-box"></div></div>
          <div class="dc-finish"></div>
        </div>
        <div class="dc-stats">
          <div class="dc-stat"><div class="dc-stat-label">${esc(t("GAME Ø"))}</div><div class="dc-stat-value" data-f="avg">0.0</div></div>
          <div class="dc-stat"><div class="dc-stat-label">LEG Ø</div><div class="dc-stat-value" data-f="legavg">0.0</div></div>
          <div class="dc-stat"><div class="dc-stat-label">DARTS</div><div class="dc-stat-value" data-f="darts">0</div></div>
          <div class="dc-stat"><div class="dc-stat-label" data-f="colabel">CO</div><div class="dc-stat-value" data-f="co">0/0</div></div>
        </div>`;
      board.appendChild(el);
      return {
        el,
        name: el.querySelector(".dc-name"),
        score: el.querySelector('[data-f="score"]'),
        nine: el.querySelector(".dc-nine"),
        shown: null,
        throws: [...el.querySelectorAll(".dc-box")],
        throwText: ["", "", ""],
        finish: el.querySelector(".dc-finish"),
        finishText: null,
        prevRound: 0,
      };
    });
  }

  function setField(card, field, value) {
    const el = card.el.querySelector(`[data-f="${field}"]`);
    if (el && el.textContent !== String(value)) el.textContent = value;
  }

  function animateScore(card, to) {
    if (card.shown === null) {
      card.shown = to;
      card.score.textContent = to;
      return;
    }
    if (card.shown === to) return;
    const from = card.shown;
    card.shown = to;
    const start = performance.now();
    const duration = 700;
    card.score.classList.remove("flash");
    void card.score.offsetWidth;
    card.score.classList.add("flash");
    (function step(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      card.score.textContent = Math.round(from + (to - from) * eased);
      if (t < 1 && card.shown === to) requestAnimationFrame(step);
      else card.score.textContent = card.shown;
    })(start);
  }

  function updateCards(data) {
    data.players.forEach((player, i) => {
      const card = cards[i];
      if (!card) return;
      const nameHtml = esc(player.name) + (player.started_leg ? '<span class="dc-dot" title="Started the leg"></span>' : "");
      if (card.name.innerHTML !== nameHtml) card.name.innerHTML = nameHtml;
      card.el.classList.toggle("active", !!player.active);

      animateScore(card, Number(player.score));
      setField(card, "sets", player.sets);
      setField(card, "legs", player.legs);
      setField(card, "round", player.round_sum);
      card.nine.hidden = !player.nine_darter_on;
      card.nine.textContent = player.perfect_leg_darts || 9; // 6, 9 or 12 darts for 301, 501 or 701
      setField(card, "avg", Number(player.game_average).toFixed(1));
      setField(card, "legavg", Number(player.leg_average).toFixed(1));
      setField(card, "darts", player.darts);
      setField(card, "co", `${player.checkouts}/${player.checkout_opportunities}`);
      setField(card, "colabel", `CO ${Math.round(player.checkout_quote)}%`);

      player.throws.forEach((t, n) => {
        const text = t.text === 0 || t.text === "0" ? "0" : t.text || "";
        const box = card.throws[n];
        if (card.throwText[n] !== text) {
          box.textContent = text;
          if (text !== "") {
            box.classList.remove("pop");
            void box.offsetWidth;
            box.classList.add("pop");
          }
          card.throwText[n] = text;
        }
        box.classList.toggle("busted", !!t.busted);
      });

      if (card.finishText !== player.finish) {
        card.finishText = player.finish;
        card.finish.innerHTML = player.finish
          ? player.finish.split(",").map((f) => `<div class="dc-finish-box">${esc(f.trim())}</div>`).join("")
          : "";
      }
    });
  }

  /* ---------- layout: as many columns as give the biggest cards ---------- */
  const CARD_W = 100;
  const CARD_H = 68;

  function fitBoard() {
    const count = cards.length;
    if (!count) return;
    const style = getComputedStyle(board);
    const gap = parseFloat(style.columnGap) || 0;
    const width = board.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = board.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (width <= 0 || height <= 0) return;

    let best = null;
    for (let cols = 1; cols <= count; cols++) {
      const rows = Math.ceil(count / cols);
      const cw = (width - gap * (cols - 1)) / cols;
      const ch = (height - gap * (rows - 1)) / rows;
      const scale = Math.min(cw / CARD_W, ch / CARD_H);
      const score = scale * (count % cols === 0 ? 1.1 : 1);
      if (!best || score > best.score * 1.02) best = { cols, rows, scale, score };
    }
    board.style.setProperty("--cols", best.cols);
    board.style.setProperty("--rows", best.rows);
    board.style.setProperty("--u", best.scale.toFixed(2) + "px");
  }
  window.addEventListener("resize", fitBoard);
  if (window.ResizeObserver) new ResizeObserver(fitBoard).observe(board);

  /* ---------- events: overlays, bust stamp, banner ---------- */
  /** Discard the previous scorer's queued audio, then handle cues from the current snapshot. */
  function handleEvents(data) {
    const { events, sourceChanged } = readLiveEvents(data);
    if (sourceChanged) window.DartScoratorDisplayAudio.stop();
    events.forEach(event => onEvent(event, data));
  }

  const OVERLAYS = {
    score_180: { title: "180", sub: "One hundred and eighty!", cls: "rays", duration: 5200, confetti: 3 },
    score_140: { title: "140", sub: "Great round", cls: "", duration: 2800, confetti: 1 },
    classical: { title: "KLASSIKER", sub: "5 - 20 - 1", cls: "", duration: 3400, long: true, confetti: 1 },
    shanghai: { title: "SHANGHAI", sub: "Single, double, triple", cls: "", duration: 3400, long: true, confetti: 1 },
    big_fish: { title: "BIG FISH", sub: "T20 - T20 - Bull", cls: "", duration: 3400, long: true, confetti: 1 },
    champagne: { title: "CHAMPAGNE", sub: "Bull - Bull - D16", cls: "", duration: 3400, long: true, confetti: 2 },
    leg_win: { title: "LEG WON", sub: "", cls: "leg", duration: 4400, long: true, confetti: 2 },
    set_win: { title: "SET WON", sub: "", cls: "set", duration: 5600, long: true, confetti: 3 },
  };

  function onEvent(event, data) {
    if (["sound", "commentary_sound"].includes(event.type)) {
      window.DartScoratorDisplayAudio.play(event);
    } else if (event.type === "commentary_stop") {
      window.DartScoratorDisplayAudio.stopCommentary();
    } else if (event.type === "audio_reset") {
      window.DartScoratorDisplayAudio.stop();
    } else if (event.type === "message") {
      showBanner(event.message_key ? t(event.message_key, event.message_values) : t(event.text));
    } else if (event.type === "bust") {
      stampBust(event.player);
    } else if (OVERLAYS[event.type]) {
      queueOverlay(Object.assign({ player: event.player }, OVERLAYS[event.type]));
    }
  }


  let bannerTimer = null;
  function showBanner(text) {
    if (!text) return;
    banner.textContent = text;
    banner.classList.add("show");
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => banner.classList.remove("show"), 6000);
  }

  function stampBust(playerName) {
    if (!state) return;
    const index = state.players.findIndex((p) => p.name === playerName);
    const card = cards[index];
    if (!card) return;
    card.el.classList.remove("bust");
    void card.el.offsetWidth;
    card.el.classList.add("bust");
    const stamp = document.createElement("div");
    stamp.className = "bust-stamp";
    stamp.textContent = t("BUST");
    card.el.appendChild(stamp);
    setTimeout(() => {
      stamp.remove();
      card.el.classList.remove("bust");
    }, 2700);
  }

  const overlayQueue = [];
  let overlayBusy = false;
  let winnerOpen = false;

  function queueOverlay(spec) {
    overlayQueue.push(spec);
    runOverlay();
  }

  function overlayHtml(spec) {
    return `
      <div class="ov-rays" ${spec.cls === "rays" ? "" : 'style="display:none"'}></div>
      <div class="ov-content">
        <div class="ov-title ${spec.long ? "long" : ""}">${esc(t(spec.title))}</div>
        ${spec.player ? `<div class="ov-player">${esc(spec.player)}</div>` : ""}
        ${spec.sub ? `<div class="ov-sub">${esc(t(spec.sub))}</div>` : ""}
        ${spec.html || ""}
      </div>`;
  }

  function runOverlay() {
    if (overlayBusy || winnerOpen || overlayQueue.length === 0) return;
    overlayBusy = true;
    const spec = overlayQueue.shift();
    overlay.className = `overlay show ${spec.cls || ""}`;
    overlay.innerHTML = overlayHtml(spec);
    confetti(spec.confetti || 1);
    setTimeout(() => {
      overlay.classList.add("hide");
      setTimeout(() => {
        overlay.className = "overlay";
        overlay.innerHTML = "";
        overlayBusy = false;
        runOverlay();
      }, 500);
    }, spec.duration);
  }

  // The game is over: the winner stays on screen until the next game starts
  function handleFinished(data) {
    if (data.finished && data.winner) {
      if (winnerOpen) return;
      winnerOpen = true;
      overlayQueue.length = 0;
      const ranking = data.players
        .slice()
        .sort((a, b) => (data.royale ? b.score - a.score : b.sets - a.sets || b.legs - a.legs || b.game_average - a.game_average));
      // Cricket has marks per round instead of an average, no highest round and no 180s
      const cricket = Boolean(data.cricket);
      const around = Boolean(data.around);
      const royale = Boolean(data.royale);
      const rows = ranking
        .map((p, i) =>
          royale
            ? `<tr class="${i === 0 ? "first" : ""}"><td>${esc(p.name)}</td><td>${p.score}</td></tr>`
            : around
            ? `<tr class="${i === 0 ? "first" : ""}"><td>${esc(p.name)}</td><td>${p.sets}</td><td>${p.legs}</td><td>${p.targets_hit}</td></tr>`
            : cricket
            ? `<tr class="${i === 0 ? "first" : ""}"><td>${esc(p.name)}</td><td>${p.sets}</td><td>${p.legs}</td><td>${Number(p.game_average).toFixed(2)}</td></tr>`
            : `<tr class="${i === 0 ? "first" : ""}"><td>${esc(p.name)}</td><td>${p.sets}</td><td>${p.legs}</td>
            <td>${Number(p.game_average).toFixed(1)}</td><td>${p.highest}</td><td>${p.n180}</td></tr>`
        )
        .join("");
      overlay.className = "overlay show game";
      overlay.innerHTML = overlayHtml({
        title: "WINNER",
        player: royale ? data.royale.winners.map((i) => data.players[i].name).join(" & ") : data.winner,
        long: true,
        html: `<table class="winner-table"><tr><th>${esc(t("Player"))}</th>${royale ? `<th>${esc(t("Points"))}</th>` : `<th>${esc(t("Sets"))}</th><th>${esc(t("Legs"))}</th>`}${royale ? "" : around ? `<th>${esc(t("Targets hit"))}</th>` : cricket ? "<th>MPR</th>" : `<th>${esc(t("Avg"))}</th><th>${esc(t("High"))}</th><th>180s</th>`}</tr>${rows}</table>`,
      });
      confetti(4);
      winnerTimer = setInterval(() => confetti(2), 4500);
    } else {
      closeWinner();
    }
  }

  function closeWinner() {
    if (!winnerOpen) return;
    winnerOpen = false;
    clearInterval(winnerTimer);
    overlay.className = "overlay";
    overlay.innerHTML = "";
    runOverlay();
  }
  let winnerTimer = null;

  /* ---------- confetti ---------- */
  const canvas = document.getElementById("fx");
  const ctx = canvas.getContext("2d");
  let particles = [];
  let fxRunning = false;
  const COLORS = ["#ffd24a", "#ff4d5e", "#6ea8ff", "#35c46a", "#ff9ad5", "#ffffff"];

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);

  // power 1..4: number of cannons
  function confetti(power) {
    const w = canvas.width;
    const h = canvas.height;
    const cannons = Math.min(2 + power, 6);
    for (let c = 0; c < cannons; c++) {
      const fromLeft = c % 2 === 0;
      const x = fromLeft ? 0 : w;
      const baseAngle = fromLeft ? -Math.PI / 4 : (-3 * Math.PI) / 4;
      for (let i = 0; i < 50 + power * 20; i++) {
        const angle = baseAngle + (Math.random() - 0.5) * 0.9;
        const speed = (0.6 + Math.random() * 0.9) * h * 0.035;
        particles.push({
          x,
          y: h * (0.55 + Math.random() * 0.4),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: h * (0.008 + Math.random() * 0.012),
          rot: Math.random() * 6,
          vr: (Math.random() - 0.5) * 0.4,
          color: COLORS[Math.floor(Math.random() * COLORS.length)],
          life: 0,
        });
      }
    }
    if (!fxRunning) {
      fxRunning = true;
      requestAnimationFrame(drawFx);
    }
  }

  function drawFx() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const gravity = canvas.height * 0.0016;
    particles = particles.filter((p) => p.y < canvas.height + 40 && p.life < 420);
    particles.forEach((p) => {
      p.life++;
      p.vy += gravity;
      p.vx *= 0.995;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    });
    if (particles.length) {
      requestAnimationFrame(drawFx);
    } else {
      fxRunning = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  /* ---------- ticker: endless scrolling statistics (js/ticker.js) ---------- */
  const ticker = createTicker(document.getElementById("ticker-track"), () => state);

  setIdle(true);
  // The slideshow and game-specific views register after this script. A fast initial
  // response must reach those listeners even if the state version never changes.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", poll, { once: true });
  } else poll();
})();
