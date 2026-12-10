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

// Dart Royale balancing simulator: the recommendations. buildRecommendations() reads a simulation result and applies a fixed list of
// rules with fixed thresholds (THRESHOLDS below, documented in docs/royale-simulator.md); the same result always gives the same text.
// The recommendations only SUGGEST changes of the deck or the default configuration. Nothing here (or anywhere in the simulator)
// changes a configuration: the person who balances the game decides.
"use strict";

const { PROFILES } = require("./bots.js");

const NOTICE = "These recommendations are suggestions only. The simulator never changes the configuration or the deck; every change is made by hand.";

/**
 * All thresholds of the rules in one place. "unit" below is the average number of points a player banks per turn in the main block:
 * card effects are compared to it, so the rules work for every deck size and reward setting.
 */
const THRESHOLDS = {
  minGames: 2000, // fewer games in the main block: only a warning that the figures are noisy
  minCardDraws: 1000, // a card needs this many draws (by continuing) before a card rule applies
  strongestBustLow: 0.2, // the strongest profile of the lineup busts in fewer turns than this: the game is too safe
  strongestBustHigh: 0.5, // ... in more turns than this: even the best player is punished too often
  weakestBustHigh: 0.9, // the weakest profile busts in more turns than this: no fun for beginners
  cardStrongUnits: 1.2, // a positive / interactive card that is worth this many units more than the average card is too strong
  cardWeakUnits: -0.5, // a positive / interactive / freeze card that is worth less than this many units against the average card is weak
  negativeHarmlessUnits: -0.15, // a negative card that costs less than this many units against the average card hardly hurts
  negativeNotableUnits: -1.0, // a negative card that costs more than this many units is reported with its numbers
  hardThrowBust: 0.6, // a special throwing card that busts in more than this share of its draws works like a negative card
  seatMinDifference: 0.01, // the starting player wins this much (absolute) more or less than 1 / players ...
  seatMinZ: 3, // ... and the difference is at least this many standard errors: a real starting-player effect
  skillLow: 0.1, // less than this share of the win variance explained by skill / strategy: luck decides
  skillHigh: 0.6, // more than this share: skill decides almost everything
  strongVsWeakHigh: 0.99, // the expert wins more than this against the beginner: the beginner has no chance
  strongVsWeakLow: 0.65, // ... less than this: skill hardly matters
  riskHigh: 0.7, // aggressive + reckless win more than this share among the four fixed strategies: risk is over-rewarded
  riskLow: 0.3, // ... less than this share: risk is over-punished
  targetRoundsLong: 20, // target mode: more rounds than this on average is a long game
  targetRoundsShort: 4, // ... fewer rounds than this a very short game
  suddenDeathHigh: 0.1, // more than this share of the games needs a sudden death
};

const pct = (value, digits = 1) => `${(100 * value).toFixed(digits)}%`;
const num = (value, digits = 1) => value.toFixed(digits);
const signed = (value, digits = 1) => `${value >= 0 ? "+" : "-"}${Math.abs(value).toFixed(digits)}`;

/** A recommendation: severity is "warning" (a change is suggested), "info" (a fact worth knowing) or "ok" (nothing to change). */
const rec = (id, severity, area, text) => ({ id, severity, area, text });

/** The quantity of a card in the deck table of the result. */
const quantityOf = (result, type) => (result.deck.find((card) => card.type === type) || { quantity: 0 }).quantity;

/** A text for a card quantity change by about a quarter, always at least one card. */
function changeBy(quantity, direction) {
  const step = Math.max(1, Math.round(quantity * 0.25));
  if (direction > 0) return `raise the quantity from ${quantity} to ${quantity + step}`;
  return quantity - step <= 0 ? `remove the card (quantity ${quantity} to 0)` : `lower the quantity from ${quantity} to ${quantity - step}`;
}

// ------------------------------------------------------------------ the rules
// Every rule is a function (result) => recommendation[]; it returns nothing when its data is missing (a run with --no-blocks).

/** Too few games for reliable figures. */
function ruleSampleSize(result) {
  if (result.main.games >= THRESHOLDS.minGames) return [];
  return [rec("sample-size", "warning", "Reliability", `Only ${result.main.games} games were simulated (fewer than ${THRESHOLDS.minGames}): all figures are noisy. Run at least 10000 games before changing anything.`)];
}

