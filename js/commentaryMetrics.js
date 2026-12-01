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

(function (root) {
  "use strict";

  const rules = typeof module === "object" && module.exports ? require("./commentaryRules.js") : root.CommentaryRules;
  const modeOf = (game) => ["cricket", "connect4", "around"].includes(game.gameType) ? game.gameType : "x01";
  const legOf = (game) => game.currentSet + ":" + game.currentLeg;
  const hit = (dart) => Number(dart) === 0 ? "MISS" : String(dart).startsWith("S") || /^[DT]/.test(dart) ? String(dart) : "S" + dart;
  const streak = (items, test) => {
    let count = 0;
    for (let i = items.length - 1; i >= 0 && test(items[i]); i--) count++;
    return count;
  };
  const average = (visits) => visits.length ? visits.reduce((sum, visit) => sum + visit.score, 0) / visits.length : null;

  function rating(darts, legAverage, historicalDarts, historicalAverage) {
    if (darts < 9 || !Number.isFinite(legAverage)) return "insufficient sample";
    if (historicalDarts >= 100 && historicalAverage > 0) {
      if (legAverage >= historicalAverage + 15) return "above personal average";
      if (legAverage <= historicalAverage - 15) return "below personal average";
    }
    return legAverage >= 100 ? "exceptional" : legAverage >= 60 ? "strong" : legAverage >= 30 ? "steady" : "developing";
  }

  function capture(game, type, extra = {}) {
    const player = extra.player ?? game.currentPlayerIndex;
    const profile = game.players[player];
    if (!profile) return null;
    const mode = modeOf(game);
    const stats = profile.playerStats ?? {};
    const legsNeeded = game.gameFormat === "Best of" ? Math.ceil(game.numLegs / 2) : game.numLegs;
    const setsNeeded = game.gameFormat === "Best of" ? Math.ceil(game.numSets / 2) : game.numSets;
    return {
      type, player: String(profile.id ?? player), playerIndex: player, mode, leg: legOf(game),
      matchId: game.gameId, checkpoint: game.currentSnapshotIndex + 1, at: Date.now(),
      values: { player: profile.name, leg: game.currentLeg, set: game.currentSet },
      names: game.players.map((p) => p.name),
      remaining: game.players.map((p) => p.score),
      cricket: game.cricket?.points?.slice(),
      cutthroat: game.cricketConfig?.variant === "cutthroat",
      game: { mode, startScore: mode === "x01" ? game.initialScore : null,
        startMode: String(game.checkinRule ?? "Straight").toLowerCase(),
        finishMode: String(game.checkoutRule ?? "Straight").toLowerCase() },
      match: { activePlayerCount: game.players.length, completedLegs: stats.currentNumberOfLegsPlayed || 0,
        isDecidingLeg: game.players.length > 1 && legsNeeded > 1 && setsNeeded >= 1 &&
          game.players.every((p) => p.numberOfLegsWon === legsNeeded - 1 && p.numberOfSetsWon === setsNeeded - 1) },
      playerStats: { canWinMatchThisTurn: mode === "x01" && type === "turn_started" &&
          profile.numberOfLegsWon === legsNeeded - 1 && profile.numberOfSetsWon === setsNeeded - 1 &&
          Boolean(game.possibleFinishes?.(profile.score, 3)?.length),
        matchAverage: profile.gameAverage, checkoutRate: profile.checkoutQuote,
        legDarts: profile.legThrows, legAverage: profile.legAverage,
        historicalDarts: Number(stats.allTimeThrows) || 0, historicalAverage: Number(stats.allTimeAverage) || null,
        historicalBest: Number(stats.allTimeHighestTotal) || null, winnerLegs: stats.currentNumberOfLegsWon || 0,
        lostLegs: stats.currentNumberOfLegsLost || 0,
        triples: Object.values(game.throwStats?.[player] ?? {}).reduce((sum, count) => sum + (count?.[2] || 0), 0) },
      ...extra, player: String(profile.id ?? player),
    };
  }

  function enrich(event, history, idleSeconds = 0, elapsedMinutes = 0) {
    const { mode, playerIndex, remaining, playerStats: stats } = event;
    const x01 = mode === "x01";
    const visit = event.type === "turn_completed" || event.type === "leg_won";
    const hits = x01 && event.darts ? event.darts.map(hit) : null;
    const count = (test) => hits && hits.filter(test).length;
    const own = history.filter((item) => item.leg === event.leg && item.player === event.player && item.type === "turn_completed");
    const visits = event.type === "turn_completed" ? [...own, event] : own;
    const score = event.score;
    const left = x01 ? remaining[playerIndex] : null;
    const opponents = x01 ? remaining.filter((_, index) => index !== playerIndex) : [];
    const nearest = opponents.length ? Math.min(...opponents) : null;
    const opponent = nearest === null ? null : remaining.findIndex((value, index) => index !== playerIndex && value === nearest);
    const deficit = nearest === null ? null : left - nearest;
    const prior = own.at(-1);
    const priorOpponent = prior?.remaining.filter((_, index) => index !== playerIndex);
    const historical = stats.historicalAverage;
    const recent = average(visits.slice(-3));
    const earlier = average(visits.slice(-6, -3));
    const lastDarts = visits.flatMap((item) => (item.darts ?? []).map(hit));
    const scoreMean = average(visits);
    const percentage = (n, total) => total ? n / total * 100 : null;
    const firstNine = visits.slice(0, 3);
    const legWins = history.filter((item) => item.type === "leg_won");
    const points = event.cricket?.[playerIndex];
    const cricketOpponents = event.cricket?.filter((_, index) => index !== playerIndex) ?? [];
    const turn = {
      score: x01 && visit && !event.bust ? score : null,
      hits, misses: count((h) => h === "MISS"), triples: count((h) => h[0] === "T"),
      doubles: count((h) => h[0] === "D" && h !== "D25"), innerBulls: count((h) => h === "D25"),
      distinctMultipliers: hits && new Set(hits.filter((h) => h !== "MISS").map((h) => h[0])).size,
      t20Count: count((h) => h === "T20"), bust: visit && x01 ? Boolean(event.bust) : null,
      legWon: event.type === "leg_won", activeSeconds: event.activeSeconds,
      cricketMarks: event.cricketMarks, cricketTargetsClosed: event.cricketTargetsClosed,
    };
    const player = {
      canWinMatchThisTurn: stats.canWinMatchThisTurn,
      firstNineAverage: x01 && firstNine.length === 3 && firstNine[0].playerStats.legDarts === 3 ? average(firstNine) : null,
      recentFiveAverage: x01 && visits.length >= 5 ? average(visits.slice(-5)) : null,
      matchAverage: x01 ? stats.matchAverage : null,
      checkoutRate: x01 ? stats.checkoutRate : null,
      trebleRate: x01 ? percentage(lastDarts.filter((dart) => dart[0] === "T").length, lastDarts.length) : null,
      missRate: x01 ? percentage(lastDarts.filter((dart) => dart === "MISS").length, lastDarts.length) : null,
      bustRate: x01 ? percentage(visits.filter((item) => item.bust).length, visits.length) : null,
      scoreDeviation: x01 && visits.length >= 3 ? Math.sqrt(visits.reduce((sum, item) => sum + (item.score - scoreMean) ** 2, 0) / visits.length) : null,
      legDarts: stats.legDarts, legAverage: x01 ? stats.legAverage : null, legTriples: x01 ? stats.triples : null,
      historicalDarts: x01 ? stats.historicalDarts : null,
      averageVsHistorical: x01 && historical ? stats.legAverage - historical : null,
      averageChangeLast3Turns: x01 && visits.length >= 6 ? recent - earlier : null,
      sameScoreStreak: x01 ? streak(visits, (item) => !item.bust && item.score === score) : null,
      lowScoreStreak: x01 ? streak(visits, (item) => !item.bust && item.score < 20) : null,
      tonStreak: x01 ? streak(visits, (item) => item.score >= 100) : null,
      isNewPersonalBestVisit: x01 && stats.historicalBest > 0 && !event.bust && score > Math.max(stats.historicalBest, ...history.filter((item) => item.player === event.player && item.mode === "x01").map((item) => item.score ?? 0)),
      consecutiveMisses: x01 ? streak(lastDarts, (dart) => dart === "MISS") : null,
      bustStreak: x01 ? streak(visits, (item) => item.bust) : null,
      remaining: left, turnsAtSameRemaining: x01 ? streak(visits, (item) => item.remaining[playerIndex] === left) : null,
      leadOverNearestOpponent: deficit === null ? null : -deficit, deficitToLeader: deficit,
      justTookLead: deficit < 0 && priorOpponent?.length > 0 && prior.remaining[playerIndex] >= Math.min(...priorOpponent),
      legWinStreak: streak(legWins, (item) => item.player === event.player) + Number(event.type === "leg_won"),
      cricketPointsLead: cricketOpponents.length ? event.cutthroat ? Math.min(...cricketOpponents) - points : points - Math.max(...cricketOpponents) : null,
    };
    const match = { ...event.match, idleSeconds, elapsedMinutes,
      remainingGap: remaining.length === 2 && x01 ? Math.abs(remaining[0] - remaining[1]) : null,
      bothOnCheckout: remaining.length === 2 && x01 && remaining.every((value) => value > 1 && value <= 170 &&
        (event.game.finishMode !== "double" || ![159, 162, 163, 165, 166, 168, 169].includes(value))),
      isWhitewash: stats.lostLegs === 0, winnerLegs: stats.winnerLegs,
    };
    const final = hits?.at(-1);
    const leg = { checkoutScore: event.type === "leg_won" && x01 ? score : null,
      finalHit: final === "D25" ? "BULL" : final, finalVisitDarts: hits?.length, winnerDarts: stats.legDarts,
      winnerMaxDeficit: x01 && opponents.length ? Math.max(0, ...history.filter((item) => item.leg === event.leg && item.type === "turn_completed").map((item) =>
        item.remaining[playerIndex] - Math.min(...item.remaining.filter((_, index) => index !== playerIndex)))) : null };
    return {
      ...event, metrics: { game: event.game, turn, player, match, leg },
      values: { ...event.values, opponent: event.names[opponent], score, average: stats.legAverage,
        personalAverage: historical, remaining: left, checkout: leg.checkoutScore, darts: stats.legDarts,
        dartsThrown: stats.legDarts, scoreDifference: deficit === null ? null : Math.abs(deficit),
        matchDuration: elapsedMinutes, consecutiveMisses: player.consecutiveMisses },
      rating: x01 && rating(stats.legDarts, stats.legAverage, stats.historicalDarts, historical),
    };
  }

  function stillRelevant(candidate, current, now) {
    const { event, choice } = candidate;
    if (now >= candidate.expiresAt || event.matchId !== current.matchId || event.epoch !== current.epoch ||
        candidate.configKey !== current.configKey || (event.leg !== current.leg && event.type !== "match_won")) return false;
    if ((event.type === "safe_idle" || event.type === "turn_idle") && current.activity !== event.activity) return false;
    if (choice.relevance === "immediate") return current.sequence === event.sequence;
    if (choice.relevance === "milestone") return current.sequence === event.sequence || event.type === "match_won";
    if (choice.relevance === "evergreen") return true;
    const latest = event.type === "safe_idle" || event.type === "leg_started" ? event : current.latest(event.player);
    if (!latest) return false;
    const checks = choice.rule.conditions.map((condition) => rules.conditionMatches(latest.metrics, condition) === true);
    return choice.rule.combination === "any" ? checks.some(Boolean) : checks.every(Boolean);
  }

  const api = { capture, enrich, legOf, modeOf, rating, stillRelevant };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CommentaryMetrics = api;
})(globalThis);
