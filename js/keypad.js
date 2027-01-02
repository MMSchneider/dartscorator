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

// Phone / tablet keypad (keypad.html): sends the key characters of the Dartkeypad to the game and shows the
// current player. Keys go to php/remote_keys.php, the game page (js/keyserverConnect.js) picks them up.
// The status comes from php/live_state.php, the same long-polled state that feeds the beamer display.
(function () {
  "use strict";

  const t = (source, values = {}) => window.DartScoratorLanguage?.text(source, values) ??
    source.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);

  const channel = window.DartScoratorChannel;
  const KEY_URL = "./php/remote_keys.php" + channel.param("?");
  const PRESS_TIMEOUT_MS = 5000;
  const PRESS_RETRY_WINDOW_MS = 15000;
  const STALE_SECONDS = 120; // the game page refreshes the state every 30 s
  const app = document.getElementById("app");
  const els = {
    conn: document.getElementById("conn"),
    connText: document.getElementById("conn-text"),
    round: document.getElementById("round"),
    player: document.getElementById("player"),
    score: document.getElementById("score"),
    darts: [...document.querySelectorAll("#darts .dart")],
    roundSum: document.getElementById("round-sum"),
    finish: document.getElementById("finish"),
    others: document.getElementById("others"),
    notice: document.getElementById("notice"),
    context: document.getElementById("context"),
    contextText: document.getElementById("context-text"),
    ok: document.getElementById("ok-action"),
    miss: document.querySelector(".pad .miss"),
    okLabel: document.getElementById("ok-label"),
    okHint: document.getElementById("ok-hint"),
  };

  // Dartkeypad characters: 1-9, 10 = 0, 11-20 = A-J (see js/keyserverConnect.js)
  const numberKey = (n) => (n < 10 ? String(n) : n === 10 ? "0" : String.fromCharCode(65 + n - 11));
  const EVENT_TEXT = {
    bust: ["Bust", "bad"],
    leg_win: ["Leg won - press OK to continue", "good"],
    set_win: ["Set won - press OK to continue", "good"],
    game_win: ["Game won", "good"],
    score_180: ["180!", "good"],
    score_140: ["140!", "good"],
    classical: ["Klassiker!", "good"],
    big_fish: ["Big Fish!", "good"],
    champagne: ["Champagne!", "good"],
    shanghai: ["Shanghai!", "good"],
  };

  let multiplier = 1;
  let lastPressAt = 0;
  let sendChain = Promise.resolve();
  let noticeTimer = null;
  const readLiveEvents = window.DartScoratorLiveEvents.create();

  // Keys --------------------------------------------------------------------
  const numbers = document.getElementById("numbers");
  for (let n = 1; n <= 20; n++) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "k num";
    button.dataset.key = numberKey(n);
    button.textContent = n;
    numbers.appendChild(button);
  }

  function setMultiplier(value) {
    multiplier = value;
    app.dataset.mult = String(value);
  }

  // Connect Four: while a field is chosen only its numbers and Undo (= cancel) are keys; the others are dimmed and ignored
  let selectionKeys = [];
  let finishReview = null;
  const fieldKey = (key) => key >= "1" && key <= "9" ? Number(key) : key === "0" ? 10 : key >= "A" && key <= "J" ? key.charCodeAt(0) - 54 : 0;
  // Dart Royale: while the decision, the gamble or the darts out of the board is open only Bank (the 0 key), OK and Undo are keys
  let royaleLocked = false;
  let royaleBank = false;
  /** A pending result reserves the number keys. Only OK can retry after confirmation. */
  function pressable(key) {
    if (finishReview) {
      if (key === "R") return !els.ok.disabled;
      return !finishReview.saving && !finishReview.retry && (key === "Q" || selectionKeys.includes(fieldKey(key)));
    }
    if (key === "Z") return !document.getElementById("keypad-redo").disabled;
    if (royaleLocked) return key === "Q" || key === "R" || (key === "M" && royaleBank);
    if (!selectionKeys.length) return true;
    if (key === "Q" || (key === "M" && royaleBank) || (key === "R" && !els.ok.disabled)) return true;
    return selectionKeys.includes(fieldKey(key));
  }

  /** The 0 (Miss) key shows "Bank" while a decision is open; null restores the Miss key. */
  const missText = { main: els.miss.querySelector(".k-main").textContent, sub: els.miss.querySelector("small").textContent };
  function showBankKey(label) {
    els.miss.classList.toggle("is-bank", Boolean(label));
    els.miss.querySelector(".k-main").textContent = label ? label.main : missText.main;
    els.miss.querySelector("small").textContent = label ? label.sub : missText.sub;
  }

  function renderConnect(state, current) {
    const connect = state.connect;
    app.dataset.game = connect ? "connect" : "x01";
    const pending = connect?.mode === "FIELD_SELECTION" ? connect.pending : null;
    // a bull-off at the start of the game: the keys 1..n of the players that are still open are the only keys (and Undo)
    const bullOff = state.bull_off;
    const royale = state.royale;
    // Dart Royale: while a decision, the gamble, the darts out of the board or a minigame step without darts is open, only the keys
    // that the game accepts are pressable; the 0 (Miss) key becomes the Bank key (or the Pass key of a minigame) while it is a decision.
    const mini = royale && royale.mini && !state.finished ? royale.mini.view : null;
    const miniDart = Boolean(mini && mini.stage === "play" && mini.input.dart);
    const miniChoices = mini && mini.stage === "play" && !mini.input.dart ? mini.input.choices.map((c) => Number(c.key)) : [];
    const miniZero = mini && mini.stage === "play" && !mini.input.dart ? mini.input.buttons.find((b) => b.key === "M" && b.enabled !== false) : null;
    const redo = document.getElementById("keypad-redo");
    redo.hidden = !royale;
    redo.disabled = !state.controls?.redo;
    redo.textContent = t("Redo");
    royaleLocked = Boolean(royale && !state.finished && (royale.retrieve || royale.phase === "DECISION" || royale.phase === "GAMBLE_OFFER" || (mini && !miniDart && !miniChoices.length)));
    royaleBank = Boolean(royale && !state.finished && !royale.retrieve && (royale.canBank || royale.phase === "GAMBLE_OFFER" || miniZero));
    finishReview = state.finish_review;
    if (finishReview) {
      selectionKeys = finishReview.tournament ? [] : [1, 2];
    } else if (royale && royale.phase === "CHOOSE_OPPONENT" && royale.options) {
      selectionKeys = royale.options.map((index) => index + 1);
    } else if (miniChoices.length) {
      selectionKeys = miniChoices;
    } else if (bullOff) {
      selectionKeys = bullOff.players.map((_, i) => i + 1).filter((n) => !bullOff.picked.includes(n - 1));
    } else {
      selectionKeys = pending?.candidates.map((_, i) => Number.isInteger(pending.numbers?.[i]) ? pending.numbers[i] : i + 1) ?? [];
    }
    const selecting = selectionKeys.length > 0;
    app.dataset.mode = connect ? connect.mode : "";
    document.querySelectorAll(".pad .k[data-key], .actions .undo").forEach((button) => {
      const key = button.dataset.key;
      const allowed = (!state.finish_review && !connect && !bullOff && !royale) || pressable(key);
      button.classList.toggle("off", !allowed);
      button.classList.toggle("choice", button.classList.contains("num") && selectionKeys.includes(fieldKey(key)));
    });
    document.querySelector(".actions .undo").textContent = t(selecting && !state.finish_review && !bullOff && !royale ? "Cancel" : "Undo");
    const text = (x) => (x && x.key ? t(x.key, x.values) : String(x || ""));
    showBankKey(!royaleBank ? null
      : miniZero ? { main: text(miniZero.label), sub: "0" }
      : royale.phase === "GAMBLE_OFFER" ? { main: t("No thanks"), sub: "0" } : { main: t("Bank"), sub: `0 · ${royale.pot}` });
    if (royale) {
      app.dataset.game = "royale";
      if (mini) {
        // the minigame: its prompt and hint, the stake before it starts and the result after it
        const active = mini.slots[mini.active];
        const choices = mini.input.choices.map((choice) => `${choice.key} · ${text(choice.label)}`);
        els.finish.innerHTML = [mini.name, mini.stage === "intro" ? text(royale.mini.stake[0]) : text(mini.hint), text(active?.text), ...choices]
          .filter(Boolean).map((line) => `<span>${line.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]))}</span>`).join("");
        els.player.textContent = mini.names[mini.active] ?? current.name;
        els.score.textContent = royale.retrieve ? t("Take your darts") : mini.stage === "intro" ? t("Ready?") : mini.stage === "done" ? t("Minigame over") : text(mini.prompt);
        return;
      }
      const rewards = window.RoyaleBoard.rewardLines(royale);
      const protections = window.RoyaleBoard.protections(royale.players[royale.current]);
      els.finish.innerHTML = [
        t("Pot {pot}", { pot: royale.pot }),
        ...(rewards.length ? [t("Points added to pot"), ...rewards] : []),
        ...protections.map(({ label }) => label),
        ...(royale.mustContinue ? [t("Forced play")] : []),
      ].map((line) => `<span>${escapeHtml(line)}</span>`).join("");
      els.score.textContent = royale.retrieve ? t("Take your darts") : royale.phase === "THROW" || royale.phase === "DUEL" ? (royale.challenge ? window.RoyaleBoard.challengeLine(royale) : "") : t(window.RoyaleBoard.prompt(royale).main);
      return;
    }    if (bullOff) {
      els.finish.innerHTML = `<span>${t("Bull-off: closest to the bull first")}</span><span>${t("Press {keys}", { keys: selectionKeys.join(", ") })}</span>`;
      return;
    }
    if (!connect) return;
    els.score.textContent = t(connect.prompt || "");
    els.roundSum.innerHTML = `<b>${current.score ?? 0}</b>${t("fields")}`;
    els.finish.innerHTML = selecting
      ? `<span>${t("Press {keys}", { keys: selectionKeys.join(", ") })}</span>`
      : connect.mode === "LEG_COMPLETE"
      ? `<span>${t("Press OK")}</span>`
      : `<span>${t("Fields")} ${current.score ?? 0}</span>`;
  }

  function setConnection(state, text) {
    els.conn.dataset.state = state;
    els.connText.textContent = t(text);
  }

  // OK is not a generic "finish this turn" key. The scoring page publishes the exact action that R performs.
  function renderOkAction(state) {
    const control = state && state.controls && state.controls.ok;
    const action = control && control.enabled ? control : { action: "none", label: "OK", enabled: false };
    els.ok.disabled = !action.enabled;
    els.ok.dataset.action = action.action;
    els.okLabel.textContent = t(action.label);
    els.okHint.textContent = action.enabled ? "OK" : t("Not needed now");
    els.ok.setAttribute("aria-label", t(action.enabled ? action.label : "OK is not needed now"));
  }

  function showNotice(text, kind = "", duration = 6000) {
    clearTimeout(noticeTimer);
    els.notice.textContent = text;
    els.notice.className = `notice ${kind}`.trim();
    els.notice.hidden = false;
    if (duration) noticeTimer = setTimeout(() => (els.notice.hidden = true), duration);
  }

  /** Confirm the running relay deduplicates press IDs before replaying an uncertain request. */
  async function relayAllowsRetry() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    try {
      const response = await fetch(KEY_URL, { method: "HEAD", cache: "no-store", signal: controller.signal });
      return response.ok && response.headers.get("X-Dart-Scorator-Keypad-Idempotency") === "1";
    } catch (error) {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Bound one press attempt so a stalled reply cannot hold the input queue indefinitely. */
  async function postPress(options) {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), PRESS_TIMEOUT_MS);
    try {
      return await fetch(KEY_URL, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(deadline);
    }
  }

  /** Send in input order so the multiplier arrives before the number that uses it. */
  function send(key) {
    const token = pairing?.token;
    const queued = performance.now();
    sendChain = sendChain
      .then(async () => {
        // A key queued for a pairing stays with that pairing even if the request has to wait.
        if (token !== pairing?.token || (channel.board && !token)) return;
        // A reset cannot wait behind a stalled press or be automatically retried.
        if (key === "S" && performance.now() - queued > 1000) throw Error();
        const body = new FormData();
        body.append("action", "press");
        body.append("key", key);
        const random = globalThis.crypto?.getRandomValues(new Uint8Array(16));
        if (random) body.append("press_id", Array.from(random, value => value.toString(16).padStart(2, "0")).join(""));
        const options = { method: "POST", body, headers: token ? { "X-Keypad-Token": token } : {} };
        if (key === "S") options.headers["X-Recognition"] = "1";
        const started = performance.now();
        const response = await postPress(options).catch(async (error) => {
          // A lost response may follow a committed press. Reuse its ID and original pairing once.
          if (key === "S" || !random || !await relayAllowsRetry() || performance.now() - started >= PRESS_RETRY_WINDOW_MS || token !== pairing?.token) {
            throw error;
          }
          return postPress(options);
        });
        if (token !== pairing?.token) return;
        if (response.status === 403 && token) {
          pairingLost("This keypad is not paired with the board any more. Pair it again with the QR code of the board.");
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      })
      .catch(() => {
        if (token !== pairing?.token) return;
        setConnection("offline", "Offline");
        showNotice(t("Key not sent - check the connection"), "bad", 4000);
      });
  }

  function press(key) {
    if (!pressable(key)) return;
    if (navigator.vibrate) navigator.vibrate(12);
    lastPressAt = Date.now();
    if (key === "N" || key === "O") {
      const value = key === "N" ? 2 : 3;
      setMultiplier(multiplier === value ? 1 : value);
    } else {
      setMultiplier(1);
    }
    send(key);
  }

  if (channel.isMain && window.DartScoratorConfig?.recognition) {
    window.DartMultiplierHold(() => !pairing && pressable("N") && pressable("O"),
      button => press(button.dataset.key), () => {
        press("S");
        showNotice(t("Reset requested · Check scorer"), "", 3000);
      });
  }
  let lastPointerAt = 0;
  document.addEventListener(
    "pointerdown",
    (event) => {
      const button = event.target.closest("button[data-key]");
      if (!button) return;
      event.preventDefault();
      lastPointerAt = Date.now();
      button.classList.add("pressed");
      press(button.dataset.key);
    },
    { passive: false }
  );
  ["pointerup", "pointercancel", "pointerleave"].forEach((type) =>
    document.addEventListener(
      type,
      (event) => {
        const button = event.target.closest && event.target.closest("button[data-key]");
        if (button) button.classList.remove("pressed");
      },
      true
    )
  );
  // Keyboard (Enter / Space on a focused key): a click without a preceding pointer press
  document.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-key]");
    if (button && Date.now() - lastPointerAt > 700) press(button.dataset.key);
  });

  // Tournament ---------------------------------------------------------------
  // keypad.html?t=1&board=2&via=qr   paired with board 2 of tournament 1 (the QR code of the board page)
  // keypad.html?t=1&via=chooser      choose the board here
  // A paired keypad gets a token from the server; keys without it are refused on the boards of a tournament, and the token is
  // only valid for this board. The pairing is remembered, so the plain keypad address opens the same board again.
  const PAIR_KEY = "dartscorator.keypad.pairing";
  const API = "./php/tournament.php";
  const PING_MS = 15000;
  const device = window.DartScoratorDevice;
  const params = new URLSearchParams(location.search);
  const tournamentId = Number(params.get("t")) || null;
  const via = params.get("via") === "chooser" ? "chooser" : "qr";
  const gate = {
    root: document.getElementById("gate"),
    icon: document.getElementById("gate-icon"),
    title: document.getElementById("gate-title"),
    text: document.getElementById("gate-text"),
    actions: document.getElementById("gate-actions"),
  };
  let pairing = null;
  let pingTimer = null;

  const storedPairing = () => {
    try {
      return JSON.parse(localStorage.getItem(PAIR_KEY));
    } catch (error) {
      return null;
    }
  };
  const boardUrl = (t, board) => `keypad.html?t=${t}&board=${board}&via=${via}`;

  async function api(body, query = "") {
    const response = await fetch(body ? API : `${API}?${query}`, {
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      cache: "no-store",
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(json.error || `Server error ${response.status}`);
      error.status = response.status;
      error.data = json;
      throw error;
    }
    return json;
  }

  function showGate({ kind = "board", title, text, actions = [], boards = false }) {
    gate.icon.dataset.kind = kind;
    gate.title.textContent = title;
    gate.text.textContent = text || "";
    gate.actions.className = "gate-actions" + (boards ? " boards" : "");
    gate.actions.replaceChildren(
      ...actions.map((action) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "gate-btn" + (action.primary ? " primary" : "") + (action.pick ? " board-pick" : "");
        button.textContent = action.label;
        if (action.hint) {
          const small = document.createElement("small");
          small.textContent = action.hint;
          button.appendChild(small);
        }
        button.addEventListener("click", action.onClick);
        return button;
      })
    );
    gate.root.hidden = false;
  }
  const hideGate = () => (gate.root.hidden = true);

  const forgetPairing = () => localStorage.removeItem(PAIR_KEY);

  // The server still knows this keypad (it may have been removed by the admin, or the tournament is over). Only an answer of the
  // server ends the pairing: a lost connection or a busy server must not turn the keypad into a normal one, it stays with its
  // board and keeps trying.
  async function pairingValid(p) {
    try {
      await api({ action: "board_ping", id: p.t, board: p.board, role: "keypad", client_id: device.id });
      return true;
    } catch (error) {
      if ([403, 404, 409].includes(error.status)) {
        forgetPairing();
        return false;
      }
      return true;
    }
  }

  // The tournament is finished or aborted: the keypad is free again and works as a normal keypad
  function tournamentOver() {
    clearInterval(pingTimer);
    forgetPairing();
    pairing = null;
    showContext();
    showGate({
      kind: "error",
      title: "Tournament is over",
      text: "This keypad is not tied to a board any more.",
      actions: [{ label: "Normal keypad", primary: true, onClick: () => (location.href = "keypad.html?alone=1") }],
    });
  }

  function pairingLost(text) {
    clearInterval(pingTimer);
    forgetPairing();
    pairing = null;
    showContext();
    showGate({
      kind: "error",
      title: "Keypad not paired",
      text,
      actions: [
        { label: "Pair again", primary: true, onClick: () => location.reload() },
        { label: "Use as normal keypad", onClick: () => (location.href = "keypad.html?alone=1") },
      ],
    });
  }

  async function chooseBoard() {
    showGate({ title: "Opening the tournament", text: "Please wait..." });
    try {
      const [data, boards] = await Promise.all([api(null, `action=get&id=${tournamentId}`), api(null, `action=boards&id=${tournamentId}`)]);
      if (["finished", "aborted"].includes(data.tournament.status)) {
        showGate({ kind: "error", title: "Tournament is over", text: data.tournament.name, actions: [{ label: "Normal keypad", primary: true, onClick: () => (location.href = "keypad.html?alone=1") }] });
        return;
      }
      showGate({
        title: "Which board?",
        text: `${data.tournament.name}: this keypad will only work for the board you choose.`,
        boards: true,
        actions: boards.boards.map((b) => ({
          label: String(b.board),
          pick: true,
          hint: b.keypads.length ? `${b.keypads.length} keypad${b.keypads.length > 1 ? "s" : ""}` : "Board " + b.board,
          onClick: () => (location.href = boardUrl(tournamentId, b.board)),
        })),
      });
    } catch (error) {
      showGate({ kind: "error", title: "Tournament not available", text: error.message, actions: [{ label: "Try again", primary: true, onClick: () => location.reload() }] });
    }
  }

  async function pairWithBoard() {
    const board = channel.board;
    const stored = storedPairing();
    if (stored && stored.t === tournamentId && stored.board === board && (await pairingValid(stored))) {
      return startPaired(stored);
    }
    try {
      const joined = await api({ action: "board_join", id: tournamentId, board, role: "keypad", via, client_id: device.id, label: device.label() });
      const p = { t: tournamentId, board, token: joined.token };
      localStorage.setItem(PAIR_KEY, JSON.stringify(p));
      startPaired(p);
    } catch (error) {
      if (error.status === 409) return tournamentOver();
      const elsewhere = error.data && error.data.board;
      const actions = [];
      if (error.status === 403 && elsewhere) actions.push({ label: `Go to board ${elsewhere}`, primary: true, onClick: () => (location.href = boardUrl(tournamentId, elsewhere)) });
      else if (error.status === 403) actions.push({ label: "Choose the board here", primary: true, onClick: () => (location.href = `keypad.html?t=${tournamentId}&via=chooser`) });
      actions.push({ label: "Try again", onClick: () => location.reload() });
      showGate({ kind: "error", title: "Keypad could not be paired", text: error.message, actions });
    }
  }

  function startPaired(p) {
    pairing = p;
    hideGate();
    showContext();
    pingTimer = setInterval(async () => {
      try {
        await api({ action: "board_ping", id: p.t, board: p.board, role: "keypad", client_id: device.id });
      } catch (error) {
        if (error.status === 403) pairingLost("This keypad was removed from the board. Pair it again with the QR code of the board.");
        else if (error.status === 404) pairingLost("The tournament does not exist any more.");
        else if (error.status === 409) tournamentOver();
      }
    }, PING_MS);
    pollState();
  }

  // Game / board selection --------------------------------------------------
  // The button in the header opens a sheet with every place this keypad can send its keys to: the single game and the boards of
  // the running tournaments. A keypad that is paired with a board leaves it first (the server allows one board per keypad).
  const sheet = {
    root: document.getElementById("switcher"),
    body: document.getElementById("sw-body"),
    close: document.getElementById("sw-close"),
  };
  const FORMAT_NAME = { single_elim: "Single elimination", double_elim: "Double elimination", round_robin: "Round robin", groups_ko: "Groups + knock-out", swiss: "Swiss system" };
  const ICON = {
    game: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
    check: "M5 12.5l4.5 4.5L19 7.5",
    chevron: "M9 6l6 6-6 6",
    lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z",
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}" /></svg>`;
  let sheetRun = 0;
  let sheetActions = [];

  function showContext() {
    els.contextText.textContent = pairing ? t("Board {board}", { board: pairing.board }) : channel.isMain ? t("Single game") : channel.channel;
    els.context.dataset.kind = pairing ? "board" : "game";
  }

  async function getLiveState() {
    const response = await window.DartScoratorApi.request("live-state", { cache: "no-store" });
    if (!response.ok) throw new Error(`Server error ${response.status}`);
    return response.json();
  }

  async function loadOptions() {
    const [main, list] = await Promise.all([getLiveState().catch(() => null), api(null, "action=list").catch(() => ({ tournaments: [] }))]);
    const running = (list.tournaments || []).filter((t) => t.status === "running");
    const tournaments = await Promise.all(
      running.map(async (t) => {
        const [data, boards] = await Promise.all([api(null, `action=get&id=${t.id}`), api(null, `action=boards&id=${t.id}`)]);
        return { t, data, boards: boards.boards || [] };
      })
    );
    return { main, tournaments };
  }

  function describeMain(state) {
    const players = state && state.active !== false ? state.players || [] : [];
    const stale = state && state.server_time && state.updated_at && state.server_time - state.updated_at > STALE_SECONDS;
    if (!players.length || stale) return "No game running";
    const game = state.game || {};
    return [players.map((p) => p.name).join(" · "), game.type].filter(Boolean).join(" · ");
  }

  function describeBoard(data, board) {
    const name = (id) => (data.players.find((p) => p.id === id) || {}).name || "?";
    const match = data.matches.find((m) => m.status === "running" && m.board === board);
    return match ? `${name(match.p1_id)} vs ${name(match.p2_id)}${match.round_name ? ` · ${match.round_name}` : ""}` : "Free - waiting for the next match";
  }

  function optionHtml(action) {
    const index = sheetActions.push(action) - 1;
    const state = action.current ? "current" : action.disabled ? "disabled" : "";
    const end = action.current ? `<span class="sw-badge">${icon("check")}This keypad</span>` : action.disabled ? `<span class="sw-lock">${icon("lock")}</span>` : `<span class="sw-go">${icon("chevron")}</span>`;
    return `<button type="button" class="sw-option ${state}" data-i="${index}" ${action.disabled ? "disabled" : ""}>
      <span class="sw-mark" data-kind="${action.kind}">${action.kind === "board" ? escapeHtml(action.board) : icon("game")}</span>
      <span class="sw-text"><b>${escapeHtml(action.title)}</b><small>${escapeHtml(action.sub)}</small></span>${end}</button>`;
  }

  function renderOptions({ main, tournaments }) {
    sheetActions = [];
    const onMain = !pairing && channel.isMain;
    const parts = [
      `<h3 class="sw-group">Single game</h3>`,
      optionHtml({ kind: "game", title: "Single game", sub: describeMain(main), current: onMain, url: "keypad.html?alone=1" }),
    ];
    tournaments.forEach(({ t, data, boards }) => {
      const mode = data.tournament.keypad_pairing;
      parts.push(`<h3 class="sw-group">${escapeHtml(t.name)}<span>${escapeHtml(FORMAT_NAME[t.format] || t.format)}</span></h3>`);
      for (let board = 1; board <= t.boards; board++) {
        const info = boards.find((b) => b.board === board) || { keypads: [] };
        const current = Boolean(pairing) && pairing.t === t.id && pairing.board === board;
        const keypads = info.keypads.length ? ` · ${info.keypads.length} keypad${info.keypads.length > 1 ? "s" : ""}` : "";
        const qrOnly = mode === "qr" && !current;
        parts.push(
          optionHtml({
            kind: "board",
            board: String(board),
            title: `Board ${board}`,
            sub: qrOnly ? "Pair with the QR code of this board" : describeBoard(data, board) + keypads,
            current,
            disabled: qrOnly,
            url: `keypad.html?t=${t.id}&board=${board}&via=chooser`,
            tournament: t.id,
          })
        );
      }
    });
    if (!tournaments.length) parts.push('<p class="sw-hint">No tournament is running. When one starts, its boards are listed here.</p>');
    sheet.body.innerHTML = parts.join("");
  }

  async function openSwitcher() {
    sheet.root.hidden = false;
    document.body.classList.add("sheet-open");
    sheet.body.innerHTML = `<div class="sw-loading"><i class="spin"></i>${t("Looking for games...")}</div>`;
    sheet.close.focus();
    const run = ++sheetRun;
    try {
      const options = await loadOptions();
      if (run === sheetRun) renderOptions(options);
    } catch (error) {
      if (run !== sheetRun) return;
      sheet.body.innerHTML = `<p class="sw-hint">${escapeHtml(t(error.message))}</p><button type="button" class="sw-retry" id="sw-retry">${t("Try again")}</button>`;
    }
  }

  function closeSwitcher() {
    sheetRun++;
    sheet.root.hidden = true;
    document.body.classList.remove("sheet-open");
    els.context.focus();
  }

  async function choose(action) {
    if (action.current) return closeSwitcher();
    sheet.body.classList.add("busy");
    try {
      if (pairing) await api({ action: "board_leave", id: pairing.t, client_id: device.id, role: "keypad" });
    } catch (error) {
      sheet.body.classList.remove("busy");
      showNotice(t("Could not leave the board - check the connection"), "bad", 4000);
      closeSwitcher();
      return;
    }
    forgetPairing();
    location.href = action.url;
  }

  els.context.addEventListener("click", openSwitcher);
  sheet.close.addEventListener("click", closeSwitcher);
  sheet.root.addEventListener("click", (event) => {
    if (event.target === sheet.root) return closeSwitcher();
    if (event.target.closest("#sw-retry")) return openSwitcher();
    const option = event.target.closest(".sw-option");
    if (option && !option.disabled) choose(sheetActions[Number(option.dataset.i)]);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !sheet.root.hidden) closeSwitcher();
  });

  async function start() {
    showContext();
    const stored = storedPairing();
    if (!tournamentId) {
      // the plain address on a keypad that belongs to a board of a tournament opens that board
      if (stored && params.get("alone") !== "1" && (await pairingValid(stored))) {
        location.replace(boardUrl(stored.t, stored.board));
        return;
      }
      if (params.get("alone") === "1") forgetPairing();
      pollState();
      return;
    }
    if (!channel.board) {
      if (stored && stored.t === tournamentId && (await pairingValid(stored))) {
        location.replace(boardUrl(stored.t, stored.board));
        return;
      }
      chooseBoard();
      return;
    }
    pairWithBoard();
  }
  // Status ------------------------------------------------------------------
  function renderState(state) {
    const players = state.players || [];
    const stale = state.server_time && state.updated_at && state.server_time - state.updated_at > STALE_SECONDS;
    const running = state.active !== false && players.length > 0 && !stale;
    if (els.notice.dataset.review && (!running || !state.finish_review)) {
      els.notice.hidden = true;
      delete els.notice.dataset.review;
    }
    renderOkAction(running ? state : null);

    if (!running) {
      setConnection("waiting", "Waiting for a game");
      els.round.textContent = "";
      els.player.textContent = t("No game running");
      els.score.textContent = "";
      els.darts.forEach((dart) => (dart.textContent = ""));
      els.roundSum.innerHTML = `<b>0</b>${t("round")}`;
      els.finish.innerHTML = "";
      els.others.innerHTML = "";
      renderConnect({}, {});
      return;
    }

    setConnection("online", "Connected");
    const game = state.game || {};
    els.round.textContent = [
      game.sets > 1 || game.set > 1 ? `${t("Set")} ${game.set}` : "",
      `${t("Leg")} ${game.leg ?? 1}`,
      `${t("Round")} ${game.round ?? 1}`,
    ]
      .filter(Boolean)
      .join(" · ");

    const current = players.find((p) => p.active) || players[0];
    els.player.textContent = current.name;
    els.score.textContent = state.around ? `${current.score}/${state.around.numbers.length}` : current.score ?? "-";

    const thrown = current.throws.filter((t) => t.text !== "" && t.text !== null).length;
    els.darts.forEach((dart, index) => {
      const dartThrow = current.throws[index] || { text: "" };
      dart.textContent = dartThrow.text === "" || dartThrow.text === null ? "" : dartThrow.text;
      dart.classList.toggle("busted", !!dartThrow.busted);
      dart.classList.toggle("next", index === thrown && !state.finished && state.around?.winner == null);
    });
    // Cricket: the score is the points, the round shows the marks of the visit and the numbers that are still open
    const roundLabel = state.around ? "targets" : state.cricket ? "marks" : "round";
    els.roundSum.innerHTML = `<b>${current.round_sum || 0}</b>${t(roundLabel)}`;

    els.finish.innerHTML = current.finish
      ? current.finish
          .split(",")
          .map((part) => `<span>${escapeHtml(part.trim())}</span>`)
          .join("")
      : "";

    els.others.innerHTML = players
      .map(
        (p) =>
          `<span class="chip${p === current ? " active" : ""}">${escapeHtml(p.name)} <b>${p.score ?? "-"}</b></span>`
      )
      .join("");

    renderConnect(state, current);

    // Trust the game for x2 / x3, except right after a key press whose effect is not published yet
    if (state.multiplier && Date.now() - lastPressAt > 1500) setMultiplier(state.multiplier);

    announce(state);
  }

  /** Display new scorer messages once and keep the game-over notice visible until leaving the game. */
  function announce(state) {
    const { events } = readLiveEvents(state);
    events.forEach(event => {
      const known = EVENT_TEXT[event.type];
      const text = known ? t(known[0]) : event.type === "message"
        ? t(event.message_key || event.text || "", event.message_values)
        : "";
      if (!text) return;
      const who = event.player && known ? `${event.player}: ` : "";
      showNotice(who + text, known ? known[1] : "");
    });
    const review = state.finish_review;
    if (review) {
      const hint = review.saving ? "Saving the game..." : review.retry ? "Save unconfirmed. Press OK to retry. Undo is no longer available."
        : review.tournament || review.choice ? "OK saves this match. You cannot undo afterwards."
        : "1 New game · 2 Main menu · Undo";
      els.notice.dataset.review = "1";
      showNotice(t(hint), "good", 0);
    } else if (state.finished && state.winner) {
      showNotice(t("{player} wins the game - press OK for a new game", { player: state.winner }), "good", 0);
    }
  }

  const escapeHtml = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  /** Follow the game's live score and retain its version across interrupted reads. */
  async function pollState() {
    let since = null;
    for (;;) {
      try {
        const state = await window.DartScoratorApi.requestJson(
          since === null ? "live-state" + channel.param("?") : `live-state?since=${since}${channel.param("&")}`,
          20000
        );
        since = state.version ?? 0;
        renderState(state);
      } catch (error) {
        setConnection("offline", "Offline");
        await window.DartScoratorApi.waitForReconnect(2000);
      }
    }
  }

  // Keep the screen on while the keypad is in use (where the browser allows it)
  let wakeLock = null;
  async function keepAwake() {
    try {
      if ("wakeLock" in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => (wakeLock = null));
      }
    } catch (error) {
      wakeLock = null;
    }
  }
  document.addEventListener("pointerdown", keepAwake, { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && wakeLock === null && lastPressAt) keepAwake();
  });

  start();
})();
