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

// Dart Royale balancing simulator: the metrics. A GameRecorder watches the actions of a simulated game (the events that the engine
// returns and the per-player statistics of Royale.playerReport) and adds them to the accumulators of a block of games; summarizeBlock()
// turns the accumulators into the plain, JSON-safe summary that the report and the recommendations use. Nothing here changes the
// game. See docs/royale-simulator.md ("Metrics") for the definitions.
"use strict";

const Royale = require("../../js/royale.js");

// ------------------------------------------------------------------ histogram of pots
/** The classes of the pot histograms (inclusive limits). */
const POT_BINS = [
  { label: "0", min: 0, max: 0 }, { label: "1-2", min: 1, max: 2 }, { label: "3-5", min: 3, max: 5 }, { label: "6-9", min: 6, max: 9 },
  { label: "10-14", min: 10, max: 14 }, { label: "15-19", min: 15, max: 19 }, { label: "20-29", min: 20, max: 29 },
  { label: "30-49", min: 30, max: 49 }, { label: "50-99", min: 50, max: 99 }, { label: "100+", min: 100, max: Infinity },
];

const newHistogram = () => ({ counts: POT_BINS.map(() => 0), n: 0, sum: 0, max: 0 });

/** Count a pot in a histogram. */
function addToHistogram(histogram, value) {
  let i = 0;
  while (i < POT_BINS.length - 1 && value > POT_BINS[i].max) i++;
  histogram.counts[i]++;
  histogram.n++;
  histogram.sum += value;
  if (value > histogram.max) histogram.max = value;
}

/** A histogram as plain data: the classes with counts and shares, the average and the largest value. */
function histogramSummary(histogram) {
  return {
    n: histogram.n,
    average: histogram.n ? histogram.sum / histogram.n : 0,
    max: histogram.max,
    bins: POT_BINS.map((bin, i) => ({ label: bin.label, count: histogram.counts[i], share: histogram.n ? histogram.counts[i] / histogram.n : 0 })),
  };
}

// ------------------------------------------------------------------ accumulators
const ENTRY_FIELDS = [
  "appearances", "wins", "winsSq", "turns", "busts", "banks", "continues", "freezes", "potBanked", "potLost", "darts", "normalThrows",
  "normalHits", "scoreSum", "scoreSq", "streakSum", "pointsStolen", "pointsStolenFrom", "prisons", "shieldsUsed",
  "minigames", "minigamesWon", "minigamesDrawn", "minigameDarts", "minigamePoints",
];
const newEntryAcc = () => {
  const acc = { streakMax: 0, potMax: 0, bankMax: 0 };
  for (const field of ENTRY_FIELDS) acc[field] = 0;
  return acc;
};

/** Add the counters of `from` to `into` (sums, and the maximum for the "max" fields). */
function mergeEntryAcc(into, from) {
  for (const field of ENTRY_FIELDS) into[field] += from[field];
  into.streakMax = Math.max(into.streakMax, from.streakMax);
  into.potMax = Math.max(into.potMax, from.potMax);
  into.bankMax = Math.max(into.bankMax, from.bankMax);
  return into;
}

const newCardAcc = () => ({ drawn: 0, n: 0, immediate: 0, final: 0, bustDirect: 0, bustAfter: 0 });
const newMiniAcc = () => ({ played: 0, draws: 0, cancelled: 0, throws: 0, maxThrows: 0, pointsAwarded: 0, pointsTaken: 0, firstSeatWins: 0 });

/**
 * The accumulators of a block of games with the same lineup.
 * @param {number} players seats per game
 * @param {number} entries number of lineup entries
 */
function newBlockStats(players, entries) {
  return {
    games: 0,
    entries: Array.from({ length: entries }, newEntryAcc),
    seats: Array.from({ length: players }, () => ({ games: 0, wins: 0, scoreSum: 0, scoreSq: 0 })),
    game: { turns: 0, rounds: 0, darts: 0, suddenDeath: 0, extraRounds: 0, shared: 0, tieLimit: 0, maxRounds: 0, maxTurns: 0 },
    bankPots: newHistogram(),
    bustPots: newHistogram(),
    cards: {},
    cardsDrawn: 0,
    minigames: {},
    minigamesSkipped: {},
  };
}

