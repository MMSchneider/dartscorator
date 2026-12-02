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

/** Build tournament statistics, highlights, and player paths from stored matches and scored games. */

import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { gameAverageScale } from "../games/career-statistics.js";
import { minDartsForBestAverage, ratio } from "../games/game-statistics.js";
import { HttpError } from "../server/http-error.js";
import { legacyRound } from "../services/legacy-scalars.js";
import { matchRoundName, tournamentRounds, type DrawMatch } from "./draw.js";
import { tournamentEntrants, type TournamentEntrant } from "./entrants.js";
import { tournamentMatchRows } from "./match-rows.js";

/** Draw result and its display round, including open matches used in player paths. */
interface StatisticsMatch extends DrawMatch {
  id: number;
  round_name: string;
}

/** One player's stored scoring row. Average is in millionths and checkout fields are counts. */
interface GameRow {
  game_id: string;
  match_id: number | null;
  winner_id: number | null;
  player_id: number;
  average: number;
  darts: number;
  points: number;
  highest: number;
  n180: number;
  n140: number;
  n100: number;
  n60: number;
  co_opps: number;
  co_hits: number;
}

/** Per-player match results and recorded scoring totals, with averages and checkout rate in display units. */
interface PlayerStats extends Omit<TournamentEntrant, "average"> {
  matches: number;
  wins: number;
  losses: number;
  legs_won: number;
  legs_lost: number;
  leg_diff: number;
  games: number;
  darts: number;
  points: number;
  highest: number;
  n180: number;
  n140: number;
  n100: number;
  n60: number;
  co_opps: number;
  co_hits: number;
  co_rate: number | null;
  average: number | null;
  best_avg: number | null;
  worst_avg: number | null;
  fastest_win: number | null;
}

/** One entry in a player's path, including an opponent and manual leg score when available. */
interface PathEntry {
  match_id: number;
  round_name: string;
  stage: string;
  status: string;
  opponent_id: number | null;
  opponent: string | null;
  result: "W" | "L" | "-";
  score: string;
}

/** Per-match player statistics with average in points per three darts. */
interface MatchStat {
  player_id: number;
  average: number;
  darts: number;
  highest: number;
  n180: number;
}

/** A scored appearance eligible for a record, keeping the unrounded average for comparisons. */
interface HighlightGame extends MatchStat {
  match_id: number;
}

/** A statistics card used by the tournament page and public display. */
interface Highlight {
  icon: string;
  title: string;
  text: string;
  player_id: number;
}

/** Initialize every entrant, including guests and players without completed games. */
function playerStats({ id, name, seed, final_rank, guest }: TournamentEntrant): PlayerStats {
  return {
    id, name, seed, final_rank, guest, matches: 0, wins: 0, losses: 0, legs_won: 0, legs_lost: 0, leg_diff: 0,
    games: 0, darts: 0, points: 0, highest: 0, n180: 0, n140: 0, n100: 0, n60: 0, co_opps: 0, co_hits: 0,
    co_rate: null, average: null, best_avg: null, worst_avg: null, fastest_win: null,
  };
}

/** Record wins and legs from the draw, even when a result has no scored game. Byes are omitted from paths. */
function recordMatches(matches: readonly StatisticsMatch[], players: ReadonlyMap<number, PlayerStats>) {
  const paths: Record<number, PathEntry[]> = {};
  for (const match of matches) {
    if (match.status === "bye") continue;
    const finished = match.status === "finished";
    for (const [id, other, mine, theirs] of [
      [match.p1_id, match.p2_id, match.p1_legs, match.p2_legs],
      [match.p2_id, match.p1_id, match.p2_legs, match.p1_legs],
    ]) {
      if (id === null) continue;
      const player = players.get(id);
      if (!player) continue;
      const won = match.winner_id === id;
      if (finished && other !== null) {
        player.matches++;
        player[won ? "wins" : "losses"]++;
        player.legs_won += mine ?? 0;
        player.legs_lost += theirs ?? 0;
      }
      (paths[id] ??= []).push({
        match_id: match.id, round_name: match.round_name, stage: match.stage, status: match.status,
        opponent_id: other, opponent: other === null ? null : players.get(other)?.name ?? "?",
        result: finished ? (won ? "W" : "L") : "-",
        score: finished && mine !== null ? `${mine}-${theirs ?? ""}` : "",
      });
    }
  }
  return paths;
}

