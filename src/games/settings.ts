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

import { jsonObject } from "../api/request-json.js";
import { HttpError } from "../server/http-error.js";
import { legacyBool, legacyInt, legacyText } from "../services/legacy-scalars.js";

const connectDefault = {
  rows: 4, columns: 5, singles: true, doubles: false, triples: false, multipliersCountAsSingles: true, multiStrike: false,
};
const cricketDefault = { variant: "standard", numbers: "classic", customNumbers: [20, 19, 18, 17, 16, 15], bullLast: false };
const aroundDefault = { direction: "ascending", bull: true, announcements: "off" };

// Dart Royale (js/royale.js normalizeConfig has the same limits; the client expands the deck of a preset itself)
const royaleCardTypes = [
  "number", "bull", "doubleHit", "tripleHit", "doubleChallenge", "tripleChallenge", "wildcard", "bonus", "x2", "x3", "shield",
  "secondChance", "jackpot", "insurance", "freeze", "prison", "tax", "halfIt", "thief", "forcedPlay", "highRisk", "steal5", "steal10",
  "duel", "robinHood", "lock", "gift", "revenge", "gamble", "miniDuel", "miniEvent",
];
const royalePresets = ["family", "classic", "casino", "expert", "custom"];
const royaleDefault = {
  preset: "classic", mode: "rounds", rounds: 10, target: 100, lives: 3, maxRounds: 30, attempts: 1, cards: null, disabled: [] as string[],
  reward: { base: 1, step: 1 }, potLimit: 0, rotation: "fixed", tiebreak: "suddenDeath", humor: false, handicaps: {} as Record<string, unknown>,
  minigames: {} as Record<string, unknown>, arcade: { mode: "single", game: "", rounds: 5, games: [] as string[] },
};
const minigameFrequencies = ["off", "occasional", "balanced", "party", "madness"];
const minigameOpponents = ["manual", "random", "leader", "nearest", "leastRecent"];
const minigameRewards = ["standard", "highStakes", "jackpot", "steal", "doubleOrNothing", "shield", "survival", "coop"];
const minigameKey = /^[A-Za-z0-9]{1,30}$/;

function configObject(input: unknown, strict: boolean, message = "Invalid input data"): Record<string, unknown> {
  let value = input;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { value = null; }
  }
  if (strict && (value === null || typeof value !== "object")) throw new HttpError(400, message);
  return jsonObject(value);
}

function cleanConnect(input: unknown, strict: boolean) {
  const config = configObject(input, strict);
  const result = { ...connectDefault };
  for (const field of ["rows", "columns"] as const) {
    if (!Object.hasOwn(config, field)) continue;
    const size = legacyInt(config[field]);
    if (size !== undefined && size >= 4 && size <= 8) result[field] = size;
    else if (strict) throw new HttpError(400, "Invalid input data");
  }
  for (const field of ["singles", "doubles", "triples", "multipliersCountAsSingles", "multiStrike"] as const) {
    if (!Object.hasOwn(config, field)) continue;
    const value = legacyBool(config[field]);
    if (value !== undefined) result[field] = value;
    else if (strict) throw new HttpError(400, "Invalid input data");
  }
  if (result.multiStrike) result.multipliersCountAsSingles = true;
  if (!result.singles && !result.doubles && !result.triples) {
    if (strict) throw new HttpError(400, "Invalid input data");
    result.singles = true;
  }
  return result;
}

