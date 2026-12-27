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

/** Deliver game reports using the installation’s shared heatmap appearance. */
import type { Request, Response } from "express";
import type { GameMailData } from "../games/game-report.js";
import { gameReportMessage } from "../mail/game-report-message.js";
import { HttpError } from "../server/http-error.js";
import { legacyText } from "../services/legacy-scalars.js";
import { loadUiPreferences } from "../services/ui-preferences.js";
import { reportMailer } from "../services/report-smtp.js";
import { reportMailRequest } from "./report-mail-request.js";

/** Read the latest style when the user requests a report. */
export function gameReportMailHandler(loadReport: (id: string) => GameMailData, dataDirectory: string) {
  const send = reportMailer(dataDirectory);
  return async (request: Request, response: Response) => {
    const data = await reportMailRequest(request, ["gameId"]);
    const gameId = legacyText(data.gameId).trim();
    if (!gameId) throw new HttpError(400, "No game ID provided");
    const report = loadReport(gameId);
    const recipients = await send(async () => gameReportMessage(report, (await loadUiPreferences(dataDirectory)).heatmap), report.emails);
    response.json({ success: true, message: "Email sent successfully", recipients });
  };
}
