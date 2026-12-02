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

/** Share tournament row checks and persist admin lifecycle transitions. */

import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";

/** State used by tournament writes. Private PIN fields stay in the unlock service. */
export interface TournamentState {
  id: number;
  status: string;
  format: string;
  boards: number;
  keypad_pairing: string;
  settings: string;
}

/** Prepare row reads and version changes for operations already holding the SQLite write lock. */
export function tournamentWrites(db: DatabaseSync) {
  const find = db.prepare("SELECT id, status, format, boards, keypad_pairing, settings FROM tournaments WHERE id = ?");
  const bump = db.prepare("UPDATE tournaments SET version = version + 1 WHERE id = ?");

  /** Get the row or fail with the standard missing tournament error. */
  const requireTournament = (id: number): TournamentState => {
    const row = find.get(id) as unknown as TournamentState | undefined;
    if (!row) throw new HttpError(404, "Tournament not found");
    return row;
  };

  /** Signal a public state change to version polls. */
  const bumpVersion = (id: number): void => { bump.run(id); };
  return { requireTournament, bumpVersion };
}

/** Require a tournament that can still accept scoring and match administration. */
export function requireRunning({ status }: TournamentState): void {
  if (status !== "running") throw new HttpError(409, "The tournament is not running");
}

/** Prepare start, abort and direct admin deletion with their legacy status guards. */
export function tournamentLifecycle(db: DatabaseSync, { requireTournament }: ReturnType<typeof tournamentWrites>) {
  const start = db.prepare("UPDATE tournaments SET status = 'running', started_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ?");
  const abort = db.prepare("UPDATE tournaments SET status = 'aborted', finished_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ?");
  const remove = db.prepare("DELETE FROM tournaments WHERE id = ?");

  /** Start a draft once, recording the UTC start and new version. */
  const startTournament = (id: number) => writeTransaction(db, () => {
    if (requireTournament(id).status !== "setup") throw new HttpError(409, "The tournament was already started");
    start.run(id);
  });

  /** Abort a draft or running tournament. Completed and previously aborted tournaments are immutable. */
  const abortTournament = (id: number) => writeTransaction(db, () => {
    if (["finished", "aborted"].includes(requireTournament(id).status)) {
      throw new HttpError(409, "The tournament is already over");
    }
    abort.run(id);
  });

  /** Remove the draw via cascades. The direct admin action retains history, unlike deletion from History. */
  const deleteTournament = (id: number) => {
    if (!remove.run(id).changes) throw new HttpError(404, "Tournament not found");
    return { deleted: true };
  };
  return { startTournament, abortTournament, deleteTournament };
}