// Cricket: {variant, numbers: classic | custom | random, customNumbers: six different numbers 1-20 (highest first), bullLast}.
// The same rules as Cricket.normalizeConfig (js/cricket.js). Strict (a request): invalid values are refused; otherwise they fall back.
function cleanCricket(input: unknown, strict: boolean) {
  const config = configObject(input, strict);
  const result: { variant: string; numbers: string; customNumbers: number[]; bullLast: boolean } = {
    ...cricketDefault, customNumbers: [...cricketDefault.customNumbers],
  };
  const refuse = () => { if (strict) throw new HttpError(400, "Invalid input data"); };

  if (Object.hasOwn(config, "variant")) {
    const value = config.variant;
    const variant = typeof value === "string" ? value.replace(/[^A-Za-z]/g, "").toLowerCase() : "";
    if (["standard", "cutthroat", "noscore"].includes(variant)) result.variant = variant;
    else refuse();
  }
  if (Object.hasOwn(config, "numbers")) {
    const mode = typeof config.numbers === "string" ? config.numbers.toLowerCase() : "";
    if (["classic", "custom", "random"].includes(mode)) result.numbers = mode;
    else refuse();
  }
  let customValid = false;
  if (Object.hasOwn(config, "customNumbers")) {
    const list = Array.isArray(config.customNumbers) ? [...new Set(config.customNumbers.map(Number))] : [];
    if (list.length === 6 && list.every(n => Number.isInteger(n) && n >= 1 && n <= 20)) {
      result.customNumbers = list.sort((a, b) => b - a);
      customValid = true;
    } else refuse();
  }
  if (Object.hasOwn(config, "bullLast")) {
    const value = legacyBool(config.bullLast);
    if (value !== undefined) result.bullLast = value;
    else refuse();
  }
  // a custom game needs its six numbers
  if (result.numbers === "custom" && !customValid) result.numbers = "classic";
  return result;
}

/** An integer of the input within the limits; a value outside is refused (strict, a request) or replaced by the fallback. */
function limited(input: unknown, min: number, max: number, fallback: number, strict: boolean): number {
  if (input === undefined) return fallback;
  const value = legacyInt(input);
  if (value !== undefined && value >= min && value <= max) return value;
  if (strict) throw new HttpError(400, "Invalid Dart Royale settings");
  return fallback;
}

/**
 * The minigame settings (js/minigames/core.js normalizeConfig has the same limits and fills in the defaults of every game): frequency,
 * cooldown, limits, opponent mode, rewards, and per game enabled / weight / parameters / reward. Only the shape is checked here: the
 * server does not know the games, so keys are limited to simple names and values to numbers, booleans and short words. A request
 * (strict) with an invalid value is refused; stored settings are cleaned.
 */
function cleanMinigames(input: unknown, strict: boolean): Record<string, unknown> {
  const config = jsonObject(input);
  const result: Record<string, unknown> = {};
  const refuse = () => { if (strict) throw new HttpError(400, "Invalid Dart Royale settings"); };
  const choice = (name: string, allowed: string[]) => {
    if (!Object.hasOwn(config, name)) return;
    if (allowed.includes(config[name] as string)) result[name] = config[name];
    else refuse();
  };
  const number = (name: string, min: number, max: number) => {
    if (!Object.hasOwn(config, name)) return;
    const value = legacyInt(config[name]);
    if (value !== undefined && value >= min && value <= max) result[name] = value;
    else refuse();
  };
  choice("frequency", minigameFrequencies);
  choice("opponent", minigameOpponents);
  choice("duelReward", minigameRewards);
  choice("eventReward", ["standard", "highStakes", "jackpot"]);
  number("cooldown", 0, 20);
  number("maxPerRound", 0, 20);
  number("repeatProtection", 0, 20);
  number("autoReady", 0, 30);
  if (Object.hasOwn(config, "fair")) {
    const value = legacyBool(config.fair);
    if (value !== undefined) result.fair = value;
    else refuse();
  }
  const points = jsonObject(config.points);
  result.points = Object.fromEntries(["standard", "highStakes", "jackpot", "steal", "coop"]
    .filter(name => Object.hasOwn(points, name)).map(name => [name, limited(points[name], 1, 100, 5, strict)]));
  const perGame = (name: string, clean: (value: unknown) => unknown) => {
    const source = jsonObject(config[name]);
    result[name] = Object.fromEntries(Object.entries(source).slice(0, 60).filter(([key]) => minigameKey.test(key))
      .map(([key, value]) => [key, clean(value)]).filter(([, value]) => value !== undefined));
  };
  perGame("enabled", value => (legacyBool(value) === undefined ? undefined : legacyBool(value)));
  perGame("weights", value => { const n = legacyInt(value); return n !== undefined && n >= 0 && n <= 100 ? n : undefined; });
  perGame("rewardOf", value => (minigameRewards.includes(value as string) ? value : undefined));
  perGame("params", value => {
    const params = jsonObject(value);
    return Object.fromEntries(Object.entries(params).slice(0, 30).filter(([key]) => minigameKey.test(key)).map(([key, entry]) => {
      if (typeof entry === "boolean") return [key, entry];
      if (typeof entry === "number" && Number.isFinite(entry)) return [key, Math.max(-100000, Math.min(100000, Math.trunc(entry)))];
      if (typeof entry === "string" && /^[A-Za-z0-9_-]{1,30}$/.test(entry)) return [key, entry];
      return [key, undefined];
    }).filter(([, entry]) => entry !== undefined));
  });
  const difficulty = jsonObject(config.difficulty);
  result.difficulty = Object.fromEntries(Object.entries(difficulty).slice(0, 100)
    .filter(([id, level]) => /^\d{1,9}$/.test(id) && [-1, 1].includes(Number(level))).map(([id, level]) => [id, Number(level)]));
  return result;
}

