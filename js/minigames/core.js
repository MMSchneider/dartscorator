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

// The minigame framework of Dart Royale and the Minigame Arcade (docs/minigames.md).
//
// A minigame is a small, independent rules handler (js/minigames/*.js) that registers itself here. This file holds the
// registry, the dart and board helpers, the generic life cycle (intro -> play -> done), the configuration and the weighted
// selection. It knows nothing about the Dart Royale engine (js/royale.js) or the DOM, so the same handlers run in the
// card game, in the standalone arcade, in the tests and in the simulator.
//
// ---------------------------------------------------------------------------------------------------------------------
// STATE. A minigame is a plain JSON object `m` (copy it with JSON for undo / redo and saved games; never keep functions in it):
//   m = { v, id, key, category, stage: "intro" | "play" | "done", n: number of participants,
//         players: [host player index per slot], names: [name per slot], params: {...}, assist: [-1 | 0 | 1 per slot],
//         context: facts of the host game that a handler may read (e.g. {banked: [points per slot]}, never mutated),
//         rng: random counter, throws: darts thrown so far, active: slot that has to throw (or null), data: {handler state},
//         done, result, last: {slot, dart} of the latest dart, log: [recent events] }
// Handlers think in SLOTS (0..n-1, the order of the participants), never in host player indexes.
//
// RANDOMNESS. Only random(m) / randomInt(m, n) / shuffle(m, list) / pick(m, list) / randomNumber(m): the counter m.rng is part of
// the state, so a copy of the state replays exactly the same draws (deterministic undo / redo and recovery).
//
// DARTS. A dart is {n: 0-20 or 25, m: "S" | "D" | "T"}; n = 0 is a miss (m "S"); 25 single is the outer bull (25 points),
// 25 double the inner bull (50); 25 triple does not exist. normalizeDart() adds `score`, `mult` and `colour`, and keeps an
// optional `dist` (distance from the board centre in mm, only when a calibrated camera delivers it).
//
// HANDLER DEFINITION (Minigames.register):
//   { id: 1..36 (the number of the spec), key: "tugOfWar", name: "Tug of War",
//     category: "duel" (two players) | "multi" (a group, everybody against everybody) | "coop" (everybody against the game, or teams),
//     summary: "one sentence, shown on the card", rules: ["short line", ...] (2-4 lines, shown in the introduction),
//     difficulty: 1-3, duration: typical seconds, minPlayers, maxPlayers, weight: default selection weight (short and easy: high),
//     params: { name: {type: "int"|"bool"|"choice", min, max, default, options, label} } (game-specific, editable in the admin),
//     input: {keypad, dartpad, camera, remote: true|false} (device compatibility; keypad = number keys),
//     art: card artwork key (see js/minigameCards.js), sounds: ["audio event ids"],
//     init(m)            fill m.data and m.active (called by create)
//     start(m)           optional: the introduction was confirmed (Ready)
//     dart(m, d)         one normalised dart of m.active; mutate m, call finish(m, {...}) when the game is decided
//     action(m, name, p) optional: a non-dart input (bank, pass, bid, confirm, reveal ...), names are listed in view().input
//     view(m)            describe the screen, see below (must never throw, must not mutate m)
//     forfeit(m, slot)   optional: a participant left; return true when the game goes on without him (default: see forfeit()) }
//
// VIEW. view(m) returns { prompt: T(...), hint?: T(...), active: slot|null, slots: [{score, lives, maxLives, bricks, out, tag, text}],
//   widgets: [ ... ], input: { dart: bool, choices: [...], buttons: [...] } }
// Texts are T(key, values) = {key, values}: an English key with {placeholders} (translated by the UI like every other text;
// give player names as values, they are in m.names). Widgets (all fields optional unless marked; `slot` = participant slot):
//   {type:"target", label: T, n?: 1-20|25, m?: "S"|"D"|"T"|"any", tone?: "hot"|"cool"}          the number or field to hit
//   {type:"rope", pos, max, left: slot, right: slot, target?: n, last?: {slot, text: T, move}}    tug of war; pos<0 = towards `left`
//   {type:"numbers", mode: "ring"|"row", items: [{n, state, label?, owner?: slot}], center?: T}
//        state: "normal"|"hot"|"done"|"found"|"forbidden"|"trap"|"treasure"|"hidden"|"mine"; the board numbers 1-20 (+25)
//   {type:"bomb", holder: slot, count, max, fuse?: T}                                             bomb squad
//   {type:"bricks", walls: [{slot, bricks, max}]}                                                  the wall
//   {type:"sequence", items: [n|null], visible: bool, entered: [n], seconds?: 5}                   memory master (null = hidden)
//   {type:"boss", hp, max, last?: {slot, damage}, name?: T}                                        boss battle
//   {type:"vault", digits: [n|null], index: current digit}                                         the vault
//   {type:"meter", value, goal, over?: bool, slot?: slot, label?: T}                               blackjack, beat my score, ...
//   {type:"ladder", step, max, label?: T}                                                          the ladder
//   {type:"darts", rows: [{slot, darts: [{n, m, text: T?, tone?: "good"|"bad"}]}]}                 darts of the current round
//   {type:"teams", teams: [{name: T, slots: [slot], progress, goal}]}                              team battle
//   {type:"list", title?: T, rows: [{label: T, value: T|string|number, tone?, slot?}]}             anything else, as a table
//   {type:"banner", text: T, tone?: "good"|"bad"|"warn"}                                           a short message
// INPUT. input.dart = darts are accepted now (number keys, bull, miss, x2/x3, DartPad, camera);
//   input.choices = [{key: 1-9, label: T, action, payload}] number keys that trigger action(m, action, payload) instead of a dart;
//   input.buttons = [{id, label: T, key: "M"|"R", enabled, primary?}] actions that need a button (Bank, Pass, Confirm ...).
//   KEYS OF THE HARDWARE KEYPAD: "M" is the 0 / Miss key and "R" is OK. The first (negative / stopping) decision button, e.g. Bank or Pass,
//   uses "M"; the second (go on / accept / confirm / Ready) uses "R". Because the 0 key is also the miss dart, a button with key "M"
//   must only be enabled while input.dart is false: a game that lets a player either throw or bank asks for the decision first
//   (buttons only), then for the dart (like Dart Royale does). The generic stages add Ready ("R", intro) and Continue ("R", done).
//
// RESULT. finish(m, {winners: [slots], losers?, draw?, scores?, contributions?, extra?, note?: T}) ends the game exactly once. A draw has
// no winners. `contributions` (slot -> number) is used by cooperative games to share the reward. `extra` is passed to the host
// untouched, e.g. {transfers: [{from: slot, to: slot, amount}]} for a bounty (the host applies them to the banked points, capped).
(function (root) {
  "use strict";

  // ------------------------------------------------------------------ the dartboard
  /** The numbers around the board, clockwise from the top. */
  const BOARD = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const BULL = 25;
  /** Numbers whose double and triple ring is red (the other numbers: green). Outer bull: green, inner bull: red. */
  const RED_NUMBERS = [20, 18, 13, 10, 2, 3, 7, 8, 14, 12];
  const MULT = { S: 1, D: 2, T: 3 };
  const HARD_THROW_LIMIT = 400; // a minigame that is still running after so many darts is cancelled (a draw)
  const LOG_SIZE = 24;

  const clampInt = (value, min, max, fallback) => {
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const clone = (value) => JSON.parse(JSON.stringify(value));

  /** A text with placeholders: the key is the English text, the UI translates it and fills the values. */
  const T = (key, values = {}) => ({ key, values });

  /** Traditional dart score: n x multiplier, 25 / 50 for the bull, 0 for a miss. */
  const scoreOf = (d) => (!d || !d.n ? 0 : d.n === BULL ? (d.m === "D" ? 50 : 25) : d.n * MULT[d.m || "S"]);
  const isMiss = (d) => !d || d.n === 0;
  const isBull = (d) => Boolean(d) && d.n === BULL;
  const isInnerBull = (d) => Boolean(d) && d.n === BULL && d.m === "D";
  const isDouble = (d) => Boolean(d) && d.n > 0 && d.m === "D";
  const isTriple = (d) => Boolean(d) && d.n > 0 && d.m === "T";
  /** "red" or "green" for a double, triple or bull segment; null for a single or a miss. */
  function colourOf(d) {
    if (!d || !d.n) return null;
    if (d.n === BULL) return d.m === "D" ? "red" : "green";
    if (d.m === "S") return null;
    return RED_NUMBERS.includes(d.n) ? "red" : "green";
  }

  /** A valid dart with its score, multiplier and ring colour, or null. {n: 0} is a miss. */
  function normalizeDart(input) {
    const n = Number(input && input.n);
    if (!Number.isInteger(n) || !((n >= 0 && n <= 20) || n === BULL)) return null;
    const m = input && MULT[input.m] ? input.m : "S";
    if (n === BULL && m === "T") return null;
    if (n === 0) return { n: 0, m: "S", score: 0, mult: 0, colour: null, dist: null };
    const dist = input && input.dist !== undefined && input.dist !== null && Number.isFinite(Number(input.dist)) ? Number(input.dist) : null;
    return { n, m, score: scoreOf({ n, m }), mult: MULT[m], colour: colourOf({ n, m }), dist };
  }

  /** Position of a number in the clockwise order (0 = the 20 at the top), -1 for the bull. */
  const boardIndex = (n) => BOARD.indexOf(n);
  /** The number `steps` places clockwise (negative = anticlockwise) of n on the board. */
  const boardStep = (n, steps) => BOARD[(((boardIndex(n) + steps) % 20) + 20) % 20];
  /** The shortest way around the board between two numbers (0-10). */
  function boardDistance(a, b) {
    const diff = Math.abs(boardIndex(a) - boardIndex(b));
    return Math.min(diff, 20 - diff);
  }
  /** All scores that one dart can make (the traditional score list), ascending. */
  const DART_SCORES = (() => {
    const set = new Set([0, 25, 50]);
    for (let n = 1; n <= 20; n++) [1, 2, 3].forEach((k) => set.add(n * k));
    return [...set].sort((a, b) => a - b);
  })();
  /** The ways one dart can score `score` points: [{n, m}] (e.g. 40 = D20 only; 20 = S20 and D10). */
  function dartsFor(score) {
    const out = [];
    for (let n = 1; n <= 20; n++) [["S", 1], ["D", 2], ["T", 3]].forEach(([m, k]) => { if (n * k === score) out.push({ n, m }); });
    if (score === 25) out.push({ n: BULL, m: "S" });
    if (score === 50) out.push({ n: BULL, m: "D" });
    return out;
  }
  /** Can `score` (2-170) be finished with a double as the last dart in at most `darts` darts (traditional double-out)? */
  function canCheckout(score, darts) {
    if (score < 2 || darts < 1) return false;
    if (dartsFor(score).some((d) => d.m === "D")) return true;
    if (darts === 1) return false;
    return DART_SCORES.some((s) => s > 0 && s < score - 1 && canCheckout(score - s, darts - 1));
  }

  // ------------------------------------------------------------------ randomness (all of it lives in the state)
  /** A random number in [0, 1) from m.rng (mulberry32); the counter is part of the state. */
  function random(m) {
    m.rng = (m.rng + 0x6d2b79f5) >>> 0;
    let t = m.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const randomInt = (m, n) => Math.floor(random(m) * n);
  const randomNumber = (m) => 1 + randomInt(m, 20);
  const pick = (m, list) => list[randomInt(m, list.length)];
  function shuffle(m, list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = randomInt(m, i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  /** `count` different board numbers 1-20, optionally without the numbers in `exclude`. */
  function distinctNumbers(m, count, exclude = []) {
    const pool = shuffle(m, Array.from({ length: 20 }, (_, i) => i + 1).filter((n) => !exclude.includes(n)));
    return pool.slice(0, count);
  }

  // ------------------------------------------------------------------ registry
  const registry = new Map();

  /** Register a handler (see the header). Later registrations of the same id replace the earlier one (tests, hot reload). */
  function register(def) {
    if (!def || !Number.isInteger(def.id) || !def.key || typeof def.init !== "function" || typeof def.view !== "function") {
      throw new Error("Invalid minigame definition");
    }
    const normalized = {
      category: "duel", difficulty: 1, duration: 60, minPlayers: 2, maxPlayers: 8, weight: 10, params: {}, rules: [], sounds: [], art: def.key,
      ...def,
      input: { keypad: true, dartpad: true, camera: true, remote: true, ...(def.input || {}) },
    };
    registry.set(normalized.id, normalized);
    return normalized;
  }
  const list = () => [...registry.values()].sort((a, b) => a.id - b.id);
  const get = (idOrKey) => (typeof idOrKey === "number" ? registry.get(idOrKey) : list().find((def) => def.key === idOrKey || String(def.id) === String(idOrKey)));

  // ------------------------------------------------------------------ parameters and configuration
  /** The parameters of a handler: values from `given` clamped to the specification, the defaults for everything else. */
  function normalizeParams(def, given) {
    const source = given && typeof given === "object" ? given : {};
    const out = {};
    for (const [name, spec] of Object.entries(def.params || {})) {
      const value = source[name];
      if (spec.type === "bool") out[name] = value === undefined ? Boolean(spec.default) : value === true || value === 1 || value === "1" || value === "true";
      else if (spec.type === "choice") out[name] = (spec.options || []).includes(value) ? value : spec.default;
      else out[name] = clampInt(value, spec.min, spec.max, spec.default);
    }
    return out;
  }

  /** Share of the cards of the deck that start a minigame (a duel or an event), in percent. */
  const FREQUENCY = { off: 0, occasional: 4, balanced: 8, party: 12, madness: 20 };
  /** One of every four minigame cards is an event, the rest are duels (the 12 : 4 of the default deck). */
  const EVENT_SHARE = 0.25;
  const OPPONENT_MODES = ["manual", "random", "leader", "nearest", "leastRecent"];
  const REWARD_TYPES = ["standard", "highStakes", "jackpot", "steal", "doubleOrNothing", "shield", "survival", "coop"];
  const DEFAULT_REWARD_POINTS = { standard: 5, highStakes: 10, jackpot: 15, steal: 5, coop: 10 };

  /** A usable minigame configuration from anything (the saved settings, an older save). See docs/minigames.md. */
  function normalizeConfig(input) {
    const c = input && typeof input === "object" ? input : {};
    const out = {
      frequency: Object.hasOwn(FREQUENCY, c.frequency) ? c.frequency : "balanced",
      enabled: {}, weights: {}, params: {}, rewardOf: {},
      cooldown: clampInt(c.cooldown, 0, 20, 1), // turns that must pass between two minigames
      maxPerRound: clampInt(c.maxPerRound, 0, 20, 0), // 0 = no limit
      repeatProtection: clampInt(c.repeatProtection, 0, 20, 3), // a game is not drawn again within the last n minigames
      opponent: OPPONENT_MODES.includes(c.opponent) ? c.opponent : "manual",
      duelReward: REWARD_TYPES.includes(c.duelReward) && c.duelReward !== "coop" ? c.duelReward : "standard",
      eventReward: ["standard", "highStakes", "jackpot"].includes(c.eventReward) ? c.eventReward : "standard",
      points: {},
      autoReady: clampInt(c.autoReady, 0, 30, 0), // seconds until the introduction continues by itself, 0 = wait for Ready
      fair: c.fair !== false, // equal throwing opportunities where a game has them
      difficulty: {}, // host player id -> -1 (harder) | 1 (easier)
    };
    for (const type of Object.keys(DEFAULT_REWARD_POINTS)) out.points[type] = clampInt((c.points || {})[type], 1, 100, DEFAULT_REWARD_POINTS[type]);
    for (const def of list()) {
      const key = def.key;
      out.enabled[key] = !(c.enabled && c.enabled[key] === false);
      out.weights[key] = clampInt((c.weights || {})[key], 0, 100, def.weight);
      out.params[key] = normalizeParams(def, (c.params || {})[key]);
      const reward = (c.rewardOf || {})[key];
      if (REWARD_TYPES.includes(reward)) out.rewardOf[key] = reward;
    }
    for (const [id, level] of Object.entries(c.difficulty || {})) {
      if (/^\d{1,9}$/.test(id) && [-1, 1].includes(Number(level))) out.difficulty[id] = Number(level);
    }
    return out;
  }

  /** The handlers that may be drawn now. env: {category: "duel"|"event"|"any", players: count, history: [keys, newest first], remote, camera, dartpad}. */
  function eligible(config, env) {
    const cfg = config && config.enabled ? config : normalizeConfig(config);
    const recent = (env.history || []).slice(0, cfg.repeatProtection);
    const wanted = env.category === "event" ? ["multi", "coop"] : env.category === "any" ? ["duel", "multi", "coop"] : ["duel"];
    // category "any" (the arcade): a duel is played by two of the players, the other games by all of them
    const seats = (def) => (env.category === "any" && def.category === "duel" ? 2 : env.players);
    let pool = list().filter((def) => wanted.includes(def.category) && cfg.enabled[def.key] && cfg.weights[def.key] > 0
      && seats(def) >= def.minPlayers && seats(def) <= def.maxPlayers
      && !(env.remote && !def.input.remote) && !(env.camera && !def.input.camera) && !(env.dartpad && !def.input.dartpad));
    const fresh = pool.filter((def) => !recent.includes(def.key));
    if (fresh.length) pool = fresh; // everything was seen recently: the protection gives way instead of blocking the card
    return pool;
  }

  /** Draw one handler by weight (weights are per category, so more games never raise the number of duel or event cards). */
  function pickGame(config, env, rand) {
    const cfg = config && config.enabled ? config : normalizeConfig(config);
    return pickFrom(eligible(cfg, env), cfg.weights, rand);
  }

  /** Draw from an already eligible pool using the supplied seeded random source. */
  function pickFrom(pool, weights, rand) {
    if (!pool.length) return null;
    const total = pool.reduce((sum, def) => sum + weights[def.key], 0);
    let roll = rand() * total;
    for (const def of pool) {
      roll -= weights[def.key];
      if (roll < 0) return def;
    }
    return pool[pool.length - 1];
  }

  // ------------------------------------------------------------------ life cycle
  /**
   * A new minigame in the introduction stage.
   * options: {players: [host indexes], names: [..], config: normalised config (or null), params: overrides, seed, assist: [..], context: {..}}.
   */
  function create(idOrKey, options = {}) {
    const def = get(idOrKey);
    if (!def) throw new Error("Unknown minigame");
    const players = (options.players || []).slice();
    const cfg = options.config || null;
    const m = {
      v: 1, id: def.id, key: def.key, category: def.category, stage: "intro", n: players.length, players,
      names: players.map((p, i) => String((options.names || [])[i] ?? `Player ${i + 1}`)),
      params: normalizeParams(def, { ...((cfg && cfg.params && cfg.params[def.key]) || {}), ...(options.params || {}) }),
      assist: players.map((_, i) => clampInt((options.assist || [])[i], -1, 1, 0)),
      fair: cfg ? cfg.fair : true,
      rng: (options.seed === undefined ? Math.floor(Math.random() * 4294967296) : options.seed) >>> 0,
      context: options.context && typeof options.context === "object" ? clone(options.context) : {},
      throws: 0, active: null, data: {}, done: false, result: null, last: null, log: [], inputs: [],
    };
    m.seed = m.rng;
    def.init(m);
    return m;
  }

  /** Remember an event of the game (the screen and the sounds read the recent ones from m.log). */
  function note(m, type, data = {}) {
    m.log.push({ type, ...data });
    if (m.log.length > LOG_SIZE) m.log.splice(0, m.log.length - LOG_SIZE);
  }

  /** The introduction was confirmed (Ready): the game starts. */
  function ready(m) {
    if (m.stage !== "intro") return { ok: false, reason: "not-intro" };
    m.stage = "play";
    (m.inputs ??= []).push(["ready"]);
    const def = get(m.id);
    if (def.start) def.start(m);
    return { ok: true };
  }

  /** Decide the game: exactly once. A draw has no winners. */
  function finish(m, outcome = {}) {
    if (m.done) return m.result;
    const slots = Array.from({ length: m.n }, (_, i) => i);
    const winners = outcome.draw ? [] : (outcome.winners || []).filter((s) => slots.includes(s));
    const losers = outcome.losers ? outcome.losers.filter((s) => slots.includes(s)) : outcome.draw ? [] : slots.filter((s) => !winners.includes(s));
    m.done = true;
    m.stage = "done";
    m.active = null;
    m.result = {
      winners, losers, draw: Boolean(outcome.draw) || winners.length === 0,
      scores: outcome.scores || null, contributions: outcome.contributions || null, note: outcome.note || null,
      extra: outcome.extra || null, cancelled: Boolean(outcome.cancelled),
    };
    note(m, "finish", { winners });
    return m.result;
  }

  /** The game is cancelled (a draw: nobody gets a reward). */
  function cancel(m, why) {
    if (!m.done) (m.inputs ??= []).push(["cancel", why ?? null]);
    return finish(m, { draw: true, cancelled: true, note: T(why || "The minigame was cancelled") });
  }

  /** One dart of the active participant. Returns {ok, dart} or {ok: false, reason}. */
  function dart(m, input) {
    if (m.stage !== "play") return { ok: false, reason: "not-playing" };
    if (m.done) return { ok: false, reason: "done" };
    const d = normalizeDart(input);
    if (!d) return { ok: false, reason: "invalid-dart" };
    const def = get(m.id);
    const slot = m.active;
    m.throws++;
    const last = m.last;
    m.last = { slot, dart: d };
    const answer = def.dart(m, d);
    if (answer && answer.ok === false) {
      m.throws--;
      m.last = last;
      return answer;
    }
    (m.inputs ??= []).push(d.dist === null ? ["dart", slot, d.n, d.m] : ["dart", slot, d.n, d.m, d.dist]);
    if (!m.done && m.throws >= HARD_THROW_LIMIT) cancel(m, "The minigame was stopped: too many throws");
    return { ok: true, dart: d, effect: answer?.effect };
  }

  /** A non-dart input (see view().input). Returns {ok} or {ok: false, reason}. */
  function action(m, name, payload) {
    if (m.stage !== "play" || m.done) return { ok: false, reason: "not-playing" };
    const def = get(m.id);
    if (!def.action) return { ok: false, reason: "no-action" };
    const slot = m.active;
    const answer = def.action(m, String(name), payload);
    if (answer?.ok === false) return answer;
    (m.inputs ??= []).push(["action", slot, String(name), payload ?? null]);
    return { ok: true };
  }

  /** A participant left (disconnected remote player, a card removed): see the handler, default: the opponent of a duel wins, else a draw. */
  function forfeit(m, slot) {
    if (m.done) return m.result;
    if (!Number.isInteger(slot) || slot < 0 || slot >= m.n) return null;
    const forfeits = m.forfeits ??= [];
    if (forfeits.includes(slot)) return null;
    forfeits.push(slot);
    (m.inputs ??= []).push(["forfeit", slot]);
    const def = get(m.id);
    // a handler's forfeit returns true when the game goes on without the participant (it removed him itself)
    const continues = def.forfeit ? def.forfeit(m, slot) === true : false;
    if (!m.done && !continues) {
      if (m.category === "duel" && m.n === 2) finish(m, { winners: [1 - slot], note: T("{name} left the game", { name: m.names[slot] }) });
      else cancel(m, "A player left the minigame");
    }
    return m.result;
  }

  /** The screen description: the handler's view plus the generic parts (stage, names, the introduction, the result). */
  function view(m) {
    const def = get(m.id);
    const body = def.view(m) || {};
    const input = body.input || {};
    const playing = m.stage === "play" && !m.done;
    return {
      id: m.id, key: m.key, name: def.name, category: m.category, art: def.art, stage: m.stage, n: m.n, names: m.names, players: m.players,
      summary: def.summary || "", rules: def.rules || [], difficulty: def.difficulty, params: m.params,
      prompt: body.prompt || null, hint: body.hint || null,
      active: playing ? (body.active === undefined ? m.active : body.active) : null,
      slots: body.slots || [], widgets: body.widgets || [],
      input: {
        dart: playing && Boolean(input.dart),
        choices: playing ? input.choices || [] : [],
        buttons: playing ? input.buttons || [] : [],
      },
      result: m.result,
      last: m.last,
      forfeits: m.forfeits || [],
    };
  }

  const api = {
    BOARD, BULL, RED_NUMBERS, MULT, DART_SCORES, FREQUENCY, EVENT_SHARE, OPPONENT_MODES, REWARD_TYPES, DEFAULT_REWARD_POINTS,
    T, clone, clampInt,
    normalizeDart, scoreOf, isMiss, isBull, isInnerBull, isDouble, isTriple, colourOf, boardIndex, boardStep, boardDistance, dartsFor, canCheckout,
    random, randomInt, randomNumber, pick, shuffle, distinctNumbers,
    register, list, get, normalizeParams, normalizeConfig, eligible, pickGame, pickFrom,
    create, ready, dart, action, finish, cancel, forfeit, view, note,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Minigames = api;
})(typeof window !== "undefined" ? window : globalThis);
