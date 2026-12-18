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

// Slides tab part of the Display settings: which slides the displays show, in which order and for how many seconds - for the
// display of a single game and for the displays of a tournament. Stored by php/display_slides.php, used by js/displayGame.js and
// js/displayTournament.js.
(function () {
  "use strict";

  const root = document.getElementById("slide-settings");
  if (!root) return;

  // what is described for each profile; "part" gives the part of the settings that belongs to it
  const PROFILES = {
    game: {
      label: "Single game",
      icon: "fa-bullseye",
      title: "Slides of the display of a single game",
      intro: "What the display (<code>display.html</code>) shows in turn while a normal game is played, and on its waiting screen.",
      slides: {
        live: { name: "Scoreboard", hint: "The live scoreboard of the game. Without a game: the waiting screen." },
        dual: { name: "Board + player", hint: "Board and player cameras with live scores during a game." },
        highlights: { name: "Highlights", hint: "Best average, highest round, 180s, best checkout rate, who leads, who is closest to the finish." },
        stats: { name: "Statistics", hint: "The players of the game with score, average, leg average, 180s, highest round, checkout rate, sets and legs." },
        versus: { name: "Head to head", hint: "Past games of the players: rank in the club, wins, average, form and the score against each other." },
        records: { name: "Records", hint: "Records of the club: best average, highest round, most 180s, best checkout rate, most wins." },
      },
      final: null,
      modeTitle: "When do the slides run?",
      modeHint: "The scoreboard is one of the slides. Slides without data (no round played yet) are skipped.",
      modes: [
        ["camera", "Cameras as main view", "Show one random enabled slide between camera views. Each break lasts at most half the camera time."],
        ["always", "During the game and on the waiting screen", "The display switches between the scoreboard and the other slides while the game is played."],
        ["idle", "Only on the waiting screen", "A running game always shows its scoreboard; head to head and records show up between the games."],
        ["off", "Never", "Only the scoreboard and the waiting screen, as before."],
      ],
      part: (c) => ({
        order: c.game.order,
        slides: c.game.slides,
        get mode() {
          return c.game.mode;
        },
        set mode(value) {
          c.game.mode = value;
        },
      }),
    },
    tournament: {
      label: "Tournament",
      icon: "fa-sitemap",
      title: "Slides of the displays of a tournament",
      intro: "What the displays of a tournament show in turn (the all-boards display <code>display.html?t=…</code> and, between the games, the display of a board).",
      slides: {
        live: { name: "Live boards", hint: "A tile with the live score of every board. A display of one board shows the scoreboard of its board." },
        bracket: { name: "Bracket", hint: "The tournament tree (not for round robin and Swiss)." },
        table: { name: "Standings", hint: "The table of round robin, groups and Swiss, with the next matches and the latest results." },
        highlights: { name: "Highlights", hint: "Best average, highest round, most 180s, fastest win, biggest upset, best checkout rate." },
        stats: { name: "Statistics", hint: "The players ranked by their average, with 180s, highest round, checkout rate and legs." },
      },
      final: { name: "Result", hint: "The podium. It opens the rotation as soon as the tournament is finished." },
      modeTitle: "Displays of a single board",
      modeHint: "Should a display that belongs to one board (<code>display.html?t=…&amp;board=…</code>) also show the slides?",
      modes: [
        ["idle", "Between the games", "The slides take over while nothing is played on the board. The scoreboard comes back when a game starts."],
        ["always", "Also during the games", "The scoreboard is one of the slides: the display switches to the others from time to time, even in a running game."],
        ["off", "Never", "A board display shows only its scoreboard and the waiting screen."],
      ],
      part: (c) => ({
        order: c.order,
        slides: c.slides,
        get mode() {
          return c.board_mode;
        },
        set mode(value) {
          c.board_mode = value;
        },
      }),
    },
  };
  const LIMITS = { min: 3, max: 300 };

  let config = null;
  let active = "game";
  let saveTimer = null;
  let messageTimer = null;

  async function request(body) {
    const response = await window.DartScoratorApi.request("display-slides", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
    return json;
  }

  const profile = () => PROFILES[active];
  const part = () => profile().part(config);

  function row(key, index, last) {
    const slide = profile().slides[key];
    const s = part().slides[key];
    return `<div class="slide-row${s.on ? "" : " is-off"}" data-key="${key}">
      <div class="slide-move">
        <button type="button" class="btn btn-sm btn-light" data-move="-1" title="Earlier" aria-label="Move ${slide.name} up" ${index === 0 ? "disabled" : ""}><i class="fas fa-chevron-up"></i></button>
        <button type="button" class="btn btn-sm btn-light" data-move="1" title="Later" aria-label="Move ${slide.name} down" ${last ? "disabled" : ""}><i class="fas fa-chevron-down"></i></button>
      </div>
      <label class="slide-name"><input type="checkbox" data-on ${s.on ? "checked" : ""} /><span><strong>${slide.name}</strong><small>${slide.hint}</small></span></label>
      <label class="slide-seconds"><input type="number" class="form-control" data-seconds min="${LIMITS.min}" max="${LIMITS.max}" step="1" value="${s.seconds}" ${s.on ? "" : "disabled"} aria-label="Seconds for ${slide.name}" /><span>s</span></label>
    </div>`;
  }

  // Both controls edit the same saved slide, including after a profile reset.
  const dual = document.getElementById("dual-slide");
  dual.addEventListener("change", () => {
    config.game.slides.dual.on = dual.checked;
    if (!dual.checked && config.game.mode === "camera") config.game.mode = "always";
    render();
    save();
  });

  function render() {
    dual.disabled = !config.game.slides.dual;
    dual.checked = Boolean(config.game.slides.dual?.on);
    const p = profile();
    const data = part();
    const finalSlide = config.slides.final;
    const total = data.order.filter((key) => data.slides[key].on).reduce((sum, key) => sum + data.slides[key].seconds, 0);
    root.innerHTML = `
      <div class="slide-tabs" role="tablist" aria-label="Which display">
        ${Object.entries(PROFILES)
          .map(([key, value]) => `<button type="button" class="slide-tab${key === active ? " active" : ""}" role="tab" aria-selected="${key === active}" data-profile="${key}"><i class="fas ${value.icon}"></i>${value.label}</button>`)
          .join("")}
      </div>
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">${p.title}</h2></div>
        <p class="panel-hint">${p.intro} Switch slides off, set how long each one stays and put them in the order you like.</p>
        <div class="slide-list">${data.order.map((key, i) => row(key, i, i === data.order.length - 1)).join("")}</div>
        ${
          p.final
            ? `<div class="slide-row slide-final${finalSlide.on ? "" : " is-off"}" data-key="final">
          <div class="slide-move"></div>
          <label class="slide-name"><input type="checkbox" data-on ${finalSlide.on ? "checked" : ""} /><span><strong>${p.final.name}</strong><small>${p.final.hint}</small></span></label>
          <label class="slide-seconds"><input type="number" class="form-control" data-seconds min="${LIMITS.min}" max="${LIMITS.max}" step="1" value="${finalSlide.seconds}" ${finalSlide.on ? "" : "disabled"} aria-label="Seconds for the result" /><span>s</span></label>
        </div>`
            : ""
        }
        ${data.mode === "camera" ? "" : `<p class="panel-hint mb-0 mt-3">A slide without data is skipped. One round takes <strong>${total} seconds</strong>${p.final ? " without the result" : ""}.</p>`}
      </section>

      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">${p.modeTitle}</h2></div>
        <p class="panel-hint">${p.modeHint}</p>
        <div class="sound-options">${p.modes
          .map(
            ([value, label, hint]) => `<label class="sound-option ${data.mode === value ? "selected" : ""}">
            <input type="radio" name="slide-mode" value="${value}" ${data.mode === value ? "checked" : ""} />
            <span class="sound-option-label">${label} <small class="text-muted">${hint}</small></span></label>`
          )
          .join("")}</div>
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

  // "Back to the defaults" only resets the display that is shown
  async function reset() {
    try {
      const defaults = await request({ reset: true });
      if (active === "game") config.game = defaults.game;
      else Object.assign(config, { order: defaults.order, slides: defaults.slides, board_mode: defaults.board_mode });
      config = await request(config);
      render();
      status("Back to the defaults.");
    } catch (error) {
      status(error.message, "error");
    }
  }

  root.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-profile]");
    if (tab) {
      active = tab.dataset.profile;
      render();
      return;
    }
    const move = event.target.closest("[data-move]");
    if (move) {
      const order = part().order;
      const key = move.closest(".slide-row").dataset.key;
      const from = order.indexOf(key);
      const to = from + Number(move.dataset.move);
      if (to < 0 || to >= order.length) return;
      order.splice(to, 0, order.splice(from, 1)[0]);
      render();
      save();
    } else if (event.target.closest("#slide-reset")) {
      reset();
    }
  });

  root.addEventListener("change", (event) => {
    const target = event.target;
    const rowEl = target.closest(".slide-row");
    if (rowEl) {
      const slide = rowEl.dataset.key === "final" ? config.slides.final : part().slides[rowEl.dataset.key];
      if (target.matches("[data-on]")) {
        slide.on = target.checked;
        if (rowEl.dataset.key === "dual") {
          dual.checked = slide.on;
          if (!slide.on && config.game.mode === "camera") {
            config.game.mode = "always";
            render();
          }
        }
        rowEl.classList.toggle("is-off", !target.checked);
        rowEl.querySelector("[data-seconds]").disabled = !target.checked;
      } else if (target.matches("[data-seconds]")) {
        const value = Math.round(Number(target.value));
        slide.seconds = Math.max(LIMITS.min, Math.min(LIMITS.max, Number.isFinite(value) ? value : slide.seconds));
        target.value = slide.seconds;
      }
    } else if (target.name === "slide-mode") {
      part().mode = target.value;
      if (target.value === "camera") {
        config.game.slides.dual.on = true;
        render();
      }
      root.querySelectorAll('input[name="slide-mode"]').forEach((input) => input.closest(".sound-option").classList.toggle("selected", input.checked));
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