/** The Minigame Arcade (standalone minigames without Dart Royale): one game or a random tournament of n minigames. */
function cleanArcade(input: unknown, strict: boolean) {
  const config = jsonObject(input);
  const result = { ...royaleDefault.arcade, games: [] as string[] };
  if (Object.hasOwn(config, "mode")) {
    if (["single", "tournament"].includes(config.mode as string)) result.mode = config.mode as string;
    else if (strict) throw new HttpError(400, "Invalid Dart Royale settings");
  }
  if (typeof config.game === "string" && (config.game === "" || minigameKey.test(config.game))) result.game = config.game;
  else if (config.game !== undefined && strict) throw new HttpError(400, "Invalid Dart Royale settings");
  result.rounds = limited(config.rounds, 1, 30, royaleDefault.arcade.rounds, strict);
  if (Array.isArray(config.games)) result.games = [...new Set(config.games.filter((key): key is string => typeof key === "string" && minigameKey.test(key)))].slice(0, 40);
  return result;
}

/** The settings of Dart Royale: modes, limits, deck quantities, handicaps. Same rules as Royale.normalizeConfig (js/royale.js). */
function cleanRoyale(input: unknown, strict: boolean) {
  const message = "Invalid Dart Royale settings";
  const config = configObject(input, strict, message);
  const refuse = () => { if (strict) throw new HttpError(400, message); };
  const result = { ...royaleDefault, reward: { ...royaleDefault.reward }, disabled: [] as string[], handicaps: {} as Record<string, unknown> };
  result.minigames = cleanMinigames(config.minigames, strict);
  result.arcade = cleanArcade(config.arcade, strict);
  if (Object.hasOwn(config, "preset")) {
    if (royalePresets.includes(config.preset as string)) result.preset = config.preset as string;
    else refuse();
  }
  if (Object.hasOwn(config, "mode")) {
    if (["rounds", "target", "survival"].includes(config.mode as string)) result.mode = config.mode as string;
    else refuse();
  }
  result.rounds = limited(config.rounds, 1, 50, royaleDefault.rounds, strict);
  result.target = limited(config.target, 10, 1000, royaleDefault.target, strict);
  result.lives = limited(config.lives, 1, 10, royaleDefault.lives, strict);
  result.maxRounds = limited(config.maxRounds, 5, 100, royaleDefault.maxRounds, strict);
  result.attempts = limited(config.attempts, 1, 5, result.preset === "family" ? 3 : 1, strict);
  result.potLimit = limited(config.potLimit, 0, 10000, 0, strict);
  const reward = jsonObject(config.reward);
  result.reward = { base: limited(reward.base, 1, 20, 1, strict), step: limited(reward.step, 0, 20, 1, strict) };
  // Accept the old setting from previous clients while keeping the player list in order across rounds.
  if (Object.hasOwn(config, "rotation") && !["rotate", "fixed", "random"].includes(config.rotation as string)) refuse();
  if (Object.hasOwn(config, "tiebreak")) {
    if (["suddenDeath", "shared"].includes(config.tiebreak as string)) result.tiebreak = config.tiebreak as string;
    else refuse();
  }
  if (Object.hasOwn(config, "humor")) {
    const value = legacyBool(config.humor);
    if (value !== undefined) result.humor = value;
    else refuse();
  }
  if (config.cards !== undefined && config.cards !== null) {
    const cards = jsonObject(config.cards);
    result.cards = Object.fromEntries(royaleCardTypes.map(type => [type, limited(cards[type], 0, 500, 0, strict)])) as never;
  }
  if (Array.isArray(config.disabled)) {
    result.disabled = [...new Set(config.disabled.filter((type): type is string => royaleCardTypes.includes(type as string)))];
  }
  const handicaps = jsonObject(config.handicaps);
  for (const [id, entry] of Object.entries(handicaps)) {
    if (!/^\d{1,9}$/.test(id)) { refuse(); continue; }
    const values = jsonObject(entry);
    const points = limited(values.points, 0, 1000, 0, strict);
    const attempts = values.attempts === null || values.attempts === undefined || values.attempts === "" ? null : limited(values.attempts, 1, 5, 1, strict);
    if (points > 0 || attempts !== null) result.handicaps[id] = { points, attempts };
  }
  return result;
}

