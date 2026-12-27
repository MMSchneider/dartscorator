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

/** Format statistics reports for HTML and plain-text mail readers. */
import { reportDecimal, reportDuration } from "../games/game-report-insights.js";
import { ratio } from "../games/game-statistics.js";
import { pairFor } from "../games/head-to-head.js";
import type { StatisticsReport } from "../games/statistics-report.js";
import type { UiPreferences } from "../services/ui-preferences.js";
import type { ReportMessage } from "../services/report-smtp.js";
import { escapeMarkup as h, mailDate, mailDay, mailNumber, mailPercent } from "./report-format.js";
import { figures, formBoxes, mailDocument, section, table } from "./report-layout.js";
import { fieldHitCharts, throwHeatmaps } from "./throw-heatmaps.js";
import { trendChart } from "./trend-chart.js";

const recordFormats = [
  ["average", "Best game average", (value: number) => mailNumber(value, 1)],
  ["highest", "Highest round", String],
  ["n180", "Most 180s in a game", String],
  ["checkout", "Best checkout rate", (value: number) => mailNumber(value) + "%"],
  ["longest", "Longest game", reportDuration],
  ["shortest", "Shortest game", reportDuration],
] as const;

function comparisons({ single, opponents, mostActive, pairs }: StatisticsReport): string {
  if (!pairs.size) return "";
  if (single) {
    const rows = opponents.map(pair => [
      pair.name, pair.games, pair.a_wins, pair.b_wins,
      pair.a_wins + pair.b_wins ? mailPercent(ratio(pair.a_wins, pair.a_wins + pair.b_wins) * 100) : "-",
    ]);
    return section("Against the others", table(["Opponent", "Games", "Won", "Lost", "Win %"], rows),
      "Games they played against each other (all time). Win % counts the games decided between the two.");
  }
  const columns = mostActive.map(({ name }) => {
    const letters = Array.from(name);
    return { label: letters.length > 9 ? letters.slice(0, 8).join("") + "." : name, align: "center" as const };
  });
  const rows = mostActive.map(a => [a.name, ...mostActive.map(b => {
    if (a.id === b.id) return "-";
    const pair = pairFor(pairs, a.id, b.id);
    return pair.games ? { text: `${pair.a_wins} - ${pair.b_wins}`, best: pair.a_wins > pair.b_wins } : ".";
  })]);
  return section("Head to head", table(["", ...columns], rows),
    "Wins - losses of the player in the row against the player in the column (all time)");
}

function activity(monthly: StatisticsReport["monthly"]): string {
  const max = Math.max(...monthly.map(month => month.games));
  if (!max) return "";
  const bars = monthly.map(({ label, year, games }) => `<tr>
    <td style="width:82px;padding:4px 8px 4px 0;white-space:nowrap">${h(label)} ${h(year)}</td>
    <td>${games ? `<div style="width:${games / max * 100}%;height:12px;background:#4c9aff;border-radius:4px"></div>` : ""}</td>
    <td align="right" style="width:36px">${games}</td></tr>`).join("");
  return section("Activity", `<table width="100%" role="presentation">${bars}</table>`, "Games per month");
}