/**
 * Add the accumulators `from` (a chunk of games) to `into` (the block). Everything is a sum or a maximum, so a block can be computed
 * in chunks, in any process, and merged in a fixed order for the same result.
 * @returns {object} `into`
 */
function mergeBlockStats(into, from) {
  into.games += from.games;
  from.entries.forEach((acc, i) => mergeEntryAcc(into.entries[i], acc));
  from.seats.forEach((seat, i) => {
    for (const field of ["games", "wins", "scoreSum", "scoreSq"]) into.seats[i][field] += seat[field];
  });
  for (const [field, value] of Object.entries(from.game)) into.game[field] = field.startsWith("max") ? Math.max(into.game[field], value) : into.game[field] + value;
  for (const key of ["bankPots", "bustPots"]) {
    from[key].counts.forEach((count, i) => (into[key].counts[i] += count));
    into[key].n += from[key].n;
    into[key].sum += from[key].sum;
    into[key].max = Math.max(into[key].max, from[key].max);
  }
  for (const [type, acc] of Object.entries(from.cards)) {
    const target = into.cards[type] || (into.cards[type] = newCardAcc());
    for (const field of Object.keys(acc)) target[field] += acc[field];
  }
  into.cardsDrawn += from.cardsDrawn;
  for (const [key, acc] of Object.entries(from.minigames)) {
    const target = into.minigames[key] ??= newMiniAcc();
    for (const field of Object.keys(acc)) {
      target[field] = field === "maxThrows" ? Math.max(target[field], acc[field]) : target[field] + acc[field];
    }
  }
  for (const [key, count] of Object.entries(from.minigamesSkipped)) into.minigamesSkipped[key] = (into.minigamesSkipped[key] || 0) + count;
  return into;
}

// ------------------------------------------------------------------ recording a game
/**
 * Watches one game after the other and adds them to the block accumulators.
 * Usage: start(seatEntries); playGame(..., recorder); finish(state).
 */
class GameRecorder {
  /** @param {object} stats the accumulators from newBlockStats() */
  constructor(stats) {
    this.stats = stats;
    this.seatEntries = [];
    this.turnBanked = 0; // points banked in the current turn so far (bank, freeze and insurance)
    this.draws = []; // the cards that the current turn drew by CONTINUE: {type, before, immediate, direct}
    this.open = null; // the draw that is not resolved yet (its challenge is still being played)
    this.pendingBefore = null; // value (pot + banked this turn) just before a continue
  }

  /** Begin a game; seatEntries[seat] is the index of the lineup entry that sits on the seat. */
  start(seatEntries) {
    this.seatEntries = seatEntries;
    this.turnBanked = 0;
    this.draws.length = 0;
    this.open = null;
    this.pendingBefore = null;
  }

  /** Called just before the player continues: remember what the turn was worth, to measure what the next card does to it. */
  beforeContinue(state) {
    this.pendingBefore = state.pot + this.turnBanked;
  }