/** Accumulate recorded scoring totals and return the match lines and games eligible for highlights. */
function recordGames(rows: readonly GameRow[], players: ReadonlyMap<number, PlayerStats>) {
  const matchStats: Record<number, MatchStat[]> = {};
  const games: HighlightGame[] = [];
  for (const row of rows) {
    const player = players.get(row.player_id);
    if (!player) continue;
    const { player_id, darts, highest, n180 } = row;
    const average = row.average / gameAverageScale;
    player.games++;
    player.highest = Math.max(player.highest, highest);
    for (const field of ["darts", "points", "n180", "n140", "n100", "n60", "co_opps", "co_hits"] as const) {
      player[field] += row[field];
    }
    // Historical game links can lack a match ID. The legacy report puts those entries under key 0.
    const matchId = row.match_id ?? 0;
    const line = { player_id, average, darts, highest, n180 };
    (matchStats[matchId] ??= []).push({ ...line, average: legacyRound(average, 100) });
    if (darts < minDartsForBestAverage) continue;
    player.best_avg = Math.max(player.best_avg ?? average, average);
    player.worst_avg = Math.min(player.worst_avg ?? average, average);
    if (row.winner_id === player_id) player.fastest_win = Math.min(player.fastest_win ?? darts, darts);
    games.push({ ...line, match_id: matchId });
  }
  return { matchStats, games };
}

/** Format the legacy highlight text using their stable tie-breaks and display order. */
function highlightsFor(
  players: ReadonlyMap<number, PlayerStats>, matches: readonly StatisticsMatch[], games: HighlightGame[],
): Highlight[] {
  const highlights: Highlight[] = [];
  const add = (icon: string, title: string, text: string, player_id: number) => {
    highlights.push({ icon, title, text, player_id });
  };

  games.sort((a, b) => b.average - a.average);
  const best = games[0];
  if (best) {
    const match = matches.find(row => row.id === best.match_id);
    const round = match ? ` (${match.round_name})` : "";
    add("star", "Best average", `${players.get(best.player_id)!.name} averaged ${legacyRound(best.average, 10).toFixed(1)} in a game${round}`, best.player_id);
    // When the high score ties, retain the previous ordering by average and recorded-game order.
    const high = games.sort((a, b) => b.highest - a.highest)[0];
    if (high.highest > 0) {
      add("bullseye", "Highest round", `${players.get(high.player_id)!.name} scored ${high.highest} in one round`, high.player_id);
    }
  }

  const entrants = [...players.values()];
  const most180s = [...entrants].sort((a, b) => b.n180 - a.n180)[0];
  if (most180s && most180s.n180 > 0) {
    add("fire", "Most 180s", `${most180s.name} threw ${most180s.n180} x 180${most180s.n180 === 1 ? "" : "s"}`, most180s.id);
  }
  const fastest = entrants.filter(p => p.fastest_win !== null).sort((a, b) => a.fastest_win! - b.fastest_win!)[0];
  if (fastest) add("clock", "Fastest win", `${fastest.name} won a game with only ${fastest.fastest_win} darts`, fastest.id);

  // Keep the first match with the largest seed gap. Historical draws can refer to removed players.
  let upset: { gap: number; match: StatisticsMatch; winner: PlayerStats; loser: PlayerStats } | undefined;
  for (const match of matches) {
    const { p1_id, p2_id, winner_id, status } = match;
    if (status !== "finished" || winner_id === null || p1_id === null || p2_id === null) continue;
    const winner = players.get(winner_id);
    const loser = players.get(winner_id === p1_id ? p2_id : p1_id);
    if (!winner || !loser) continue;
    const gap = winner.seed - loser.seed;
    if (gap >= 2 && (!upset || gap > upset.gap)) upset = { gap, match, winner, loser };
  }
  if (upset) {
    const { match, winner, loser } = upset;
    let round = `in the ${match.round_name.toLowerCase()}`;
    if (match.stage === "RR") round = `in round ${match.round}`;
    else if (/^G\d+$/.test(match.stage)) round = `in ${match.round_name}`;
    add("up", "Biggest upset", `${winner.name} (seed ${winner.seed}) beat ${loser.name} (seed ${loser.seed}) ${round}`, winner.id);
  }

  const checkout = entrants.filter(p => p.co_opps >= 3).sort((a, b) => (b.co_rate ?? 0) - (a.co_rate ?? 0))[0];
  if (checkout && checkout.co_rate !== null && checkout.co_rate > 0) {
    add("target", "Best checkout rate", `${checkout.name} hit ${checkout.co_rate.toFixed(1)}% of the checkout chances (${checkout.co_hits}/${checkout.co_opps})`, checkout.id);
  }
  return highlights;
}

