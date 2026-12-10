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

// Dart Royale balancing simulator: the simulated players ("bots"). A bot has a skill profile (how often it hits a target) and a risk
// strategy (when it banks). This file contains the seeded random generator, the dart model (hit or miss, then a dart that is consistent
// with the outcome), the bank/continue strategies including the expected-value strategy and the function that plays one complete game
// through the public actions of js/royale.js. It never changes the rules: every move goes through Royale.dart / bank / next / ...
// See docs/royale-simulator.md for the numbers and the approximations.
"use strict";

const Royale = require("../../js/royale.js");

const { PHASE } = Royale;
const Mini = Royale.Minigames;
const BANK = "bank";
const CONTINUE = "continue";

// ------------------------------------------------------------------ skill profiles
/** Accuracies per dart (0-1): target = any segment of a normal number / bull, double = any double, triple = any triple. */
const PROFILES = {
  beginner: { label: "Beginner", target: 0.35, double: 0.1, triple: 0.05 },
  casual: { label: "Casual", target: 0.6, double: 0.25, triple: 0.12 },
  advanced: { label: "Advanced", target: 0.8, double: 0.45, triple: 0.25 },
  expert: { label: "Expert", target: 0.9, double: 0.6, triple: 0.4 },
};
const PROFILE_NAMES = Object.keys(PROFILES);

// Constants of the dart model (see docs/royale-simulator.md).
const WILDCARD_EXTRA = 0.7; // a wildcard succeeds with target + (1 - target) * 0.7 ...
const WILDCARD_CAP = 0.98; // ... but never above this
const HIT_DOUBLE_SHARE = 0.4; // a hit on a number is a double with 0.4 * double accuracy
const HIT_TRIPLE_SHARE = 0.4; // a hit on a number is a triple with 0.4 * triple accuracy
const BULL_DOUBLE_SHARE = 0.3; // a hit on the bull is the inner bull (x2) with 0.3 * double accuracy
const EXACT_FACTOR = 0.6; // an exact segment (High Risk) needs the double / triple accuracy times 0.6
const MISS_ON_BOARD = 0.5; // a missed dart is a dart beside the board (n = 0) in this share of the cases, else a wrong number

