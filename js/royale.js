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
//
// Minigames: the cards miniDuel and miniEvent suspend the game (phase MINI, the interrupted turn stays untouched) and play a minigame
// of the framework js/minigames/ (docs/minigames.md): choose a game by weight, choose an opponent (duels), introduction + Ready, play,
// result. Rewards are applied exactly once. Confirming the result returns to the original turn's decision after a win or draw,
// or passes play in turn order after a loss. Minigame darts do not advance the throwing streak or the reward level.
(function (root) {
  "use strict";

  const Mini = typeof module !== "undefined" && module.exports ? require("./minigames/index.js") : root.Minigames;
  const PHASE = { THROW: "THROW", DECISION: "DECISION", CHOOSE: "CHOOSE_OPPONENT", GAMBLE: "GAMBLE_OFFER", DUEL: "DUEL", MINI: "MINIGAME", OVER: "GAME_OVER" };
  const MULT = { S: 1, D: 2, T: 3 };
  const BULL = 25;
  const EVENT_LOG_SIZE = 60;
  const BONUS_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const JACKPOT = 15;
  const STEAL_LIMIT = { steal5: 5, steal10: 10, robinHood: 5, duel: 5, thief: 5 };
  const REVENGE_LIMIT = 10;
  const GIFT_LIMIT = 10;
  const SUDDEN_DEATH_LIMIT = 10;

  // Default quantities define the 200-card deck. A card's optional points field is its fixed pot amount, capped by the available pot.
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
    insurance: { category: "positive", count: 4, title: "Insurance", text: "Bank up to {points} pot points", points: 5 },
    freeze: { category: "freeze", count: 6, title: "Freeze", text: "Bank your whole pot, turn over" },
    prison: { category: "negative", count: 4, title: "Prison", text: "Lose your pot, turn over" },
    tax: { category: "negative", count: 3, title: "Tax", text: "Lose up to {points} pot points", points: 3 },
    halfIt: { category: "negative", count: 2, title: "Heavy Tax", text: "Lose up to {points} pot points", points: 6 },
    thief: { category: "negative", count: 2, title: "Thief", text: "Lose up to 5 points of the pot" },
    forcedPlay: { category: "negative", count: 2, title: "Forced Play", text: "You cannot bank yet: play on" },
    highRisk: { category: "negative", count: 1, title: "High Risk", text: "Hit a given double or triple", advanced: true },
    steal5: { category: "interactive", count: 3, title: "Steal 5", text: "Take up to 5 points from an opponent", stealing: true },
    steal10: { category: "interactive", count: 1, title: "Steal 10", text: "Take up to 10 points from an opponent", stealing: true },
    duel: { category: "interactive", count: 2, title: "Target Duel", text: "Challenge an opponent for 5 points", stealing: true },
    robinHood: { category: "interactive", count: 1, title: "Robin Hood", text: "Take up to 5 points from the leader", stealing: true },
    lock: { category: "interactive", count: 1, title: "Lock", text: "Protects your banked points from the next theft" },
    gift: { category: "interactive", count: 1, title: "Gift", text: "Give up to 10 pot points to the lowest-scoring opponent" },
    revenge: { category: "interactive", count: 1, title: "Revenge", text: "Challenge somebody who stole from you", stealing: true },
    gamble: { category: "gamble", count: 0, title: "Gamble", text: "Hit a number: double the pot or lose it" },
    miniDuel: { category: "minigame", count: 12, title: "Duel", text: "Challenge an opponent to a minigame", minigame: "duel" },
    miniEvent: { category: "minigame", count: 4, title: "Event", text: "Everybody plays a minigame", minigame: "event" },
  };
  const TYPE_NAMES = Object.keys(CARD_TYPES);
  const CATEGORIES = ["throwing", "positive", "negative", "interactive", "freeze", "minigame"];
  const DECK_SIZE = 200;

  // The share of every category in the deck (percent of 200 cards) WITHOUT minigames. Family: 3 attempts, no advanced challenges,
  // no stealing. The minigame cards (Duel and Event) are added on top by the minigame frequency of the configuration (config.minigames.
  // frequency, default `minigames` of the preset): their share is taken from the throwing cards, so the default Classic deck is
  // 60 / 17 / 7 / 3 / 5 / 8 percent throwing / positive / negative / freeze / interactive / minigame cards.
  const PRESETS = {
    family: { label: "Family", attempts: 3, minigames: "occasional", pct: { throwing: 75, positive: 18, negative: 2, interactive: 0, freeze: 5 }, noAdvanced: true, noStealing: true },
    classic: { label: "Classic", attempts: 1, minigames: "balanced", pct: { throwing: 68, positive: 17, negative: 7, interactive: 5, freeze: 3 } },
    casino: { label: "Casino", attempts: 1, minigames: "party", pct: { throwing: 55, positive: 23, negative: 10, interactive: 10, freeze: 2 } },
    expert: { label: "Expert", attempts: 1, minigames: "occasional", pct: { throwing: 80, positive: 10, negative: 7, interactive: 2, freeze: 1 } },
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
    rotation: "fixed", // retained in exported settings for compatibility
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

  /**
   * The quantities of a preset: its percentages per category on 200 cards, spread over the allowed cards of the category.
   * frequency = the minigame frequency (off / occasional / balanced / party / madness, default: the preset's own): that share of
   * the deck are Duel and Event cards (3 : 1), taken from the throwing cards so the deck stays at 200 cards.
   */
  function presetCards(name, frequency) {
    const preset = PRESETS[name] || PRESETS.classic;
    const share = Mini.FREQUENCY[Object.hasOwn(Mini.FREQUENCY, frequency) ? frequency : preset.minigames] || 0;
    const pct = { ...preset.pct, throwing: Math.max(10, preset.pct.throwing - share), minigame: share };
    const cards = Object.fromEntries(TYPE_NAMES.map((type) => [type, 0]));
    for (const category of CATEGORIES) {
      const types = TYPE_NAMES.filter((type) => {
        const info = CARD_TYPES[type];
        return info.category === category && !(preset.noAdvanced && info.advanced) && !(preset.noStealing && (info.stealing || category === "interactive"));
      });
      const counts = allocate(Math.round((pct[category] * DECK_SIZE) / 100), types.map((type) => CARD_TYPES[type].count));
      types.forEach((type, index) => (cards[type] = counts[index]));
    }
    return cards;
  }

  /** A usable configuration from anything (the settings of the server, an old save). */
  function normalizeConfig(input) {
    const c = input && typeof input === "object" ? input : {};
    const preset = c.preset === "custom" || PRESETS[c.preset] ? c.preset : DEFAULT_CONFIG.preset;
    const base = PRESETS[preset] || PRESETS.classic;
    const minigames = Mini.normalizeConfig(c.minigames);
    const asked = c.minigames && Object.hasOwn(Mini.FREQUENCY, c.minigames.frequency) ? c.minigames.frequency : base.minigames || "balanced";
    minigames.frequency = asked;
    let cards = presetCards(preset === "custom" ? "classic" : preset, asked);
    if (c.cards && typeof c.cards === "object") {
      const given = Object.fromEntries(TYPE_NAMES.map((type) => [type, clampInt(c.cards[type], 0, 500, 0)]));
      if (given.number > 0 || given.bull > 0 || given.wildcard > 0) cards = given;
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
      rotation: DEFAULT_CONFIG.rotation,
      tiebreak: c.tiebreak === "shared" ? "shared" : "suddenDeath",
      humor: c.humor === true || c.humor === "1" || c.humor === 1, // funny announcements (presentation only)
      minigames,
      handicaps,
      // "arcade": the Minigame Arcade (a sequence of minigames, no deck); the client sets it, it is not a saved setting
      kind: c.kind === "arcade" ? "arcade" : "royale",
      arcade: {
        mode: c.arcade && c.arcade.mode === "tournament" ? "tournament" : "single",
        game: c.arcade && typeof c.arcade.game === "string" ? c.arcade.game : "",
        rounds: clampInt(c.arcade && c.arcade.rounds, 1, 30, 5),
        games: c.arcade && Array.isArray(c.arcade.games) ? c.arcade.games.filter((key) => typeof key === "string").slice(0, 40) : [],
      },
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

  /** Apply a frequency to a custom deck, preserving its size and existing card ratios where possible. */
  function rebalanceMinigameCards(cards, frequency) {
    const regular = TYPE_NAMES.filter((type) => !CARD_TYPES[type].minigame);
    const total = deckOf({ cards }).length;
    const miniTotal = clampInt(Math.round(total * Mini.FREQUENCY[frequency] / 100), Math.max(0, total - 500 * regular.length), Math.min(1000, total - 1), 0);
    const [duels] = allocate(miniTotal, [3, 1]);
    const miniDuel = Math.max(miniTotal - 500, Math.min(500, duels));
    const miniEvent = miniTotal - miniDuel;
    const starter = ["number", "bull", "wildcard"].find((type) => cards[type]) || "number";
    const quantities = allocate(total - miniTotal - 1, regular.map((type) => cards[type] || 0));
    const next = Object.fromEntries(regular.map((type, i) => [type, Math.min(500, quantities[i] + Number(type === starter))]));
    let remaining = total - miniTotal - Object.values(next).reduce((sum, quantity) => sum + quantity, 0);
    for (const type of regular.sort((a, b) => (cards[b] || 0) - (cards[a] || 0))) {
      const added = Math.min(remaining, 500 - next[type]);
      next[type] += added;
      remaining -= added;
    }
    return { ...next, miniDuel, miniEvent };
  }

  // ------------------------------------------------------------------ the game
  function newStats() {
    return {
      turns: 0, darts: 0, normalThrows: 0, normalHits: 0, challenges: 0, challengesWon: 0, longestStreak: 0,
      busts: 0, banks: 0, continues: 0, bigContinues: 0, potBanked: 0, potLost: 0, highestPot: 0, highestBank: 0,
      pointsGained: 0, pointsLost: 0, pointsStolen: 0, pointsStolenFrom: 0, pointsGiven: 0,
      freezes: 0, freezePotMax: 0, prisons: 0, shieldsUsed: 0, secondChancesUsed: 0, lockHeld: 0, duelsWon: 0, duelsLost: 0,
      positiveInTurnMax: 0, cards: {},
      minigames: 0, minigamesWon: 0, minigamesLost: 0, minigamesDrawn: 0, minigamePoints: 0, minigameDarts: 0, minigameHits: 0, minigameKinds: {},
    };
  }

  /** A new game. players: [{id, name}], seed: any integer (random when missing), starter: index of the player who starts round 1.
   *  deck: optional list of card codes that replaces the shuffled deck (the cards are drawn from the end); for tests. */
  function newGame(configInput, playerList, seed, starter = 0, deck = null) {
    const config = normalizeConfig(configInput);
    const count = Math.max(1, playerList.length);
    const state = {
      version: 2,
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
      mini: null, // the running minigame while phase is MINI, see startMinigame
      minigameRecords: [], // completed minigames and their inputs, included in checkpoints and the final record
      miniHistory: [], // keys of the minigames played, newest first (no repeats within the protection window)
      miniTurn: null, // turnCount of the last minigame (cooldown)
      miniRound: 0, // minigames started in this round (limit per round)
      miniChallenged: {}, // player index -> turnCount at which the player was last challenged (opponent mode "least recently")
      turnCount: 0,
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
    if (config.kind === "arcade") {
      state.deck = [];
      state.arcade = { pair: 0 };
      state.order = state.players.map((_, index) => index);
      startArcadeGame(state);
      return state;
    }
    if (Array.isArray(deck)) {
      state.deck = deck.slice();
    } else {
      const cards = deckOf(config);
      state.openingTargets = cards.filter((code) => code.startsWith("number:"));
      state.deck = shuffle(state, cards);
    }
    startRound(state);
    return state;
  }

  /** Upgrade older checkpoints and refresh any unplayed minigame stake. */
  function restoreMinigames(state) {
    if (!state) return state;
    state.config.minigames ??= normalizeConfig({ preset: state.config.preset }).minigames;
    state.config.kind ??= "royale";
    state.miniHistory ??= [];
    state.miniTurn ??= null;
    state.miniRound ??= 0;
    state.miniChallenged ??= {};
    state.minigameRecords ??= [];
    if ((state.version ?? 1) < 2) {
      state.version = 2;
      if (state.config.kind === "royale" && !state.over) {
        state.openingTargets = deckOf(state.config).filter((code) => code.startsWith("number:"));
        // The old opening draws removed number cards from between specials. Shuffle back in the discards once.
        // The card on the table is already out of both piles and stays in play.
        if (state.deck.length && state.discard.length) {
          state.deck = shuffle(state, state.deck.concat(state.discard.splice(0)));
        }
      }
    }
    for (const player of state.players) player.stats = { ...newStats(), ...player.stats };
    if (state.mini?.m.stage === "intro") {
      const { key, kind, m } = state.mini;
      state.mini.plan = miniPlan(state, Mini.get(key), kind, m.players, m);
    }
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

  /** Points that can still fit under the configured pot limit. */
  function potIncrease(state, amount) {
    const limit = state.config.potLimit;
    const room = limit > 0 ? Math.max(0, limit - state.pot) : Infinity;
    return Math.max(0, Math.min(amount, room));
  }

  /** Show the pot gain for each valid way to complete the current throwing card. */
  function challengeRewards(state) {
    const ch = state.challenge;
    if (state.phase !== PHASE.THROW || state.retrieve || !ch) return [];
    const base = rewardAt(state, state.level + 1);
    const reward = (segment, amount) => ({ segment, points: potIncrease(state, amount) });
    if (ch.kind === "gamble") return [reward("hit", state.pot)];
    if (ch.fixedMult) return [reward("complete", base * ch.fixedMult)];
    const n = ch.seg?.n ?? ch.target ?? 20;
    const rings = n === BULL ? { S: "outerBull", D: "innerBull" } : { S: "single", D: "double", T: "triple" };
    return Object.entries(rings).filter(([m]) => isHit(ch, { n, m })).map(([m, segment]) => reward(segment, base * MULT[m]));
  }

  /** Add points to the pot and record its new high-water mark. */
  function addPot(state, amount) {
    const added = potIncrease(state, amount);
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

  /** Begin another pass through the same list, skipping players ineligible for this round. */
  function startRound(state) {
    state.miniRound = 0;
    const eligible = state.players.map((_, index) => index).filter((index) => alive(state, index) && (!state.tiebreak || state.tiebreak.players.includes(index)));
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
    state.mini = null;
    state.turnCount++;
    cur(state).stats.turns++;
    emit(state, "turn", { player: state.current });
    const target = drawNumberCard(state);
    const outsideDeck = Boolean(state.openingTargets) || !target;
    beginCard(state, target || { type: "number", value: 1 + randomInt(state, 20) }, { opening: true, outsideDeck });
  }

  function endTurn(state, reason) {
    const player = cur(state);
    player.shield = Boolean(player.miniShield);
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
    startRound(state);
  }

  // ---- drawing
  const discardCard = (state) => {
    if (state.card && !state.openingCard) state.discard.push(state.card.value === null ? state.card.type : cardCode(state.card.type, state.card.value));
  };

  /** Take the first playable card from the top, leaving any cards blocked by cooldown in their original order. */
  function drawAvailableCard(state, coolingDown) {
    for (let i = state.deck.length - 1; i >= 0; i--) {
      const card = parseCard(state.deck[i]);
      if (coolingDown && CARD_TYPES[card.type]?.minigame) continue;
      state.deck.splice(i, 1);
      return card;
    }
    return null;
  }

  /** Recycle the outgoing card and discards when no card can be drawn. Return null if cooldown blocks the entire deck. */
  function draw(state) {
    const { cooldown } = miniConfig(state);
    const coolingDown = cooldown > 0 && state.miniTurn != null && state.turnCount - state.miniTurn <= cooldown;
    const card = drawAvailableCard(state, coolingDown);
    if (card) return card;
    discardCard(state);
    state.card = null;
    if (state.discard.length || state.deck.length === 0) {
      // Recycled cards go behind any deferred minigames so those retain their place when cooldown ends.
      state.deck.unshift(...shuffle(state, state.discard.splice(0)));
      emit(state, "reshuffle", { size: state.deck.length });
    }
    if (state.deck.length === 0) state.deck = shuffle(state, deckOf(state.config)); // every card is in play: a fresh deck
    return drawAvailableCard(state, coolingDown);
  }

  /** Sample from the opening target pool without consuming a Continue card. Scripted decks supply their own opening targets. */
  function drawNumberCard(state) {
    if (state.openingTargets) {
      const pool = state.openingTargets;
      return pool.length ? parseCard(pool[randomInt(state, pool.length)]) : null;
    }
    if (state.deck.length === 0 && state.discard.length) {
      state.deck = shuffle(state, state.discard.splice(0));
      emit(state, "reshuffle", { size: state.deck.length });
    }
    for (let i = state.deck.length - 1; i >= 0; i--) {
      if (state.deck[i].startsWith("number:")) return parseCard(state.deck.splice(i, 1)[0]);
    }
    return null;
  }

  // ---- cards
  const NORMAL_KINDS = ["number", "bull", "wildcard", "anyDouble", "anyTriple"];

  function setChallenge(state, kind, fields) {
    const normal = NORMAL_KINDS.includes(kind);
    state.challenge = { kind, need: 1, done: 0, normal, attemptsLeft: normal ? cur(state).attempts : 1, secondChanceUsed: false, ...fields };
    state.phase = PHASE.THROW;
  }

  /** Start a challenge or apply a special card. Generated targets stay out of the physical deck and its discard pile. */
  function beginCard(state, card, { opening = false, outsideDeck = false } = {}) {
    discardCard(state);
    // Keep the terms of a dealt card on its snapshot without changing the saved deck codes.
    const points = CARD_TYPES[card.type]?.points;
    if (points !== undefined) card = { ...card, points };
    state.card = card;
    state.openingCard = outsideDeck;
    state.cardSeq++;
    const player = cur(state);
    player.stats.cards[card.type] = (player.stats.cards[card.type] || 0) + 1;
    emit(state, "card", { player: state.current, card, opening });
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
      case "miniDuel": return startMinigame(state, "duel");
      case "miniEvent": return startMinigame(state, "event");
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

  /** Lose the pot and end the turn. Pass costLife=false when a minigame stake determines any Survival life changes. */
  function bust(state, cause, costLife = true) {
    const player = cur(state);
    player.stats.busts++;
    if (cause === "prison") player.stats.prisons++;
    const lost = lose(state, state.pot, cause);
    emit(state, "bust", { player: state.current, amount: lost, cause });
    if (state.config.mode === "survival" && costLife) {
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
        const insured = Math.min(state.pot, card.points);
        if (insured > 0) bankPot(state, insured, "insurance");
        emit(state, "insurance", { player: state.current, amount: insured });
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
      case "tax":
      case "halfIt": lose(state, card.points, card.type); return decide();
      case "thief": lose(state, Math.min(STEAL_LIMIT.thief, state.pot), "thief"); return decide();
      case "forcedPlay": state.mustContinue = true; emit(state, "forcedPlay", { player: state.current }); return decide();
      case "lock":
        emit(state, "lock", { player: state.current, already: player.lock });
        player.lock = true;
        return decide();
      case "gift": {
        const [lowest] = opponents(state).sort((a, b) => state.players[a].banked - state.players[b].banked || afterCurrent(state, a) - afterCurrent(state, b));
        if (lowest === undefined) {
          emit(state, "noTarget", { player: state.current, kind: "gift" });
          return decide();
        }
        // The transfer is banked for the recipient before the giver can decide what to do with the remaining pot.
        const given = Math.min(GIFT_LIMIT, state.pot);
        state.pot -= given;
        state.players[lowest].banked += given;
        player.stats.potLost += given;
        player.stats.pointsGiven += given;
        emit(state, "gift", { player: state.current, to: lowest, amount: given });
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

  // ---- minigames
  /** The configuration of the minigames, in the form of the framework (config.minigames is already normalised). */
  const miniConfig = (state) => state.config.minigames;

  /**
   * A Duel or Event card was drawn: draw the minigame (by weight, within the limits of the configuration), then ask for the
   * opponent (duel, mode "manual") or start at once. If there's no opponent or eligible game, or the round limit is reached, the
   * card does nothing and the turn goes on with the decision.
   */
  function startMinigame(state, kind) {
    const cfg = miniConfig(state);
    const skip = (reason) => {
      emit(state, "miniSkipped", { player: state.current, kind, reason });
      state.phase = PHASE.DECISION;
    };
    const others = opponents(state);
    const participants = kind === "duel" ? 2 : 1 + others.length;
    if (others.length === 0) return skip("noTarget");
    if (cfg.maxPerRound > 0 && state.miniRound >= cfg.maxPerRound) return skip("limit");
    const env = { category: kind, players: participants, history: state.miniHistory, camera: state.retrieveDarts !== false };
    const def = Mini.pickGame(cfg, env, () => random(state));
    if (!def) return skip("noGame");
    state.miniRound++;
    state.miniTurn = state.turnCount;
    state.miniHistory.unshift(def.key);
    state.miniHistory.length = Math.min(state.miniHistory.length, 20);
    if (kind === "event") return beginMinigame(state, def.key, kind, [state.current, ...others.slice().sort((a, b) => afterCurrent(state, a) - afterCurrent(state, b))]);
    const choice = chooseOpponent(state, others, cfg.opponent);
    if (choice === null) {
      state.pending = { kind: "mini", options: others, limit: 0, game: def.key };
      state.phase = PHASE.CHOOSE;
      emit(state, "miniDraw", { player: state.current, kind, game: def.key, name: def.name });
      if (others.length === 1) doChoose(state, others[0]);
      return undefined;
    }
    emit(state, "miniDraw", { player: state.current, kind, game: def.key, name: def.name });
    return beginMinigame(state, def.key, kind, [state.current, choice]);
  }

  /** The opponent of a duel by the configured mode; null = the player chooses (manual). */
  function chooseOpponent(state, options, mode) {
    if (mode === "manual" || options.length === 1) return options.length === 1 ? options[0] : null;
    const player = cur(state);
    const bySeat = (a, b) => afterCurrent(state, a) - afterCurrent(state, b);
    if (mode === "random") return options[randomInt(state, options.length)];
    if (mode === "leader") return options.slice().sort((a, b) => state.players[b].banked - state.players[a].banked || bySeat(a, b))[0];
    if (mode === "nearest") {
      return options.slice().sort((a, b) => Math.abs(state.players[a].banked - player.banked) - Math.abs(state.players[b].banked - player.banked) || bySeat(a, b))[0];
    }
    const last = (i) => (state.miniChallenged[i] === undefined ? -1 : state.miniChallenged[i]); // leastRecent
    return options.slice().sort((a, b) => last(a) - last(b) || bySeat(a, b))[0];
  }

  /** The reward plan of a minigame: what is at stake (shown before the start) and how the result is applied. */
  function miniPlan(state, def, kind, participants, game) {
    const cfg = miniConfig(state);
    const points = cfg.points;
    let type = cfg.rewardOf[def.key] || (kind === "duel" ? cfg.duelReward : cfg.eventReward);
    if (def.key === "bossBattle") type = "coop";
    if (def.key === "bountyHunter") type = "bounty";
    if (kind === "event" && ["steal", "doubleOrNothing", "survival"].includes(type)) type = "standard";
    if (kind === "duel" && type === "coop") type = "standard";
    if (state.config.kind === "arcade" && ["steal", "doubleOrNothing", "shield", "survival"].includes(type)) type = "standard";
    if (type === "survival" && state.config.mode !== "survival") type = "standard";
    const P = type === "highStakes" ? points.highStakes : type === "jackpot" ? points.jackpot : type === "steal" ? points.steal : type === "coop" ? points.coop : points.standard;
    const name = state.players[participants[0]].name;
    const lines = [];
    if (type === "doubleOrNothing") lines.push({ key: "{name}: win and the pot of {pot} doubles", values: { name, pot: state.pot } });
    else if (type === "steal") lines.push({ key: "The winner takes up to {points} points from the loser", values: { points: P } });
    else if (type === "shield") lines.push({ key: kind === "duel" ? "The winner gets a shield" : "The winners get a shield", values: {} });
    else if (type === "survival") lines.push({ key: "The winner gains a life, the loser loses one", values: {} });
    else if (type === "coop") lines.push({ key: "Win together: {points} points, shared by contribution", values: { points: P } });
    else if (type === "bounty") lines.push({ key: "Successful hunters share up to {points} points from {name}", values: { points: game.data.bounty, name: game.names[game.data.leader] } });
    else lines.push({ key: kind === "duel" ? "The winner gets {points} points" : "Each winner gets {points} points", values: { points: P } });
    if (state.config.kind !== "arcade") lines.push({ key: "{name}: a loss ends your turn and costs you the pot", values: { name } });
    if (def.key === "goldRush") lines.push({ key: "Collected treasure is banked immediately and kept even on a draw", values: {} });
    else lines.push({ key: "A draw changes nothing", values: {} });
    return { type, points: P, lines };
  }

  /** Create the minigame, show its introduction. players = host player indexes (the current player first). */
  function beginMinigame(state, key, kind, players) {
    const cfg = miniConfig(state);
    const def = Mini.get(key);
    const seed = Math.floor(random(state) * 4294967296) >>> 0;
    const m = Mini.create(key, {
      players, names: players.map((i) => state.players[i].name), config: cfg, seed,
      assist: players.map((i) => cfg.difficulty[String(state.players[i].id)] || 0),
      context: { banked: players.map((i) => state.players[i].banked), pot: state.pot },
    });
    if (kind === "duel") state.miniChallenged[players[1]] = state.turnCount;
    state.mini = { key, kind, m, plan: miniPlan(state, def, kind, players, m), applied: null, earned: [] };
    state.phase = PHASE.MINI;
    state.challenge = null;
    emit(state, "mini", { player: state.current, kind, game: key, players: players.slice(), plan: state.mini.plan });
    return undefined;
  }

  const hostOf = (state, slot) => state.mini.m.players[slot];

  // ---- the Minigame Arcade: the same minigames without the card game (config.kind "arcade")

  /** Eligible arcade games for the selected roster and mode. A directly chosen game may have zero draw weight. */
  function arcadeGames(arcade, config, count, history = []) {
    if (count < 2) return [];
    if (arcade.mode === "single") {
      const def = Mini.get(arcade.game);
      const size = def?.category === "duel" ? 2 : count;
      return def && config.enabled[def.key] && size >= def.minPlayers && size <= def.maxPlayers ? [def] : [];
    }
    const { games } = arcade;
    const enabled = games.length ? Object.fromEntries(games.map((key) => [key, config.enabled[key]])) : config.enabled;
    return Mini.eligible({ ...config, enabled }, { category: "any", players: count, history });
  }
  /**
   * Start the next minigame of the arcade: the chosen game (single mode) or a game drawn by weight from the selection (tournament).
   * A duel is played by two players, taken from all pairs in turn (the starter alternates); every other game by all players, the
   * starter rotates. Points are the rewards of the minigame (the "standard" reward and its siblings).
   */
  function startArcadeGame(state) {
    const cfg = miniConfig(state);
    const arcade = state.config.arcade;
    const count = state.players.length;
    const pool = arcadeGames(arcade, cfg, count, state.miniHistory);
    const def = arcade.mode === "single" ? pool[0] : Mini.pickFrom(pool, cfg.weights, () => random(state));
    if (!def) return finish(state, topBanked(state, state.order));
    state.miniHistory.unshift(def.key);
    state.miniHistory.length = Math.min(state.miniHistory.length, 20);
    let players;
    if (def.category === "duel") {
      const pairs = [];
      for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) pairs.push([i, j]);
      const index = state.arcade.pair++;
      const pair = pairs[index % pairs.length];
      players = Math.floor(index / pairs.length) % 2 ? [pair[1], pair[0]] : pair;
    } else {
      const first = (state.round - 1) % count;
      players = state.players.map((_, i) => (first + i) % count);
    }
    state.current = players[0];
    emit(state, "round", { number: state.round, starter: state.current });
    emit(state, "miniDraw", { player: state.current, kind: def.category === "duel" ? "duel" : "event", game: def.key, name: def.name });
    return beginMinigame(state, def.key, def.category === "duel" ? "duel" : "event", players);
  }

  /** The last minigame of the arcade is over: the player with the most points wins (a tie is shared). */
  function finishArcade(state) {
    const single = state.config.arcade.mode === "single" && state.config.arcade.rounds === 1;
    const last = state.mini;
    state.mini = null;
    if (single && last?.applied) return finish(state, last.applied.winners.length ? last.applied.winners : last.m.players.slice());
    return finish(state, topBanked(state, state.players.map((_, index) => index)));
  }

  /** The introduction is confirmed: the minigame starts. */
  function miniReady(state) {
    return act(state, () => {
      if (state.phase !== PHASE.MINI || state.mini.m.stage !== "intro") return reject("no-intro");
      Mini.ready(state.mini.m);
      emit(state, "miniReady", { game: state.mini.key });
      if (state.mini.m.done) finishMinigame(state);
      return undefined;
    });
  }

  /** A non-dart input of the minigame (bank, pass, bid, hide, confirm ...). */
  function miniAction(state, name, payload) {
    return act(state, () => {
      if (state.phase !== PHASE.MINI) return reject("no-minigame");
      const answer = Mini.action(state.mini.m, name, payload);
      if (answer.ok === false) return answer;
      if (state.mini.m.done) finishMinigame(state);
      return undefined;
    });
  }

  /** A participant leaves the minigame (disconnected remote player): see Minigames.forfeit. */
  function miniForfeit(state, slot) {
    return act(state, () => {
      if (state.phase !== PHASE.MINI || state.mini.m.done) return reject("no-minigame");
      if (!Number.isInteger(slot) || slot < 0 || slot >= state.mini.m.n) return reject("invalid-player");
      if (state.mini.m.forfeits?.includes(slot)) return reject("invalid-player");
      Mini.forfeit(state.mini.m, slot);
      if (state.mini.m.done) finishMinigame(state);
      return undefined;
    });
  }

  /** Cancel the running minigame: a draw, nothing is rewarded. */
  function miniCancel(state) {
    return act(state, () => {
      if (state.phase !== PHASE.MINI || state.mini.m.done) return reject("no-minigame");
      Mini.cancel(state.mini.m);
      finishMinigame(state);
      return undefined;
    });
  }

  /** Whether the settled result marks the drawing player as a loser. Cooperative defeats can have losers and no winner. */
  function minigameLost(state) {
    return state.config.kind !== "arcade" && Boolean(state.mini?.applied?.losers?.includes(state.current));
  }

  /** Confirm the result and resume the Royale turn on a win or draw, or advance in turn order on a loss. */
  function miniContinue(state) {
    return act(state, () => {
      if (state.phase !== PHASE.MINI || !state.mini.m.done) return reject("no-result");
      if (state.config.kind === "arcade") {
        if (state.round >= state.config.arcade.rounds) return finishArcade(state);
        state.mini = null;
        state.round++;
        return startArcadeGame(state);
      }
      const { plan } = state.mini;
      const lost = minigameLost(state);
      state.mini = null;
      if (lost) {
        // Double or Nothing includes the normal Survival bust penalty. Other stakes settle any life changes in the result.
        return bust(state, "minigame-loss", plan.type === "doubleOrNothing");
      }
      if (!alive(state, state.current)) return endTurn(state, "eliminated");
      state.phase = PHASE.DECISION;
      return undefined;
    });
  }

  /** Add banked points to a player (a minigame reward is banked at once); never negative, returns the amount. */
  function award(state, index, amount) {
    const given = Math.max(0, Math.floor(amount));
    const player = state.players[index];
    player.banked += given;
    player.stats.pointsGained += given;
    player.stats.minigamePoints += given;
    return given;
  }

  /** Transfer banked points from one player to another (a Lock stops one transfer); returns the amount moved. */
  function transfer(state, from, to, limit, cause) {
    const victim = state.players[from];
    if (victim.lock) {
      victim.lock = false;
      victim.stats.lockHeld++;
      emit(state, "lockHeld", { player: to, victim: from });
      return 0;
    }
    const amount = Math.max(0, Math.min(Math.floor(limit), victim.banked));
    victim.banked -= amount;
    victim.stats.pointsStolenFrom += amount;
    const thief = state.players[to];
    thief.banked += amount;
    thief.stats.pointsStolen += amount;
    thief.stats.minigamePoints += amount;
    victim.stolenBy[to] = (victim.stolenBy[to] || 0) + amount;
    emit(state, "steal", { player: to, victim: from, amount, cause });
    return amount;
  }

  /** The minigame is decided: statistics and rewards, exactly once (state.mini.applied guards against a second call). */
  function finishMinigame(state) {
    const mini = state.mini;
    if (mini.applied) return;
    const { m, plan } = mini;
    const res = m.result;
    const winners = res.winners.map((slot) => hostOf(state, slot));
    const losers = res.losers.map((slot) => hostOf(state, slot));
    const changes = (mini.earned || []).slice();
    const note = (player, kind, amount) => changes.push({ player, kind, amount });
    m.players.forEach((index) => {
      const stats = state.players[index].stats;
      stats.minigames++;
      stats.minigameKinds[mini.key] = stats.minigameKinds[mini.key] || { played: 0, won: 0 };
      stats.minigameKinds[mini.key].played++;
      if (res.cancelled) return;
      if (winners.includes(index)) { stats.minigamesWon++; stats.minigameKinds[mini.key].won++; }
      else if (res.draw) stats.minigamesDrawn++;
      else stats.minigamesLost++;
    });
    if (!res.draw && !res.cancelled && winners.length) {
      const transfers = (res.extra && res.extra.transfers) || null;
      if (transfers) {
        transfers.forEach((t) => {
          const moved = transfer(state, hostOf(state, t.from), hostOf(state, t.to), t.amount, mini.key);
          if (moved) { note(hostOf(state, t.from), "points", -moved); note(hostOf(state, t.to), "points", moved); }
        });
      } else if (plan.type === "coop") {
        if (!res.extra || res.extra.bossDefeated !== false) {
          const weights = m.players.map((_, slot) => Math.max(0, (res.contributions && res.contributions[slot]) || 0));
          const shares = allocate(plan.points, weights.some((w) => w > 0) ? weights : m.players.map((_, slot) => (res.winners.includes(slot) ? 1 : 0)));
          shares.forEach((share, slot) => { if (share > 0) note(hostOf(state, slot), "points", award(state, hostOf(state, slot), share)); });
        }
      } else if (plan.type === "steal") {
        const moved = transfer(state, losers[0], winners[0], plan.points, mini.key);
        if (moved) { note(losers[0], "points", -moved); note(winners[0], "points", moved); }
      } else if (plan.type === "doubleOrNothing") {
        if (winners.includes(state.current)) {
          const before = state.pot;
          const added = addPot(state, state.pot);
          state.players[state.current].stats.pointsGained += added;
          emit(state, "multiplier", { player: state.current, factor: 2, from: before, to: state.pot });
          note(state.current, "pot", added);
        }
      } else if (plan.type === "shield") {
        winners.forEach((index) => {
          const winner = state.players[index];
          const already = Boolean(winner.miniShield);
          winner.shield = true;
          winner.miniShield = true; // a card awarded to another player stays with them until they need it
          if (!already) note(index, "shield", 1);
          emit(state, "shield", { player: index, already });
        });
      } else if (plan.type === "survival") {
        winners.forEach((index) => { state.players[index].lives++; note(index, "life", 1); });
        losers.forEach((index) => {
          const loser = state.players[index];
          loser.lives = Math.max(0, loser.lives - 1);
          note(index, "life", -1);
          if (loser.lives === 0) emit(state, "eliminated", { player: index });
        });
      } else {
        winners.forEach((index) => note(index, "points", award(state, index, plan.points)));
      }
    }
    mini.applied = { winners, losers, draw: res.draw, cancelled: res.cancelled, changes, scores: res.scores || null, note: res.note || null };
    (state.minigameRecords ??= []).push({ round: state.round, turn: state.turnCount, game: m, rewards: plan, outcome: mini.applied });
    emit(state, "miniResult", { player: state.current, game: mini.key, winners, losers, draw: res.draw, changes, cancelled: res.cancelled });
  }

  // ---- actions of the player
  /** The player on turn chooses an opponent (a steal or a duel). */
  function choose(state, index) {
    return act(state, () => doChoose(state, index));
  }

  function doChoose(state, index) {
    if (state.phase !== PHASE.CHOOSE || !state.pending || !state.pending.options.includes(index)) return reject("invalid-choice");
    const { kind, limit, game } = state.pending;
    state.pending = null;
    if (kind === "mini") {
      beginMinigame(state, game, "duel", [state.current, index]);
      return undefined;
    }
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

  /** Bank a positive pot and pass the turn without consuming a dart. Reject empty pots and blocked decisions. */
  function bank(state) {
    return act(state, () => {
      if (state.retrieve) return reject("retrieve-darts");
      if (state.phase !== PHASE.DECISION) return reject("no-decision");
      if (state.mustContinue) return reject("must-continue");
      if (state.pot <= 0) return reject("empty-pot");
      const player = cur(state);
      player.stats.banks++;
      bankPot(state, state.pot, "bank");
      return endTurn(state, "bank");
    });
  }

  /** Draw the next playable card. Use a generated number target if the deck and discards only have minigames on cooldown. */
  function next(state) {
    return act(state, () => {
      if (state.retrieve) return reject("retrieve-darts");
      if (state.phase !== PHASE.DECISION) return reject("no-decision");
      const player = cur(state);
      player.stats.continues++;
      if (state.pot >= 15) player.stats.bigContinues++;
      emit(state, "continue", { player: state.current, pot: state.pot });
      const card = draw(state);
      return beginCard(state, card || { type: "number", value: 1 + randomInt(state, 20) }, { outsideDeck: !card });
    });
  }

  /** The gamble card: accept the throw (double the pot or lose it) or decline. */
  function gamble(state, accept) {
    return act(state, () => {
      if (state.retrieve) return reject("retrieve-darts");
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
      if (state.phase !== PHASE.THROW && state.phase !== PHASE.DUEL && state.phase !== PHASE.MINI) return reject("not-throwing");
      if (state.phase === PHASE.MINI && !Mini.view(state.mini.m).input.dart) return reject("not-throwing");
      const n = Number(d && d.n);
      const m = d && MULT[d.m] ? d.m : "S";
      if (!Number.isInteger(n) || !((n >= 0 && n <= 20) || n === BULL) || (n === BULL && m === "T")) return reject("invalid-dart");
      const thrown = { n, m: n === 0 ? "S" : m };
      const thrower = state.phase === PHASE.MINI ? hostOf(state, state.mini.m.active)
        : state.phase === PHASE.DUEL ? (state.duel.step === 0 ? state.duel.challenger : state.duel.opponent) : state.current;
      const mini = state.phase === PHASE.MINI ? state.mini : null;
      const played = mini && Mini.dart(mini.m, d && d.dist !== undefined ? { ...thrown, dist: d.dist } : thrown);
      if (played && !played.ok) return played;
      state.players[thrower].stats.darts++;
      state.darts++;
      emit(state, "dart", { player: thrower, dart: thrown });
      if (mini) {
        // a minigame dart: no streak, no reward level, no challenge statistics of the turn
        const stats = state.players[thrower].stats;
        stats.minigameDarts++;
        if (n !== 0) stats.minigameHits++;
        if (played.effect?.points) {
          const amount = award(state, thrower, played.effect.points);
          (mini.earned ??= []).push({ player: thrower, kind: "points", amount });
          emit(state, "miniEarned", { player: thrower, amount });
        }
        emit(state, n === 0 ? "miniMiss" : "miniHit", { player: thrower, dart: thrown });
        if (mini.m.done) finishMinigame(state);
      } else if (state.phase === PHASE.DUEL) duelDart(state, thrown);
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
      if (state.mustContinue) emit(state, "forcedPlayCleared", { player: state.current });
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
      player.miniShield = false;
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
    const mini = phase === PHASE.MINI ? Mini.view(state.mini.m) : null;
    return {
      phase,
      mini: mini ? { stage: mini.stage, canReady: mini.stage === "intro", canContinue: mini.stage === "done", buttons: mini.input.buttons, choices: mini.input.choices } : null,
      canThrow: (phase === PHASE.THROW || phase === PHASE.DUEL || (mini && mini.input.dart)) && !blocked,
      canBank: !blocked && phase === PHASE.DECISION && !state.mustContinue && state.pot > 0,
      canContinue: !blocked && phase === PHASE.DECISION,
      canChoose: !blocked && phase === PHASE.CHOOSE ? state.pending.options.slice() : [],
      canAnswerGamble: !blocked && phase === PHASE.GAMBLE,
      mustRetrieve: state.retrieve && !state.over,
      thrower: mini ? (mini.active === null ? state.current : hostOf(state, mini.active))
        : phase === PHASE.DUEL ? (state.duel.step === 0 ? state.duel.challenger : state.duel.opponent) : state.current,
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
    if (stats.minigamesWon >= 3) earned.push("arcade");
    if (stats.minigames >= 3 && stats.minigamesWon === stats.minigames) earned.push("unbeaten");
    const kinds = stats.minigameKinds || {};
    if (kinds.tugOfWar?.won && kinds.powerPull?.won) earned.push("ropeMaster");
    if (kinds.bossBattle?.won) earned.push("bossSlayer");
    if (kinds.goldRush?.won) earned.push("treasureCollector");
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
      minigameAccuracy: s.minigameDarts ? s.minigameHits / s.minigameDarts : 0,
      riskIndex: decisions ? s.continues / decisions : 0,
      bankingEfficiency: s.potBanked + s.potLost ? s.potBanked / (s.potBanked + s.potLost) : 0,
      bustRate: s.turns ? s.busts / s.turns : 0,
      achievements: achievements(s),
    };
  }

  const api = {
    PHASE, MULT, BULL, CARD_TYPES, TYPE_NAMES, CATEGORIES, PRESETS, DEFAULT_CONFIG, DECK_SIZE, JACKPOT, GIFT_LIMIT,
    normalizeConfig, presetCards, deckOf, deckShares, rebalanceMinigameCards, parseCard, cardCode, allocate, clone,
    Minigames: Mini, restoreMinigames, arcadeGames, miniReady, miniAction, miniForfeit, miniCancel, miniContinue, minigameLost,
    newGame, dart, bank, next, choose, gamble, retrieved, setRetrieve, actions, nextRewards, challengeRewards, rewardAt, playerReport, achievements, random, randomInt,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Royale = api;
})(typeof window !== "undefined" ? window : globalThis);
