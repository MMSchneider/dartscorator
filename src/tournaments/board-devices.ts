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

/** Register scorers and pair or revoke keypads on tournament boards. */

import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyInt, legacyIntCast } from "../services/legacy-scalars.js";
import type { tournamentTokens } from "./admin-token.js";
import type { tournamentWrites } from "./lifecycle.js";

/** Prepare registry writes. Pairing and the relay use the same registration table. */
export function boardDevices(
  db: DatabaseSync, { requireTournament, bumpVersion }: ReturnType<typeof tournamentWrites>,
  tokens: ReturnType<typeof tournamentTokens>,
) {
  const elsewhere = db.prepare(`
    SELECT board_no FROM tournament_board_clients
    WHERE tournament_id = ? AND role = 'keypad' AND client_id = ? AND board_no <> ?
    ORDER BY board_no LIMIT 1
  `);
  const removeRole = db.prepare("DELETE FROM tournament_board_clients WHERE tournament_id = ? AND client_id = ? AND role = ?");
  const removeAll = db.prepare("DELETE FROM tournament_board_clients WHERE tournament_id = ? AND client_id = ?");
  const register = db.prepare(`
    INSERT INTO tournament_board_clients (tournament_id, board_no, role, client_id, label, last_seen)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(tournament_id, board_no, role, client_id) DO UPDATE SET label = excluded.label, last_seen = excluded.last_seen
  `);
  const seen = db.prepare(`
    UPDATE tournament_board_clients SET last_seen = CURRENT_TIMESTAMP
    WHERE tournament_id = ? AND board_no = ? AND role = ? AND client_id = ?
  `);
  const paired = db.prepare(`
    SELECT 1 FROM tournament_board_clients WHERE tournament_id = ? AND board_no = ? AND role = 'keypad' AND client_id = ?
  `);

  /** Register a scorer or replace a keypad's pairing with admin permission when required. */
  function join(id: number, client: string, label: string, boardInput: unknown, role: string, via: string, admin: boolean) {
    if (role !== "scorer" && role !== "keypad") throw new HttpError(400, "Unknown role");
    return writeTransaction(db, () => {
      const tournament = requireTournament(id);
      if (["finished", "aborted"].includes(tournament.status)) throw new HttpError(409, "The tournament is over");
      const board = legacyInt(boardInput);
      if (board === undefined || board < 1 || board > Math.min(tournament.boards, 4)) throw new HttpError(400, "Unknown board");
      if (role === "keypad") {
        const pairing = tournament.keypad_pairing;
        if (!admin && pairing !== "both" && pairing !== via) {
          throw new HttpError(403, pairing === "qr" ? "Keypads of this tournament are paired with the QR code of the board"
            : "Keypads of this tournament choose their board on the keypad itself");
        }
        const previous = elsewhere.get(id, client, board);
        if (previous && !admin) {
          throw new HttpError(403, `This keypad is already paired with board ${previous.board_no}`, { board: previous.board_no });
        }
        removeRole.run(id, client, "keypad");
      }
      register.run(id, board, role, client, label);
      bumpVersion(id);
      return role === "keypad" ? { board, role, token: tokens.issueKeypad(id, board, client) } : { board, role };
    });
  }

  /** Refresh presence. SQLite counts matching rows even when the stamp stays in the same second.
   *  A device that is registered stays paired for the whole tournament; when the tournament is over the answer is 409, so a
   *  keypad can let go of the board (js/keypad.js). */
  function ping(id: number, client: string, board: unknown, role: string) {
    if (!seen.run(id, legacyIntCast(board), role, client).changes) {
      throw new HttpError(403, "This device is not registered for the board any more");
    }
    if (["finished", "aborted"].includes(requireTournament(id).status)) throw new HttpError(409, "The tournament is over");
    return { ok: true };
  }

  /** Remove one role or every registration for this client and invalidate version polls. */
  function remove(id: number, client: string, role: string | null): void {
    writeTransaction(db, () => {
      if (role === null) removeAll.run(id, client);
      else removeRole.run(id, client, role);
      bumpVersion(id);
    });
  }

  /** Validate a board-scoped token and confirm the pairing has not since been removed or moved. */
  function keypadAllowed(token: string | undefined, id: number, board: number): boolean {
    const client = tokens.keypadClient(token, id, board);
    return client !== undefined && Boolean(paired.get(id, board, client));
  }

  return { join, ping, remove, keypadAllowed };
}