/** The bust rate of the strongest and the weakest profile of the lineup. */
function ruleBustRates(result) {
  const rows = result.main.byProfile.slice().sort((a, b) => PROFILES[b.name].target - PROFILES[a.name].target);
  if (rows.length === 0) return [];
  const out = [];
  const strongest = rows[0];
  const weakest = rows[rows.length - 1];
  if (strongest.bustRate < THRESHOLDS.strongestBustLow) {
    out.push(rec("bust-strongest-low", "warning", "Difficulty", `Bust rate of ${strongest.name} is ${pct(strongest.bustRate)} of the turns (below ${pct(THRESHOLDS.strongestBustLow, 0)}): the strongest players are hardly challenged. Consider more negative or throwing cards (e.g. Prison: ${changeBy(quantityOf(result, "prison"), 1)}) or fewer protection cards (Shield ${quantityOf(result, "shield")}, Second Chance ${quantityOf(result, "secondChance")}).`));
  } else if (strongest.bustRate > THRESHOLDS.strongestBustHigh) {
    out.push(rec("bust-strongest-high", "warning", "Difficulty", `Bust rate of ${strongest.name} is ${pct(strongest.bustRate)} of the turns (above ${pct(THRESHOLDS.strongestBustHigh, 0)}): even the strongest players lose their pot in every second turn. Consider fewer special throwing cards, more protection (Shield: ${changeBy(quantityOf(result, "shield"), 1)}) or more attempts per target.`));
  } else {
    out.push(rec("bust-strongest-ok", "ok", "Difficulty", `Bust rate of ${strongest.name} is ${pct(strongest.bustRate)} of the turns: within ${pct(THRESHOLDS.strongestBustLow, 0)}-${pct(THRESHOLDS.strongestBustHigh, 0)}, nothing to change.`));
  }
  if (rows.length > 1 && weakest.bustRate > THRESHOLDS.weakestBustHigh) {
    out.push(rec("bust-weakest-high", "warning", "Difficulty", `Bust rate of ${weakest.name} is ${pct(weakest.bustRate)} of the turns (above ${pct(THRESHOLDS.weakestBustHigh, 0)}): weak players almost never bank. Consider the Family preset (3 attempts per target), a handicap with extra attempts, or more Shield / Second Chance cards.`));
  }
  return out;
}

/** What every card does to the turn of the player who draws it, against the average card. */
function ruleCards(result) {
  const main = result.main;
  const unit = Math.max(1, main.overall.avgPointsPerTurn);
  const out = [];
  for (const card of main.cards) {
    if (card.n < THRESHOLDS.minCardDraws) continue;
    const info = result.deck.find((entry) => entry.type === card.type);
    if (!info || info.quantity === 0) continue;
    const average = card.final / card.n;
    const effect = average - main.baseline.avgFinal;
    const units = effect / unit;
    const perGame = card.drawn / main.games;
    const category = info.category;
    const outcome = `the turn ends with ${signed(average)} points against ${signed(main.baseline.avgFinal)} for an average card (${signed(effect)})`;
    const facts = `drawn ${num(perGame, 2)} times per game, ${outcome}`;
    if ((category === "positive" || category === "interactive") && units >= THRESHOLDS.cardStrongUnits) {
      const quantityText = info.quantity > 1 ? changeBy(info.quantity, -1) : "it is a single card: consider a smaller value instead";
      out.push(rec(`card-strong-${card.type}`, "warning", "Cards", `${info.title} (${card.type}) is very strong: ${facts}, worth ${num(units)} turns of points. Suggestion: ${quantityText}.`));
    } else if ((category === "positive" || category === "interactive" || category === "freeze") && units <= THRESHOLDS.cardWeakUnits) {
      const what = category === "freeze" ? "The turn ends with the pot banked, but the average card adds more than that: players do not gain from it" : "It is worth less than the average card";
      out.push(rec(`card-weak-${card.type}`, "warning", "Cards", `${info.title} (${card.type}) is weak: ${facts}. ${what}. Suggestion: ${changeBy(info.quantity, -1)} or make the card more rewarding.`));
    } else if (category === "negative" && units >= THRESHOLDS.negativeHarmlessUnits) {
      out.push(rec(`card-harmless-${card.type}`, "warning", "Cards", `${info.title} (${card.type}) hardly hurts: ${facts}. Suggestion: ${changeBy(info.quantity, 1)} or make it more severe.`));
    } else if (category === "negative" && units <= THRESHOLDS.negativeNotableUnits) {
      out.push(rec(`card-costly-${card.type}`, "info", "Cards", `${info.title} (${card.type}) is drawn ${num(perGame, 2)} times per game; a player who draws it ends the turn with ${num(Math.abs(effect))} points less than with an average card (turn result ${signed(average)} against ${signed(main.baseline.avgFinal)}). If that feels too harsh, ${changeBy(info.quantity, -1)}.`));
    }
    if (category === "throwing" && card.type !== "number" && card.bustDirect / card.n >= THRESHOLDS.hardThrowBust) {
      out.push(rec(`throw-hard-${card.type}`, "info", "Cards", `${info.title} (${card.type}) busts ${pct(card.bustDirect / card.n)} of its draws: for most players it works like a negative card. Suggestion: ${changeBy(info.quantity, -1)} or allow an extra attempt.`));
    }
  }
  return out;
}

