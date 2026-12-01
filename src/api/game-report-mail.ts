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

import { raw, type Request, type Response } from "express";
import type { GameMailData } from "../games/game-report.js";
import { gameReportMessage } from "../mail/game-report-message.js";
import { HttpError } from "../server/http-error.js";
import { legacyText } from "../services/legacy-scalars.js";
import { reportMailer } from "../services/report-smtp.js";
import { formFields, queryField } from "./request-form.js";
import { jsonObject } from "./request-json.js";

export const reportMailBody = raw({ type: () => true, limit: "64kb" });

async function requestedGame(request: Request) {
  let json: Record<string, unknown> = {};
  if (Buffer.isBuffer(request.body)) {
    try {
      json = jsonObject(JSON.parse(request.body.toString("utf8")));
    } catch {
      // The legacy handler also allows a query or form when the body is not JSON.
    }
  }
  if (Object.hasOwn(json, "gameId")) return legacyText(json.gameId).trim();
  const query = queryField(request, "gameId");
  if (query !== undefined) return query.trim();
  if (request.is(["application/x-www-form-urlencoded", "multipart/form-data"])) {
    return (await formFields(request)).get("gameId")?.trim() ?? "";
  }
  return "";
}

export function gameReportMailHandler(loadReport: (id: string) => GameMailData, dataDirectory: string) {
  const send = reportMailer(dataDirectory);
  return async (request: Request, response: Response) => {
    const gameId = await requestedGame(request);
    if (!gameId) throw new HttpError(400, "No game ID provided");
    const report = loadReport(gameId);
    const recipients = await send(() => gameReportMessage(report), report.emails);
    response.json({ success: true, message: "Email sent successfully", recipients });
  };
}