// ------------------------------------------------------------------ seeded randomness
/** A small seeded generator (mulberry32): returns a function that gives numbers in [0, 1). Never uses Math.random. */
function makeRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A well mixed 32 bit seed from a list of integers (master seed, block number, game number, ...): same input, same output. */
function deriveSeed(...parts) {
  let h = 0x811c9dc5;
  for (const part of parts) {
    h = Math.imul(h ^ (part >>> 0), 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}

// ------------------------------------------------------------------ the dart model
/** The throwing kinds (state.challenge.kind) whose number of attempts applies (Royale NORMAL_KINDS). */
const NORMAL_KINDS = ["number", "bull", "wildcard", "anyDouble", "anyTriple"];

/**
 * The model of one throwing challenge for a profile.
 * @param {string} kind state.challenge.kind: number | bull | wildcard | anyDouble | anyTriple | multi | exact | gamble
 * @param {object} profile a PROFILES entry
 * @param {{need?: number, seg?: {n: number, m: string}}} [extra] the number of hits of a multi challenge, the segment of an exact one
 * @returns {{p: number, mult: number}} p: the probability that one dart is a hit; mult: the expected reward multiplier of a hit
 */
function kindModel(kind, profile, extra = {}) {
  const { target, double, triple } = profile;
  const numberMult = 1 + HIT_DOUBLE_SHARE * double + 2 * HIT_TRIPLE_SHARE * triple;
  switch (kind) {
    case "number": return { p: target, mult: numberMult };
    case "bull": return { p: target, mult: 1 + BULL_DOUBLE_SHARE * double };
    case "wildcard": return { p: Math.min(WILDCARD_CAP, target + (1 - target) * WILDCARD_EXTRA), mult: numberMult };
    case "anyDouble": return { p: double, mult: 2 };
    case "anyTriple": return { p: triple, mult: 3 };
    case "multi": return { p: target, mult: extra.need || 2 }; // the reward multiplier of Double / Triple Hit is its number of hits
    case "exact": {
      if (extra.seg) return { p: (extra.seg.m === "D" ? double : triple) * EXACT_FACTOR, mult: extra.seg.m === "D" ? 2 : 3 };
      return { p: ((double + triple) / 2) * EXACT_FACTOR, mult: 2.5 }; // not drawn yet: double or triple with the same chance
    }
    default: return { p: target, mult: 0 }; // gamble (the pot is doubled, there is no reward)
  }
}

/** The probability that a dart of the profile hits the given challenge of the state (state.challenge or a duel target). */
const hitProbability = (challenge, profile) => kindModel(challenge.kind, profile, challenge).p;

const randomNumber = (rng) => 1 + Math.floor(rng() * 20);

/** The segment multiplier of a hit on a number: a double / triple with 0.4 * double / triple accuracy, else a single. One rng() draw. */
function numberMultiplier(profile, rng) {
  const r = rng();
  if (r < HIT_DOUBLE_SHARE * profile.double) return "D";
  if (r < HIT_DOUBLE_SHARE * profile.double + HIT_TRIPLE_SHARE * profile.triple) return "T";
  return "S";
}

/** A dart that hits the challenge (consistent with the rules: the engine must see a hit). */
function hitDart(challenge, profile, rng) {
  switch (challenge.kind) {
    case "bull": return { n: Royale.BULL, m: rng() < BULL_DOUBLE_SHARE * profile.double ? "D" : "S" };
    case "wildcard": return { n: randomNumber(rng), m: numberMultiplier(profile, rng) };
    case "anyDouble": return { n: randomNumber(rng), m: "D" };
    case "anyTriple": return { n: randomNumber(rng), m: "T" };
    case "exact": return { n: challenge.seg.n, m: challenge.seg.m };
    case "number": return { n: challenge.target, m: numberMultiplier(profile, rng) };
    default: return { n: challenge.target, m: "S" }; // multi, gamble: the multiplier of the segment does not count
  }
}

/** A dart that misses the challenge: beside the board or a wrong number / segment (the engine must see a miss). */
function missDart(challenge, rng) {
  const r = rng();
  switch (challenge.kind) {
    case "wildcard": return { n: 0, m: "S" };
    case "anyDouble": return r < MISS_ON_BOARD ? { n: 0, m: "S" } : { n: randomNumber(rng), m: rng() < 0.5 ? "S" : "T" };
    case "anyTriple": return r < MISS_ON_BOARD ? { n: 0, m: "S" } : { n: randomNumber(rng), m: rng() < 0.5 ? "S" : "D" };
    case "exact": {
      if (r < 0.4) return { n: 0, m: "S" };
      if (r < 0.7) return { n: challenge.seg.n, m: challenge.seg.m === "D" ? "T" : "D" }; // the right number, the wrong ring
      const n = randomNumber(rng);
      return { n: n === challenge.seg.n ? (n % 20) + 1 : n, m: challenge.seg.m };
    }
    default: {
      if (r < MISS_ON_BOARD) return { n: 0, m: "S" };
      if (challenge.target === Royale.BULL) return { n: randomNumber(rng), m: "S" };
      const n = 1 + Math.floor(rng() * 19); // 1-19, shifted past the target: a uniform wrong number
      return { n: n >= challenge.target ? n + 1 : n, m: "S" };
    }
  }
}

/** The dart of a bot at a challenge: first the hit / miss decision with the accuracy of the profile, then a consistent dart. */
function chooseDart(challenge, profile, rng) {
  return rng() < hitProbability(challenge, profile) ? hitDart(challenge, profile, rng) : missDart(challenge, rng);
}

// ------------------------------------------------------------------ expected value of drawing one more card
// How the throwing card types map to challenge kinds (the number of hits of the multi cards).
const THROW_CARDS = {
  number: { kind: "number" },
  bull: { kind: "bull" },
  wildcard: { kind: "wildcard" },
  doubleChallenge: { kind: "anyDouble" },
  tripleChallenge: { kind: "anyTriple" },
  doubleHit: { kind: "multi", need: 2 },
  tripleHit: { kind: "multi", need: 3 },
  highRisk: { kind: "exact" },
};

/**
 * The probability to complete a challenge before the attempts are used up.
 * @param {number} p probability of a hit per dart
 * @param {number} need number of hits (1 for most challenges)
 * @param {number} attempts darts allowed for a single hit (the "attempts" of the player for normal challenges, else 1)
 * @param {boolean} secondChance whether the player holds a Second Chance (one more dart after the miss)
 */
function completionProbability(p, need, attempts, secondChance) {
  if (need <= 1) return 1 - Math.pow(1 - p, attempts + (secondChance ? 1 : 0));
  // all hits in a row, or exactly one miss before the last hit that the Second Chance forgives (the miss can fall in `need` places)
  const all = Math.pow(p, need);
  return secondChance ? all * (1 + need * (1 - p)) : all;
}

/** The cards that are left in the deck (the discard pile when the deck is empty: that is what the next reshuffle would give). */
function deckComposition(state) {
  const source = state.deck.length > 0 ? state.deck : state.discard;
  const counts = {};
  let bonusSum = 0;
  for (let i = 0; i < source.length; i++) {
    const code = source[i];
    const colon = code.indexOf(":");
    const type = colon < 0 ? code : code.slice(0, colon);
    counts[type] = (counts[type] || 0) + 1;
    if (type === "bonus") bonusSum += Number(code.slice(colon + 1));
  }
  return { counts, total: source.length, bonusSum };
}

/** The banked points of the strongest opponent who is still in the game (for the steal cards), 0 when nobody has points. */
function richestOpponent(state) {
  let best = 0;
  for (let i = 0; i < state.players.length; i++) {
    if (i === state.current) continue;
    if (state.config.mode === "survival" && state.players[i].lives <= 0) continue;
    best = Math.max(best, state.players[i].banked);
  }
  return best;
}

/**
 * The expected value of the pot after drawing one more card, a one-step look-ahead on the CURRENT remaining deck.
 *
 * For every card type: probability = copies left / cards left, value = the pot after the card (a lost pot counts as 0).
 *  - throwing cards: the chance to complete the challenge comes from the accuracies of the profile, the attempts of the player and
 *    a Second Chance in hand; success gives pot + next reward * expected multiplier, a failure gives 0 (prison-like) or, with a Shield
 *    in hand, the unchanged pot. A Forced Play is valued like the average throwing card (the next card must be a throw anyway).
 *  - Bonus / Jackpot / Multipliers / Tax / Half It / Thief: their exact effect on the pot (the average of the bonus cards left).
 *  - Prison: 0. Freeze, Insurance, Shield, Second Chance, Lock: the pot stays (their protective value is not counted: conservative).
 *  - Steal / Robin Hood: + min(limit, points of the richest opponent); Duel / Revenge: the same times t * (1 - t) with t = the target
 *    accuracy (the opponent is assumed to be as good as the bot); Gift gives up to 10 pot points to an eligible opponent.
 *  - Gamble: the better of declining (pot) and accepting (double or lose).
 * Approximations: only one card ahead (the later decisions are not simulated), locks of the opponents are ignored and the number of
 * the target does not matter.
 * @returns {number} the expected pot; continuing is worth it when this is more than the current pot
 */
function expectedPotAfterDraw(state, profile) {
  const pot = state.pot;
  const player = state.players[state.current];
  const { counts, total, bonusSum } = deckComposition(state);
  if (total === 0) return pot;
  const limit = state.config.potLimit;
  const cap = (value) => (limit > 0 ? Math.min(value, limit) : value);
  const reward = Royale.nextRewards(state).single;

  const throwValue = (kind, extra) => {
    const model = kindModel(kind, profile, extra);
    const attempts = NORMAL_KINDS.includes(kind) ? player.attempts : 1;
    const success = completionProbability(model.p, extra.need || 1, attempts, player.secondChance);
    return success * cap(pot + reward * model.mult) + (1 - success) * (player.shield ? pot : 0);
  };

  let throwWeight = 0;
  let throwSum = 0;
  for (const [type, spec] of Object.entries(THROW_CARDS)) {
    if (!counts[type]) continue;
    throwWeight += counts[type];
    throwSum += counts[type] * throwValue(spec.kind, spec);
  }
  const throwAverage = throwWeight > 0 ? throwSum / throwWeight : pot;

  const richest = richestOpponent(state);
  const duelWin = profile.target * (1 - profile.target);
  let revengeGain = 0;
  if (counts.revenge) {
    const options = state.players.map((p, i) => i).filter((i) => i !== state.current && (player.stolenBy[i] || 0) > 0 && state.players[i].banked > 0);
    if (options.length > 0) {
      const revengeLimit = Math.min(10, ...options.map((i) => player.stolenBy[i]));
      revengeGain = Math.min(revengeLimit, Math.max(...options.map((i) => state.players[i].banked))) * duelWin;
    }
  }

  let sum = 0;
  for (const [type, count] of Object.entries(counts)) {
    let value;
    if (THROW_CARDS[type]) value = throwValue(THROW_CARDS[type].kind, THROW_CARDS[type]);
    else {
      switch (type) {
        case "bonus": value = cap(pot + bonusSum / count); break;
        case "x2": value = cap(pot * 2); break;
        case "x3": value = cap(pot * 3); break;
        case "jackpot": value = cap(pot + Royale.JACKPOT); break;
        case "prison": value = 0; break;
        case "tax": value = pot - Math.floor(pot / 4); break;
        case "halfIt": value = pot - Math.floor(pot / 2); break;
        case "thief": value = pot - Math.min(5, pot); break;
        case "forcedPlay": value = throwAverage; break;
        case "steal5": case "robinHood": value = cap(pot + Math.min(5, richest)); break;
        case "steal10": value = cap(pot + Math.min(10, richest)); break;
        case "duel": value = cap(pot + Math.min(5, richest) * duelWin); break;
        case "revenge": value = cap(pot + revengeGain); break;
        case "gift": {
          const hasOpponent = state.players.some((p, i) => i !== state.current && (state.config.mode !== "survival" || p.lives > 0));
          value = hasOpponent ? Math.max(0, pot - Royale.GIFT_LIMIT) : pot;
          break;
        }
        case "gamble": value = Math.max(pot, gambleValue(state, profile)); break;
        default: value = pot; // freeze, insurance, shield, secondChance, lock
      }
    }
    sum += count * value;
  }
  return sum / total;
}

/** The expected pot when the gamble is accepted: a hit doubles the pot, a miss loses it (a Shield saves it). */
function gambleValue(state, profile) {
  const player = state.players[state.current];
  const limit = state.config.potLimit;
  const doubled = limit > 0 ? Math.min(state.pot * 2, limit) : state.pot * 2;
  const success = completionProbability(kindModel("gamble", profile).p, 1, 1, player.secondChance);
  return success * doubled + (1 - success) * (player.shield ? state.pot : 0);
}

// ------------------------------------------------------------------ risk strategies
/** True when banking is the obvious choice: the pot reaches the target score in target mode, or the pot limit is reached. */
function gameDecided(state) {
  const { mode, target, potLimit } = state.config;
  if (state.pot <= 0) return false;
  if (mode === "target" && state.players[state.current].banked + state.pot >= target) return true;
  return potLimit > 0 && state.pot >= potLimit;
}

/** A strategy that banks from a fixed pot size on. Forced Play always wins; a decided game always banks. */
function thresholdStrategy(limit) {
  return (state) => {
    if (state.mustContinue) return CONTINUE;
    if (gameDecided(state)) return BANK;
    return state.pot >= limit ? BANK : CONTINUE;
  };
}

/** Bank or continue by the expected pot of the next card (see expectedPotAfterDraw). */
function expectedValueStrategy(state, profile) {
  if (state.mustContinue) return CONTINUE;
  if (gameDecided(state)) return BANK;
  return expectedPotAfterDraw(state, profile) > state.pot ? CONTINUE : BANK;
}

/** The bank threshold (pot size) of the fixed strategies. */
const BANK_LIMITS = { conservative: 5, balanced: 12, aggressive: 25, reckless: 60 };

/** The risk strategies: (state, profile) => "bank" | "continue", valid in the DECISION phase of the current player. */
const STRATEGIES = {
  conservative: thresholdStrategy(BANK_LIMITS.conservative),
  balanced: thresholdStrategy(BANK_LIMITS.balanced),
  aggressive: thresholdStrategy(BANK_LIMITS.aggressive),
  reckless: thresholdStrategy(BANK_LIMITS.reckless),
  ev: expectedValueStrategy,
};
const STRATEGY_NAMES = Object.keys(STRATEGIES);
const STRATEGY_LABELS = { conservative: "Conservative", balanced: "Balanced", aggressive: "Aggressive", reckless: "Reckless", ev: "Expected value" };
const STRATEGY_ALIASES = { "expected-value": "ev", expectedvalue: "ev", expected: "ev", "expected-value-based": "ev", cautious: "conservative" };

/** Whether the bot accepts a Gamble card: the expected value for the EV strategy, else from a pot of 8 unless conservative. */
function acceptsGamble(state, bot) {
  if (bot.strategy === "ev") return gambleValue(state, bot.profile) > state.pot;
  return state.pot >= 8 && bot.strategy !== "conservative";
}

/** The opponent of a steal or a duel: the one with the most banked points (the first of equals). */
function chooseOpponent(state, options) {
  let best = options[0];
  for (const index of options) if (state.players[index].banked > state.players[best].banked) best = index;
  return best;
}

// ------------------------------------------------------------------ lineups
/**
 * A bot: a profile plus a strategy.
 * @returns {{key: string, profile: object, profileName: string, strategy: string}}
 */
function makeBot(profileName, strategyName) {
  return { key: `${profileName}:${strategyName}`, profile: PROFILES[profileName], profileName, strategy: strategyName };
}

/** A strategy name from user input (case and a few aliases are accepted); throws for unknown names. */
function normalizeStrategy(name) {
  const key = String(name).trim().toLowerCase();
  const strategy = STRATEGY_ALIASES[key] || key;
  if (!STRATEGIES[strategy]) throw new Error(`Unknown strategy "${name}" (${STRATEGY_NAMES.join(", ")})`);
  return strategy;
}

/**
 * Parse a lineup such as "expert:balanced,casual:aggressive,beginner" (profile[:strategy], the strategy defaults to balanced).
 * @param {string|string[]} text comma separated list or an array of entries
 * @returns {{key: string, profile: object, profileName: string, strategy: string}[]}
 */
function parseLineup(text) {
  const parts = (Array.isArray(text) ? text : String(text).split(",")).map((part) => String(part).trim()).filter(Boolean);
  if (parts.length === 0) throw new Error("The lineup is empty");
  return parts.map((part) => {
    const [profileText, strategyText = "balanced", ...rest] = part.split(":");
    const profileName = profileText.trim().toLowerCase();
    if (rest.length > 0 || !PROFILES[profileName]) throw new Error(`Unknown lineup entry "${part}" (profile[:strategy], profiles: ${PROFILE_NAMES.join(", ")})`);
    return makeBot(profileName, normalizeStrategy(strategyText));
  });
}

/** The default lineup: the four profiles with the balanced strategy, repeated for more than four players. */
function defaultLineup(players) {
  return Array.from({ length: players }, (_, i) => makeBot(PROFILE_NAMES[i % PROFILE_NAMES.length], "balanced"));
}

// ------------------------------------------------------------------ playing a game
const MAX_ACTIONS = 200000; // a safety net against a bot that never ends the game (a bug would otherwise hang the simulator)

/** Call an action of the engine; a rejected bot move is a bug of the simulator, so it throws. */
function run(result, what) {
  if (!result.ok) throw new Error(`The engine rejected ${what}: ${result.reason}`);
  return result.events;
}

/** Aim at a particular score, preferring a single where several segments score the same. */
function scoreAim(score, doubleOut = false) {
  const darts = Mini.dartsFor(score);
  return doubleOut ? darts.find((dart) => dart.m === "D") : darts[0];
}

/** Choose an aim using the same targets, scores and revealed numbers that human players see. */
function minigameAim(view, memory, rng) {
  const target = view.widgets.find((item) => item.type === "target");
  if (target?.n) return { n: target.n, m: target.m };
  if (target?.m === "D" || target?.m === "T") return { n: 20, m: target.m };
  const sequence = view.widgets.find((item) => item.type === "sequence");
  if (sequence) return { n: memory[sequence.entered.length] || randomNumber(rng), m: "any" };
  const numbers = view.widgets.find((item) => item.type === "numbers")?.items ?? [];
  const hotspots = numbers.filter((item) => Number.isInteger(item.n) && ["hot", "treasure"].includes(item.state));
  if (hotspots.length) {
    const best = hotspots.reduce((a, b) => Number(b.label) > Number(a.label) ? b : a);
    if (view.key === "colourBattle") return { n: best.n, m: "D" };
    return { n: best.n, m: "any" };
  }
  const meter = view.widgets.find((item) => item.type === "meter" && item.slot === view.active);
  if (view.key === "blackjack" && meter) {
    const room = meter.goal - meter.value;
    return scoreAim(room) ?? scoreAim(Math.min(20, room)) ?? { n: 1, m: "S" };
  }
  if (view.key === "checkoutDuel" && meter) {
    const setup = Mini.DART_SCORES.filter((s) => s > 0 && s < meter.value - 1).find((s) => scoreAim(meter.value - s, true));
    return scoreAim(meter.value, true) ?? scoreAim(setup) ?? { n: 1, m: "S" };
  }
  if (view.key === "sniper") return { n: 25, m: "any" };
  if (view.key === "higherOrLower" && view.prompt.key.includes("lower")) return { n: 1, m: "S" };
  if (["vault", "theVault", "trapDoor", "treasureHunt", "blindTarget"].includes(view.key)) return { n: randomNumber(rng), m: "any" };
  if (view.key === "minefield") {
    const safe = numbers.find((item) => item.state === "normal");
    if (safe) return { n: safe.n, m: "any" };
  }
  return { n: 20, m: ["powerPull", "weakestLink", "beatMyScore", "higherOrLower", "bullseyePoker"].includes(view.key) ? "T" : "any" };
}

/** Resolve one minigame action with the production engine. Memory is limited to the last sequence the game displayed. */
function playMini(state, bots, rng, memory) {
  const game = state.mini.m;
  const view = Mini.view(game);
  if (view.stage === "intro") return Royale.miniReady(state);
  if (view.stage === "done") return Royale.miniContinue(state);
  const bot = bots[view.players[view.active]];
  const aim = minigameAim(view, memory.sequence, rng);
  if (view.input.dart) {
    const challenge = ["D", "T"].includes(aim.m)
      ? { kind: "exact", seg: aim }
      : { kind: aim.n === 25 ? "bull" : "number", target: aim.n };
    const dart = chooseDart(challenge, bot.profile, rng);
    if (dart.n === 25 && dart.m === "T") dart.m = "S";
    return Royale.dart(state, dart);
  }
  const buttons = view.input.buttons.filter((button) => button.enabled !== false);
  const button = (id) => buttons.find((entry) => entry.id === id);
  const sequence = view.widgets.find((item) => item.type === "sequence" && item.visible);
  if (sequence) memory.sequence = sequence.items.slice();
  const bid = view.input.choices.filter((choice) => choice.payload <= Math.max(1, Math.round(bot.profile.target * game.params.darts))).at(-1);
  if (bid) return Royale.miniAction(state, bid.action, bid.payload);
  const bankAt = bot.strategy === "aggressive" ? 20 : 17;
  const shouldBank = (view.slots[view.active]?.score ?? 0) >= bankAt;
  const shouldPass = aim.m === "D" || aim.m === "T";
  const choice = (shouldBank && button("bank")) || (shouldPass && button("pass")) || buttons[0];
  if (choice) {
    const selected = choice.id === "bank" && !shouldBank ? (button("throw") ?? choice) : choice;
    return Royale.miniAction(state, selected.id, selected.payload);
  }
  if (view.input.choices.length) {
    const first = view.input.choices[0];
    return Royale.miniAction(state, first.action, first.payload);
  }
  throw new Error(`No simulated action for ${view.key}`);
}

/**
 * Play one game to its end. The state is changed in place through the actions of the engine only.
 * @param {object} state a new game (Royale.newGame)
 * @param {{key: string, profile: object, strategy: string}[]} bots the bot of every seat of the game
 * @param {function(): number} rng the random numbers of the bots
 * @param {{onEvents: function(object, object[]), beforeContinue: function(object)}} [observer] sees every action (metrics)
 * @returns {object} the same state, game over
 */
function playGame(state, bots, rng, observer) {
  const memory = { sequence: [] };
  for (let guard = 0; !state.over; guard++) {
    if (guard > MAX_ACTIONS) throw new Error("A simulated game did not end");
    const actions = Royale.actions(state);
    if (actions.mustRetrieve) {
      Royale.retrieved(state);
      continue;
    }
    const bot = bots[state.current];
    let events;
    if (state.phase === PHASE.MINI) {
      events = run(playMini(state, bots, rng, memory), "a minigame action");
    } else if (actions.canThrow) {
      const thrower = bots[actions.thrower];
      const challenge = state.phase === PHASE.DUEL ? { kind: "number", target: state.duel.target } : state.challenge;
      events = run(Royale.dart(state, chooseDart(challenge, thrower.profile, rng)), "a dart");
    } else if (state.phase === PHASE.DECISION) {
      if (STRATEGIES[bot.strategy](state, bot.profile) === BANK && actions.canBank) events = run(Royale.bank(state), "bank");
      else {
        if (observer) observer.beforeContinue(state);
        events = run(Royale.next(state), "continue");
      }
    } else if (state.phase === PHASE.CHOOSE) {
      events = run(Royale.choose(state, chooseOpponent(state, actions.canChoose)), "the opponent");
    } else if (actions.canAnswerGamble) {
      events = run(Royale.gamble(state, acceptsGamble(state, bot)), "the gamble answer");
    } else {
      throw new Error(`Unexpected phase ${state.phase}`);
    }
    if (observer) observer.onEvents(state, events);
  }
  return state;
}

module.exports = {
  PROFILES, PROFILE_NAMES, STRATEGIES, STRATEGY_NAMES, STRATEGY_LABELS, BANK_LIMITS, BANK, CONTINUE,
  makeRng, deriveSeed, kindModel, hitProbability, hitDart, missDart, chooseDart, completionProbability, deckComposition,
  expectedPotAfterDraw, gambleValue, gameDecided, acceptsGamble, chooseOpponent, makeBot, normalizeStrategy, parseLineup, defaultLineup, playGame,
};
