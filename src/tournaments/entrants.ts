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

/** Read the tournament entrants and scoring averages shared by the draw and rankings. */

import type { DatabaseSync } from "node:sqlite";
import { legacyRound } from "../services/legacy-scalars.js";

/** A tournament entrant in seed order. Average is the career average in points per three darts. */
export interface TournamentEntrant {
  id: number;
  name: string;
  seed: number;
  final_rank: number | null;
  average: number;
  guest: boolean;
}

/** Stored entrants use fixed-point hundredths for the career average and an integer guest flag. */
interface EntrantRow extends Omit<TournamentEntrant, "average" | "guest"> {
  average: number | null;
  guest: number;
}

/** Prepare a roster read, normalizing SQLite storage to the public draw fields. */
export function tournamentEntrants(db: DatabaseSync) {
  const entrants = db.prepare(`
    SELECT tp.player_id AS id, p.name, tp.seed, tp.final_rank, p.allTimeAverage AS average, p.is_guest AS guest
    FROM tournament_players tp JOIN players p ON p.id = tp.player_id
    WHERE tp.tournament_id = ? ORDER BY tp.seed, tp.player_id
  `);
  return (id: number): TournamentEntrant[] => (entrants.all(id) as unknown as EntrantRow[])
    .map(player => ({ ...player, average: (player.average ?? 0) / 100, guest: Boolean(player.guest) }));
}

/** Return the mean game average per player, converting fixed-point millionths to two decimal places. */
export function tournamentAverages(db: DatabaseSync) {
  const read = db.prepare(`
    SELECT gps.player_id, AVG(gps.game_average) AS average FROM game_player_stats gps
    JOIN game_history gh ON gh.game_id = gps.game_id WHERE gh.tournament_id = ? GROUP BY gps.player_id
  `);
  return (id: number) => new Map(read.all(id).map(entry => [
    Number(entry.player_id), legacyRound(Number(entry.average) / 1_000_000, 100),
  ]));
}
