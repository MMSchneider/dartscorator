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

/** Read the scoring configuration of a tournament match from one SQLite snapshot. */

import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { playerForBrowser } from "../games/player-row.js";
import { HttpError } from "../server/http-error.js";
import { tournamentRounds } from "./draw.js";
import { matchForBrowser, tournamentGameId, tournamentLeaseSeconds, tournamentMatchRows } from "./match-rows.js";
import { decodeSettings, settingsForMatch } from "./settings.js";

/** Prepare a match read with one-based player positions. Missing tournaments and matches return distinct 404 errors. */
export function tournamentMatchReader(db: DatabaseSync) {
  const tournament = db.prepare(`
    SELECT id, name, format, status, boards, keypad_pairing, settings FROM tournaments WHERE id = ?
  `);
  const matchesFor = tournamentMatchRows(db);
  const player = db.prepare("SELECT * FROM players WHERE id = ?");

  return (id: number, matchId: number) => readTransaction(db, () => {
    const tournamentRow = tournament.get(id);
    if (!tournamentRow) throw new HttpError(404, "Tournament not found");
    const matches = matchesFor(id);
    const row = matches.find(match => match.id === matchId);
    if (!row) throw new HttpError(404, "Match not found");

    // Keep side numbers even when a pending or historical match has an empty or deleted slot.
    const players = [row.p1_id, row.p2_id].flatMap((playerId, index) => {
      const entrant = playerId === null ? undefined : player.get(playerId);
      return entrant ? [{ position: index + 1, ...playerForBrowser(entrant) }] : [];
    });
    const { settings, ...publicTournament } = tournamentRow;
    const match = matchForBrowser(row, tournamentRounds(String(publicTournament.format), matches));
    return {
      tournament: publicTournament,
      match,
      round_name: match.round_name,
      settings: settingsForMatch(decodeSettings(String(settings)), row),
      players,
      game_id: tournamentGameId(id, matchId),
      lease: tournamentLeaseSeconds,
    };
  });
}
