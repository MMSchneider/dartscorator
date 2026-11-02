// Phone / tablet keypad (keypad.html): sends the key characters of the Dartkeypad to the game and shows the
// current player. Keys go to php/remote_keys.php, the game page (js/keyserverConnect.js) picks them up.
// The status comes from php/live_state.php, the same long-polled state that feeds the beamer display.
(function () {
  "use strict";

  const channel = window.DartScoratorChannel;
  const KEY_URL = "./php/remote_keys.php" + channel.param("?");
  const LIVE_URL = "./php/live_state.php";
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
  };

  // Dartkeypad characters: 1-9, 10 = 0, 11-20 = A-J (see js/keyserverConnect.js)
  const numberKey = (n) => (n < 10 ? String(n) : n === 10 ? "0" : String.fromCharCode(65 + n - 11));
  const EVENT_TEXT = {
    bust: ["Bust", "bad"],
    leg_win: ["Leg won - press OK to continue", "good"],
    set_win: ["Set won - press OK to continue", "good"],
    game_win: ["Game won - press OK for a new game", "good"],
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
  let seenEvents = null; // null until the first state arrived, so old events are not announced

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

  function setConnection(state, text) {
    els.conn.dataset.state = state;
    els.connText.textContent = text;
  }

  function showNotice(text, kind = "", duration = 6000) {
    clearTimeout(noticeTimer);
    els.notice.textContent = text;
    els.notice.className = `notice ${kind}`.trim();
    els.notice.hidden = false;
    if (duration) noticeTimer = setTimeout(() => (els.notice.hidden = true), duration);
  }

  // Sent one after the other so "Double" always arrives before the number that follows it
  function send(key) {
    sendChain = sendChain
      .then(async () => {
        const body = new FormData();
        body.append("action", "press");
        body.append("key", key);
        const response = await fetch(KEY_URL, { method: "POST", body });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      })
      .catch(() => {
        setConnection("offline", "Offline");
        showNotice("Key not sent - check the connection", "bad", 4000);
      });
  }

  function press(key) {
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

  // Status ------------------------------------------------------------------
  function renderState(state) {
    const players = state.players || [];
    const stale = state.server_time && state.updated_at && state.server_time - state.updated_at > STALE_SECONDS;
    const running = state.active !== false && players.length > 0 && !stale;

    if (!running) {
      setConnection("waiting", "Waiting for a game");
      els.round.textContent = "";
      els.player.textContent = "No game running";
      els.score.textContent = "";
      els.darts.forEach((dart) => (dart.textContent = ""));
      els.roundSum.innerHTML = "<b>0</b>round";
      els.finish.innerHTML = "";
      els.others.innerHTML = "";
      return;
    }

    setConnection("online", "Connected");
    const game = state.game || {};
    els.round.textContent = [
      game.sets > 1 || game.set > 1 ? `Set ${game.set}` : "",
      `Leg ${game.leg ?? 1}`,
      `Round ${game.round ?? 1}`,
    ]
      .filter(Boolean)
      .join(" · ");

    const current = players.find((p) => p.active) || players[0];
    els.player.textContent = current.name;
    els.score.textContent = current.score ?? "-";

    const thrown = current.throws.filter((t) => t.text !== "" && t.text !== null).length;
    els.darts.forEach((dart, index) => {
      const dartThrow = current.throws[index] || { text: "" };
      dart.textContent = dartThrow.text === "" || dartThrow.text === null ? "" : dartThrow.text;
      dart.classList.toggle("busted", !!dartThrow.busted);
      dart.classList.toggle("next", index === thrown && !state.finished);
    });
    els.roundSum.innerHTML = `<b>${current.round_sum || 0}</b>round`;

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

    // Trust the game for x2 / x3, except right after a key press whose effect is not published yet
    if (state.multiplier && Date.now() - lastPressAt > 1500) setMultiplier(state.multiplier);

    announce(state);
  }

  function announce(state) {
    const events = state.events || [];
    if (seenEvents === null) {
      seenEvents = new Set(events.map((e) => e.id));
    } else {
      events
        .filter((e) => !seenEvents.has(e.id))
        .forEach((event) => {
          seenEvents.add(event.id);
          const known = EVENT_TEXT[event.type];
          const text = known ? known[0] : event.type === "message" ? event.text : "";
          if (!text) return;
          const who = event.player && known ? `${event.player}: ` : "";
          showNotice(who + text, known ? known[1] : "");
        });
    }
    if (state.finished && state.winner) {
      showNotice(`${state.winner} wins the game - press OK for a new game`, "good", 0);
    }
  }

  const escapeHtml = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  async function pollState() {
    let since = null;
    for (;;) {
      try {
        const response = await fetch(
          since === null ? LIVE_URL + channel.param("?") : `${LIVE_URL}?since=${since}${channel.param("&")}`,
          { cache: "no-store" }
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const state = await response.json();
        since = state.version ?? 0;
        renderState(state);
      } catch (error) {
        setConnection("offline", "Offline");
        await new Promise((resolve) => setTimeout(resolve, 2000));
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

  pollState();
})();
