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

import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { legacyRound } from "../services/legacy-scalars.js";
import {
  addPlayerResult, leaderboard, minDartsForBestAverage, ratio, resultOrder, scoredGamesReader,
  type PlayerAggregate, type ScoredGame,
} from "./game-statistics.js";

interface HistoryRecord {
  value: number;
  name: string;
}

function summarizeHistory(games: ScoredGame[]) {
  const standings = new Map<number, PlayerAggregate>();
  const totals = {
    games: 0, players: 0, seconds: 0, darts: 0, average: 0, n180: 0, highest: 0,
    first_ts: null as number | null, last_ts: null as number | null,
  };
  let totalPoints = 0;
  let bestAverage: HistoryRecord | null = null;
  let highestRound: HistoryRecord | null = null;

  for (const game of games) {
    if (!game.is_x01) continue;
    totals.games++;
    totals.seconds += game.duration;
    totals.first_ts = Math.min(totals.first_ts ?? game.end_ts, game.end_ts);
    totals.last_ts = Math.max(totals.last_ts ?? game.end_ts, game.end_ts);
    for (const player of game.players) {
      addPlayerResult(standings, player);
      totals.darts += player.darts;
      totalPoints += player.points;
      totals.n180 += player.n180;
      totals.highest = Math.max(totals.highest, player.highest);
      if (player.darts >= minDartsForBestAverage && (!bestAverage || player.average > bestAverage.value)) {
        bestAverage = { value: player.average, name: player.name };
      }
      if (player.highest > 0 && (!highestRound || player.highest > highestRound.value)) {
        highestRound = { value: player.highest, name: player.name };
      }
    }
  }

  totals.players = standings.size;
  totals.average = legacyRound(ratio(totalPoints, totals.darts) * 3, 10);
  return {
    games: games.reverse().map(({ is_x01, players, ...game }) => ({
      ...game,
      players: players.sort(resultOrder).map(player => ({ ...player, average: legacyRound(player.average, 100) })),
    })),
    standings: leaderboard(standings.values()).map(({ id, name, games, wins, win_rate, average, best_avg, n180, highest, form }) => ({
      id, name, games, wins, n180, highest, form, win_rate: legacyRound(win_rate, 10),
      average: legacyRound(average, 10), best_avg: legacyRound(best_avg, 10),
    })),
    totals,
    records: {
      best_average: bestAverage && { value: legacyRound(bestAverage.value, 10), name: bestAverage.name },
      highest_round: highestRound,
    },
  };
}

export function historyReader(db: DatabaseSync) {
  const loadGames = scoredGamesReader(db);
  const tournaments = db.prepare(`
    SELECT t.id, t.name, t.format, t.status, t.boards, t.created_at, winner.name AS winner,
           (SELECT COUNT(*) FROM tournament_players WHERE tournament_id = t.id) AS players,
           (SELECT COUNT(*) FROM tournament_matches WHERE tournament_id = t.id AND status = 'finished') AS done,
           (SELECT COUNT(*) FROM tournament_matches WHERE tournament_id = t.id AND status <> 'bye'
            AND NOT (stage = 'S' AND p2_id IS NULL AND p2_ref IS NULL AND p2_from IS NULL)) AS total
    FROM tournaments t
    LEFT JOIN players winner ON winner.id = t.winner_id
    ORDER BY CASE t.status WHEN 'running' THEN 1 WHEN 'setup' THEN 2
                           WHEN 'finished' THEN 3 WHEN 'aborted' THEN 4 ELSE 0 END,
             t.created_at DESC, t.id DESC
  `);
  return () => {
    const [games, tournamentRows] = readTransaction(db, () => [loadGames(), tournaments.all()] as const);
    return {
      ...summarizeHistory(games),
      tournaments: tournamentRows,
      server_time: Math.floor(Date.now() / 1000),
    };
  };
}
