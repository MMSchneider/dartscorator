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

import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyRound } from "../services/legacy-scalars.js";
import { careerCounters, gameAverageScale, nonCareerGameTypes } from "./career-statistics.js";

export function resultDeleter(db: DatabaseSync) {
  const game = db.prepare(`
    SELECT g.game_type, t.id AS tournament_id FROM game_history g
    LEFT JOIN tournaments t ON t.id = g.tournament_id WHERE g.game_id = ?
  `);
  const results = db.prepare("SELECT * FROM game_player_stats WHERE game_id = ?");
  const player = db.prepare("SELECT * FROM players WHERE id = ?");
  const deleteAverages = db.prepare("DELETE FROM player_averages WHERE game_id = ?");
  const deleteHistory = db.prepare("DELETE FROM game_history WHERE game_id = ?");
  const remainingAverage = db.prepare("SELECT COUNT(*) AS games, AVG(game_average) AS average FROM player_averages WHERE player_id = ?");
  const remainingHighest = db.prepare(`
    SELECT COALESCE(MAX(s.highest_total), 0) AS highest FROM game_player_stats s
    JOIN game_history g ON g.game_id = s.game_id WHERE s.player_id = ?
      AND g.game_type NOT IN (${nonCareerGameTypes.map(() => "?").join(", ")})
  `);
  const careerColumns = [...Object.keys(careerCounters), "allTimeGamesPlayed", "allTimeCheckoutQuote", "allTimeAverage", "allTimeHighestTotal"];
  const updateCareer = db.prepare(`UPDATE players SET ${careerColumns.map(column => `${column} = ?`).join(", ")} WHERE id = ?`);

  const tournament = db.prepare("SELECT id FROM tournaments WHERE id = ?");
  const tournamentGames = db.prepare(`
    SELECT game_id FROM game_history WHERE tournament_id = ?
    UNION SELECT game_id FROM tournament_matches WHERE tournament_id = ? AND game_id IS NOT NULL
  `);
  const deleteTournament = db.prepare("DELETE FROM tournaments WHERE id = ?");
  const deleteTournamentCheckpoints = db.prepare("DELETE FROM active_games WHERE game_key LIKE ?");

  function removeFromCareer(row: Record<string, SQLOutputValue>) {
    const playerId = Number(row.player_id);
    const old = player.get(playerId);
    if (!old) return;

    const counters = Object.fromEntries(Object.entries(careerCounters).map(([column, stat]) => [
      column, Math.max(0, Number(old[column]) - Number(row[stat])),
    ]));
    const opportunities = counters.allTimeCheckoutOpportunities;
    const quote = opportunities > 0 ? legacyRound(counters.allTimeSuccessfulCheckouts / opportunities * 10_000) : 0;
    const previousGames = Number(old.allTimeGamesPlayed);
    const games = Math.max(0, previousGames - 1);
    let average = 0;
    if (games > 0) {
      const left = remainingAverage.get(playerId)!;
      if (left.games === games) {
        average = legacyRound(Number(left.average) * 100);
      } else {
        // Older profiles can contain career totals whose original game rows are missing.
        const deletedAverage = Number(row.game_average) / gameAverageScale;
        average = Math.max(0, legacyRound((Number(old.allTimeAverage) * previousGames - deletedAverage * 100) / games));
      }
    }
    const previousHighest = Number(old.allTimeHighestTotal);
    const highest = Number(row.highest_total) >= previousHighest
      ? Number(remainingHighest.get(playerId, ...nonCareerGameTypes)!.highest) : previousHighest;
    updateCareer.run(...Object.values(counters), games, quote, average, highest, playerId);
  }

  function removeGame(gameId: string, type: string) {
    const rows = nonCareerGameTypes.includes(type) ? [] : results.all(gameId);
    deleteAverages.run(gameId);
    deleteHistory.run(gameId);
    for (const row of rows) removeFromCareer(row);
  }

  function removeTournament(id: number) {
    if (!tournament.get(id)) throw new HttpError(404, "Tournament not found");
    let games = 0;
    for (const { game_id } of tournamentGames.all(id, id)) {
      const gameId = String(game_id);
      const stored = game.get(gameId);
      if (!stored) continue;
      removeGame(gameId, String(stored.game_type));
      games++;
    }
    deleteTournamentCheckpoints.run(`t${id}-m%`);
    deleteTournament.run(id);
    return { games, tournament_id: id };
  }

  return (target: string | number) => writeTransaction(db, () => {
    if (typeof target === "number") return removeTournament(target);
    const stored = game.get(target);
    if (!stored) throw new HttpError(404, "Game not found");
    if (stored.tournament_id !== null) return removeTournament(Number(stored.tournament_id));
    removeGame(target, String(stored.game_type));
    return { games: 1, tournament_id: null };
  });
}
