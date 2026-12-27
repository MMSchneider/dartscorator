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

/** Deliver statistics reports using the installation’s shared heatmap appearance. */
import type { Request, Response } from "express";
import { normalizeStatsPeriod } from "../games/statistics-calendar.js";
import type { statisticsReportReader } from "../games/statistics-report.js";
import { statisticsReportMessage } from "../mail/statistics-report-message.js";
import { legacyBool, legacyIntCast } from "../services/legacy-scalars.js";
import { loadUiPreferences } from "../services/ui-preferences.js";
import { reportMailer } from "../services/report-smtp.js";
import { reportMailRequest } from "./report-mail-request.js";

function playerIds(value: unknown): number[] {
  const entries = typeof value === "string" ? value.split(",")
    : value && typeof value === "object" ? Object.values(value) : [value];
  return entries.map(legacyIntCast).filter(Boolean);
}

/** Read the latest style when the user requests a report. */
export function statisticsReportMailHandler(loadReport: ReturnType<typeof statisticsReportReader>,
  dataDirectory: string, mode: "player" | "overall") {
  const send = reportMailer(dataDirectory);
  return async (request: Request, response: Response) => {
    const data = await reportMailRequest(request, ["period", "players", mode === "player" ? "playerId" : "to_players"]);
    const requested = playerIds(data.players);
    const period = normalizeStatsPeriod(data.period);
    const report = mode === "player"
      ? loadReport(period, [...new Set(requested)], { mode, playerId: legacyIntCast(data.playerId) })
      : loadReport(period, requested, { mode, toPlayers: legacyBool(data.to_players) === true });
    const recipients = await send(async () => statisticsReportMessage(report, (await loadUiPreferences(dataDirectory)).heatmap), report.emails);
    response.json({ success: true, message: "Email sent successfully", recipients });
  };
}
