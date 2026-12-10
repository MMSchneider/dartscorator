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

// Dart Royale: the rules engine. Pure functions on a plain (JSON) state without any DOM, so the same engine plays the real game
// (js/royaleGame.js), runs the balancing simulator (tools/royale-simulator.js) and is tested in node (tests/js/royale_test.js).
// The rules are documented in docs/royale.md.
//
// A turn: the player draws a card (the first one is always a number card). Throwing cards are challenges that are completed with
// darts, special cards act at once. After every completed card the player decides: BANK the pot or CONTINUE with the next card.
// A missed challenge is a BUST: the pot is lost and the turn is over (unless a Shield protects it).
//
// Determinism: all randomness comes from state.rng (a mulberry32 counter) and the shuffled deck lives in the state. A copy of the
// state (undo / redo, a saved game) therefore plays on exactly as the original did: the same card follows after the same decision.
//
// Phases: THROW (a dart is expected), DECISION (bank or continue), CHOOSE (an opponent has to be chosen), GAMBLE (accept the gamble
// or not), DUEL (the darts of a duel), OVER (the game is finished). state.retrieve is set after every third physical dart: no dart
// is accepted until retrieved() confirms that the darts are out of the board. The step only matters while a camera watches the board
// (it must see the board without darts): setRetrieve(state, false) turns it off for games without Vision.
(function (root) {
  "use strict";

  const PHASE = { THROW: "THROW", DECISION: "DECISION", CHOOSE: "CHOOSE_OPPONENT", GAMBLE: "GAMBLE_OFFER", DUEL: "DUEL", OVER: "GAME_OVER" };
  const MULT = { S: 1, D: 2, T: 3 };
  const BULL = 25;
  const EVENT_LOG_SIZE = 60;
  const BONUS_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const JACKPOT = 15;
  const STEAL_LIMIT = { steal5: 5, steal10: 10, robinHood: 5, duel: 5, thief: 5 };
  const REVENGE_LIMIT = 10;
  const GIFT_POT = 5;
  const GIFT_GIVEN = 3;
  const TAX_PERCENT = 25;
  const SUDDEN_DEATH_LIMIT = 10;

  // category: throwing | positive | negative | interactive | freeze | gamble. The default quantities are the 200-card deck of the rules.
  const CARD_TYPES = {
    number: { category: "throwing", count: 120, title: "Target", text: "Hit the number" },
    bull: { category: "throwing", count: 2, title: "Bull", text: "Outer bull x1, inner bull x2" },
    doubleHit: { category: "throwing", count: 5, title: "Double Hit", text: "Hit a number with two darts, reward x2", advanced: true },
    tripleHit: { category: "throwing", count: 1, title: "Triple Hit", text: "Hit a number with three darts, reward x3", advanced: true },
    doubleChallenge: { category: "throwing", count: 3, title: "Double Challenge", text: "Hit any double", advanced: true },
    tripleChallenge: { category: "throwing", count: 1, title: "Triple Challenge", text: "Hit any triple", advanced: true },
    wildcard: { category: "throwing", count: 4, title: "Wildcard", text: "Hit any scoring segment" },
    bonus: { category: "positive", count: 10, title: "Bonus", text: "Add points to the pot" },
    x2: { category: "positive", count: 7, title: "Multiplier", text: "Double your pot" },
    x3: { category: "positive", count: 2, title: "Multiplier", text: "Triple your pot" },
    shield: { category: "positive", count: 5, title: "Shield", text: "Protects against the next miss" },
    secondChance: { category: "positive", count: 5, title: "Second Chance", text: "One more dart after a miss" },
    jackpot: { category: "positive", count: 1, title: "Jackpot", text: "Add 15 points to the pot" },
    insurance: { category: "positive", count: 4, title: "Insurance", text: "Bank half the pot and go on" },
    freeze: { category: "freeze", count: 6, title: "Freeze", text: "Bank your whole pot, turn over" },
    prison: { category: "negative", count: 4, title: "Prison", text: "Lose your pot, turn over" },
    tax: { category: "negative", count: 3, title: "Tax", text: "Lose a quarter of the pot" },
    halfIt: { category: "negative", count: 2, title: "Half It", text: "Lose half of the pot" },
    thief: { category: "negative", count: 2, title: "Thief", text: "Lose up to 5 points of the pot" },
    forcedPlay: { category: "negative", count: 2, title: "Forced Play", text: "You cannot bank yet: play on" },
    highRisk: { category: "negative", count: 1, title: "High Risk", text: "Hit a given double or triple", advanced: true },
    steal5: { category: "interactive", count: 3, title: "Steal 5", text: "Take up to 5 points from an opponent", stealing: true },
    steal10: { category: "interactive", count: 1, title: "Steal 10", text: "Take up to 10 points from an opponent", stealing: true },
    duel: { category: "interactive", count: 2, title: "Duel", text: "Challenge an opponent for 5 points", stealing: true },
    robinHood: { category: "interactive", count: 1, title: "Robin Hood", text: "Take up to 5 points from the leader", stealing: true },
    lock: { category: "interactive", count: 1, title: "Lock", text: "Protects your banked points from the next theft" },
    gift: { category: "interactive", count: 1, title: "Gift", text: "+5 in the pot, give 3 points to the last" },
    revenge: { category: "interactive", count: 1, title: "Revenge", text: "Challenge somebody who stole from you", stealing: true },
    gamble: { category: "gamble", count: 0, title: "Gamble", text: "Hit a number: double the pot or lose it" },
  };
  const TYPE_NAMES = Object.keys(CARD_TYPES);
  const CATEGORIES = ["throwing", "positive", "negative", "interactive", "freeze"];
  const DECK_SIZE = 200;

  // The share of every category in the deck (percent of 200 cards). Family: 3 attempts, no advanced challenges, no stealing.
  const PRESETS = {
    family: { label: "Family", attempts: 3, pct: { throwing: 75, positive: 18, negative: 2, interactive: 0, freeze: 5 }, noAdvanced: true, noStealing: true },
    classic: { label: "Classic", attempts: 1, pct: { throwing: 68, positive: 17, negative: 7, interactive: 5, freeze: 3 } },
    casino: { label: "Casino", attempts: 1, pct: { throwing: 55, positive: 23, negative: 10, interactive: 10, freeze: 2 } },
    expert: { label: "Expert", attempts: 1, pct: { throwing: 80, positive: 10, negative: 7, interactive: 2, freeze: 1 } },
  };

  const DEFAULT_CONFIG = {
    preset: "classic",
    mode: "rounds", // rounds | target | survival
    rounds: 10,
    target: 100,
    lives: 3,
    maxRounds: 30, // survival: the game ends after this round at the latest
    attempts: 1,
    cards: null, // quantities per card type, the deck of the preset when null
    reward: { base: 1, step: 1 }, // the reward of the n-th challenge of a turn is base + (n - 1) * step, times the multiplier
    potLimit: 0, // 0 = no limit
    rotation: "rotate", // who starts a round: rotate (the next player every round), fixed, random
    tiebreak: "suddenDeath", // suddenDeath | shared
    handicaps: {}, // player id -> {points: start points, attempts: own number of attempts}
  };

  // ------------------------------------------------------------------ small helpers
  const clampInt = (value, min, max, fallback) => {
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const clone = (value) => JSON.parse(JSON.stringify(value));

  /** A random number in [0, 1) from state.rng (mulberry32); the counter is part of the state, so a copy replays the same draws. */
  function random(state) {
    state.rng = (state.rng + 0x6d2b79f5) >>> 0;
    let t = state.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const randomInt = (state, n) => Math.floor(random(state) * n);

  function shuffle(state, list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = randomInt(state, i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  // ------------------------------------------------------------------ configuration and deck
  /** Distribute `total` over the weights (largest remainder, ties by order): integer quantities that add up to `total`. */
  function allocate(total, weights) {
    const sum = weights.reduce((a, b) => a + b, 0);
    if (total <= 0 || sum <= 0) return weights.map(() => 0);
    const exact = weights.map((w) => (w * total) / sum);
    const result = exact.map(Math.floor);
    let rest = total - result.reduce((a, b) => a + b, 0);
    const order = exact.map((value, index) => ({ index, fraction: value - Math.floor(value) })).sort((a, b) => b.fraction - a.fraction || a.index - b.index);
    for (let i = 0; rest > 0; i = (i + 1) % order.length, rest--) result[order[i].index]++;
    return result;
  }

  /** The quantities of a preset: its percentages per category on 200 cards, spread over the allowed cards of the category. */
  function presetCards(name) {
    const preset = PRESETS[name] || PRESETS.classic;
    const cards = Object.fromEntries(TYPE_NAMES.map((type) => [type, 0]));
    for (const category of CATEGORIES) {
      const types = TYPE_NAMES.filter((type) => {
        const info = CARD_TYPES[type];
        return info.category === category && !(preset.noAdvanced && info.advanced) && !(preset.noStealing && (info.stealing || category === "interactive"));
      });
      const counts = allocate(Math.round((preset.pct[category] * DECK_SIZE) / 100), types.map((type) => CARD_TYPES[type].count));
      types.forEach((type, index) => (cards[type] = counts[index]));
    }
    return cards;
  }

  /** A usable configuration from anything (the settings of the server, an old save). */
  function normalizeConfig(input) {
    const c = input && typeof input === "object" ? input : {};
    const preset = c.preset === "custom" || PRESETS[c.preset] ? c.preset : DEFAULT_CONFIG.preset;
    const base = PRESETS[preset] || PRESETS.classic;
    let cards = presetCards(preset === "custom" ? "classic" : preset);
    if (c.cards && typeof c.cards === "object") {
      const given = Object.fromEntries(TYPE_NAMES.map((type) => [type, clampInt(c.cards[type], 0, 500, 0)]));
      if (given.number > 0 || given.bull > 0) cards = given;
    }
    const disabled = Array.isArray(c.disabled) ? c.disabled.filter((type) => TYPE_NAMES.includes(type)) : [];
    disabled.forEach((type) => (cards[type] = 0));
    if (cards.number + cards.bull + cards.wildcard < 1) cards.number = 1; // the first card of a turn is a number card
    const reward = c.reward && typeof c.reward === "object" ? c.reward : {};
    const handicaps = {};
    if (c.handicaps && typeof c.handicaps === "object") {
      for (const [id, entry] of Object.entries(c.handicaps)) {
        if (!/^\d{1,9}$/.test(id) || !entry || typeof entry !== "object") continue;
        const points = clampInt(entry.points, 0, 1000, 0);
        const attempts = entry.attempts == null || entry.attempts === "" ? null : clampInt(entry.attempts, 1, 5, null);
        if (points > 0 || attempts !== null) handicaps[id] = { points, attempts };
      }
    }
    return {
      preset,
      mode: ["rounds", "target", "survival"].includes(c.mode) ? c.mode : DEFAULT_CONFIG.mode,
      rounds: clampInt(c.rounds, 1, 50, DEFAULT_CONFIG.rounds),
      target: clampInt(c.target, 10, 1000, DEFAULT_CONFIG.target),
      lives: clampInt(c.lives, 1, 10, DEFAULT_CONFIG.lives),
      maxRounds: clampInt(c.maxRounds, 5, 100, DEFAULT_CONFIG.maxRounds),
      attempts: clampInt(c.attempts, 1, 5, base.attempts),
      cards,
      disabled,
      reward: { base: clampInt(reward.base, 1, 20, 1), step: clampInt(reward.step, 0, 20, 1) },
      potLimit: clampInt(c.potLimit, 0, 10000, 0),
      rotation: ["rotate", "fixed", "random"].includes(c.rotation) ? c.rotation : DEFAULT_CONFIG.rotation,
      tiebreak: c.tiebreak === "shared" ? "shared" : "suddenDeath",
      humor: c.humor === true || c.humor === "1" || c.humor === 1, // funny announcements (presentation only)
      handicaps,
    };
  }

  /** The code of a card: "number:7", "bonus:5", "freeze". */
  const cardCode = (type, value) => (value === undefined ? type : `${type}:${value}`);
  function parseCard(code) {
    const [type, value] = String(code).split(":");
    return value === undefined ? { type, value: null } : { type, value: Number(value) };
  }

  /** The unshuffled deck of a configuration. Number cards are spread evenly over 1-20 (the rest goes to the high numbers). */
  function deckOf(config) {
    const codes = [];
    for (const type of TYPE_NAMES) {
      const quantity = config.cards[type] || 0;
      if (type === "number") {
        const each = Math.floor(quantity / 20);
        const extra = quantity % 20;
        for (let n = 1; n <= 20; n++) for (let i = 0; i < each + (n > 20 - extra ? 1 : 0); i++) codes.push(cardCode(type, n));
      } else if (type === "bonus") {
        for (let i = 0; i < quantity; i++) codes.push(cardCode(type, BONUS_VALUES[i % BONUS_VALUES.length]));
      } else {
        for (let i = 0; i < quantity; i++) codes.push(cardCode(type));
      }
    }
    return codes;
  }

  /** How many cards of every type, as percent of the deck: for the card editor. */
  function deckShares(config) {
    const total = deckOf(config).length || 1;
    return Object.fromEntries(TYPE_NAMES.map((type) => [type, (100 * (config.cards[type] || 0)) / total]));
  }

  // ------------------------------------------------------------------ the game
  function newStats() {
    return {
      turns: 0, darts: 0, normalThrows: 0, normalHits: 0, challenges: 0, challengesWon: 0, longestStreak: 0,
      busts: 0, banks: 0, continues: 0, bigContinues: 0, potBanked: 0, potLost: 0, highestPot: 0, highestBank: 0,
      pointsGained: 0, pointsLost: 0, pointsStolen: 0, pointsStolenFrom: 0, pointsGiven: 0,
      freezes: 0, freezePotMax: 0, prisons: 0, shieldsUsed: 0, secondChancesUsed: 0, lockHeld: 0, duelsWon: 0, duelsLost: 0,
      positiveInTurnMax: 0, cards: {},
    };
  }

  /** A new game. players: [{id, name}], seed: any integer (random when missing), starter: index of the player who starts round 1.
   *  deck: optional list of card codes that replaces the shuffled deck (the cards are drawn from the end); for tests. */
  function newGame(configInput, playerList, seed, starter = 0, deck = null) {
    const config = normalizeConfig(configInput);
    const count = Math.max(1, playerList.length);
    const state = {
      version: 1,
      config,
      seed: seed === undefined ? Math.floor(Math.random() * 4294967296) >>> 0 : seed >>> 0,
      rng: 0,
      players: playerList.map((entry, index) => {
        const handicap = config.handicaps[String(entry.id)] || {};
        return {
          id: entry.id, name: entry.name, banked: handicap.points || 0, lives: config.mode === "survival" ? config.lives : 0,
          attempts: handicap.attempts || config.attempts, shield: false, secondChance: false, lock: false, stolenBy: {}, stats: newStats(), index,
        };
      }),
      round: 1,
      starter: starter % count,
      order: [],
      pos: 0,
      current: 0,
      phase: PHASE.THROW,
      pot: 0,
      level: 0,
      streak: 0,
      positiveInTurn: 0,
      mustContinue: false,
      card: null,
      cardSeq: 0, // counts the cards that were turned over: the screen flips the card when it changes
      challenge: null,
      pending: null,
      duel: null,
      deck: [],
      discard: [],
      darts: 0,
      retrieve: false,
      retrieveDarts: true, // false: no "take your darts out" step (no camera), see setRetrieve
      events: [],
      eventSeq: 0,
      tiebreak: null,
      extraRounds: 0,
      aliveAtRoundStart: [],
      over: false,
      winners: [],
    };
    state.rng = state.seed;
    state.deck = Array.isArray(deck) ? deck.slice() : shuffle(state, deckOf(config));
    startRound(state, false);
    return state;
  }

  function emit(state, type, data = {}) {
    const event = { id: ++state.eventSeq, type, round: state.round, ...data };
    state.events.push(event);
    if (state.events.length > EVENT_LOG_SIZE) state.events.splice(0, state.events.length - EVENT_LOG_SIZE);
    if (state.fresh) state.fresh.push(event);
    return event;
  }

  /** Run an action and return {ok, events}: the events that it caused (state.fresh is only used for this). */
  function act(state, body) {
    state.fresh = [];
    const result = body();
    const events = state.fresh;
    delete state.fresh;
    return result && result.ok === false ? result : { ok: true, events };
  }
  const reject = (reason) => ({ ok: false, reason });

  const alive = (state, index) => state.config.mode !== "survival" || state.players[index].lives > 0;
  const rewardAt = (state, level) => state.config.reward.base + (level - 1) * state.config.reward.step;
  /** The rewards of the next throwing challenge for a single, double and triple. */
  function nextRewards(state) {
    const r = rewardAt(state, state.level + 1);
    return { single: r, double: r * 2, triple: r * 3 };
  }
  const cur = (state) => state.players[state.current];

  function addPot(state, amount) {
    const limit = state.config.potLimit;
    const room = limit > 0 ? Math.max(0, limit - state.pot) : Infinity;
    const added = Math.max(0, Math.min(amount, room));
    state.pot += added;
    const stats = cur(state).stats;
    stats.highestPot = Math.max(stats.highestPot, state.pot);
    return added;
  }

  // ---- rounds and turns
  function roundOrder(state, players) {
    const count = state.players.length;
    const order = [];
    for (let i = 0; i < count; i++) {
      const index = (state.starter + i) % count;
      if (players.includes(index)) order.push(index);
    }
    return order;
  }

  function startRound(state, advanceStarter) {
    const count = state.players.length;
    const eligible = state.players.map((_, index) => index).filter((index) => alive(state, index) && (!state.tiebreak || state.tiebreak.players.includes(index)));
    if (advanceStarter) {
      if (state.config.rotation === "rotate") state.starter = (state.starter + 1) % count;
      else if (state.config.rotation === "random") state.starter = randomInt(state, count);
    }
    state.aliveAtRoundStart = eligible.slice();
    state.order = roundOrder(state, eligible);
    state.pos = 0;
    state.current = state.order[0];
    emit(state, "round", { number: state.round, starter: state.current });
    startTurn(state);
  }

  function startTurn(state) {
    state.pot = 0;
    state.level = 0;
    state.streak = 0;
    state.positiveInTurn = 0;
    state.mustContinue = false;
    state.challenge = null;
    state.pending = null;
    state.duel = null;
    cur(state).stats.turns++;
    emit(state, "turn", { player: state.current });
    beginCard(state, drawNumberCard(state));
  }

  function endTurn(state, reason) {
    const player = cur(state);
    player.shield = false;
    player.secondChance = false;
    player.stats.positiveInTurnMax = Math.max(player.stats.positiveInTurnMax, state.positiveInTurn);
    discardCard(state);
    state.card = null;
    state.challenge = null;
    state.pot = 0;
    state.level = 0;
    state.streak = 0;
    state.mustContinue = false;
    emit(state, "turnEnd", { player: state.current, reason });
    state.pos++;
    while (state.pos < state.order.length && !alive(state, state.order[state.pos])) state.pos++;
    if (state.pos >= state.order.length) {
      endRound(state);
      return;
    }
    state.current = state.order[state.pos];
    startTurn(state);
  }

  const topBanked = (state, indexes) => {
    const best = Math.max(...indexes.map((i) => state.players[i].banked));
    return indexes.filter((i) => state.players[i].banked === best);
  };

  function finish(state, winners) {
    state.over = true;
    state.phase = PHASE.OVER;
    state.winners = winners;
    state.card = null;
    state.challenge = null;
    emit(state, "gameOver", { winners });
  }

  /** The end of a round: the game is over, a sudden death starts, or the next round begins. */
  function endRound(state) {
    const { mode, rounds, target, maxRounds, tiebreak } = state.config;
    const everybody = state.players.map((_, index) => index);
    const survivors = everybody.filter((index) => alive(state, index));
    let candidates = null;
    if (state.tiebreak) {
      const tops = topBanked(state, state.tiebreak.players);
      if (tops.length === 1 || state.extraRounds >= SUDDEN_DEATH_LIMIT) return finish(state, tops);
      state.tiebreak.players = tops;
    } else if (mode === "rounds" && state.round >= rounds) {
      candidates = everybody;
    } else if (mode === "target" && state.players.some((p) => p.banked >= target)) {
      candidates = everybody;
    } else if (mode === "survival" && (survivors.length <= 1 || state.round >= maxRounds)) {
      if (survivors.length === 1) return finish(state, survivors);
      // everybody is out in the same round: the one with the most points wins, a tie is shared (nobody is left to play on)
      if (survivors.length === 0) return finish(state, topBanked(state, state.aliveAtRoundStart));
      candidates = survivors;
    }
    if (candidates) {
      const tops = topBanked(state, candidates);
      if (tops.length === 1 || tiebreak === "shared") return finish(state, tops);
      state.tiebreak = { players: tops };
      emit(state, "suddenDeath", { players: tops });
    }
    if (state.tiebreak) state.extraRounds++;
    state.round++;
    startRound(state, true);
  }

  // ---- drawing
  const discardCard = (state) => {
    if (state.card) state.discard.push(state.card.value === null ? state.card.type : cardCode(state.card.type, state.card.value));
  };

  function draw(state) {
    if (state.deck.length === 0) {
      state.deck = shuffle(state, state.discard.splice(0));
      emit(state, "reshuffle", { size: state.deck.length });
    }
    if (state.deck.length === 0) state.deck = shuffle(state, deckOf(state.config)); // every card is in play: a fresh deck
    return parseCard(state.deck.pop());
  }

  /** The first card of a turn: the first number card of the (shuffled) deck. */
  function drawNumberCard(state) {
    let index = -1;
    for (let i = state.deck.length - 1; i >= 0; i--) {
      if (state.deck[i].startsWith("number:")) {
        index = i;
        break;
      }
    }
    if (index < 0 && state.discard.length) {
      state.deck = shuffle(state, state.deck.concat(state.discard.splice(0)));
      emit(state, "reshuffle", { size: state.deck.length });
      return drawNumberCard(state);
    }
    if (index < 0) return { type: "number", value: 1 + randomInt(state, 20) };
    return parseCard(state.deck.splice(index, 1)[0]);
  }

  // ---- cards
  const NORMAL_KINDS = ["number", "bull", "wildcard", "anyDouble", "anyTriple"];

  function setChallenge(state, kind, fields) {
    const normal = NORMAL_KINDS.includes(kind);
    state.challenge = { kind, need: 1, done: 0, normal, attemptsLeft: normal ? cur(state).attempts : 1, secondChanceUsed: false, ...fields };
    state.phase = PHASE.THROW;
  }

  /** A card was drawn: a throwing card becomes the challenge, a special card acts at once. */
  function beginCard(state, card) {
    discardCard(state);
    state.card = card;
    state.cardSeq++;
    const player = cur(state);
    player.stats.cards[card.type] = (player.stats.cards[card.type] || 0) + 1;
    emit(state, "card", { player: state.current, card });
    const randomNumber = () => 1 + randomInt(state, 20);
    switch (card.type) {
      case "number": return setChallenge(state, "number", { target: card.value });
      case "bull": return setChallenge(state, "bull", { target: BULL });
      case "wildcard": return setChallenge(state, "wildcard", {});
      case "doubleChallenge": return setChallenge(state, "anyDouble", {});
      case "tripleChallenge": return setChallenge(state, "anyTriple", {});
      case "doubleHit": return setChallenge(state, "multi", { target: randomNumber(), need: 2, fixedMult: 2 });
      case "tripleHit": return setChallenge(state, "multi", { target: randomNumber(), need: 3, fixedMult: 3 });
      case "highRisk": return setChallenge(state, "exact", { seg: { n: randomNumber(), m: random(state) < 0.5 ? "D" : "T" } });
      case "gamble": state.phase = PHASE.GAMBLE; return undefined;
      default: return special(state, card);
    }
  }

  const positive = (state) => state.positiveInTurn++;

  // Points that a card adds to the pot (statistics: pointsGained); the reward of a throw is added with addPot.
  function gain(state, amount) {
    const added = addPot(state, amount);
    cur(state).stats.pointsGained += added;
    return added;
  }

  function lose(state, amount, cause) {
    const lost = Math.max(0, Math.min(amount, state.pot));
    state.pot -= lost;
    const stats = cur(state).stats;
    stats.pointsLost += lost;
    stats.potLost += lost;
    emit(state, "loss", { player: state.current, amount: lost, cause });
    return lost;
  }

  function bankPot(state, amount, cause) {
    const player = cur(state);
    player.banked += amount;
    state.pot -= amount;
    player.stats.potBanked += amount;
    player.stats.highestBank = Math.max(player.stats.highestBank, amount);
    emit(state, "bank", { player: state.current, amount, cause });
  }

  /** The player loses the pot and the turn is over (a miss, the prison); in survival mode that costs a life. */
  function bust(state, cause) {
    const player = cur(state);
    player.stats.busts++;
    if (cause === "prison") player.stats.prisons++;
    const lost = lose(state, state.pot, cause);
    emit(state, "bust", { player: state.current, amount: lost, cause });
    if (state.config.mode === "survival") {
      player.lives = Math.max(0, player.lives - 1);
      if (player.lives === 0) emit(state, "eliminated", { player: state.current });
    }
    endTurn(state, "bust");
  }

  const opponents = (state) => state.players.map((_, i) => i).filter((i) => i !== state.current && alive(state, i));
  // seat order after the current player (for ties)
  const afterCurrent = (state, index) => (index - state.current + state.players.length) % state.players.length;

  function steal(state, victimIndex, limit, cause) {
    const victim = state.players[victimIndex];
    const thief = cur(state);
    if (victim.lock) {
      victim.lock = false;
      victim.stats.lockHeld++;
      emit(state, "lockHeld", { player: state.current, victim: victimIndex });
      return 0;
    }
    const room = state.config.potLimit > 0 ? Math.max(0, state.config.potLimit - state.pot) : Infinity;
    const amount = Math.max(0, Math.min(limit, victim.banked, room));
    victim.banked -= amount;
    victim.stolenBy[state.current] = (victim.stolenBy[state.current] || 0) + amount;
    victim.stats.pointsStolenFrom += amount;
    thief.stats.pointsStolen += amount;
    state.pot += amount;
    thief.stats.highestPot = Math.max(thief.stats.highestPot, state.pot);
    emit(state, "steal", { player: state.current, victim: victimIndex, amount, cause });
    return amount;
  }

  /** A special card: it acts at once; most lead to the decision, some end the turn or need an opponent. */
  function special(state, card) {
    const player = cur(state);
    const decide = () => {
      state.phase = PHASE.DECISION;
    };
    const askOpponent = (kind, options, limit) => {
      if (options.length === 0) {
        emit(state, "noTarget", { player: state.current, kind });
        return decide();
      }
      state.pending = { kind, options, limit };
      state.phase = PHASE.CHOOSE;
      if (options.length === 1) return doChoose(state, options[0]);
      return undefined;
    };
    const withBanked = () => opponents(state).filter((i) => state.players[i].banked > 0);
    switch (card.type) {
      case "bonus": positive(state); gain(state, card.value); emit(state, "bonus", { player: state.current, amount: card.value }); return decide();
      case "x2":
      case "x3": {
        const factor = card.type === "x2" ? 2 : 3;
        positive(state);
        const before = state.pot;
        gain(state, state.pot * (factor - 1));
        emit(state, "multiplier", { player: state.current, factor, from: before, to: state.pot });
        return decide();
      }
      case "jackpot": positive(state); gain(state, JACKPOT); emit(state, "jackpot", { player: state.current, amount: JACKPOT }); return decide();
      case "shield":
        positive(state);
        emit(state, "shield", { player: state.current, already: player.shield });
        player.shield = true;
        return decide();
      case "secondChance":
        positive(state);
        emit(state, "secondChanceCard", { player: state.current, already: player.secondChance });
        player.secondChance = true;
        return decide();
      case "insurance": {
        positive(state);
        const half = Math.floor(state.pot / 2);
        if (half > 0) bankPot(state, half, "insurance");
        emit(state, "insurance", { player: state.current, amount: half });
        return decide();
      }
      case "freeze": {
        player.stats.freezes++;
        player.stats.freezePotMax = Math.max(player.stats.freezePotMax, state.pot);
        const all = state.pot;
        bankPot(state, all, "freeze");
        emit(state, "freeze", { player: state.current, amount: all });
        return endTurn(state, "freeze");
      }
      case "prison": emit(state, "prison", { player: state.current }); return bust(state, "prison");
      case "tax": lose(state, Math.floor((state.pot * TAX_PERCENT) / 100), "tax"); return decide();
      case "halfIt": lose(state, Math.floor(state.pot / 2), "halfIt"); return decide();
      case "thief": lose(state, Math.min(STEAL_LIMIT.thief, state.pot), "thief"); return decide();
      case "forcedPlay": state.mustContinue = true; emit(state, "forcedPlay", { player: state.current }); return decide();
      case "lock":
        emit(state, "lock", { player: state.current, already: player.lock });
        player.lock = true;
        return decide();
      case "gift": {
        gain(state, GIFT_POT);
        const others = opponents(state);
        if (others.length) {
          const lowest = others.slice().sort((a, b) => state.players[a].banked - state.players[b].banked || afterCurrent(state, a) - afterCurrent(state, b))[0];
          const given = Math.min(GIFT_GIVEN, player.banked);
          player.banked -= given;
          state.players[lowest].banked += given;
          player.stats.pointsGiven += given;
          emit(state, "gift", { player: state.current, to: lowest, amount: given });
        }
        return decide();
      }
      case "steal5": return askOpponent("steal", withBanked(), STEAL_LIMIT.steal5);
      case "steal10": return askOpponent("steal", withBanked(), STEAL_LIMIT.steal10);
      case "robinHood": {
        const leaders = withBanked().sort((a, b) => state.players[b].banked - state.players[a].banked || afterCurrent(state, a) - afterCurrent(state, b));
        if (!leaders.length) {
          emit(state, "noTarget", { player: state.current, kind: "robinHood" });
          return decide();
        }
        steal(state, leaders[0], STEAL_LIMIT.robinHood, "robinHood");
        return decide();
      }
      case "duel": return askOpponent("duel", withBanked(), STEAL_LIMIT.duel);
      case "revenge": {
        const options = opponents(state).filter((i) => (player.stolenBy[i] || 0) > 0 && state.players[i].banked > 0);
        return askOpponent("duel", options, Math.min(REVENGE_LIMIT, ...options.map((i) => player.stolenBy[i])));
      }
      default: return decide();
    }
  }

  // ---- actions of the player
  /** The player on turn chooses an opponent (a steal or a duel). */
  function choose(state, index) {
    return act(state, () => doChoose(state, index));
  }

  function doChoose(state, index) {
    if (state.phase !== PHASE.CHOOSE || !state.pending || !state.pending.options.includes(index)) return reject("invalid-choice");
    const { kind, limit } = state.pending;
    state.pending = null;
    if (kind === "steal") {
      steal(state, index, limit, state.card.type);
      state.phase = PHASE.DECISION;
      return undefined;
    }
    const target = 1 + randomInt(state, 20);
    state.duel = { challenger: state.current, opponent: index, target, step: 0, hits: [], limit };
    state.phase = PHASE.DUEL;
    emit(state, "duel", { player: state.current, opponent: index, target });
    return undefined;
  }

  /** The decision: bank the pot and pass on the dice. */
  function bank(state) {
    return act(state, () => {
      if (state.phase !== PHASE.DECISION) return reject("no-decision");
      if (state.mustContinue) return reject("must-continue");
      const player = cur(state);
      player.stats.banks++;
      bankPot(state, state.pot, "bank");
      return endTurn(state, "bank");
    });
  }

  /** The decision: draw the next card. */
  function next(state) {
    return act(state, () => {
      if (state.phase !== PHASE.DECISION) return reject("no-decision");
      const player = cur(state);
      player.stats.continues++;
      if (state.pot >= 15) player.stats.bigContinues++;
      emit(state, "continue", { player: state.current, pot: state.pot });
      return beginCard(state, draw(state));
    });
  }

  /** The gamble card: accept the throw (double the pot or lose it) or decline. */
  function gamble(state, accept) {
    return act(state, () => {
      if (state.phase !== PHASE.GAMBLE) return reject("no-gamble");
      if (!accept) {
        state.phase = PHASE.DECISION;
        return undefined;
      }
      return setChallenge(state, "gamble", { target: 1 + randomInt(state, 20) });
    });
  }

  /** The darts are out of the board again: the next dart is accepted. */
  function retrieved(state) {
    return act(state, () => {
      if (!state.retrieve) return reject("nothing-to-retrieve");
      state.retrieve = false;
      state.darts = 0;
      emit(state, "retrieved", { player: state.current });
      return undefined;
    });
  }

  /**
   * Turn the "take your darts out of the board" step on or off (it is only needed while a camera looks at the board).
   * Turning it off also releases a step that is waiting. The flag is part of the state; the caller sets it again after
   * restoring a snapshot.
   */
  function setRetrieve(state, on) {
    state.retrieveDarts = on !== false;
    if (!state.retrieveDarts && state.retrieve) {
      state.retrieve = false;
      state.darts = 0;
    }
  }

  const isHit = (ch, d) => {
    switch (ch.kind) {
      case "number": case "multi": case "gamble": return d.n === ch.target;
      case "bull": return d.n === BULL;
      case "wildcard": return d.n > 0;
      case "anyDouble": return d.n > 0 && d.m === "D";
      case "anyTriple": return d.n > 0 && d.m === "T";
      case "exact": return d.n === ch.seg.n && d.m === ch.seg.m;
      default: return false;
    }
  };

  /** One dart. d = {n: 0-20 or 25 (0 = miss), m: "S" | "D" | "T"}. */
  function dart(state, d) {
    return act(state, () => {
      if (state.over) return reject("game-over");
      if (state.retrieve) return reject("retrieve-darts");
      if (state.phase !== PHASE.THROW && state.phase !== PHASE.DUEL) return reject("not-throwing");
      const n = Number(d && d.n);
      const m = d && MULT[d.m] ? d.m : "S";
      if (!Number.isInteger(n) || !((n >= 0 && n <= 20) || n === BULL) || (n === BULL && m === "T")) return reject("invalid-dart");
      const thrown = { n, m: n === 0 ? "S" : m };
      const thrower = state.phase === PHASE.DUEL ? (state.duel.step === 0 ? state.duel.challenger : state.duel.opponent) : state.current;
      state.players[thrower].stats.darts++;
      state.darts++;
      emit(state, "dart", { player: thrower, dart: thrown });
      if (state.phase === PHASE.DUEL) duelDart(state, thrown);
      else throwDart(state, thrown);
      if (state.darts % 3 === 0 && !state.over && state.retrieveDarts !== false) {
        state.retrieve = true;
        emit(state, "retrieve", { player: state.current });
      }
      return undefined;
    });
  }

  function throwDart(state, d) {
    const ch = state.challenge;
    const player = cur(state);
    const hit = isHit(ch, d);
    if (ch.normal) {
      player.stats.normalThrows++;
      if (hit) player.stats.normalHits++;
    }
    if (hit) {
      ch.done++;
      if (ch.done < ch.need) {
        emit(state, "partial", { player: state.current, done: ch.done, need: ch.need });
        return;
      }
      return succeed(state, d);
    }
    if (ch.attemptsLeft > 1) {
      ch.attemptsLeft--;
      emit(state, "miss", { player: state.current, left: ch.attemptsLeft });
      return;
    }
    if (player.secondChance && !ch.secondChanceUsed) {
      player.secondChance = false;
      ch.secondChanceUsed = true;
      ch.attemptsLeft = 1;
      player.stats.secondChancesUsed++;
      emit(state, "secondChance", { player: state.current });
      return;
    }
    return fail(state);
  }

  function succeed(state, d) {
    const ch = state.challenge;
    const player = cur(state);
    player.stats.challenges++;
    player.stats.challengesWon++;
    state.streak++;
    player.stats.longestStreak = Math.max(player.stats.longestStreak, state.streak);
    if (ch.kind === "gamble") {
      const before = state.pot;
      addPot(state, state.pot);
      emit(state, "gambleWon", { player: state.current, from: before, to: state.pot });
    } else {
      state.level++;
      const multiplier = ch.fixedMult || MULT[d.m];
      const reward = rewardAt(state, state.level) * multiplier;
      const added = addPot(state, reward);
      emit(state, "hit", { player: state.current, reward: added, multiplier, level: state.level, dart: d });
      state.mustContinue = false;
    }
    state.challenge = null;
    state.phase = PHASE.DECISION;
  }

  function fail(state) {
    const player = cur(state);
    const ch = state.challenge;
    player.stats.challenges++;
    state.streak = 0;
    if (player.shield) {
      player.shield = false;
      player.stats.shieldsUsed++;
      emit(state, "shieldUsed", { player: state.current });
      state.challenge = null;
      state.phase = PHASE.DECISION;
      return;
    }
    emit(state, "failed", { player: state.current, kind: ch.kind });
    state.challenge = null;
    bust(state, "miss");
  }

  function duelDart(state, d) {
    const duel = state.duel;
    duel.hits.push(d.n === duel.target);
    if (duel.step === 0) {
      duel.step = 1;
      return;
    }
    const [challengerHit, opponentHit] = duel.hits;
    const player = cur(state);
    const won = challengerHit && !opponentHit;
    if (won) {
      player.stats.duelsWon++;
      steal(state, duel.opponent, duel.limit, "duel");
    } else {
      player.stats.duelsLost++;
    }
    emit(state, "duelResult", { player: state.current, opponent: duel.opponent, won, hits: duel.hits.slice() });
    state.duel = null;
    state.phase = PHASE.DECISION;
  }

  // ------------------------------------------------------------------ views of the state
  /** What the keypad and the screen may do now. */
  function actions(state) {
    const phase = state.phase;
    const blocked = state.over || state.retrieve;
    return {
      phase,
      canThrow: (phase === PHASE.THROW || phase === PHASE.DUEL) && !blocked,
      canBank: phase === PHASE.DECISION && !state.mustContinue,
      canContinue: phase === PHASE.DECISION,
      canChoose: phase === PHASE.CHOOSE ? state.pending.options.slice() : [],
      canAnswerGamble: phase === PHASE.GAMBLE,
      mustRetrieve: state.retrieve && !state.over,
      thrower: phase === PHASE.DUEL ? (state.duel.step === 0 ? state.duel.challenger : state.duel.opponent) : state.current,
    };
  }

  /** The achievements of one player after the game (see docs/royale.md). */
  function achievements(stats) {
    const earned = [];
    if (stats.bigContinues >= 5) earned.push("gambler");
    if (stats.banks >= 5 && stats.busts === 0) earned.push("banker");
    if (stats.pointsStolen >= 15) earned.push("thief");
    if (stats.prisons >= 2) earned.push("jailbird");
    if (stats.freezePotMax >= 15) earned.push("iceCold");
    if (stats.positiveInTurnMax >= 3) earned.push("lucky");
    return earned;
  }

  /** The statistics of one player: the counters and the figures derived from them. */
  function playerReport(state, index) {
    const player = state.players[index];
    const s = player.stats;
    const decisions = s.banks + s.continues;
    return {
      ...s,
      banked: player.banked,
      won: state.winners.includes(index),
      targetAccuracy: s.normalThrows ? s.normalHits / s.normalThrows : 0,
      riskIndex: decisions ? s.continues / decisions : 0,
      bankingEfficiency: s.potBanked + s.potLost ? s.potBanked / (s.potBanked + s.potLost) : 0,
      bustRate: s.turns ? s.busts / s.turns : 0,
      achievements: achievements(s),
    };
  }

  const api = {
    PHASE, MULT, BULL, CARD_TYPES, TYPE_NAMES, CATEGORIES, PRESETS, DEFAULT_CONFIG, DECK_SIZE, JACKPOT,
    normalizeConfig, presetCards, deckOf, deckShares, parseCard, cardCode, allocate, clone,
    newGame, dart, bank, next, choose, gamble, retrieved, setRetrieve, actions, nextRewards, rewardAt, playerReport, achievements, random, randomInt,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Royale = api;
})(typeof window !== "undefined" ? window : globalThis);
