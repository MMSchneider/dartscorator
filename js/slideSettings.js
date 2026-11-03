// Slides tab part of the Display settings: which slides the tournament displays show (live boards, bracket, standings, highlights,
// statistics), in which order and for how many seconds. The settings are stored by php/display_slides.php and used by
// js/displayTournament.js (display.html?t=<id>[&board=<n>]).
(function () {
  "use strict";

  const API = "./php/display_slides.php";
  const root = document.getElementById("slide-settings");
  if (!root) return;

  const SLIDES = {
    live: { name: "Live boards", hint: "A tile with the live score of every board. A display of one board shows the scoreboard of its board." },
    bracket: { name: "Bracket", hint: "The tournament tree (not for round robin and Swiss)." },
    table: { name: "Standings", hint: "The table of round robin, groups and Swiss, with the next matches and the latest results." },
    highlights: { name: "Highlights", hint: "Best average, highest round, most 180s, fastest win, biggest upset, best checkout rate." },
    stats: { name: "Statistics", hint: "The players ranked by their average, with 180s, highest round, checkout rate and legs." },
  };
  const MODES = [
    ["idle", "Between the games", "The slides take over while nothing is played on the board. The scoreboard comes back when a game starts."],
    ["always", "Also during the games", "The scoreboard is one of the slides: the display switches to the others from time to time, even in a running game."],
    ["off", "Never", "A board display shows only its scoreboard and the waiting screen."],
  ];
  const LIMITS = { min: 3, max: 300 };

  let config = null;
  let saveTimer = null;
  let messageTimer = null;

  async function request(body) {
    const response = await fetch(API, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
    return json;
  }

  function row(key, index, last) {
    const slide = SLIDES[key];
    const s = config.slides[key];
    return `<div class="slide-row${s.on ? "" : " is-off"}" data-key="${key}">
      <div class="slide-move">
        <button type="button" class="btn btn-sm btn-light" data-move="-1" title="Earlier" aria-label="Move ${slide.name} up" ${index === 0 ? "disabled" : ""}><i class="fas fa-chevron-up"></i></button>
        <button type="button" class="btn btn-sm btn-light" data-move="1" title="Later" aria-label="Move ${slide.name} down" ${last ? "disabled" : ""}><i class="fas fa-chevron-down"></i></button>
      </div>
      <label class="slide-name"><input type="checkbox" data-on ${s.on ? "checked" : ""} /><span><strong>${slide.name}</strong><small>${slide.hint}</small></span></label>
      <label class="slide-seconds"><input type="number" class="form-control" data-seconds min="${LIMITS.min}" max="${LIMITS.max}" step="1" value="${s.seconds}" ${s.on ? "" : "disabled"} aria-label="Seconds for ${slide.name}" /><span>s</span></label>
    </div>`;
  }

  function render() {
    const s = config.slides.final;
    const total = config.order.filter((key) => config.slides[key].on).reduce((sum, key) => sum + config.slides[key].seconds, 0);
    root.innerHTML = `
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Tournament slides</h2></div>
        <p class="panel-hint">What the displays of a tournament show in turn (the all-boards display <code>display.html?t=…</code> and, between the games, the display of a board).
          Switch slides off, set how long each one stays and put them in the order you like.</p>
        <div class="slide-list">${config.order.map((key, i) => row(key, i, i === config.order.length - 1)).join("")}</div>
        <div class="slide-row slide-final${s.on ? "" : " is-off"}" data-key="final">
          <div class="slide-move"></div>
          <label class="slide-name"><input type="checkbox" data-on ${s.on ? "checked" : ""} /><span><strong>Result</strong><small>The podium. It opens the rotation as soon as the tournament is finished.</small></span></label>
          <label class="slide-seconds"><input type="number" class="form-control" data-seconds min="${LIMITS.min}" max="${LIMITS.max}" step="1" value="${s.seconds}" ${s.on ? "" : "disabled"} aria-label="Seconds for the result" /><span>s</span></label>
        </div>
        <p class="panel-hint mb-0 mt-3">A slide without data (for example the statistics before the first game is finished) is skipped. One round takes
          <strong>${total} seconds</strong> without the result.</p>
      </section>

      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Displays of a single board</h2></div>
        <p class="panel-hint">Should a display that belongs to one board (<code>display.html?t=…&amp;board=…</code>) also show the slides?</p>
        <div class="sound-options">${MODES.map(
          ([value, label, hint]) => `<label class="sound-option ${config.board_mode === value ? "selected" : ""}">
            <input type="radio" name="slide-board-mode" value="${value}" ${config.board_mode === value ? "checked" : ""} />
            <span class="sound-option-label">${label} <small class="text-muted">${hint}</small></span></label>`
        ).join("")}</div>
      </section>

      <div class="slide-footer">
        <button type="button" class="btn btn-outline-secondary" id="slide-reset"><i class="fas fa-rotate-left me-2"></i>Back to the defaults</button>
        <span id="slide-status" class="panel-hint mb-0" role="status"></span>
      </div>`;
  }

  function status(text, type = "ok") {
    const el = document.getElementById("slide-status");
    if (!el) return;
    el.textContent = text;
    el.className = `panel-hint mb-0 slide-status-${type}`;
    clearTimeout(messageTimer);
    if (type === "ok") messageTimer = setTimeout(() => (el.textContent = ""), 3000);
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        config = await request(config);
        status("Saved. The displays pick it up within half a minute.");
      } catch (error) {
        status(error.message, "error");
      }
    }, 400);
  }

  root.addEventListener("click", async (event) => {
    const move = event.target.closest("[data-move]");
    if (move) {
      const key = move.closest(".slide-row").dataset.key;
      const from = config.order.indexOf(key);
      const to = from + Number(move.dataset.move);
      if (to < 0 || to >= config.order.length) return;
      config.order.splice(to, 0, config.order.splice(from, 1)[0]);
      render();
      save();
    } else if (event.target.closest("#slide-reset")) {
      try {
        config = await request({ reset: true });
        render();
        status("Back to the defaults.");
      } catch (error) {
        status(error.message, "error");
      }
    }
  });

  root.addEventListener("change", (event) => {
    const target = event.target;
    const rowEl = target.closest(".slide-row");
    if (rowEl) {
      const slide = config.slides[rowEl.dataset.key];
      if (target.matches("[data-on]")) {
        slide.on = target.checked;
        rowEl.classList.toggle("is-off", !target.checked);
        rowEl.querySelector("[data-seconds]").disabled = !target.checked;
      } else if (target.matches("[data-seconds]")) {
        const value = Math.round(Number(target.value));
        slide.seconds = Math.max(LIMITS.min, Math.min(LIMITS.max, Number.isFinite(value) ? value : slide.seconds));
        target.value = slide.seconds;
      }
    } else if (target.name === "slide-board-mode") {
      config.board_mode = target.value;
      root.querySelectorAll('input[name="slide-board-mode"]').forEach((input) => input.closest(".sound-option").classList.toggle("selected", input.checked));
    } else {
      return;
    }
    save();
  });

  async function load() {
    try {
      config = await request();
      render();
    } catch (error) {
      root.innerHTML = `<div class="alert alert-danger">${error.message}</div>`;
    }
  }

  const tabButton = document.getElementById("tab-display");
  tabButton.addEventListener("shown.bs.tab", load);
  if (tabButton.classList.contains("active")) load();
})();
