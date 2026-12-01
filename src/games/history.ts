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
import { legacyRound } from "../services/legacy-scalars.js";
import { gameAverageScale } from "./career-statistics.js";

const MIN_DARTS_FOR_BEST_AVERAGE = 9;

interface GamePlayer {
  id: number;
  name: string;
  won: boolean;
  average: number;
  points: number;
  darts: number;
  highest: number;
  n180: number;
  n140: number;
  n100: number;
  n60: number;
  co_opps: number;
  co_hits: number;
  legs_won: number;
  legs_lost: number;
  sets_won: number;
  sets_lost: number;
}

interface Game {
  id: string;
  type: string;
  format: string;
  sets: number;
  legs: number;
  checkin: string;
  checkout: string;
  start_ts: number;
  end_ts: number;
  duration: number;
  winner_id: number | null;
  tournament_id: number | null;
}

interface HistoryRow extends Game, Omit<GamePlayer, "id" | "won"> {
  player_id: number;
  is_x01: number;
}

interface Standing {
  id: number;
  name: string;
  games: number;
  wins: number;
  darts: number;
  points: number;
  best_avg: number;
  n180: number;
  highest: number;
  form: ("W" | "L")[];
}

interface HistoryRecord {
  value: number;
  name: string;
}

function average(points: number, darts: number): number {
  return darts > 0 ? (points / darts) * 3 : 0;
}

function summarizeHistory(rows: HistoryRow[]) {
  const games = new Map<string, Game & { players: GamePlayer[] }>();
  const standings = new Map<number, Standing>();
  const totals = {
    games: 0, players: 0, seconds: 0, darts: 0, average: 0, n180: 0, highest: 0,
    first_ts: null as number | null, last_ts: null as number | null,
  };
  let totalPoints = 0;
  let bestAverage: HistoryRecord | null = null;
  let highestRound: HistoryRecord | null = null;

  for (const { player_id, is_x01, average: scaledAverage, points, darts, highest, name,
    n180, n140, n100, n60, co_opps, co_hits, legs_won, legs_lost, sets_won, sets_lost, ...game } of rows) {
    let entry = games.get(game.id);
    if (!entry) {
      entry = { ...game, players: [] };
      games.set(game.id, entry);
      if (is_x01) {
        totals.games++;
        totals.seconds += game.duration;
        totals.first_ts = Math.min(totals.first_ts ?? game.end_ts, game.end_ts);
        totals.last_ts = Math.max(totals.last_ts ?? game.end_ts, game.end_ts);
      }
    }

    const won = game.winner_id === player_id;
    const gameAverage = scaledAverage / gameAverageScale;
    entry.players.push({
      id: player_id, name, won, average: legacyRound(gameAverage, 100), points, darts, highest,
      n180, n140, n100, n60, co_opps, co_hits, legs_won, legs_lost, sets_won, sets_lost,
    });
    if (!is_x01) continue;

    let standing = standings.get(player_id);
    if (!standing) {
      standing = {
        id: player_id, name, games: 0, wins: 0, darts: 0, points: 0,
        best_avg: 0, n180: 0, highest: 0, form: [],
      };
      standings.set(player_id, standing);
    }
    standing.games++;
    standing.wins += Number(won);
    standing.darts += darts;
    standing.points += points;
    standing.n180 += n180;
    standing.highest = Math.max(standing.highest, highest);
    standing.form.push(won ? "W" : "L");
    if (standing.form.length > 5) standing.form.shift();

    totals.darts += darts;
    totalPoints += points;
    totals.n180 += n180;
    totals.highest = Math.max(totals.highest, highest);
    if (darts >= MIN_DARTS_FOR_BEST_AVERAGE) {
      standing.best_avg = Math.max(standing.best_avg, gameAverage);
      if (!bestAverage || gameAverage > bestAverage.value) bestAverage = { value: gameAverage, name };
    }
    if (highest > 0 && (!highestRound || highest > highestRound.value)) highestRound = { value: highest, name };
  }

  totals.players = standings.size;
  totals.average = legacyRound(average(totalPoints, totals.darts), 10);
  return {
    games: [...games.values()].reverse().map(game => ({
      ...game,
      players: game.players.sort((a, b) => Number(b.won) - Number(a.won) || b.sets_won - a.sets_won || b.legs_won - a.legs_won),
    })),
    standings: [...standings.values()]
      .map(({ darts, points, ...player }) => ({
        ...player, win_rate: (player.wins / player.games) * 100, average: average(points, darts),
      }))
      .sort((a, b) => b.wins - a.wins || b.win_rate - a.win_rate || b.average - a.average)
      .map(player => ({
        ...player, win_rate: legacyRound(player.win_rate, 10), average: legacyRound(player.average, 10),
        best_avg: legacyRound(player.best_avg, 10),
      })),
    totals,
    records: {
      best_average: bestAverage && { value: legacyRound(bestAverage.value, 10), name: bestAverage.name },
      highest_round: highestRound,
    },
  };
}

export function historyReader(db: DatabaseSync) {
  const games = db.prepare(`
    SELECT g.game_id AS id, g.game_type AS type, g.game_format AS format,
           g.num_sets AS sets, g.num_legs AS legs, g.checkin_rule AS checkin, g.checkout_rule AS checkout,
           COALESCE(unixepoch(g.game_start_datetime), 0) AS start_ts,
           COALESCE(unixepoch(g.game_end_datetime), 0) AS end_ts,
           g.game_duration AS duration, g.winner_id, g.tournament_id,
           g.game_type NOT IN ('cricket', 'around') AS is_x01,
           s.player_id, p.name, s.game_average AS average, s.total_game_points AS points, s.game_throws AS darts,
           s.highest_total AS highest, s.num_180s AS n180, s.num_140s AS n140, s.num_100plus AS n100, s.num_60plus AS n60,
           s.checkout_opportunities AS co_opps, s.successful_checkouts AS co_hits,
           s.legs_won, s.legs_lost, s.sets_won, s.sets_lost
    FROM game_history g
    JOIN game_player_stats s ON s.game_id = g.game_id
    JOIN players p ON p.id = s.player_id
    WHERE g.game_type <> 'connect4'
    ORDER BY g.game_end_datetime, g.game_id, s.id
  `);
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
    // Both queries must see the same snapshot if another connection records a match.
    db.exec("BEGIN");
    let rows: HistoryRow[];
    let tournamentRows: ReturnType<typeof tournaments.all>;
    try {
      rows = games.all() as unknown as HistoryRow[];
      tournamentRows = tournaments.all();
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
    return {
      ...summarizeHistory(rows),
      tournaments: tournamentRows,
      server_time: Math.floor(Date.now() / 1000),
    };
  };
}
