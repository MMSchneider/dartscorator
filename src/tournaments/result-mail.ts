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

/** Build and send the finished tournament report using the shared mail settings and layout. */

import type { DatabaseSync } from "node:sqlite";
import { escapeMarkup as h, mailDate, mailNumber, reportPalette } from "../mail/report-format.js";
import { mailDocument, section, table } from "../mail/report-layout.js";
import { HttpError } from "../server/http-error.js";
import { reportMailer, type ReportMessage } from "../services/report-smtp.js";
import type { tournamentStatisticsReader } from "./statistics.js";

const formats: Readonly<Record<string, string>> = {
  single_elim: "Single elimination", round_robin: "Round robin", double_elim: "Double elimination",
  groups_ko: "Groups + knock-out", swiss: "Swiss system",
};

/** Render the podium, highlights, player table and average bars with escaped player-supplied names. */
function tournamentMail(stats: ReturnType<ReturnType<typeof tournamentStatisticsReader>>): ReportMessage {
  const { tournament, players, highlights } = stats;
  const name = String(tournament.name);
  const winner = players.findLast(player => player.final_rank === 1);
  const time = typeof tournament.finished_at === "string"
    ? Date.parse(tournament.finished_at.replace(" ", "T") + "Z") / 1000 : Date.now() / 1000;
  const when = mailDate(time);
  const format = String(tournament.format);
  const subtitle = `${when} · ${formats[format] ?? format} · ${players.length} players`;
  const title = winner ? winner.name + " wins" : name;
  const subject = `Tournament ${name}${winner ? ": " + title : ""}`;
  const preheader = winner ? `${winner.name} won ${name}. ${when}` : when;
  const medals = ["🥇", "🥈", "🥉"];
  const podium = players.filter(player => player.final_rank !== null && player.final_rank <= 3).map(player => {
    const place = player.final_rank!;
    const summary = `${player.matches} matches · ${player.wins} won${player.average === null ? "" : " · average " + mailNumber(player.average, 1)}`;
    return `<tr><td style="padding:12px;background:${place === 1 ? "#e8f7f0" : "#f5f7fa"}">
      <strong>${medals[place - 1] ?? place} ${h(player.name)}</strong><div>${h(summary)}</div></td></tr>`;
  }).join("");
  const highlightsHtml = highlights.length ? `<ul>${highlights.map(row => `<li>${h(row.text)}</li>`).join("")}</ul>` : "";
  const rows = players.map(player => [
    player.final_rank === null ? player.name : `${player.final_rank}. ${player.name}`,
    `${player.wins}-${player.losses}`, `${player.legs_won}-${player.legs_lost}`,
    player.average === null ? "-" : mailNumber(player.average, 1), player.n180,
    player.highest > 0 ? player.highest : "-", player.co_rate === null ? "-" : mailNumber(player.co_rate) + "%",
  ]);
  const bars = players.flatMap((player, index) => player.average === null ? [] : [{
    name: player.name, average: player.average, color: reportPalette[index % reportPalette.length],
  }]).sort((a, b) => b.average - a.average);
  const max = Math.max(1, bars[0]?.average ?? 0);
  const body = section("Final ranking", `<table role="presentation" width="100%">${podium}</table>`)
    + section("Highlights", highlightsHtml)
    + section("Players", table(["Player", "W-L", "Legs", "Avg", { label: "180s", hide: true },
      { label: "High", hide: true }, { label: "CO", hide: true }], rows),
    "Average = points per three darts over all games of the tournament")
    + (bars.length ? section("Tournament average", bars.map(row =>
      `<div>${h(row.name)} · ${mailNumber(row.average, 1)}</div><div style="background:${row.color};height:8px;width:${Math.max(0, row.average / max * 100)}%"></div>`
    ).join(""), "Points per three darts") : "");
  const text = `${title}\n${name} - ${subtitle}\n\n`
    + players.map(player => `${player.final_rank === null ? "" : player.final_rank + ". "}${player.name}  ${player.wins}-${player.losses}  avg ${player.average === null ? "-" : mailNumber(player.average, 1)}\n`).join("")
    + "\nHighlights\n" + highlights.map(row => "- " + row.text + "\n").join("");
  return { subject, html: mailDocument(subject, "Tournament", title, name + " · " + subtitle, preheader, body,
    "Sent by Dart Scorator after the tournament."), text };
}

/** Send only for finished tournaments. Player and guest addresses go in blind copy. */
export function tournamentResultMailer(
  db: DatabaseSync, dataDirectory: string, readStats: ReturnType<typeof tournamentStatisticsReader>,
) {
  const send = reportMailer(dataDirectory);
  const recipients = db.prepare(`
    SELECT p.email FROM tournament_players tp JOIN players p ON p.id = tp.player_id
    WHERE tp.tournament_id = ? AND p.email <> '' ORDER BY tp.seed
  `);
  return async (id: number) => {
    const stats = readStats(id);
    if (stats.tournament.status !== "finished") throw new HttpError(409, "The tournament is not finished yet");
    try {
      return await send(async () => tournamentMail(stats), recipients.all(id).map(row => String(row.email)));
    } catch (error) {
      // The tournament dialog uses 422 for configuration and delivery failures.
      if (error instanceof HttpError) throw new HttpError(422, error.message);
      throw error;
    }
  };
}
