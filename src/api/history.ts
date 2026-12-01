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

import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { resultDeleter } from "../games/delete-result.js";
import { historyReader } from "../games/history.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { legacyTruthy, readJsonObject, smallJsonBody } from "./request-json.js";

function tournamentId(value: unknown): number {
  // PHP casts JSON values to an integer, including a leading numeric portion of a string.
  if (typeof value === "string") value = Number(value.trimStart().match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i)?.[0]);
  if (typeof value === "number") return Number.isFinite(value) ? Math.trunc(value) : 0;
  return Number(legacyTruthy(value));
}

export function historyRoutes(db: DatabaseSync): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const loadHistory = historyReader(db);
  const deleteResult = resultDeleter(db);
  router.all("/php/gameHistory.php", (_request, response) => {
    response.json(loadHistory());
  });
  router.post("/php/deleteGame.php", smallJsonBody, (request, response) => {
    const body = readJsonObject(request.body);
    let target: string | number;
    if (body.tournament_id != null) {
      target = tournamentId(body.tournament_id);
    } else if (typeof body.game_id === "string" && body.game_id !== "") {
      target = body.game_id;
    } else {
      throw new HttpError(400, "game_id or tournament_id is required");
    }
    try {
      response.json({ success: true, ...deleteResult(target) });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      log("error", "game-result-delete-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "The game could not be deleted");
    }
  });
  router.all("/php/deleteGame.php", () => { throw new HttpError(405, "Use POST"); });
  return router;
}
