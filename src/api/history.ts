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

/** Serve history, display records, statistics, and their report and deletion actions. */

import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { resultDeleter } from "../games/delete-result.js";
import { displayRecordsReader } from "../games/display-records.js";
import { gameReportReader } from "../games/game-report.js";
import { trainingReader } from "../games/training.js";
import { historyReader } from "../games/history.js";
import { playerStatsReader } from "../games/player-statistics.js";
import { statisticsReportReader } from "../games/statistics-report.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { legacyIntCast } from "../services/legacy-scalars.js";
import { gameReportMailHandler } from "./game-report-mail.js";
import { reportMailBody } from "./report-mail-request.js";
import { queryField } from "./request-form.js";
import { readJsonObject, smallJsonBody } from "./request-json.js";
import { statisticsReportMailHandler } from "./statistics-report-mail.js";

/** Register statistics and report routes against the same connection as gameplay. */
export function historyRoutes(db: DatabaseSync, dataDirectory: string): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const loadHistory = historyReader(db);
  const displayRecords = displayRecordsReader(db);
  const deleteResult = resultDeleter(db);
  const reports = gameReportReader(db);
  const playerStats = playerStatsReader(db);
  const training = trainingReader(db);
  router.get("/api/training", (request, response) => {
    response.set("Cache-Control", "no-store").json(training(queryField(request, "player"),
      queryField(request, "period"), queryField(request, "mode")));
  });
  const statisticsReport = statisticsReportReader(db);
  router.all("/php/gameHistory.php", (_request, response) => {
    response.json(loadHistory());
  });
  router.all("/php/display_records.php", (request, response) => {
    try {
      response.json(displayRecords(queryField(request, "players"), queryField(request, "names")));
    } catch (error) {
      log("error", "display-records-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "The records are not available");
    }
  });
  router.all("/php/gameReportData.php", (request, response) => {
    const gameId = (queryField(request, "gameId") ?? "").replace(/^[\0\t\n\v\r ]+|[\0\t\n\v\r ]+$/g, "");
    response.json(reports.read(gameId));
  });
  router.all("/php/playerStatsData.php", (request, response) => {
    response.json(playerStats(queryField(request, "players"), queryField(request, "period")));
  });
  router.all("/php/emailGameStats.php", reportMailBody, gameReportMailHandler(reports.forMail, dataDirectory));
  router.all("/php/emailPlayerStats.php", reportMailBody, statisticsReportMailHandler(statisticsReport, dataDirectory, "player"));
  router.all("/php/emailOverallStats.php", reportMailBody, statisticsReportMailHandler(statisticsReport, dataDirectory, "overall"));
  router.post("/php/deleteGame.php", smallJsonBody, (request, response) => {
    const body = readJsonObject(request.body);
    let target: string | number;
    if (body.tournament_id != null) {
      target = legacyIntCast(body.tournament_id);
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