/** The advantage of the starting player (the identical-players block). */
function ruleStartingPlayer(result) {
  const equal = result.equal;
  if (!equal) return [];
  const { difference, standardError, starterWinRate, fair, bestSeat, worstSeat } = equal.seatAdvantage;
  const significant = Math.abs(difference) >= THRESHOLDS.seatMinDifference && Math.abs(difference) >= THRESHOLDS.seatMinZ * standardError;
  const figures = `the starter wins ${pct(starterWinRate)} against ${pct(fair)} fair, +-${pct(2 * standardError)} at 95%; best seat ${bestSeat + 1} with ${pct(equal.seats[bestSeat].winRate)}, worst seat ${worstSeat + 1} with ${pct(equal.seats[worstSeat].winRate)}`;
  if (!significant) return [rec("seat-ok", "ok", "Fairness", `Starting-player advantage is ${signed(100 * difference)} percentage points (${figures}): no significant effect.`)];
  const advice = difference > 0
    ? (result.config.mode === "target" ? "The target mode ends after a full round, so the starter's lead comes from the sudden death or the rotation: use the rotating start (rotation \"rotate\") and the shared tiebreak." : "Use the rotating start (rotation \"rotate\"), or more rounds so that every seat starts equally often.")
    : "The starting player is at a disadvantage: check the rotation of the starter and the tiebreak (the last seat decides the sudden death).";
  return [rec("seat-advantage", "warning", "Fairness", `Starting-player advantage is ${signed(100 * difference)} percentage points (${figures}). ${advice}`)];
}

/** Skill against luck: the variance explained by the lineup and the expert against the beginner. */
function ruleSkillLuck(result) {
  const out = [];
  const lineupDiffers = new Set(result.main.entries.map((entry) => entry.key)).size > 1;
  const explained = result.skillLuck.explainedByEntry;
  if (lineupDiffers) {
    if (explained < THRESHOLDS.skillLow) out.push(rec("skill-low", "warning", "Skill and luck", `Only ${pct(explained)} of the win variance is explained by skill and strategy (below ${pct(THRESHOLDS.skillLow, 0)}): luck decides. Consider fewer luck cards (Jackpot ${quantityOf(result, "jackpot")}, Multiplier x3 ${quantityOf(result, "x3")}) or more rounds.`));
    else if (explained > THRESHOLDS.skillHigh) out.push(rec("skill-high", "info", "Skill and luck", `${pct(explained)} of the win variance is explained by skill and strategy (above ${pct(THRESHOLDS.skillHigh, 0)}): the better player almost always wins. That is fine for experts; for mixed groups use handicaps (extra attempts or start points) or fewer rounds.`));
    else out.push(rec("skill-ok", "ok", "Skill and luck", `${pct(explained)} of the win variance is explained by skill and strategy: a healthy mix of skill and luck.`));
  }
  const h2h = result.headToHead[0];
  if (h2h) {
    const rate = h2h.aWinRate;
    if (rate > THRESHOLDS.strongVsWeakHigh) out.push(rec("expert-beginner-high", "warning", "Skill and luck", `${h2h.a} beats ${h2h.b} in ${pct(rate)} of the games (above ${pct(THRESHOLDS.strongVsWeakHigh, 0)}): the weaker player has no chance. Consider handicaps, the Family preset for mixed groups, fewer rounds or more luck cards.`));
    else if (rate < THRESHOLDS.strongVsWeakLow) out.push(rec("expert-beginner-low", "warning", "Skill and luck", `${h2h.a} beats ${h2h.b} in only ${pct(rate)} of the games (below ${pct(THRESHOLDS.strongVsWeakLow, 0)}): skill hardly matters. Consider fewer luck cards or more rounds.`));
    else out.push(rec("expert-beginner-ok", "ok", "Skill and luck", `${h2h.a} beats ${h2h.b} in ${pct(rate)} of the games: skill matters and the weaker player keeps a chance.`));
  }
  return out;
}

