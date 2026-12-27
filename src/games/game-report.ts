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

/** Read game results and the additional comparisons and throw counts used in email. */
import { throwHeatmapReader } from "./throw-heatmaps.js";
import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyIntCast, legacyRound } from "../services/legacy-scalars.js";
import { gameReportInsights } from "./game-report-insights.js";
import {
  addPlayerResult, leaderboard, minDartsForBestAverage, playerTotals, ratio, resultOrder, scoredGamesReader,
  type PlayerAggregate, type ScoredGame,
} from "./game-statistics.js";
import { headToHead, pairFor } from "./head-to-head.js";

const reportSeriesGames = 20;
const cricketTargets = [20, 19, 18, 17, 16, 15, 25];

interface TargetPlayerDetails {
  game_id: string;
  player_id: number;
  email: string;
  marks: number | null;
  target_hits: string | null;
}

function navigation(ids: string[], gameId: string) {
  const position = Math.max(0, ids.indexOf(gameId));
  return { prev: ids[position - 1] ?? null, next: ids[position + 1] ?? null, number: position + 1, total: ids.length };
}

function x01Report(game: ScoredGame, games: ScoredGame[]) {
  const through = games.filter(other => other.end_ts <= game.end_ts);
  const participants = new Set(game.players.map(player => player.id));
  const previous = new Map<number, PlayerAggregate>();
  const totals = new Map<number, PlayerAggregate>();
  const seriesByPlayer = new Map<number, { ts: number; avg: number; won: boolean; type: string; current: boolean }[]>();
  for (const other of through) {
    const current = other.id === game.id;
    for (const player of other.players) {
      if (!participants.has(player.id)) continue;
      addPlayerResult(totals, player);
      if (!current) addPlayerResult(previous, player);
      if (player.darts >= minDartsForBestAverage) {
        let series = seriesByPlayer.get(player.id);
        if (!series) {
          series = [];
          seriesByPlayer.set(player.id, series);
        }
        series.push({ ts: other.end_ts, avg: player.average, won: player.won, type: other.type, current });
        if (series.length > reportSeriesGames) series.shift();
      }
    }
  }

  const standings = leaderboard(totals.values());
  const order = new Map(standings.map((player, index) => [player.id, { total: player, standing: index + 1 }]));
  const podium = [...game.players].sort((a, b) => resultOrder(a, b) || b.average - a.average);
  const comparisons = podium.map((player, index) => {
    const prior = previous.get(player.id);
    return {
      ...player, rank: index + 1, co_rate: ratio(player.co_hits, player.co_opps) * 100,
      previous: prior && playerTotals(prior), ...order.get(player.id)!,
    };
  });
  const matchups = headToHead(through, (a, b) => participants.has(a) && participants.has(b));
  const pairs = podium.flatMap((a, index) => podium.slice(index + 1).map(b => pairFor(matchups, a.id, b.id)));
  const similar = through.filter(other => other.id !== game.id && other.type === game.type && other.duration > 0);
  const avgDuration = ratio(similar.reduce((seconds, other) => seconds + other.duration, 0), similar.length);
  const insights = gameReportInsights(game, comparisons, pairs, avgDuration, similar.length);
  const players = comparisons.map(({ previous: prev, total, standing, ...player }) => {
    const rounds = legacyRound(player.darts / 3);
    return {
      ...player, average: legacyRound(player.average, 100), co_rate: legacyRound(player.co_rate, 10),
      distribution: {
        rounds, r180: player.n180, r100: Math.max(0, player.n100 - player.n180),
        r60: Math.max(0, player.n60 - player.n100), rest: Math.max(0, rounds - player.n60),
      },
      prev: prev ? {
        games: prev.games, wins: prev.wins, win_rate: legacyRound(prev.win_rate, 10),
        average: legacyRound(prev.average, 100), best_avg: legacyRound(prev.best_avg, 100),
        highest: prev.highest, co_rate: legacyRound(prev.co_rate, 10), co_opps: prev.co_opps,
      } : null,
      total: {
        games: total.games, wins: total.wins, losses: total.games - total.wins, win_rate: legacyRound(total.win_rate, 10),
        average: legacyRound(total.average, 100), best_avg: legacyRound(total.best_avg, 100), highest: total.highest,
        n180: total.n180, form: total.form, streak: total.streak, standing,
      },
      series: (seriesByPlayer.get(player.id) ?? []).map(point => ({ ...point, avg: legacyRound(point.avg, 100) })),
    };
  });
  const { is_x01, tournament_id, players: _players, ...info } = game;
  const darts = players.reduce((sum, player) => sum + player.darts, 0);
  const points = players.reduce((sum, player) => sum + player.points, 0);
  const report = {
    game: {
      ...info, legs_total: players.reduce((sum, player) => sum + player.legs_won, 0), darts_total: darts,
      average: legacyRound(ratio(points, darts) * 3, 100), n180: players.reduce((sum, player) => sum + player.n180, 0),
      highest: Math.max(...players.map(player => player.highest)),
    },
    avg_duration: avgDuration > 0 ? legacyRound(avgDuration) : null, similar_games: similar.length,
    players, pairs, insights, nav: navigation(games.map(other => other.id), game.id),
  };
  return { report, comparisons, standings, avgDuration, seriesByPlayer, totals };
}