  /** Called after every action with the events that the action caused. */
  onEvents(state, events) {
    const stats = this.stats;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      switch (e.type) {
        case "turn":
          this.turnBanked = 0;
          this.draws.length = 0;
          this.open = null;
          this.pendingBefore = null;
          break;
        case "card": {
          const type = e.card.type;
          (stats.cards[type] || (stats.cards[type] = newCardAcc())).drawn++;
          stats.cardsDrawn++;
          if (this.pendingBefore !== null) {
            this.open = { type, before: this.pendingBefore, immediate: 0, direct: false };
            this.draws.push(this.open);
            this.pendingBefore = null;
          }
          break;
        }
        case "bank":
          this.turnBanked += e.amount;
          if (e.cause === "bank" || e.cause === "freeze") addToHistogram(stats.bankPots, e.amount);
          break;
        case "bust":
          addToHistogram(stats.bustPots, e.amount);
          if (this.open) this.open.direct = true;
          break;
        case "turnEnd":
          this.endTurn(e.reason === "bust");
          break;
        case "miniSkipped":
          stats.minigamesSkipped[e.reason] = (stats.minigamesSkipped[e.reason] || 0) + 1;
          break;
        case "miniResult": {
          const acc = stats.minigames[e.game] ??= newMiniAcc();
          acc.played++;
          acc.draws += Number(e.draw);
          acc.cancelled += Number(e.cancelled);
          acc.throws += state.mini.m.throws;
          acc.maxThrows = Math.max(acc.maxThrows, state.mini.m.throws);
          if (e.winners.includes(state.mini.m.players[0])) acc.firstSeatWins += 1 / e.winners.length;
          for (const change of e.changes.filter((change) => change.kind === "points")) {
            acc.pointsAwarded += Math.max(0, change.amount);
            acc.pointsTaken += Math.max(0, -change.amount);
          }
          break;
        }
        default:
      }
    }
    // a card is resolved as soon as the player has to decide again: its immediate effect on the value of the turn is known
    if (this.open && state.phase === Royale.PHASE.DECISION) {
      this.open.immediate = state.pot + this.turnBanked - this.open.before;
      this.open = null;
    }
  }

  /** The turn is over: every card that it drew by CONTINUE gets the final value of the turn (banked in total) minus what it was worth before. */
  endTurn(bust) {
    const cards = this.stats.cards;
    if (this.open) this.open.immediate = this.turnBanked - this.open.before; // the card ended the turn itself (a bust, a freeze)
    for (const draw of this.draws) {
      const acc = cards[draw.type];
      acc.n++;
      acc.immediate += draw.immediate;
      acc.final += this.turnBanked - draw.before;
      if (bust) acc.bustAfter++;
      if (draw.direct) acc.bustDirect++;
    }
    this.draws.length = 0;
    this.open = null;
    this.turnBanked = 0;
  }

  /** The game is over: add the per-player statistics and the game figures. */
  finish(state) {
    const stats = this.stats;
    stats.games++;
    const winners = state.winners;
    const share = winners.length ? 1 / winners.length : 0;
    let turns = 0;
    let darts = 0;
    for (let seat = 0; seat < state.players.length; seat++) {
      const report = Royale.playerReport(state, seat);
      const acc = stats.entries[this.seatEntries[seat]];
      const won = winners.includes(seat) ? share : 0;
      acc.appearances++;
      acc.wins += won;
      acc.winsSq += won * won;
      acc.turns += report.turns;
      acc.busts += report.busts;
      acc.banks += report.banks;
      acc.continues += report.continues;
      acc.freezes += report.freezes;
      acc.potBanked += report.potBanked;
      acc.potLost += report.potLost;
      acc.darts += report.darts;
      acc.normalThrows += report.normalThrows;
      acc.normalHits += report.normalHits;
      acc.scoreSum += report.banked;
      acc.scoreSq += report.banked * report.banked;
      acc.streakSum += report.longestStreak;
      acc.pointsStolen += report.pointsStolen;
      acc.pointsStolenFrom += report.pointsStolenFrom;
      acc.prisons += report.prisons;
      acc.shieldsUsed += report.shieldsUsed;
      acc.minigames += report.minigames;
      acc.minigamesWon += report.minigamesWon;
      acc.minigamesDrawn += report.minigamesDrawn;
      acc.minigameDarts += report.minigameDarts;
      acc.minigamePoints += report.minigamePoints;
      acc.streakMax = Math.max(acc.streakMax, report.longestStreak);
      acc.potMax = Math.max(acc.potMax, report.highestPot);
      acc.bankMax = Math.max(acc.bankMax, report.highestBank);
      const seatStats = stats.seats[seat];
      seatStats.games++;
      seatStats.wins += won;
      seatStats.scoreSum += report.banked;
      seatStats.scoreSq += report.banked * report.banked;
      turns += report.turns;
      darts += report.darts;
    }
    const game = stats.game;
    game.turns += turns;
    game.darts += darts;
    game.rounds += state.round;
    game.maxRounds = Math.max(game.maxRounds, state.round);
    game.maxTurns = Math.max(game.maxTurns, turns);
    if (state.tiebreak) game.suddenDeath++;
    game.extraRounds += state.extraRounds;
    if (winners.length > 1) game.shared++;
    if (state.tiebreak && winners.length > 1) game.tieLimit++;
  }
}

// ------------------------------------------------------------------ summaries
const ratio = (a, b) => (b ? a / b : 0);
const standardDeviation = (sum, sumSq, n) => (n > 1 ? Math.sqrt(Math.max(0, (sumSq - (sum * sum) / n) / (n - 1))) : 0);