function cleanAround(input: unknown, strict: boolean) {
  const message = "Invalid Around the World settings";
  const config = configObject(input, strict, message);
  const options = { direction: ["ascending", "descending"], bull: [true, false], announcements: ["off", "turn", "target"] };
  const result = { ...aroundDefault };
  for (const field of ["direction", "bull", "announcements"] as const) {
    if (!Object.hasOwn(config, field)) continue;
    const value = config[field];
    if (!(options[field] as unknown[]).includes(value)) {
      if (strict) throw new HttpError(400, message);
      continue;
    }
    if (field === "bull") result.bull = value as boolean;
    else result[field] = value as string;
  }
  return result;
}

export function normalizedSettings(row: Record<string, unknown> | undefined) {
  const configs = {
    email_summary: Number(row?.email_summary ?? 0),
    bull_off: Number(row?.bull_off ?? 0),
    connect_config: cleanConnect(row?.connect_config, false),
    cricket_config: cleanCricket(row?.cricket_config, false),
    around_config: cleanAround(row?.around_config, false),
    royale_config: cleanRoyale(row?.royale_config, false),
  };
  if (row) return { ...row, ...configs };
  return {
    gameType: "501", checkinRule: "Straight", checkoutRule: "Straight", sets: 1, legs: 1, gameFormat: "First To",
    speechLanguage: "English", speechType: "WAV", ...configs,
  };
}

export function updatedSettings(input: Record<string, unknown>, row: Record<string, unknown> = {}) {
  function label(key: string, field: string, fallback: string): string {
    const value = legacyText(input[key] ?? row[field] ?? fallback).trim();
    if (!/^[\p{L}\p{N} ._-]{1,20}$/u.test(value)) throw new HttpError(400, "Invalid input data");
    return value;
  }
  const gameType = label("gameType", "game_type", "501");
  const checkin = label("checkinRule", "checkin_rule", "Straight");
  const checkout = label("checkoutRule", "checkout_rule", "Straight");
  const gameFormat = label("gameFormat", "game_format", "First to");
  const language = label("speechLanguage", "speech_language", "English");
  const speechType = label("speechType", "speech_type", "WAV");
  const sets = legacyInt(input.sets ?? row.sets ?? 1);
  const legs = legacyInt(input.legs ?? row.legs ?? 1);
  if (sets === undefined || legs === undefined) throw new HttpError(400, "Invalid input data");
  const email = Object.hasOwn(input, "emailSummary") ? Number(legacyBool(input.emailSummary) ?? false) : Number(row.email_summary ?? 0);
  let bullOff = Number(row.bull_off ?? 0);
  if (Object.hasOwn(input, "bullOff")) {
    const value = legacyBool(input.bullOff);
    if (value === undefined) throw new HttpError(400, "Invalid input data");
    bullOff = Number(value);
  }
  const connect = Object.hasOwn(input, "connectConfig")
    ? cleanConnect(input.connectConfig, true) : cleanConnect(row.connect_config, false);
  const cricket = Object.hasOwn(input, "cricketConfig")
    ? cleanCricket(input.cricketConfig, true) : cleanCricket(row.cricket_config, false);
  const around = Object.hasOwn(input, "aroundConfig")
    ? cleanAround(input.aroundConfig, true) : cleanAround(row.around_config, false);
  const royale = Object.hasOwn(input, "royaleConfig")
    ? cleanRoyale(input.royaleConfig, true) : cleanRoyale(row.royale_config, false);
  return [gameType, checkin, checkout, sets, legs, gameFormat, language, speechType,
    email, JSON.stringify(connect), JSON.stringify(cricket), JSON.stringify(around), bullOff, JSON.stringify(royale)];
}
