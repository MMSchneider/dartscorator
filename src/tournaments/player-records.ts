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

interface RecentTournament {
  id: number;
  name: string;
  format: string;
  finished_at: string | null;
  players: number;
  rank: number | null;
}

interface TournamentRecord {
  played: number;
  titles: number;
  finals: number;
  podiums: number;
  best_rank: number | null;
  wins: number;
  losses: number;
  recent: RecentTournament[];
}

export function tournamentPlayerRecords(db: DatabaseSync) {
  const tournaments = db.prepare(`
    SELECT tp.player_id, tp.final_rank AS rank, t.id, t.name, t.format, t.finished_at,
           (SELECT COUNT(*) FROM tournament_players x WHERE x.tournament_id = t.id) AS players
    FROM tournament_players tp JOIN tournaments t ON t.id = tp.tournament_id
    WHERE t.status = 'finished' AND tp.player_id IN (SELECT value FROM json_each(?))
    ORDER BY t.finished_at DESC, t.id DESC
  `);
  const matches = db.prepare(`
    SELECT m.p1_id, m.p2_id, m.winner_id
    FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id
    WHERE t.status = 'finished' AND m.status = 'finished' AND m.p1_id IS NOT NULL AND m.p2_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM json_each(?) WHERE value IN (m.p1_id, m.p2_id))
  `);
  return (players: Set<number>) => {
    const records: Record<number, TournamentRecord> = {};
    if (!players.size) return records;
    for (const id of players) {
      records[id] = { played: 0, titles: 0, finals: 0, podiums: 0, best_rank: null, wins: 0, losses: 0, recent: [] };
    }
    const ids = JSON.stringify([...players]);
    for (const { player_id, ...row } of tournaments.all(ids) as unknown as (RecentTournament & { player_id: number })[]) {
      const record = records[player_id];
      const { rank } = row;
      record.played++;
      if (rank !== null) {
        record.titles += Number(rank === 1);
        record.finals += Number(rank <= 2);
        record.podiums += Number(rank <= 3);
        record.best_rank = Math.min(record.best_rank ?? rank, rank);
      }
      if (record.recent.length < 5) record.recent.push(row);
    }
    for (const match of matches.all(ids)) {
      for (const id of [Number(match.p1_id), Number(match.p2_id)]) {
        const record = records[id];
        if (record) record[Number(match.winner_id) === id ? "wins" : "losses"]++;
      }
    }
    return records;
  };
}
