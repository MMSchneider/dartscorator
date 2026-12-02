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

/** Read running matches, scorer presence, and keypad pairing for each tournament board. */

import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";

const presenceSeconds = 25;
const scorerForgetSeconds = 600;
const labelOrder = new Intl.Collator("en", { sensitivity: "base" });

/** A registered device and its age in whole seconds at the time of the read. */
interface BoardDevice {
  client_id: string;
  label: string | null;
  online: boolean;
  seen_ago: number;
}

/** The stored presence row, with its one-based board and role. */
interface BoardClientRow extends Omit<BoardDevice, "online"> {
  board_no: number;
  role: string;
}

/** Public board summary. A running match can remain on the board after its lease expires. */
interface TournamentBoard {
  board: number;
  match_id: number | null;
  scorer: string | null;
  scorers: BoardDevice[];
  keypads: BoardDevice[];
}

/** Order null labels first, then compare labels and client IDs without case or accent distinctions. */
function compareClients(a: BoardClientRow, b: BoardClientRow): number {
  return Number(a.label !== null) - Number(b.label !== null)
    || labelOrder.compare(a.label ?? "", b.label ?? "")
    || labelOrder.compare(a.client_id, b.client_id);
}

/** Prepare a snapshot read of every configured board. An unknown tournament returns HTTP 404. */
export function tournamentBoardsReader(db: DatabaseSync) {
  const tournament = db.prepare("SELECT boards FROM tournaments WHERE id = ?");
  const matches = db.prepare(`
    SELECT id, board, CASE WHEN unixepoch(claim_expires) > ? THEN claim_label END AS scorer
    FROM tournament_matches WHERE tournament_id = ? AND status = 'running' AND board IS NOT NULL ORDER BY id
  `);
  const clients = db.prepare(`
    SELECT board_no, role, client_id, label, ? - unixepoch(last_seen) AS seen_ago
    FROM tournament_board_clients WHERE tournament_id = ?
  `);

  return (id: number) => readTransaction(db, (): TournamentBoard[] => {
    const row = tournament.get(id);
    if (!row) throw new HttpError(404, "Tournament not found");

    // Share one whole-second clock across the lease and presence checks, whose timestamps are stored in UTC.
    const now = Math.floor(Date.now() / 1000);
    const boards: TournamentBoard[] = Array.from({ length: Number(row.boards) }, (_, index) => ({
      board: index + 1, match_id: null, scorer: null, scorers: [], keypads: [],
    }));
    for (const match of matches.all(now, id)) {
      const board = boards[Number(match.board) - 1];
      if (!board) continue;
      board.match_id = Number(match.id);
      board.scorer = match.scorer === null ? null : String(match.scorer);
    }

    const devices = clients.all(now, id) as unknown as BoardClientRow[];
    for (const { board_no, role, seen_ago, client_id, label } of devices.sort(compareClients)) {
      const board = boards[board_no - 1];
      if (!board) continue;
      const entry = { client_id, label, seen_ago, online: seen_ago <= presenceSeconds };
      // Offline keypads keep their pairing. Scorers that have been absent longer are hidden.
      if (role === "keypad") board.keypads.push(entry);
      else if (seen_ago <= scorerForgetSeconds) board.scorers.push(entry);
    }
    return boards;
  });
}