/** The figures of one lineup entry (or a group of entries) from its counters. */
function entryMetrics(acc) {
  const decisions = acc.banks + acc.continues;
  return {
    appearances: acc.appearances,
    winRate: ratio(acc.wins, acc.appearances),
    wins: acc.wins,
    avgScore: ratio(acc.scoreSum, acc.appearances),
    sdScore: standardDeviation(acc.scoreSum, acc.scoreSq, acc.appearances),
    avgPointsPerTurn: ratio(acc.potBanked, acc.turns), // points taken out of the pot (bank, freeze, insurance) per turn
    avgScorePerTurn: ratio(acc.scoreSum, acc.turns), // net: includes steals, gifts and points lost to thieves
    avgTurns: ratio(acc.turns, acc.appearances),
    avgDarts: ratio(acc.darts, acc.appearances),
    bustRate: ratio(acc.busts, acc.turns),
    bankRate: ratio(acc.banks, acc.turns),
    freezeRate: ratio(acc.freezes, acc.turns),
    riskIndex: ratio(acc.continues, decisions),
    avgPotLostPerTurn: ratio(acc.potLost, acc.turns),
    targetAccuracy: ratio(acc.normalHits, acc.normalThrows),
    avgLongestStreak: ratio(acc.streakSum, acc.appearances),
    longestStreak: acc.streakMax,
    highestPot: acc.potMax,
    highestBank: acc.bankMax,
    avgStolen: ratio(acc.pointsStolen, acc.appearances),
    avgStolenFrom: ratio(acc.pointsStolenFrom, acc.appearances),
    prisonsPerGame: ratio(acc.prisons, acc.appearances),
    shieldsUsedPerGame: ratio(acc.shieldsUsed, acc.appearances),
    minigameWinRate: ratio(acc.minigamesWon, acc.minigames),
    minigames: acc.minigames,
    minigamesWon: acc.minigamesWon,
    minigamesDrawn: acc.minigamesDrawn,
    minigameDarts: acc.minigameDarts,
    minigamePoints: acc.minigamePoints,
  };
}

/**
 * How much of the variance of the win indicator is explained by the group of a seat (the lineup entry, the profile, ...): eta squared
 * of the (fractional) win indicator, corrected for the sampling noise that even equal groups show: (between - (k - 1) * total / n) / total,
 * never below 0. 0 = the group makes no difference (pure luck), 1 = the group decides every game.
 * @param {object[]} accs the counters of the groups (appearances, wins, winsSq)
 */
function explainedVariance(accs) {
  const n = accs.reduce((sum, acc) => sum + acc.appearances, 0);
  if (n === 0) return 0;
  const wins = accs.reduce((sum, acc) => sum + acc.wins, 0);
  const winsSq = accs.reduce((sum, acc) => sum + acc.winsSq, 0);
  const mean = wins / n;
  const total = winsSq / n - mean * mean;
  if (total <= 1e-12) return 0;
  const between = accs.reduce((sum, acc) => (acc.appearances ? sum + (acc.appearances / n) * (acc.wins / acc.appearances - mean) ** 2 : sum), 0);
  return Math.max(0, Math.min(1, (between - ((accs.length - 1) * total) / n) / total));
}

/** Merge the counters of the lineup entries into groups by a key function; returns [{name, acc}] in order of the first appearance. */
function groupEntries(lineup, accs, keyOf) {
  const groups = new Map();
  lineup.forEach((bot, i) => {
    const key = keyOf(bot);
    if (!groups.has(key)) groups.set(key, newEntryAcc());
    mergeEntryAcc(groups.get(key), accs[i]);
  });
  return [...groups].map(([name, acc]) => ({ name, acc }));
}

/** The standard error of a probability p estimated from n games. */
const standardError = (p, n) => (n > 0 ? Math.sqrt((p * (1 - p)) / n) : 0);

/**
 * The summary of a block of games: plain numbers and arrays only (it is stored in the JSON result).
 * @param {object} stats the accumulators from newBlockStats()
 * @param {{key: string, profileName: string, strategy: string}[]} lineup the entries
 */