/** Read the public statistics in one snapshot. Unknown tournaments return HTTP 404. */
export function tournamentStatisticsReader(db: DatabaseSync) {
  const tournament = db.prepare("SELECT id, name, status, format, started_at, finished_at, boards FROM tournaments WHERE id = ?");
  const entrantsFor = tournamentEntrants(db);
  const matchesFor = tournamentMatchRows(db);
  const gamesFor = db.prepare(`
    SELECT g.game_id, g.tournament_match_id AS match_id, g.winner_id, s.player_id, s.game_average AS average,
           s.game_throws AS darts, s.total_game_points AS points, s.highest_total AS highest,
           s.num_180s AS n180, s.num_140s AS n140, s.num_100plus AS n100, s.num_60plus AS n60,
           s.checkout_opportunities AS co_opps, s.successful_checkouts AS co_hits
    FROM game_history g JOIN game_player_stats s ON s.game_id = g.game_id
    WHERE g.tournament_id = ? ORDER BY g.game_end_datetime, g.game_id, s.id
  `);
  return (id: number) => readTransaction(db, () => {
    const row = tournament.get(id);
    if (!row) throw new HttpError(404, "Tournament not found");
    const players = new Map(entrantsFor(id).map(player => [player.id, playerStats(player)]));
    const storedMatches = matchesFor(id);
    const rounds = tournamentRounds(String(row.format), storedMatches);
    const matches = storedMatches.map(match => ({ ...match, round_name: matchRoundName(rounds, match) }));
    const path = recordMatches(matches, players);
    const gameRows = gamesFor.all(id) as unknown as GameRow[];
    const { matchStats, games } = recordGames(gameRows, players);

    for (const player of players.values()) {
      player.average = player.darts > 0 ? legacyRound(ratio(player.points, player.darts) * 3, 100) : null;
      player.co_rate = player.co_opps > 0 ? legacyRound(ratio(player.co_hits, player.co_opps) * 100, 10) : null;
      if (player.best_avg !== null) player.best_avg = legacyRound(player.best_avg, 100);
      if (player.worst_avg !== null) player.worst_avg = legacyRound(player.worst_avg, 100);
      player.leg_diff = player.legs_won - player.legs_lost;
    }
    const ordered = [...players.values()].sort((a, b) => (a.final_rank ?? Number.MAX_SAFE_INTEGER) - (b.final_rank ?? Number.MAX_SAFE_INTEGER)
      || b.wins - a.wins || b.leg_diff - a.leg_diff || (b.average ?? 0) - (a.average ?? 0));
    return {
      tournament: row, players: ordered, highlights: highlightsFor(players, matches, games), path,
      match_stats: matchStats, games_recorded: new Set(gameRows.map(game => game.game_id)).size,
    };
  });
}