/** Does the deck reward or punish risk? (the strategy block: equal skill, all strategies). */
function ruleRisk(result) {
  const block = result.strategies;
  if (!block) return [];
  const rate = (name) => (block.entries.find((entry) => entry.strategy === name) || { winRate: 0 }).winRate;
  const fixed = ["conservative", "balanced", "aggressive", "reckless"];
  const total = fixed.reduce((sum, name) => sum + rate(name), 0);
  if (total <= 0) return [];
  const risky = (rate("aggressive") + rate("reckless")) / total;
  const table = block.entries.map((entry) => `${entry.strategy} ${pct(entry.winRate)}`).join(", ");
  if (risky >= THRESHOLDS.riskHigh) {
    return [rec("risk-rewarded", "warning", "Strategy", `Risk is over-rewarded: at equal skill the aggressive and reckless strategies win ${pct(risky, 0)} of the games among the four fixed strategies (above ${pct(THRESHOLDS.riskHigh, 0)}); win rates: ${table}. Banking early almost never pays. Consider fewer Multiplier / Jackpot cards (x2 ${quantityOf(result, "x2")}, x3 ${quantityOf(result, "x3")}), more Prison / Half It cards, or a smaller reward step.`)];
  }
  if (risky <= THRESHOLDS.riskLow) {
    return [rec("risk-punished", "warning", "Strategy", `Risk is over-punished: at equal skill the aggressive and reckless strategies win only ${pct(risky, 0)} of the games among the four fixed strategies (below ${pct(THRESHOLDS.riskLow, 0)}); win rates: ${table}. Consider more Multiplier / Bonus cards or fewer Prison / Tax cards.`)];
  }
  return [rec("risk-ok", "ok", "Strategy", `Risk is balanced: the aggressive and reckless strategies win ${pct(risky, 0)} of the games among the four fixed strategies; win rates: ${table}.`)];
}

/** Game length: the rounds of a target game, the ties of a rounds game. */
function ruleDuration(result) {
  const out = [];
  const { game } = result.main;
  if (result.config.mode === "target") {
    if (game.avgRounds > THRESHOLDS.targetRoundsLong) out.push(rec("duration-long", "warning", "Duration", `A game to ${result.config.target} points takes ${num(game.avgRounds)} rounds on average (above ${THRESHOLDS.targetRoundsLong}): lower the target score or add more points to the deck (Bonus, Multipliers).`));
    else if (game.avgRounds < THRESHOLDS.targetRoundsShort) out.push(rec("duration-short", "warning", "Duration", `A game to ${result.config.target} points takes only ${num(game.avgRounds)} rounds on average (below ${THRESHOLDS.targetRoundsShort}): raise the target score.`));
    else out.push(rec("duration-ok", "ok", "Duration", `A game to ${result.config.target} points takes ${num(game.avgRounds)} rounds (${num(game.avgDartsPerPlayer)} darts per player) on average.`));
  } else {
    out.push(rec("duration-info", "info", "Duration", `A game takes ${num(game.avgRounds)} rounds, ${num(game.avgTurns)} turns and ${num(game.avgDarts)} darts (${num(game.avgDartsPerPlayer)} per player) on average.`));
  }
  if (game.suddenDeathShare > THRESHOLDS.suddenDeathHigh) {
    out.push(rec("sudden-death", "warning", "Ties", `${pct(game.suddenDeathShare)} of the games need a sudden death (above ${pct(THRESHOLDS.suddenDeathHigh, 0)}): scores are too close or too low. Consider the shared tiebreak, more rounds or larger rewards.`));
  }
  return out;
}

const RULES = [ruleSampleSize, ruleBustRates, ruleCards, ruleStartingPlayer, ruleSkillLuck, ruleRisk, ruleDuration];
const SEVERITY_ORDER = { warning: 0, info: 1, ok: 2 };

/**
 * The recommendations for a simulation result: warnings first (a change is suggested), then facts, then what is fine; within a
 * severity the order of the rules. Deterministic: the same result always gives the same list.
 * @param {object} result a result of simulate()
 * @returns {{id: string, severity: string, area: string, text: string}[]}
 */
function buildRecommendations(result) {
  const all = [];
  for (const rule of RULES) all.push(...rule(result));
  return all.map((item, index) => ({ item, index })).sort((a, b) => SEVERITY_ORDER[a.item.severity] - SEVERITY_ORDER[b.item.severity] || a.index - b.index).map(({ item }) => item);
}

module.exports = { buildRecommendations, THRESHOLDS, NOTICE, RULES };
