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

/** Read scored games and compute shared X01 player statistics. */
import type { DatabaseSync } from "node:sqlite";
import { gameAverageScale } from "./career-statistics.js";

export const minDartsForBestAverage = 9;

export interface GamePlayer {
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

interface GameRow extends Game, Omit<GamePlayer, "id" | "won"> {
  player_id: number;
  is_x01: number;
}

export interface ScoredGame extends Game {
  is_x01: number;
  players: GamePlayer[];
}

export function scoredGamesReader(db: DatabaseSync) {
  const rows = db.prepare(`
    SELECT g.game_id AS id, g.game_type AS type, g.game_format AS format,
           g.num_sets AS sets, g.num_legs AS legs, g.checkin_rule AS checkin, g.checkout_rule AS checkout,
           COALESCE(unixepoch(g.game_start_datetime), 0) AS start_ts,
           COALESCE(unixepoch(g.game_end_datetime), 0) AS end_ts,
           g.game_duration AS duration, g.winner_id, g.tournament_id,
           g.game_type NOT IN ('cricket', 'around', 'royale', 'arcade') AS is_x01,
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
  return () => {
    const games = new Map<string, ScoredGame>();
    for (const { player_id, average, points, darts, highest, name,
      n180, n140, n100, n60, co_opps, co_hits, legs_won, legs_lost, sets_won, sets_lost, ...game } of
      rows.all() as unknown as GameRow[]) {
      let entry = games.get(game.id);
      if (!entry) {
        entry = { ...game, players: [] };
        games.set(game.id, entry);
      }
      entry.players.push({
        id: player_id, name, won: game.winner_id === player_id, average: average / gameAverageScale,
        points, darts, highest, n180, n140, n100, n60, co_opps, co_hits, legs_won, legs_lost, sets_won, sets_lost,
      });
    }
    return [...games.values()];
  };
}

export function resultOrder(a: GamePlayer, b: GamePlayer): number {
  return Number(b.won) - Number(a.won) || b.sets_won - a.sets_won || b.legs_won - a.legs_won;
}

export function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

type Outcome = "W" | "L";

export interface PlayerAggregate {
  id: number;
  name: string;
  games: number;
  wins: number;
  darts: number;
  points: number;
  best_avg: number;
  n180: number;
  n140: number;
  n100: number;
  n60: number;
  highest: number;
  co_opps: number;
  co_hits: number;
  legs_won: number;
  legs_lost: number;
  sets_won: number;
  sets_lost: number;
  form: Outcome[];
  streak: { type: Outcome; length: number };
  best_streak: number;
}

export function addPlayerResult(aggregates: Map<number, PlayerAggregate>, result: GamePlayer, formLimit = 5): void {
  const outcome = result.won ? "W" : "L";
  let player = aggregates.get(result.id);
  if (!player) {
    player = {
      id: result.id, name: result.name, games: 0, wins: 0, darts: 0, points: 0,
      best_avg: 0, n180: 0, n140: 0, n100: 0, n60: 0, highest: 0, co_opps: 0, co_hits: 0,
      legs_won: 0, legs_lost: 0, sets_won: 0, sets_lost: 0, form: [], streak: { type: outcome, length: 0 }, best_streak: 0,
    };
    aggregates.set(result.id, player);
  }
  player.games++;
  player.wins += Number(result.won);
  for (const field of ["darts", "points", "n180", "n140", "n100", "n60", "co_opps", "co_hits",
    "legs_won", "legs_lost", "sets_won", "sets_lost"] as const) {
    player[field] += result[field];
  }
  player.highest = Math.max(player.highest, result.highest);
  if (result.darts >= minDartsForBestAverage) player.best_avg = Math.max(player.best_avg, result.average);
  player.form.push(outcome);
  if (player.form.length > formLimit) player.form.shift();
  player.streak = { type: outcome, length: outcome === player.streak.type ? player.streak.length + 1 : 1 };
  if (result.won) player.best_streak = Math.max(player.best_streak, player.streak.length);
}

export function playerTotals(player: PlayerAggregate) {
  return {
    ...player, win_rate: ratio(player.wins, player.games) * 100, average: ratio(player.points, player.darts) * 3,
    co_rate: ratio(player.co_hits, player.co_opps) * 100,
  };
}

export function leaderboard(players: Iterable<PlayerAggregate>) {
  return [...players].map(playerTotals).sort((a, b) => b.wins - a.wins || b.win_rate - a.win_rate || b.average - a.average);
}


/** Pool X01 points and checkout counts by stored rule within the caller's filtered games. */
export function outStatistics(games: ScoredGame[]) {
  const empty = () => ({ points: 0, darts: 0, co_hits: 0, co_opps: 0 });
  const totals = new Map<number, Record<"single" | "double", ReturnType<typeof empty>>>();
  for (const game of games) {
    if (!game.is_x01) continue;
    const rule = game.checkout.trim().toLowerCase();
    const key = rule === "straight" || rule === "single" ? "single" : rule === "double" ? "double" : null;
    if (!key) continue;
    for (const player of game.players) {
      let pair = totals.get(player.id);
      if (!pair) {
        pair = { single: empty(), double: empty() };
        totals.set(player.id, pair);
      }
      for (const field of ["points", "darts", "co_hits", "co_opps"] as const) pair[key][field] += player[field];
    }
  }

  // Missing denominators must stay distinct from a measured zero in comparisons.
  const metrics = ({ points, darts, co_hits, co_opps }: ReturnType<typeof empty>) => ({
    average: darts ? points * 3 / darts : null,
    co_rate: co_opps ? co_hits * 100 / co_opps : null,
    co_hits, co_opps,
  });
  return (id: number) => {
    const pair = totals.get(id);
    return { single: metrics(pair?.single ?? empty()), double: metrics(pair?.double ?? empty()) };
  };
}