function aroundReport(game: ScoredGame, games: ScoredGame[], details: TargetPlayerDetails[]) {
  const byPlayer = new Map(details.map(detail => [detail.player_id, detail]));
  const players = [...game.players].sort((a, b) => resultOrder(a, b) || b.points - a.points)
    .map(({ id, name, won, points, darts, legs_won, sets_won }) => ({
      id, name, email: byPlayer.get(id)!.email, won, hits: points, darts, legs_won, sets_won,
    }));
  return {
    game: {
      id: game.id, type: "around", format: game.format, direction: game.checkin, finish: game.checkout,
      sets: game.sets, legs: game.legs, end_ts: game.end_ts, duration: game.duration,
      legs_total: players.reduce((sum, player) => sum + player.legs_won, 0),
      darts_total: players.reduce((sum, player) => sum + player.darts, 0),
    },
    players, nav: navigation(games.filter(other => other.type === "around").map(other => other.id), game.id),
  };
}

function cricketReport(game: ScoredGame, requestId: string, ids: string[], details: TargetPlayerDetails[]) {
  const byPlayer = new Map(game.players.map(player => [player.id, player]));
  const players = details.map(detail => {
    const { id, name, average, points, darts, legs_won, legs_lost, sets_won, sets_lost } = byPlayer.get(detail.player_id)!;
    const hits: Record<number, unknown> | null = JSON.parse(detail.target_hits ?? "null");
    const target_hits = Object.fromEntries(cricketTargets.map(target => [
      target, Math.max(0, legacyIntCast(hits && typeof hits === "object" ? hits[target] : 0)),
    ]));
    return {
      id, name, email: detail.email, won: (game.winner_id ?? 0) === id, points, mpr: average, darts,
      marks: detail.marks ?? legacyRound(average * darts / 3), legs_won, legs_lost, sets_won, sets_lost,
      target_hits, target_hits_available: detail.target_hits !== null,
    };
  }).sort((a, b) => Number(b.won) - Number(a.won) || b.sets_won - a.sets_won || b.legs_won - a.legs_won || b.mpr - a.mpr);
  return {
    game: {
      id: requestId, type: "cricket", format: game.format, variant: game.checkout, sets: game.sets, legs: game.legs,
      start_ts: game.start_ts, end_ts: game.end_ts, duration: game.duration, winner_id: game.winner_id ?? 0,
      darts_total: players.reduce((sum, player) => sum + player.darts, 0),
      legs_total: players.reduce((sum, player) => sum + player.legs_won, 0),
    },
    players, nav: navigation(ids, requestId),
  };
}

/** Read game-specific mail data in the same snapshot as the scoreboard. */
export function gameReportReader(db: DatabaseSync) {
  const heat = throwHeatmapReader(db);
  const loadGames = scoredGamesReader(db);
  const playerDetails = db.prepare(`
    SELECT g.game_id, s.player_id, p.email, c.marks, c.target_hits
    FROM game_history g
    JOIN game_player_stats s ON s.game_id = g.game_id
    JOIN players p ON p.id = s.player_id
    LEFT JOIN cricket_player_stats c ON c.game_id = g.game_id AND c.player_id = s.player_id
    WHERE g.game_id = ? AND (? OR g.game_type COLLATE BINARY IN ('cricket', 'around'))
    ORDER BY s.player_id
  `);
  const cricketIds = db.prepare(`
    SELECT game_id FROM game_history WHERE game_type = 'cricket' ORDER BY game_end_datetime, game_id
  `);
  function load(requestedId: string, forMail: boolean) {
    const { games, details, target, ids, heatmaps } = readTransaction(db, () => {
      const games = loadGames();
      const details = requestedId ? playerDetails.all(requestedId, Number(forMail)) as unknown as TargetPlayerDetails[] : [];
      const target = games.find(game => game.id === details[0]?.game_id);
      const ids = target?.type === "cricket" ? cricketIds.all().map(row => String(row.game_id)) : [];
      const heatmaps = new Map(forMail && target ? target.players.map(player =>
        [player.id, heat.game(target.id, player.id)]) : []);
      return { games, details, target, ids, heatmaps };
    });
    if (target?.type === "around" && target.id === requestedId) {
      const report = aroundReport(target, games, details);
      return { mode: "around" as const, report, heatmaps, emails: report.players.map(player => player.email) };
    }
    if (target?.type === "cricket") {
      const report = cricketReport(target, requestedId, ids, details);
      return { mode: "cricket" as const, report, heatmaps, emails: report.players.map(player => player.email) };
    }

    const x01Games = games.filter(game => game.is_x01);
    if (!forMail && !x01Games.length) throw new HttpError(404, "No games have been played yet.");
    const game = requestedId ? x01Games.find(game => game.id === requestedId) : x01Games.at(-1);
    if (!game) throw new HttpError(404, `Game not found: ${requestedId}`);
    const { report, comparisons, standings, avgDuration, seriesByPlayer, totals } = x01Report(game, x01Games);
    const chart = forMail ? [...totals.values()].flatMap(player => {
      const points = seriesByPlayer.get(player.id);
      return points ? [{ name: player.name, points: points.slice(-12) }] : [];
    }) : [];
    const addresses = new Map(details.map(player => [player.player_id, player.email]));
    const emails = comparisons.map(player => addresses.get(player.id) ?? "");
    return { mode: "x01" as const, report, heatmaps, comparisons, standings, avgDuration, chart, emails };
  }
  return {
    read: (requestedId: string) => load(requestedId, false).report,
    forMail: (gameId: string) => load(gameId, true),
  };
}

export type GameMailData = ReturnType<ReturnType<typeof gameReportReader>["forMail"]>;
