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

/** Store only measured throws from confirmed solo drills, isolated from match statistics. */
import type { DatabaseSync } from "node:sqlite";
import { jsonObject } from "../api/request-json.js";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { validPoint } from "./throw-heatmaps.js";

/** One transaction per session. A retry of the same player/session cannot duplicate a throw. */
export function practiceRecorder(db: DatabaseSync) {
  const player = db.prepare("SELECT 1 FROM players WHERE id=? AND is_guest=0");
  const save = db.prepare(`
    INSERT INTO practice_throws(player_id,session_id,ordinal,segment,multiplier,hit_x,hit_y,target)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(player_id,session_id,ordinal) DO NOTHING
  `);
  return (body: unknown) => writeTransaction(db, () => {
    const { playerId, sessionId, darts } = jsonObject(body);
    if (typeof playerId !== "number" || !Number.isSafeInteger(playerId) || !player.get(playerId) ||
        typeof sessionId !== "string" || !/^[a-f0-9]{32}$/.test(sessionId) ||
        !Array.isArray(darts) || !darts.length || darts.length > 810)
      throw new HttpError(400, "Invalid practice session");
    let last = 0;
    for (const row of darts) {
      if (!Array.isArray(row) || row.length !== 6) throw new HttpError(400, "Invalid practice dart");
      const [ordinal, n, m, x, y, target] = row;
      if (!Number.isInteger(ordinal) || ordinal <= last || ordinal > 810 || !validPoint(x,y) ||
          !Number.isInteger(n) || n < 0 || (n > 20 && n !== 25) ||
          !Number.isInteger(m) || m < 1 || m > (n === 0 ? 1 : n === 25 ? 2 : 3) ||
          !(target === null || (typeof target === "string" && /^(Bull|[DT]?([1-9]|1[0-9]|20))$/.test(target))))
        throw new HttpError(400, "Invalid practice dart");
      last = ordinal;
      save.run(playerId, sessionId, ordinal, n, m, x, y, target);
    }
  });
}
