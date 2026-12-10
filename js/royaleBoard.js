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

// The playing field of Dart Royale: the players with their banked points, the pot, the current card, the target, the next rewards and
// the recent events. One renderer for the scoring page (js/royaleView.js adds the keypad and the buttons) and the beamer display
// (js/displayRoyale.js): both draw the live state (state.royale, see js/royaleGame.js decorateLiveState).
// The texts are English and are translated with DartScoratorLanguage when they are drawn.
(function () {
  "use strict";

  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const t = (source, values) => window.DartScoratorLanguage?.text(source, values) ?? String(source).replace(/\{(\w+)\}/g, (match, key) => (values && values[key] !== undefined ? values[key] : match));

  // Card colours, corner suits and local symbols from MinigameView.html.icon.
  const LOOK = {
    number: { tone: "green", suit: "♠", icon: "target" },
    bull: { tone: "green", suit: "♠", icon: "target" },
    wildcard: { tone: "green", suit: "♠", icon: "star" },
    doubleChallenge: { tone: "slate", suit: "♣", icon: "target" },
    tripleChallenge: { tone: "slate", suit: "♣", icon: "target" },
    doubleHit: { tone: "slate", suit: "♣", icon: "dart" },
    tripleHit: { tone: "slate", suit: "♣", icon: "dart" },
    highRisk: { tone: "red", suit: "♠", icon: "bolt" },
    bonus: { tone: "gold", suit: "♦", icon: "coin" },
    jackpot: { tone: "gold", suit: "★", icon: "star" },
    x2: { tone: "purple", suit: "✦", icon: "bolt" },
    x3: { tone: "purple", suit: "✦", icon: "bolt" },
    shield: { tone: "teal", suit: "✚", icon: "shield" },
    secondChance: { tone: "teal", suit: "✚", icon: "retry" },
    insurance: { tone: "teal", suit: "✚", icon: "coin" },
    lock: { tone: "teal", suit: "✚", icon: "lock" },
    freeze: { tone: "blue", suit: "❄", icon: "snowflake" },
    prison: { tone: "red", suit: "♠", icon: "bars" },
    tax: { tone: "red", suit: "♠", icon: "receipt" },
    halfIt: { tone: "red", suit: "♠", icon: "receipt" },
    thief: { tone: "red", suit: "♠", icon: "mask" },
    forcedPlay: { tone: "red", suit: "♠", icon: "arrow" },
    steal5: { tone: "orange", suit: "♦", icon: "mask" },
    steal10: { tone: "orange", suit: "♦", icon: "mask" },
    robinHood: { tone: "orange", suit: "♦", icon: "dart" },
    duel: { tone: "orange", suit: "♦", icon: "swords" },
    revenge: { tone: "orange", suit: "♦", icon: "swords" },
    gift: { tone: "orange", suit: "♦", icon: "gift" },
    gamble: { tone: "pink", suit: "♥", icon: "dice" },
    miniDuel: { tone: "violet", suit: "⚔", icon: "swords" },
    miniEvent: { tone: "violet", suit: "★", icon: "group" },
  };

  const SEGMENT = (seg) => `${seg.m === "D" ? "D" : seg.m === "T" ? "T" : ""}${seg.n}`;

  /** The card for the screen: {tone, suit, icon, title, big, text}. The texts are English (translated by the caller). */
  function describeCard(card, challenge) {
    if (!card) return null;
    const look = LOOK[card.type] || { tone: "slate", suit: "♣" };
    const out = { type: card.type, tone: look.tone, suit: look.suit, icon: look.icon || "question", title: "", big: "", text: "" };
    const target = challenge && challenge.target;
    switch (card.type) {
      case "number": return { ...out, title: "Target", big: String(card.value), text: t("Hit number {n}", { n: card.value }) };
      case "bull": return { ...out, title: "Bull", big: "BULL", text: "Outer bull x1, inner bull x2" };
      case "wildcard": return { ...out, title: "Wildcard", big: "ANY", text: "Hit any scoring segment" };
      case "doubleChallenge": return { ...out, title: "Double", big: "D", text: "Hit any double" };
      case "tripleChallenge": return { ...out, title: "Triple", big: "T", text: "Hit any triple" };
      case "doubleHit": return { ...out, title: "Double Hit", big: "2×", text: target ? t("Hit {n} with two darts", { n: target }) : t("Hit a number twice") };
      case "tripleHit": return { ...out, title: "Triple Hit", big: "3×", text: target ? t("Hit {n} with three darts", { n: target }) : t("Hit a number three times") };
      case "highRisk": return { ...out, title: "High Risk", big: challenge && challenge.seg ? SEGMENT(challenge.seg) : "!", text: "Hit this segment" };
      case "bonus": return { ...out, title: "Bonus", big: `+${card.value}`, text: t("Add {n} points", { n: card.value }) };
      case "x2": return { ...out, title: "Multiplier", big: "×2", text: "Double your pot" };
      case "x3": return { ...out, title: "Multiplier", big: "×3", text: "Triple your pot" };
      case "jackpot": return { ...out, title: "Jackpot", big: "+15", text: "Win a special bonus" };
      case "shield": return { ...out, title: "Shield", text: "Automatically saves your pot if you fail a challenge this turn" };
      case "secondChance": return { ...out, title: "Second Chance", text: "Automatically gives one extra dart when you run out of attempts this turn" };
      case "insurance": return card.points === undefined
        ? { ...out, title: "Insurance", text: "Half of the pot is banked" }
        : { ...out, title: "Insurance", big: String(card.points), text: t("Bank up to {points} pot points", card) };
      case "lock": return { ...out, title: "Lock", text: "Automatically blocks the next steal from your banked points" };
      case "freeze": return { ...out, title: "Freeze", text: "Secure your pot" };
      case "prison": return { ...out, title: "Prison", text: "Lose your pot" };
      case "tax":
      case "halfIt": {
        const heavy = card.type === "halfIt";
        // A saved in-play card may have already settled under the old percentage rule.
        if (card.points === undefined) return heavy
          ? { ...out, title: "Half It", big: "−½", text: "Half of the pot is lost" }
          : { ...out, title: "Tax", big: "−25%", text: "A quarter of the pot is lost" };
        return { ...out, title: heavy ? "Heavy Tax" : "Tax", big: `−${card.points}`, text: t("Lose up to {points} pot points", card) };
      }
      case "thief": return { ...out, title: "Thief", big: "−5", text: "Up to 5 pot points are lost" };
      case "forcedPlay": return { ...out, title: "Forced Play", text: "Play on: no banking yet" };
      case "steal5": return { ...out, title: "Steal", big: "−5", text: "Attack an opponent" };
      case "steal10": return { ...out, title: "Steal", big: "−10", text: "Attack an opponent" };
      case "robinHood": return { ...out, title: "Robin Hood", text: "Take from the leader" };
      case "duel": return { ...out, title: "Target Duel", text: "Challenge an opponent" };
      case "miniDuel": return { ...out, title: "Duel", big: "VS", text: "Challenge an opponent to a minigame" };
      case "miniEvent": return { ...out, title: "Event", big: "?", text: "Everybody plays a minigame" };
      case "revenge": return { ...out, title: "Revenge", text: "Challenge a thief" };
      case "gift": return { ...out, title: "Gift", text: "Give up to 10 pot points to the lowest-scoring opponent" };
      case "gamble": return { ...out, title: "Gamble", big: "×2?", text: "Double the pot or lose it" };
      default: return { ...out, title: card.type, big: "?", text: "" };
    }
  }

  /** The English name of a minigame by its key ("tugOfWar" -> "Tug of War"); translated by the caller. */
  function gameName(key) {
    const def = window.Minigames && window.Minigames.get(key);
    return def ? def.name : key;
  }

  /** What the player has to do with the darts now: {main, sub}. */
  function prompt(r) {
    const name = (i) => (r.players[i] ? r.players[i].name : "");
    if (r.over) return { main: "GAME OVER", sub: r.winners.map(name).join(" & ") };
    if (r.retrieve) return { main: "TAKE YOUR DARTS", sub: "Press OK when the darts are out of the board" };
    switch (r.phase) {
      case "THROW": return { main: "ENTER DART", sub: challengeLine(r) };
      case "DUEL": return { main: "DUEL", sub: t("{name} · hit {target}", { name: name(r.thrower), target: r.duel ? r.duel.target : "" }) };
      case "DECISION":
        if (r.mustContinue) return { main: "CONTINUE", sub: "You have to play on" };
        if (r.pot === 0) return { main: "CONTINUE", sub: "No points to bank" };
        return { main: "BANK OR CONTINUE?", sub: name(r.current) };
      case "CHOOSE_OPPONENT": return { main: "CHOOSE AN OPPONENT", sub: r.pendingGame ? (r.pendingGameName || gameName(r.pendingGame)) : "Press the number of the player" };
      case "MINIGAME": return { main: "MINIGAME", sub: r.mini ? r.mini.view.name : "" };
      case "GAMBLE_OFFER": return { main: "GAMBLE?", sub: "Hit the number: double the pot, or lose it" };
      default: return { main: "", sub: "" };
    }
  }

  /** "Hit 20 · 1 dart" for the current challenge (translated). */
  function challengeLine(r) {
    const ch = r.challenge;
    if (!ch) return "";
    const darts = ch.need > 1 ? t("{done}/{need} hits", { done: ch.done, need: ch.need }) : ch.attemptsLeft > 1 ? t("{n} darts", { n: ch.attemptsLeft }) : t("1 dart");
    const line = (key, values) => t(key, { ...values, darts });
    switch (ch.kind) {
      case "number": case "gamble": case "multi": return line("Hit {target} · {darts}", { target: ch.target });
      case "bull": return line("Hit the bull · {darts}", {});
      case "wildcard": return line("Hit any segment · {darts}", {});
      case "anyDouble": return line("Hit any double · {darts}", {});
      case "anyTriple": return line("Hit any triple · {darts}", {});
      case "exact": return line("Hit {target} · {darts}", { target: SEGMENT(ch.seg) });
      default: return "";
    }
  }

  /** Label each reward with the segment to aim at and the points it adds to the pot. */
  function rewardLines(r) {
    const target = r.challenge?.seg?.n ?? r.challenge?.target;
    const labels = {
      single: target ? "Single {target}" : "Single",
      double: target ? "Double {target}" : "Double",
      triple: target ? "Triple {target}" : "Triple",
      outerBull: "Outer bull",
      innerBull: "Inner bull",
      hit: "Hit the target",
      complete: "Complete the card",
    };
    return (r.challengeRewards || []).map(({ segment, points }) =>
      t("{hit} +{points}", { hit: t(labels[segment], { target }), points }));
  }

  /** The text of one event of the game: {key, values} (English key with {placeholders}, see js/locales/de.js). */
  function eventText(ev, players) {
    const n = (i) => (players[i] ? players[i].name : "?");
    const who = n(ev.player);
    switch (ev.type) {
      case "round": return { key: "Round {number}", values: { number: ev.number } };
      case "turn": return { key: "{name} is on turn", values: { name: who } };
      case "hit": return { key: "{name} hit! +{reward}", values: { name: who, reward: ev.reward } };
      case "partial": return { key: "{name}: {done} of {need} hits", values: { name: who, done: ev.done, need: ev.need } };
      case "miss": return { key: "{name} missed", values: { name: who } };
      case "failed": return { key: "{name} missed the challenge", values: { name: who } };
      case "bank": return ev.cause === "insurance"
        ? { key: "{name}: insurance banks {amount}", values: { name: who, amount: ev.amount } }
        : { key: "{name} banks {amount}", values: { name: who, amount: ev.amount } };
      case "bust": return ev.amount > 0
        ? { key: "{name} busts and loses {amount}", values: { name: who, amount: ev.amount } }
        : { key: "{name} busts", values: { name: who } };
      case "loss": return ev.cause === "tax" || ev.cause === "halfIt" || ev.cause === "thief"
        ? { key: "{name} loses {amount} of the pot", values: { name: who, amount: ev.amount } } : null;
      case "freeze": return { key: "{name} freezes: {amount} banked", values: { name: who, amount: ev.amount } };
      case "prison": return { key: "{name} goes to prison", values: { name: who } };
      case "bonus": return { key: "{name}: bonus +{amount}", values: { name: who, amount: ev.amount } };
      case "multiplier": return { key: "{name}: pot ×{factor} ({to})", values: { name: who, factor: ev.factor, to: ev.to } };
      case "jackpot": return { key: "{name} wins the jackpot +{amount}", values: { name: who, amount: ev.amount } };
      case "shield": return { key: ev.already ? "{name} already has a shield" : "{name} gets a shield", values: { name: who } };
      case "shieldUsed": return { key: "{name}: the shield saves the pot", values: { name: who } };
      case "secondChanceCard": return { key: ev.already ? "{name} already has a second chance" : "{name} gets a second chance", values: { name: who } };
      case "secondChance": return { key: "{name} uses Second Chance and gets one more dart", values: { name: who } };
      case "insurance": return ev.amount === 0 ? { key: "No points to bank", values: {} } : null;
      case "forcedPlay": return { key: "{name} has to play on", values: { name: who } };
      case "forcedPlayCleared": return { key: "{name} cleared Forced Play", values: { name: who } };
      case "lock": return { key: ev.already ? "{name} is already locked" : "{name}'s points are locked", values: { name: who } };
      case "lockHeld": return { key: "The lock protects {victim}", values: { victim: n(ev.victim) } };
      case "steal": return { key: "{name} steals {amount} from {victim}", values: { name: who, amount: ev.amount, victim: n(ev.victim) } };
      case "noTarget": return { key: ev.kind === "gift" ? "{name}: nobody to give points to" : "{name}: nobody to attack", values: { name: who } };
      case "gift": return { key: "{name} gives {amount} to {to}", values: { name: who, amount: ev.amount, to: n(ev.to) } };
      case "duel": return { key: "{name} challenges {opponent}: hit {target}", values: { name: who, opponent: n(ev.opponent), target: ev.target } };
      case "duelResult": return ev.won
        ? { key: "{name} wins the duel", values: { name: who } } : { key: "{name} does not win the duel", values: { name: who } };
      case "gambleWon": return { key: "{name} doubles the pot: {to}", values: { name: who, to: ev.to } };
      case "reshuffle": return { key: "The deck is shuffled", values: {} };
      case "suddenDeath": return { key: "Sudden death: {players}", values: { players: ev.players.map(n).join(", ") } };
      case "eliminated": return { key: "{name} is out", values: { name: who } };
      case "retrieve": return { key: "Take your darts out of the board", values: {} };
      case "miniDraw": return { key: ev.kind === "event" ? "{name} drew an event: {game}" : "{name} drew a duel: {game}", values: { name: who, game: t(ev.name || gameName(ev.game)) } };
      case "miniSkipped": return { key: { noTarget: "Minigame skipped: nobody to play with", cooldown: "Minigame skipped: too soon after the last one", limit: "Minigame skipped: enough in this round", noGame: "Minigame skipped: no game available" }[ev.reason] || "Minigame skipped", values: {} };
      case "miniResult": return ev.draw || !ev.winners.length ? { key: "The minigame is a draw", values: {} }
        : { key: ev.winners.length === 1 ? "{names} wins the minigame" : "{names} win the minigame", values: { names: ev.winners.map(n).join(" & ") } };
      case "gameOver": return ev.winners.length === 1
        ? { key: "{name} wins!", values: { name: n(ev.winners[0]) } }
        : { key: "{names} win!", values: { names: ev.winners.map(n).join(" & ") } };
      default: return null;
    }
  }

  const FX = {
    bank: "fa-coins", bust: "fa-bomb", multiplier: "fa-xmark", jackpot: "fa-star", freeze: "fa-snowflake", prison: "fa-gavel",
    steal: "fa-hand-holding-dollar", shield: "fa-shield-halved", duel: "fa-hand-fist",
    secondChance: "fa-rotate-left", shieldUsed: "fa-shield-halved", lockHeld: "fa-lock", forcedPlayCleared: "fa-circle-check",
  };

  /** Active protections, with descriptions that distinguish turn-only cards from saved protections. */
  function protections(player = {}) {
    return [
      player.shield && {
        label: t("Shield"), icon: "fa-shield-halved",
        detail: t(player.miniShield ? "Saves the pot once and stays until used" : "Saves the pot once this turn"),
      },
      player.secondChance && { label: t("Second Chance"), icon: "fa-rotate-left", detail: t("One extra dart this turn") },
      player.lock && { label: t("Lock"), icon: "fa-lock", detail: t("Blocks the next steal") },
    ].filter(Boolean);
  }

  /** Draw the banked score for a player. The scoring page groups the active player's protections beside the pot. */
  function playerHtml(r, p, index, scorer) {
    const active = !r.over && r.current === index;
    const winner = r.over && r.winners.includes(index);
    const marks = scorer && active ? "" : protectionHtml(p);
    const lives = r.mode === "survival" ? `<span class="rb-lives" aria-label="${esc(t("Lives"))}">${"♥".repeat(Math.max(0, p.lives))}${"♡".repeat(Math.max(0, r.limit - p.lives))}</span>` : "";
    const option = r.options && r.options.includes(index);
    const badge = transferBadge(p.transfer);
    return `<div class="rb-player${active ? " is-active" : ""}${winner ? " is-winner" : ""}${p.lives === 0 && r.mode === "survival" ? " is-out" : ""}${option ? " is-option" : ""}${badge ? " has-transfer" : ""}" data-p="${index}"${active ? ' aria-current="true"' : ""}>
      <span class="rb-pname"><i class="rb-chip"></i><span class="rb-player-name">${esc(p.name)}</span>${badge}</span>
      ${scorer ? scoreHtml(index, "rb-banked", p.banked) : `<b class="rb-banked">${p.banked}</b>`}
      <small>${esc(winner ? t("WINNER") : active ? t("NOW PLAYING") : t("BANKED"))}</small>
      ${!scorer || marks || lives ? `<span class="rb-marks">${marks}${lives}</span>` : ""}
      ${r.options ? `<em class="rb-pnum">${index + 1}</em>` : ""}
    </div>`;
  }

  /** Render the signed number of points moved by the current card beside a participant's name. */
  function transferBadge(amount) {
    if (!Number.isFinite(amount) || amount === 0) return "";
    const gain = amount > 0;
    return `<span class="rb-transfer ${gain ? "is-gain" : "is-loss"}" title="${esc(t(gain ? "Points gained" : "Points lost"))}">${gain ? "+" : "−"}${Math.abs(amount)}</span>`;
  }

  /** Render the readable labels for active, persistent or turn-limited protections. */
  function protectionHtml(player) {
    return protections(player).map(({ label, detail, icon }) =>
      `<span class="rb-protection" title="${esc(detail)}" aria-label="${esc(`${label}: ${detail}`)}"><i class="fa-solid ${icon} rb-mark" aria-hidden="true"></i>${esc(label)}</span>`).join("");
  }

  /** A score with space for its signed change while the number counts to its new value. */
  function scoreHtml(key, valueClass, points) {
    return `<span class="rb-score" data-ry-score="${key}"><b class="${valueClass}">${points}</b><span class="rb-score-delta"></span></span>`;
  }

  /** Show the card face. The scoring layout gives every card a text footer, including Duel and Event. */
  function cardHtml(card, scorer) {
    if (!card) return '<div class="rb-card rb-card-empty"></div>';
    const minigame = card.type === "miniDuel" || card.type === "miniEvent";
    if (minigame && !scorer && window.MinigameCards) {
      const kind = card.type === "miniDuel" ? "duel" : "event";
      return `<div class="rb-card rb-card-art tone-violet" data-type="${esc(card.type)}" role="img" aria-label="${esc(t(card.title))}">${window.MinigameCards.generic(kind, { title: t(card.title), text: t(card.text), idPrefix: "rbc" })}</div>`;
    }
    const emblem = window.MinigameView?.html.icon(card.icon, "rb-card-icon") ?? "";
    const showValue = !minigame && Boolean(card.big);
    const accessibleName = [t(card.title), card.big, scorer && t(card.text)].filter(Boolean).join(" · ");
    return `<div class="rb-card tone-${card.tone}" data-type="${esc(card.type)}" role="img" aria-label="${esc(accessibleName)}">
      <span class="rb-suit rb-suit-top">${card.suit}</span>
      <span class="rb-card-title">${esc(t(card.title))}</span>
      <div class="rb-card-face${showValue ? " has-value" : ""}" aria-hidden="true">
        ${emblem}
        ${showValue ? `<b class="rb-card-big${card.big.length > 3 ? " is-long" : ""}">${esc(card.big)}</b>` : ""}
      </div>
      <span class="rb-card-text">${esc(t(card.text))}</span>
      <span class="rb-suit rb-suit-bottom">${card.suit}</span>
    </div>`;
  }

  function modeText(r) {
    if (r.arcade) return t("Game {round} of {rounds}", { round: Math.min(r.round, r.limit), rounds: r.limit });
    if (r.mode === "target") return t("First to {target} points", { target: r.limit });
    if (r.mode === "survival") return t("Survival · {lives} lives", { lives: r.limit });
    return t("Round {round} of {rounds}", { round: Math.min(r.round, r.limit), rounds: r.limit });
  }

  /** The inside of the title bar: the name of the game, the mode and the cards left. */
  function topHtml(r) {
    return r.arcade
      ? `<div class="rb-brand"><strong>${esc(t("MINIGAME ARCADE"))}</strong></div>
        <div class="rb-meta"><span>${esc(modeText(r))}</span></div>`
      : `<div class="rb-brand"><strong>DART ROYALE</strong><small>${esc(t("RISK · THROW · BANK"))}</small></div>
        <div class="rb-meta"><span>${esc(modeText(r))}</span><span>${esc(t("Deck {n}", { n: r.deckLeft }))}</span></div>`;
  }

  /** Draw the supplied live state. The scoring page groups the pot, protections and controls beside the larger card. */
  function html(r, scorer = false) {
    const card = describeCard(r.card, r.challenge);
    const text = prompt(r);
    const rewards = rewardLines(r);
    const events = r.events.map((ev) => {
      const line = eventText(ev, r.players);
      return line ? `<li data-type="${esc(ev.type)}">${esc(t(line.key, line.values))}</li>` : "";
    }).filter(Boolean).slice(-5).reverse().join("");
    const status = [
      r.sudden ? `<span class="rb-badge is-hot">${esc(t("SUDDEN DEATH"))}</span>` : "",
      r.streak > 1 ? `<span class="rb-badge">${esc(t("Streak {n}", { n: r.streak }))}</span>` : "",
      r.mustContinue ? `<span class="rb-badge is-hot">${esc(t("Forced play"))}</span>` : "",
      scorer && !r.over ? protectionHtml(r.players[r.current]) : "",
    ].join("");
    const score = scorer ? scoreHtml("pot", "rb-pot-value", r.pot) : `<b class="rb-pot-value">${r.pot}</b>`;
    const pot = `<div class="rb-pot"><small>${esc(t("POINTS AT RISK"))}</small>${score}<div class="rb-status">${status}</div></div>`;
    const cardBox = `<div class="rb-cardbox" data-card="${r.cardId}">${cardHtml(card, scorer)}</div>`;
    const target = `<div class="rb-target">
      <strong class="rb-target-main" data-mode="${esc(r.retrieve ? "retrieve" : r.phase)}">${esc(t(text.main))}</strong>
      <span>${esc(t(text.sub))}</span>
    </div>`;
    const reward = rewards.length ? `<div class="rb-rewards"><span>${esc(t("Points added to pot"))}</span>${rewards.map((line) => `<b>${esc(line)}</b>`).join("")}</div>` : "";
    return `
      <div class="rb-top">${topHtml(r)}</div>
      <div class="rb-players" style="--n:${r.players.length}">${r.players.map((p, i) => playerHtml(r, p, i, scorer)).join("")}</div>
      <div class="rb-stage">
        ${scorer ? `<div class="rb-pot-panel">${pot}<div class="rb-instructions">${target}${reward}</div></div>${cardBox}` : `${pot}${cardBox}${target}${reward}`}
      </div>
      <ul class="rb-events" aria-label="${esc(t("Recent events"))}">${events}</ul>`;
  }

  /** Draw the minigame in the scorer dialog or the full live display, keeping its animation nodes mounted. */
  function renderMinigame(box, r, options) {
    const mini = r.mini;
    if (window.MinigameView) {
      window.MinigameView.render(box, mini.view, {
        t, color: (slot) => `var(--player-${mini.hosts[slot] % 6}, #d6b04c)`,
        stake: { lines: mini.stake }, outcome: mini.outcome ? { lines: mini.outcome.lines } : null,
        transferBadge: (slot) => transferBadge(r.players[mini.hosts[slot]]?.transfer),
        onAction: options && options.onAction, compact: Boolean(options && options.compact), autoReady: mini.autoReady,
        autoTimers: options?.autoTimers,
        reducedMotion: window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
    } else {
      box.textContent = mini.view.name;
    }
  }

  /** Draw the field into the element. Returns the id of the card that is shown (the view flips the card when it changes). */
  function render(element, r, options) {
    if (r.mini) {
      if (element.dataset.mode !== "mini") {
        element.innerHTML = '<div class="rb-minibox"></div>';
        element.dataset.mode = "mini";
      }
      renderMinigame(element.querySelector(".rb-minibox"), r, options);
      return r.cardId;
    }
    const minigame = element.querySelector(".rb-minibox");
    if (minigame) window.MinigameView?.clear(minigame);
    delete element.dataset.mode;
    element.innerHTML = html(r, options?.scorer);
    return r.cardId;
  }

  window.RoyaleBoard = { render, renderMinigame, html, describeCard, prompt, challengeLine, rewardLines, protections, eventText, FX, modeText, gameName };
})();
