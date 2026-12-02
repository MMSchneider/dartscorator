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

/** Read the completed tournament podiums and all-time player table for the hall of fame. */

import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { addTournamentPlacement, emptyTournamentPlacements, type TournamentPlacements } from "./player-records.js";

/** A podium placing, which may belong to a guest or be shared by several players. */
interface PodiumPlace {
  id: number;
  name: string;
  rank: number;
}

/** A stored final placing, including membership and guest status for the all-time table. */
interface RankedEntrant extends PodiumPlace {
  tournament_id: number;
  is_guest: number;
}

/** The accumulated hall-of-fame row for a regular player with a recorded placing. */
interface HallPlayer extends TournamentPlacements {
  id: number;
  name: string;
}

/** Prepare the hall of fame with the podium and all-time table from a single snapshot. */
export function tournamentHallOfFameReader(db: DatabaseSync) {
  const tournaments = db.prepare(`
    SELECT t.id, t.name, t.format, t.finished_at,
           (SELECT COUNT(*) FROM tournament_players tp WHERE tp.tournament_id = t.id) AS players
    FROM tournaments t WHERE t.status = 'finished' ORDER BY t.finished_at DESC, t.id DESC
  `);
  const placements = db.prepare(`
    SELECT tp.tournament_id, tp.player_id AS id, tp.final_rank AS rank, p.name, p.is_guest
    FROM tournament_players tp JOIN players p ON p.id = tp.player_id
    JOIN tournaments t ON t.id = tp.tournament_id
    WHERE t.status = 'finished' AND tp.final_rank IS NOT NULL
    ORDER BY tp.final_rank, tp.seed, tp.tournament_id, tp.player_id
  `);

  return () => readTransaction(db, () => {
    const podiums = new Map<number, PodiumPlace[]>();
    const players = new Map<number, HallPlayer>();
    for (const { tournament_id, id, rank, name, is_guest } of placements.all() as unknown as RankedEntrant[]) {
      if (rank <= 3) {
        const podium = podiums.get(tournament_id) ?? [];
        podium.push({ id, name, rank });
        podiums.set(tournament_id, podium);
      }
      // Guest placements belong to each podium, while the all-time table includes only regular profiles.
      if (is_guest) continue;
      const record = players.get(id) ?? { id, name, ...emptyTournamentPlacements() };
      addTournamentPlacement(record, rank);
      players.set(id, record);
    }

    return {
      tournaments: tournaments.all().map(row => ({ ...row, podium: podiums.get(Number(row.id)) ?? [] })),
      // Stable ties retain the order of the first placing found by rank and seed.
      players: [...players.values()].sort((a, b) => b.titles - a.titles || b.finals - a.finals
        || b.podiums - a.podiums || b.played - a.played),
    };
  });
}
