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

/** Hash tournament PINs and persist the rolling per-tournament lockout for unsuccessful unlocks. */

import { compare, hash } from "bcryptjs";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyText } from "../services/legacy-scalars.js";
import { adminTokenSeconds, type tournamentTokens } from "./admin-token.js";

/** Validate a setup PIN, keeping leading zeros, or allow a blank PIN on an edit. */
export function tournamentPin(input: unknown, optional = false): string {
  const pin = legacyText(input);
  if (optional && !pin) return pin;
  if (pin.length < 4 || pin.length > 8 || /[^0-9]/.test(pin)) throw new HttpError(400, "The PIN needs 4 to 8 digits");
  return pin;
}

/** Use bcrypt for new PINs so the same verifier supports PHP's imported hashes. */
export function hashTournamentPin(pin: string): Promise<string> {
  return hash(pin, 12);
}

/** Private credentials and lock state. The query converts the UTC lock deadline to Unix seconds. */
interface PinState {
  admin_pin_hash: string;
  pin_failures: number;
  deadline: number | null;
}

/** Prepare an unlock operation that rechecks both the current PIN and lock after asynchronous bcrypt. */
export function tournamentUnlock(db: DatabaseSync, issueAdmin: ReturnType<typeof tournamentTokens>["issueAdmin"]) {
  const find = db.prepare("SELECT admin_pin_hash, pin_failures, unixepoch(pin_locked_until) AS deadline FROM tournaments WHERE id = ?");
  const update = db.prepare("UPDATE tournaments SET pin_failures = ?, pin_locked_until = datetime(?, 'unixepoch') WHERE id = ?");

  /** Load the private state or reject a deleted or unknown tournament. */
  function pinState(id: number): PinState {
    const row = find.get(id) as unknown as PinState | undefined;
    if (!row) throw new HttpError(404, "Tournament not found");
    return row;
  }

  /** Report the remaining lockout in whole seconds using the same clock as key expiry. */
  function lockError(row: PinState, now: number): HttpError | undefined {
    if (row.deadline !== null && row.deadline > now) {
      return new HttpError(429, `Too many wrong PINs, try again in ${row.deadline - now} seconds`);
    }
  }

  /** Count parallel attempts without holding the SQLite write lock during bcrypt. */
  return async (id: number, input: unknown) => {
    const pin = legacyText(input);
    for (;;) {
      const prior = pinState(id);
      const blocked = lockError(prior, Math.floor(Date.now() / 1000));
      if (blocked) throw blocked;
      const matches = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(prior.admin_pin_hash)
        && !pin.includes("\0") && await compare(pin, prior.admin_pin_hash);
      const result = writeTransaction(db, () => {
        const current = pinState(id);
        const now = Math.floor(Date.now() / 1000);
        const blocked = lockError(current, now);
        if (blocked) return blocked;
        // A PIN edit during bcrypt invalidates this verifier result. Reload and verify the new hash.
        if (current.admin_pin_hash !== prior.admin_pin_hash) return undefined;
        if (matches) {
          update.run(0, null, id);
          return { token: issueAdmin(id), expires_in: adminTokenSeconds };
        }
        const failures = current.pin_failures + 1;
        const seconds = failures >= 5 ? Math.min(300, 15 * 2 ** (failures - 5)) : 0;
        update.run(failures, seconds > 0 ? now + seconds : null, id);
        return new HttpError(403, "Wrong PIN");
      });
      if (result instanceof HttpError) throw result; // Commit a failed attempt before returning its HTTP error.
      if (result) return result;
    }
  };
}
