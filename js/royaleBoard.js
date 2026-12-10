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

  // The look of every card type: tone (colour), suit symbol in the corners, FontAwesome icon (or null: the big text is shown)
  const LOOK = {
    number: { tone: "green", suit: "♠" },
    bull: { tone: "green", suit: "♠", icon: "fa-bullseye" },
    wildcard: { tone: "green", suit: "♠", icon: "fa-star" },
    doubleChallenge: { tone: "slate", suit: "♣" },
    tripleChallenge: { tone: "slate", suit: "♣" },
    doubleHit: { tone: "slate", suit: "♣" },
    tripleHit: { tone: "slate", suit: "♣" },
    highRisk: { tone: "red", suit: "♠", icon: "fa-bolt" },
    bonus: { tone: "gold", suit: "♦" },
    jackpot: { tone: "gold", suit: "★", icon: "fa-star" },
    x2: { tone: "purple", suit: "✦" },
    x3: { tone: "purple", suit: "✦" },
    shield: { tone: "teal", suit: "✚", icon: "fa-shield-halved" },
    secondChance: { tone: "teal", suit: "✚", icon: "fa-rotate-left" },
    insurance: { tone: "teal", suit: "✚", icon: "fa-coins" },
    lock: { tone: "teal", suit: "✚", icon: "fa-lock" },
    freeze: { tone: "blue", suit: "❄", icon: "fa-snowflake" },
    prison: { tone: "red", suit: "♠", icon: "fa-gavel" },
    tax: { tone: "red", suit: "♠", icon: "fa-percent" },
    halfIt: { tone: "red", suit: "♠", icon: "fa-scissors" },
    thief: { tone: "red", suit: "♠", icon: "fa-user-secret" },
    forcedPlay: { tone: "red", suit: "♠", icon: "fa-arrow-right" },
    steal5: { tone: "orange", suit: "♦" },
    steal10: { tone: "orange", suit: "♦" },
    robinHood: { tone: "orange", suit: "♦", icon: "fa-hand-holding-dollar" },
    duel: { tone: "orange", suit: "♦", icon: "fa-hand-fist" },
    revenge: { tone: "orange", suit: "♦", icon: "fa-hand-fist" },
    gift: { tone: "orange", suit: "♦", icon: "fa-gift" },
    gamble: { tone: "pink", suit: "♥", icon: "fa-dice" },
  };

  const SEGMENT = (seg) => `${seg.m === "D" ? "D" : seg.m === "T" ? "T" : ""}${seg.n}`;

  /** The card for the screen: {tone, suit, icon, title, big, text}. The texts are English (translated by the caller). */
  function describeCard(card, challenge) {
    if (!card) return null;
    const look = LOOK[card.type] || { tone: "slate", suit: "♣" };
    const out = { type: card.type, tone: look.tone, suit: look.suit, icon: look.icon || null, title: "", big: "", text: "" };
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
      case "shield": return { ...out, title: "Shield", text: "Protects against a miss" };
      case "secondChance": return { ...out, title: "Second Chance", text: "One more dart after a miss" };
      case "insurance": return { ...out, title: "Insurance", text: "Half of the pot is banked" };
      case "lock": return { ...out, title: "Lock", text: "Protects your banked points" };
      case "freeze": return { ...out, title: "Freeze", text: "Secure your pot" };
      case "prison": return { ...out, title: "Prison", text: "Lose your pot" };
      case "tax": return { ...out, title: "Tax", big: "−25%", text: "A quarter of the pot is lost" };
      case "halfIt": return { ...out, title: "Half It", big: "−½", text: "Half of the pot is lost" };
      case "thief": return { ...out, title: "Thief", big: "−5", text: "Up to 5 pot points are lost" };
      case "forcedPlay": return { ...out, title: "Forced Play", text: "Play on: no banking yet" };
      case "steal5": return { ...out, title: "Steal", big: "−5", text: "Attack an opponent" };
      case "steal10": return { ...out, title: "Steal", big: "−10", text: "Attack an opponent" };
      case "robinHood": return { ...out, title: "Robin Hood", text: "Take from the leader" };
      case "duel": return { ...out, title: "Duel", text: "Challenge an opponent" };
      case "revenge": return { ...out, title: "Revenge", text: "Challenge a thief" };
      case "gift": return { ...out, title: "Gift", big: "+5", text: "Give 3 to the last" };
      case "gamble": return { ...out, title: "Gamble", big: "×2?", text: "Double the pot or lose it" };
      default: return { ...out, title: card.type, big: "?", text: "" };
    }
  }

  /** What the player has to do with the darts now: {main, sub}. */
  function prompt(r) {
    const name = (i) => (r.players[i] ? r.players[i].name : "");
    if (r.over) return { main: "GAME OVER", sub: r.winners.map(name).join(" & ") };
    if (r.retrieve) return { main: "TAKE YOUR DARTS", sub: "Press OK when the darts are out of the board" };
    switch (r.phase) {
      case "THROW": return { main: "ENTER DART", sub: challengeLine(r) };
      case "DUEL": return { main: "DUEL", sub: t("{name} · hit {target}", { name: name(r.thrower), target: r.duel ? r.duel.target : "" }) };
      case "DECISION": return r.mustContinue ? { main: "CONTINUE", sub: "You have to play on" } : { main: "BANK OR CONTINUE?", sub: `${name(r.current)}` };
      case "CHOOSE_OPPONENT": return { main: "CHOOSE AN OPPONENT", sub: "Press the number of the player" };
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
      case "secondChance": return { key: "{name}: one more dart", values: { name: who } };
      case "insurance": return { key: "{name}: insurance", values: { name: who } };
      case "forcedPlay": return { key: "{name} has to play on", values: { name: who } };
      case "lock": return { key: ev.already ? "{name} is already locked" : "{name}'s points are locked", values: { name: who } };
      case "lockHeld": return { key: "The lock protects {victim}", values: { victim: n(ev.victim) } };
      case "steal": return { key: "{name} steals {amount} from {victim}", values: { name: who, amount: ev.amount, victim: n(ev.victim) } };
      case "noTarget": return { key: "{name}: nobody to attack", values: { name: who } };
      case "gift": return { key: "{name} gives {amount} to {to}", values: { name: who, amount: ev.amount, to: n(ev.to) } };
      case "duel": return { key: "{name} challenges {opponent}: hit {target}", values: { name: who, opponent: n(ev.opponent), target: ev.target } };
      case "duelResult": return ev.won
        ? { key: "{name} wins the duel", values: { name: who } } : { key: "{name} does not win the duel", values: { name: who } };
      case "gambleWon": return { key: "{name} doubles the pot: {to}", values: { name: who, to: ev.to } };
      case "reshuffle": return { key: "The deck is shuffled", values: {} };
      case "suddenDeath": return { key: "Sudden death: {players}", values: { players: ev.players.map(n).join(", ") } };
      case "eliminated": return { key: "{name} is out", values: { name: who } };
      case "retrieve": return { key: "Take your darts out of the board", values: {} };
      case "gameOver": return ev.winners.length === 1
        ? { key: "{name} wins!", values: { name: n(ev.winners[0]) } }
        : { key: "{names} win!", values: { names: ev.winners.map(n).join(" & ") } };
      default: return null;
    }
  }

  const FX = { bank: "fa-coins", bust: "fa-bomb", multiplier: "fa-xmark", jackpot: "fa-star", freeze: "fa-snowflake", prison: "fa-gavel", steal: "fa-hand-holding-dollar", shield: "fa-shield-halved", duel: "fa-hand-fist" };

  function playerHtml(r, p, index) {
    const active = !r.over && r.current === index;
    const winner = r.over && r.winners.includes(index);
    const marks = [
      p.shield ? `<i class="fa-solid fa-shield-halved rb-mark" title="${esc(t("Shield"))}" aria-label="${esc(t("Shield"))}"></i>` : "",
      p.secondChance ? `<i class="fa-solid fa-rotate-left rb-mark" title="${esc(t("Second Chance"))}" aria-label="${esc(t("Second Chance"))}"></i>` : "",
      p.lock ? `<i class="fa-solid fa-lock rb-mark" title="${esc(t("Lock"))}" aria-label="${esc(t("Lock"))}"></i>` : "",
    ].join("");
    const lives = r.mode === "survival" ? `<span class="rb-lives" aria-label="${esc(t("Lives"))}">${"♥".repeat(Math.max(0, p.lives))}${"♡".repeat(Math.max(0, r.limit - p.lives))}</span>` : "";
    const option = r.options && r.options.includes(index);
    return `<div class="rb-player${active ? " is-active" : ""}${winner ? " is-winner" : ""}${p.lives === 0 && r.mode === "survival" ? " is-out" : ""}${option ? " is-option" : ""}" data-p="${index}"${active ? ' aria-current="true"' : ""}>
      <span class="rb-pname"><i class="rb-chip"></i>${esc(p.name)}</span>
      <b class="rb-banked">${p.banked}</b>
      <small>${esc(winner ? t("WINNER") : active ? t("NOW PLAYING") : t("BANKED"))}</small>
      <span class="rb-marks">${marks}${lives}</span>
      ${r.options ? `<em class="rb-pnum">${index + 1}</em>` : ""}
    </div>`;
  }

  function cardHtml(r, card) {
    if (!card) return '<div class="rb-card rb-card-empty"></div>';
    return `<div class="rb-card tone-${card.tone}" data-type="${esc(card.type)}" role="img" aria-label="${esc(t(card.title))} ${esc(card.big)}">
      <span class="rb-suit rb-suit-top">${card.suit}</span>
      <span class="rb-card-title">${esc(t(card.title))}</span>
      ${card.icon ? `<i class="fa-solid ${card.icon} rb-card-icon" aria-hidden="true"></i>` : ""}
      ${card.big ? `<b class="rb-card-big${card.big.length > 3 ? " is-long" : ""}">${esc(card.big)}</b>` : ""}
      <span class="rb-card-text">${esc(t(card.text))}</span>
      <span class="rb-suit rb-suit-bottom">${card.suit}</span>
    </div>`;
  }

  function modeText(r) {
    if (r.mode === "target") return t("First to {target} points", { target: r.limit });
    if (r.mode === "survival") return t("Survival · {lives} lives", { lives: r.limit });
    return t("Round {round} of {rounds}", { round: Math.min(r.round, r.limit), rounds: r.limit });
  }

  /** The HTML of the whole field for the live state r (state.royale). */
  function html(r) {
    const card = describeCard(r.card, r.challenge);
    const text = prompt(r);
    const rewards = r.rewards;
    const events = r.events.map((ev) => {
      const line = eventText(ev, r.players);
      return line ? `<li data-type="${esc(ev.type)}">${esc(t(line.key, line.values))}</li>` : "";
    }).filter(Boolean).slice(-5).reverse().join("");
    const status = [
      r.sudden ? `<span class="rb-badge is-hot">${esc(t("SUDDEN DEATH"))}</span>` : "",
      r.streak > 1 ? `<span class="rb-badge">${esc(t("Streak {n}", { n: r.streak }))}</span>` : "",
      r.mustContinue ? `<span class="rb-badge is-hot">${esc(t("Forced play"))}</span>` : "",
    ].join("");
    return `
      <div class="rb-top">
        <div class="rb-brand"><strong>DART ROYALE</strong><small>${esc(t("RISK · THROW · BANK"))}</small></div>
        <div class="rb-meta"><span>${esc(modeText(r))}</span><span>${esc(t("Deck {n}", { n: r.deckLeft }))}</span></div>
      </div>
      <div class="rb-players" style="--n:${r.players.length}">${r.players.map((p, i) => playerHtml(r, p, i)).join("")}</div>
      <div class="rb-stage">
        <div class="rb-pot"><small>${esc(t("POINTS AT RISK"))}</small><b class="rb-pot-value">${r.pot}</b><div class="rb-status">${status}</div></div>
        <div class="rb-cardbox" data-card="${r.cardId}">${cardHtml(r, card)}</div>
        <div class="rb-target">
          <strong class="rb-target-main" data-mode="${esc(r.retrieve ? "retrieve" : r.phase)}">${esc(t(text.main))}</strong>
          <span>${esc(t(text.sub))}</span>
        </div>
        <div class="rb-rewards"><span>${esc(t("Next reward"))}</span><b>S${rewards.single}</b><b>D${rewards.double}</b><b>T${rewards.triple}</b></div>
      </div>
      <ul class="rb-events" aria-label="${esc(t("Recent events"))}">${events}</ul>`;
  }

  /** Draw the field into the element. Returns the id of the card that is shown (the view flips the card when it changes). */
  function render(element, r) {
    element.innerHTML = html(r);
    return r.cardId;
  }

  window.RoyaleBoard = { render, html, describeCard, prompt, challengeLine, eventText, FX, modeText };
})();
