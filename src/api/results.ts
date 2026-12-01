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

import { Router, text } from "express";
import type { DatabaseSync } from "node:sqlite";
import { resultRecorder } from "../games/record-result.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { jsonObject, readJsonObject } from "./request-json.js";

const resultBody = text({ type: () => true, defaultCharset: "utf-8", limit: "2mb" });

export function resultRoutes(database: DatabaseSync): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const record = resultRecorder(database);
  router.post("/php/finishGame.php", resultBody, (request, response) => {
    const message = "Invalid input: gameInfo and players are required";
    const body = readJsonObject(request.body, message);
    const info = body.gameInfo;
    const players = body.players;
    if (info === null || typeof info !== "object" || players === null || typeof players !== "object") {
      throw new HttpError(400, message);
    }
    try {
      // Only the tournament workflow supplies an authenticated tournament association.
      const inputs = Array.isArray(players) ? players : Object.values(players);
      response.json({ success: true, ...record(jsonObject(info), inputs) });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      log("error", "game-result-write-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "The game could not be saved");
    }
  });
  router.all("/php/finishGame.php", () => { throw new HttpError(405, "Use POST"); });
  return router;
}
