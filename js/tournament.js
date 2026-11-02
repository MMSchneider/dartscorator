// Tournament page (tournament.html?id=N): bracket / table, matches, players, admin actions. The data comes from php/tournament.php
// and is refreshed every few seconds. Changing a tournament needs the admin PIN (set in the setup).
(function () {
  "use strict";

  const API = "./php/tournament.php";
  const V = window.TournamentView;
  const esc = V.esc;
  const root = document.getElementById("t-root");
  const id = Number(new URLSearchParams(location.search).get("id"));

  const TOKEN_KEY = `dartscorator.tournament.${id}.token`;
  const VIEW_KEY = "dartscorator.tournament.view";
  const FORMAT = { single_elim: "Single elimination", round_robin: "Round robin" };
  const STATUS_TEXT = { setup: "Not started", running: "Running", finished: "Finished", aborted: "Aborted" };

  let data = null;
  let view = localStorage.getItem(VIEW_KEY) || (window.innerWidth < 768 ? "list" : "bracket");
  let message = null;
  let messageTimer = null;
  let pinResolver = null;

  // ---------- admin token ----------
  function token() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY));
      return saved && saved.expires > Date.now() ? saved.token : null;
    } catch (error) {
      return null;
    }
  }
  function storeToken(value, seconds = 1800) {
    if (value) sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: value, expires: Date.now() + (seconds - 30) * 1000 }));
    else sessionStorage.removeItem(TOKEN_KEY);
  }
  const isAdmin = () => Boolean(token());

  // ---------- server ----------
  async function request(body, admin = false) {
    const options = body
      ? { method: "POST", headers: { "Content-Type": "application/json", ...(admin ? { "X-Admin-Token": token() || "" } : {}) }, body: JSON.stringify({ id, ...body }) }
      : {};
    const response = await fetch(body ? API : `${API}?action=get&id=${id}${data ? `&since=${data.tournament.version}` : ""}`, { ...options, cache: "no-store" });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(json.error || `Server error ${response.status}`);
      error.status = response.status;
      throw error;
    }
    if (json.token) storeToken(json.token);
    return json;
  }

  // An admin action: asks for the PIN first when needed, and again when the token ran out
  async function adminAction(body) {
    if (!isAdmin() && !(await askPin())) return null;
    try {
      return await request(body, true);
    } catch (error) {
      if (error.status === 401) {
        storeToken(null);
        if (await askPin()) return request(body, true);
        return null;
      }
      throw error;
    }
  }

  function askPin() {
    return new Promise((resolve) => {
      const modalEl = document.getElementById("pinModal");
      const input = document.getElementById("pin-input");
      const error = document.getElementById("pin-error");
      input.value = "";
      error.classList.add("d-none");
      pinResolver = resolve;
      const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
      modalEl.addEventListener("shown.bs.modal", () => input.focus(), { once: true });
      modalEl.addEventListener(
        "hidden.bs.modal",
        () => {
          if (pinResolver) {
            pinResolver(false);
            pinResolver = null;
          }
        },
        { once: true }
      );
      modal.show();
    });
  }

  document.getElementById("pin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = document.getElementById("pin-error");
    try {
      const result = await request({ action: "unlock", pin: document.getElementById("pin-input").value });
      storeToken(result.token, result.expires_in);
      const resolve = pinResolver;
      pinResolver = null;
      bootstrap.Modal.getInstance(document.getElementById("pinModal")).hide();
      if (resolve) resolve(true);
      render();
    } catch (err) {
      error.textContent = err.message;
      error.classList.remove("d-none");
      document.getElementById("pin-input").select();
    }
  });

  function notify(text, type = "success") {
    message = { text, type };
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      message = null;
      render();
    }, 6000);
    render();
  }

  // ---------- rendering ----------
  const when = (value) => (value ? new Date(value.replace(" ", "T")).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");

  function heroHtml() {
    const t = data.tournament;
    const pct = t.progress.total ? Math.round((t.progress.done / t.progress.total) * 100) : 0;
    const admin = isAdmin();
    const buttons = [];
    if (admin && t.status === "setup") buttons.push(`<button class="btn btn-success" data-action="start"><i class="fas fa-play me-2"></i>Start tournament</button>`);
    if (admin && t.status === "running") buttons.push(`<button class="btn btn-outline-danger" data-action="abort"><i class="fas fa-ban me-2"></i>Abort</button>`);
    if (admin) buttons.push(`<button class="btn btn-outline-danger" data-action="delete"><i class="fas fa-trash me-2"></i>Delete</button>`);
    buttons.push(
      admin
        ? `<button class="btn btn-outline-secondary" data-action="lock" title="Lock the admin functions"><i class="fas fa-lock-open me-2 t-lock open"></i>Admin unlocked</button>`
        : `<button class="btn btn-outline-primary" data-action="unlock"><i class="fas fa-lock me-2"></i>Admin</button>`
    );
    const double = t.settings && t.settings.double_round ? " (two rounds)" : "";
    return `
      <section class="panel t-hero">
        <div class="t-hero-top">
          <div>
            <h2 class="t-title">${esc(t.name)}</h2>
            <div class="t-meta">
              <span><i class="fas fa-sitemap me-1"></i>${esc(FORMAT[t.format] || t.format)}${double}</span>
              <span><i class="fas fa-users me-1"></i>${data.players.length} players</span>
              <span><i class="fas fa-bullseye me-1"></i>${t.boards} board${t.boards > 1 ? "s" : ""}</span>
              ${t.started_at ? `<span><i class="far fa-clock me-1"></i>Started ${esc(when(t.started_at))}</span>` : ""}
            </div>
          </div>
          <span class="t-badge ${t.status}">${esc(STATUS_TEXT[t.status] || t.status)}</span>
        </div>
        <div>
          <div class="t-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
          <div class="t-progress-text"><span>${t.progress.done} of ${t.progress.total} matches played</span><span>${pct}%</span></div>
        </div>
        <div class="t-actions">${buttons.join("")}</div>
        ${t.status === "setup" ? `<div class="text-muted small">The draw is made. Start the tournament to enter results.</div>` : ""}
      </section>`;
  }

  function drawPanelHtml() {
    const t = data.tournament;
    const knockout = t.format === "single_elim";
    const toggle = knockout
      ? `<div class="t-view-toggle" role="group" aria-label="View">
           <button type="button" data-view="bracket" class="${view === "bracket" ? "active" : ""}"><i class="fas fa-diagram-project me-1"></i>Bracket</button>
           <button type="button" data-view="list" class="${view === "list" ? "active" : ""}"><i class="fas fa-list me-1"></i>Matches</button>
         </div>`
      : "";
    return `
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">${knockout ? "Draw" : "Schedule"}</h2>${toggle}</div>
        <div id="t-draw"></div>
      </section>`;
  }

  function playersHtml() {
    return `
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Players</h2></div>
        <div class="t-players">${data.players
          .map(
            (p) => `<div class="t-player"><span class="tb-seed-badge">${p.seed}</span><span>${esc(p.name)}${p.guest ? ' <small>guest</small>' : ""}</span>
              ${p.final_rank ? `<small>${p.final_rank}. place</small>` : ""}</div>`
          )
          .join("")}</div>
      </section>`;
  }

  function render() {
    if (!data) return;
    const t = data.tournament;
    const scroller = root.querySelector(".tb-scroll");
    const scrollLeft = scroller ? scroller.scrollLeft : 0;

    const messageHtml = message ? `<div class="alert alert-${message.type} mb-0" role="alert">${esc(message.text)}</div>` : "";
    root.innerHTML = `
      ${messageHtml}
      ${heroHtml()}
      ${t.status === "finished" ? `<div id="t-podium"></div>` : ""}
      ${drawPanelHtml()}
      ${t.format === "round_robin" ? `<section class="panel"><div class="panel-head"><h2 class="panel-title">Standings</h2></div><div id="t-standings"></div></section>` : ""}
      ${playersHtml()}`;
    document.title = `${t.name} - Dart Scorator`;

    if (t.status === "finished") V.renderPodium(document.getElementById("t-podium"), data);
    const draw = document.getElementById("t-draw");
    if (t.format === "single_elim" && view === "bracket") {
      draw.innerHTML = `<div class="tb-scroll"></div>`;
      V.renderBracket(draw.firstChild, data, { onMatchClick: (m) => onMatchClick(m) });
      draw.firstChild.scrollLeft = scrollLeft;
    } else {
      V.renderMatchList(draw, data, {
        actions: (m) =>
          t.status === "running" && m.status === "ready"
            ? `<button class="btn btn-sm btn-success" data-action="result" data-match="${m.id}"><i class="fas fa-pen me-1"></i>Result</button>`
            : "",
      });
    }
    if (t.format === "round_robin") V.renderStandings(document.getElementById("t-standings"), data);
  }

  function onMatchClick(match) {
    if (data.tournament.status === "running" && match.status === "ready") openResult(match);
    else if (data.tournament.status === "running" && match.status === "running") openResult(match);
  }

  // ---------- result ----------
  let resultMatch = null;
  async function openResult(match) {
    if (!isAdmin() && !(await askPin())) return;
    resultMatch = match;
    const names = {};
    data.players.forEach((p) => (names[p.id] = p.name));
    const s = match.settings || {};
    document.getElementById("resultModalLabel").textContent = `Result - ${s.gameType ? `${s.gameType}, ${s.gameFormat === "Best of" ? "best of" : "first to"} ${s.numLegs}` : "match"}`;
    document.getElementById("result-body").innerHTML = `
      <p class="text-muted mb-3">Tap the winner and enter the legs if you like (they are used for the table).</p>
      ${[1, 2]
        .map(
          (n) => `<label class="tr-side">
            <input class="tr-radio" type="radio" name="winner" value="${match[`p${n}_id`]}" required />
            <span class="tr-name">${esc(names[match[`p${n}_id`]] || "?")}</span>
            <input class="form-control tr-legs" type="number" inputmode="numeric" min="0" max="99" name="legs${n}" placeholder="Legs" aria-label="Legs of ${esc(names[match[`p${n}_id`]] || "player")}" />
          </label>`
        )
        .join("")}
      <div class="text-danger small mt-2 d-none" id="result-error"></div>`;
    bootstrap.Modal.getOrCreateInstance(document.getElementById("resultModal")).show();
  }

  document.getElementById("result-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const error = document.getElementById("result-error");
    const winner = form.querySelector('input[name="winner"]:checked');
    const l1 = form.legs1.value === "" ? null : Number(form.legs1.value);
    const l2 = form.legs2.value === "" ? null : Number(form.legs2.value);
    const fail = (text) => {
      error.textContent = text;
      error.classList.remove("d-none");
    };
    if (!winner) return fail("Please choose the winner.");
    const winnerLegs = Number(winner.value) === resultMatch.p1_id ? l1 : l2;
    const loserLegs = Number(winner.value) === resultMatch.p1_id ? l2 : l1;
    if (winnerLegs !== null && loserLegs !== null && winnerLegs <= loserLegs) return fail("The winner needs more legs than the other player.");

    const button = document.getElementById("result-save");
    button.disabled = true;
    try {
      const result = await adminAction({ action: "set_result", match_id: resultMatch.id, winner_id: Number(winner.value), p1_legs: l1, p2_legs: l2 });
      if (result) {
        data = result;
        bootstrap.Modal.getInstance(document.getElementById("resultModal")).hide();
        notify("Result saved");
      }
    } catch (err) {
      fail(err.message);
    } finally {
      button.disabled = false;
    }
  });

  // ---------- buttons ----------
  function confirmAction(text, buttonText) {
    return new Promise((resolve) => {
      document.getElementById("confirm-text").textContent = text;
      const ok = document.getElementById("confirm-ok");
      ok.textContent = buttonText;
      const modalEl = document.getElementById("confirmModal");
      const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
      let answered = false;
      ok.onclick = () => {
        answered = true;
        modal.hide();
      };
      modalEl.addEventListener("hidden.bs.modal", () => resolve(answered), { once: true });
      modal.show();
    });
  }

  root.addEventListener("click", async (event) => {
    const viewButton = event.target.closest("[data-view]");
    if (viewButton) {
      view = viewButton.dataset.view;
      localStorage.setItem(VIEW_KEY, view);
      render();
      return;
    }
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    try {
      if (action === "unlock") {
        if (await askPin()) render();
      } else if (action === "lock") {
        storeToken(null);
        render();
      } else if (action === "result") {
        const match = data.matches.find((m) => m.id === Number(button.dataset.match));
        if (match) openResult(match);
      } else if (action === "start") {
        const result = await adminAction({ action: "start" });
        if (result) {
          data = result;
          notify("Tournament started");
        }
      } else if (action === "abort") {
        if (await confirmAction("The tournament will be aborted. Played matches and statistics are kept.", "Abort tournament")) {
          const result = await adminAction({ action: "abort" });
          if (result) {
            data = result;
            notify("Tournament aborted", "warning");
          }
        }
      } else if (action === "delete") {
        if (await confirmAction("The tournament and all its results will be deleted. Games that were played stay in the history.", "Delete tournament")) {
          const result = await adminAction({ action: "delete" });
          if (result) location.href = "index.html#tournament";
        }
      }
    } catch (error) {
      notify(error.message, "danger");
    }
  });

  // ---------- loading ----------
  async function load() {
    try {
      const result = await request();
      if (result.unchanged) return;
      data = result;
      render();
    } catch (error) {
      if (!data) {
        root.innerHTML = `<div class="t-empty"><i class="fas fa-circle-exclamation fa-2x mb-3 d-block"></i>${esc(error.status === 404 ? "This tournament does not exist (any more)." : error.message)}<div class="mt-3"><a class="btn btn-outline-primary" href="index.html">Back to the start page</a></div></div>`;
      }
    }
  }

  if (!id) {
    root.innerHTML = `<div class="t-empty">No tournament selected.<div class="mt-3"><a class="btn btn-outline-primary" href="index.html">Back</a></div></div>`;
    return;
  }
  load().then(() => {
    // every 3 seconds; the answer is tiny while nothing changes
    setInterval(() => {
      if (!document.hidden) load();
    }, 3000);
  });
})();
