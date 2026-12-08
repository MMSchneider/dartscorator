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

/** Read public tournament detail and version polls from one SQLite snapshot. */

import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyIntCast } from "../services/legacy-scalars.js";
import { tournamentProgress, tournamentRounds } from "./draw.js";
import { tournamentAverages, tournamentEntrants } from "./entrants.js";
import { matchForBrowser, tournamentMatchRows } from "./match-rows.js";
import { decodeSettings } from "./settings.js";
import { groupStandings, roundRobinStandings, swissStandings } from "./standings.js";

/** Public tournament metadata stored in SQLite. Timestamps are UTC and settings are stored as JSON text. */
interface TournamentRow {
  id: number;
  name: string;
  format: string;
  status: string;
  boards: number;
  keypad_pairing: string;
  version: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  winner_id: number | null;
  settings: string;
}

/** Prepare public detail and version reads. Reuse an existing transaction when returning a saved draw. */
export function tournamentDetailReader(db: DatabaseSync) {
  const version = db.prepare("SELECT version FROM tournaments WHERE id = ?");
  // Select public columns explicitly so private PIN state never enters the response.
  const tournament = db.prepare(`
    SELECT id, name, format, status, boards, keypad_pairing, version, created_at, started_at, finished_at, winner_id, settings
    FROM tournaments WHERE id = ?
  `);
  const entrantsFor = tournamentEntrants(db);
  const matchesFor = tournamentMatchRows(db);
  const averagesFor = tournamentAverages(db);

  /** Read public detail within a caller's snapshot. A matching version skips loading the draw. */
  const read = (id: number, since?: number) => {
    if (since !== undefined && version.get(id)?.version === since) return { unchanged: true, version: since };
    const row = tournament.get(id) as unknown as TournamentRow | undefined;
    if (!row) throw new HttpError(404, "Tournament not found");

    const settings = decodeSettings(row.settings);
    const players = entrantsFor(id);
    const matchRows = matchesFor(id);
    const rounds = tournamentRounds(row.format, matchRows);
    const averages = averagesFor(id);
    const data = {
      tournament: { ...row, settings, progress: tournamentProgress(matchRows) },
      players,
      matches: matchRows.map(match => matchForBrowser(match, rounds)),
      rounds,
      averages: averages.size ? Object.fromEntries(averages) : [],
    };

    const pointsWin = legacyIntCast(typeof settings === "object" && !Array.isArray(settings) ? settings.points_win ?? 2 : 2);
    if (row.format === "round_robin") {
      return { ...data, standings: roundRobinStandings(players.map(player => player.id), matchRows, pointsWin, averages) };
    }
    if (row.format === "groups_ko" || row.format === "swiss") {
      const seeds = new Map(players.map(player => [player.id, player.seed]));
      return row.format === "swiss"
        ? { ...data, standings: swissStandings(players.map(player => player.id), matchRows, pointsWin, averages, seeds) }
        : { ...data, groups: groupStandings(matchRows, pointsWin, averages, seeds) };
    }
    return data;
  };
  return (id: number, since?: number) => db.isTransaction ? read(id, since) : readTransaction(db, () => read(id, since));
}
