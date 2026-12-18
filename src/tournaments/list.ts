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

/** Read the tournament summaries shared by the home screen, display menus and game history. */

import type { DatabaseSync } from "node:sqlite";

/** Prepare a snapshot query for public summaries, ordered by status, newest creation time and descending ID. */
export function tournamentListReader(db: DatabaseSync) {
  const tournaments = db.prepare(`
    SELECT t.id, t.name, t.format, t.status, t.boards, t.created_at, t.winner_id, winner.name AS winner,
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
  // Reserved Swiss bye slots remain excluded from the total even before a bye is drawn.
  return () => tournaments.all();
}