function summarizeBlock(stats, lineup) {
  const players = stats.seats.length;
  const games = stats.games;
  const entries = lineup.map((bot, i) => ({ key: bot.key, profile: bot.profileName, strategy: bot.strategy, ...entryMetrics(stats.entries[i]) }));
  const group = (keyOf, nameOf) => groupEntries(lineup, stats.entries, keyOf).map(({ name, acc }) => ({ name: nameOf(name), ...entryMetrics(acc) }));
  const seats = stats.seats.map((seat, index) => ({
    seat: index,
    games: seat.games,
    winRate: ratio(seat.wins, seat.games),
    avgScore: ratio(seat.scoreSum, seat.games),
  }));
  const fair = 1 / players;
  const starter = seats[0];
  const scoreSum = stats.seats.reduce((sum, s) => sum + s.scoreSum, 0);
  const scoreSq = stats.seats.reduce((sum, s) => sum + s.scoreSq, 0);
  const scoreN = stats.seats.reduce((sum, s) => sum + s.games, 0);

  const cards = Object.entries(stats.cards).map(([type, acc]) => ({ type, ...acc }));
  const minigames = Royale.Minigames.list().map((def) => {
    const acc = stats.minigames[def.key] || newMiniAcc();
    return {
      key: def.key, name: def.name, category: def.category, ...acc,
      avgThrows: ratio(acc.throws, acc.played),
      firstSeatWinRate: ratio(acc.firstSeatWins, acc.played - acc.draws),
    };
  });
  const played = minigames.reduce((sum, entry) => sum + entry.played, 0);
  const skipped = Object.values(stats.minigamesSkipped).reduce((sum, count) => sum + count, 0);
  const totals = cards.reduce((sum, c) => ({ n: sum.n + c.n, immediate: sum.immediate + c.immediate, final: sum.final + c.final, bustAfter: sum.bustAfter + c.bustAfter, bustDirect: sum.bustDirect + c.bustDirect }), { n: 0, immediate: 0, final: 0, bustAfter: 0, bustDirect: 0 });
  const baseline = {
    draws: totals.n,
    avgImmediate: ratio(totals.immediate, totals.n),
    avgFinal: ratio(totals.final, totals.n),
    bustAfterShare: ratio(totals.bustAfter, totals.n),
    bustDirectShare: ratio(totals.bustDirect, totals.n),
  };

  return {
    games,
    players,
    game: {
      avgTurns: ratio(stats.game.turns, games),
      avgTurnsPerPlayer: ratio(stats.game.turns, games * players),
      avgRounds: ratio(stats.game.rounds, games),
      avgDarts: ratio(stats.game.darts, games),
      avgDartsPerPlayer: ratio(stats.game.darts, games * players),
      maxRounds: stats.game.maxRounds,
      maxTurns: stats.game.maxTurns,
      suddenDeathShare: ratio(stats.game.suddenDeath, games),
      avgExtraRounds: ratio(stats.game.extraRounds, games),
      sharedWinShare: ratio(stats.game.shared, games),
      tieLimitShare: ratio(stats.game.tieLimit, games),
    },
    entries,
    overall: entryMetrics(stats.entries.reduce((sum, acc) => mergeEntryAcc(sum, acc), newEntryAcc())),
    byProfile: group((bot) => bot.profileName, (name) => name),
    byStrategy: group((bot) => bot.strategy, (name) => name),
    seats,
    seatAdvantage: {
      fair,
      starterWinRate: starter.winRate,
      difference: starter.winRate - fair,
      standardError: standardError(fair, games),
      bestSeat: seats.reduce((best, s) => (s.winRate > seats[best].winRate ? s.seat : best), 0),
      worstSeat: seats.reduce((worst, s) => (s.winRate < seats[worst].winRate ? s.seat : worst), 0),
    },
    score: { average: ratio(scoreSum, scoreN), sd: standardDeviation(scoreSum, scoreSq, scoreN) },
    explained: {
      byEntry: explainedVariance(stats.entries),
      byProfile: explainedVariance(groupEntries(lineup, stats.entries, (bot) => bot.profileName).map((g) => g.acc)),
      byStrategy: explainedVariance(groupEntries(lineup, stats.entries, (bot) => bot.strategy).map((g) => g.acc)),
    },
    cards,
    cardsDrawn: stats.cardsDrawn,
    minigames: { played, skipped, skipsByReason: stats.minigamesSkipped, perGame: ratio(played, games), games: minigames },
    baseline,
    bankPots: histogramSummary(stats.bankPots),
    bustPots: histogramSummary(stats.bustPots),
  };
}

module.exports = {
  POT_BINS, GameRecorder, newBlockStats, mergeBlockStats, summarizeBlock, entryMetrics, explainedVariance, standardError, standardDeviation,
  newHistogram, addToHistogram, histogramSummary,
};