/** Include boards for the filtered leaderboard, even when no average trend qualifies. */
export async function statisticsReportMessage(report: StatisticsReport, appearance?: UiPreferences["heatmap"]): Promise<ReportMessage> {
  const { periodLabel, board, totals, single, generated, bestStreak } = report;
  const subject = `Dart statistics: ${single?.name ?? "overall"} (${periodLabel})`;
  const title = single ? `${single.name} - player statistics` : "Overall statistics";
  const kicker = single ? "Player report" : "Statistics report";
  const generatedDate = mailDate(generated);
  const text = [title, `${periodLabel}, ${generatedDate}`, ""];
  const fields = await fieldHitCharts(report.fieldHits);
  if (!totals.games) {
    const empty = section("No games in this period", "There are no finished X01 games for the selected period.");
    return {
      subject,
      text: [...text, "No games in this period.", ""].join("\n") + fields.text, images: fields.images,
      html: mailDocument(subject, kicker, title, `${periodLabel} · ${generatedDate}`, "No games in this period.", empty + fields.html, "Sent by Dart Scorator."),
    };
  }

  text.push(`${totals.games} games, ${totals.players} players, ${mailNumber(totals.darts)} darts, average ${mailNumber(totals.average, 1)}`, "");
  const overview = section("At a glance", figures([
    ["Games played", totals.games],
    [single ? "Wins" : "Players", single ? `${mailNumber(single.wins)} (${mailPercent(single.win_rate)})` : totals.players],
    ["Time at the board", totals.seconds >= 3600 ? `${mailNumber(totals.seconds / 3600, 1)} h` : reportDuration(totals.seconds)],
    ["Darts thrown", mailNumber(totals.darts), `${mailNumber(totals.points)} points`],
    [single ? "3-dart average" : "Average of everybody", mailNumber(totals.average, 1)],
    ["180s", totals.n180, `Highest round ${totals.highest}`],
  ]));
  const leaderRows = board.map((player, index) => {
    const rate = mailPercent(player.win_rate);
    const rank = `${index + 1}. ${player.name}`;
    text.push(`${rank}  games ${player.games}  wins ${player.wins} (${rate})  avg ${reportDecimal(player.average, 1)}`);
    const streak = player.streak.type === "W" && player.streak.length >= 2 ? ` &#128293;${player.streak.length}` : "";
    return [rank, player.games, player.wins, rate, player.darts ? mailNumber(player.average, 1) : "-",
      { text: player.form.join(" "), html: formBoxes(player.form) + streak }];
  });
  const leaders = section(single ? "Results" : "Leaderboard", table([
    "Player", { label: "Games", hide: true }, "Wins", "Win %", "Avg", { label: "Form", align: "left" },
  ], leaderRows), "Ranked by wins, then win rate and average. Form: last five games, newest on the right.");
  const heat = await throwHeatmaps(board, report.heatmaps, appearance);
  const trend = await trendChart(report.chart);
  const chart = trend ? section("Average over time", '<img src="cid:trend" alt="Average trend" width="100%">',
    "Game average of the last 15 games of each player" + (board.length > 6 ? " (six most active players)" : "")) : "";
  const scoreRows = board.map(p => [
    p.name, p.best_avg > 0 ? mailNumber(p.best_avg, 1) : "-", p.highest, p.n180, p.n100,
    mailPercent(ratio(p.n60, p.darts / 3) * 100), p.co_opps ? `${mailPercent(p.co_rate)} (${p.co_hits}/${p.co_opps})` : "-",
  ]);
  const scoring = section("Scoring and checkouts", table([
    "Player", "Best avg", { label: "High", hide: true }, "180", { label: "100+", hide: true }, "60+ %", "Checkout",
  ], scoreRows), "Best avg = best single game. 100+ and 60+ count rounds; 60+ % is the share of all rounds.");

  text.push("", "Records");
  const recordRows = [];
  for (const [key, label, format] of recordFormats) {
    const record = report.records.get(key);
    if (!record) continue;
    const value = format(record.value);
    const date = mailDate(record.ts);
    text.push(`${label}: ${value} - ${record.who} (${date})`);
    recordRows.push([label, { text: value, html: `<b>${h(value)}</b>` }, record.who, date]);
  }
  if (bestStreak) {
    const value = `${bestStreak.best_streak} games`;
    recordRows.push(["Longest winning streak", { text: value, html: `<b>${h(value)}</b>` }, bestStreak.name, ""]);
  }
  const records = recordRows.length ? section("Records", table([
    "Record", { label: "Value", align: "left" }, { label: "Who", align: "left" }, { label: "When", align: "left" },
  ], recordRows)) : "";
  const recent = section("Recent games", table([
    "Date", { label: "Players", align: "left" }, { label: "Winner", align: "left" }, { label: "Game", align: "left" }, "Time",
  ], report.recent.map(game => {
    const winner = game.players.find(player => player.won)?.name;
    return [mailDay(game.end_ts), game.players.map(player => player.name).join(" vs "),
      winner ? { text: winner, html: `<b>${h(winner)}</b>` } : "-", game.type, reportDuration(game.duration)];
  })));
  const subtitle = `${periodLabel} · ${mailDate(totals.first)} - ${mailDate(totals.last)}`;
  const preheader = `${totals.games} games, ${totals.players} players. ${board[0].name} leads with ${board[0].wins} wins.`;
  const body = overview + leaders + heat.html + fields.html + chart + scoring + records + comparisons(report) + activity(report.monthly) + recent;
  const footer = `Sent by Dart Scorator on ${h(generatedDate)}.<br>Period statistics use finished games. All-time hit counts use every recorded X01 dart.`;
  return { subject, html: mailDocument(subject, kicker, title, subtitle, preheader, body, footer), text: [...text, ""].join("\n") + heat.text + fields.text, trend, images: [...heat.images, ...fields.images] };
}
