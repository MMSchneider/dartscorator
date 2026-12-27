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

/** Format game reports for HTML and plain-text mail readers. */
import type { GameMailData } from "../games/game-report.js";
import { reportDecimal, reportDuration, reportOrdinal } from "../games/game-report-insights.js";
import { minDartsForBestAverage, ratio } from "../games/game-statistics.js";
import type { UiPreferences } from "../services/ui-preferences.js";
import type { ReportMessage } from "../services/report-smtp.js";
import { escapeMarkup as h, mailDate, mailNumber, mailPercent, reportPalette } from "./report-format.js";
import { figures, formBoxes, mailDocument, section, table } from "./report-layout.js";
import { throwHeatmaps } from "./throw-heatmaps.js";
import { trendChart } from "./trend-chart.js";

const footer = "Sent automatically by Dart Scorator after the game.";
const insightIcons: Record<string, string> = {
  trophy: "🏆", up: "📈", down: "📉", star: "⭐", bullseye: "🎯", target: "🏁", versus: "⚔️", fire: "🔥", flag: "🚩", clock: "⏱️",
};

interface Metric<Player> {
  label: string;
  value: (player: Player) => number | null;
  best?: "max" | "min";
  format?: (value: number, player: Player) => string;
}

function comparison<Player extends { name: string }>(players: Player[], metrics: Metric<Player>[]) {
  const rows = metrics.map(metric => {
    const values = players.map(metric.value);
    const available = values.filter(value => value !== null);
    const best = metric.best && new Set(available).size > 1
      ? (metric.best === "min" ? Math.min(...available) : Math.max(...available)) : null;
    return [metric.label, ...values.map((value, i) => value === null ? "-" : {
      text: metric.format?.(value, players[i]) ?? String(value), best: best !== null && value === best,
    })];
  });
  return table(["Player", ...players.map(player => player.name)], rows);
}

/** Include recorded hits alongside the Around the World target totals. */
function aroundMessage({ report: { game, players } }: Extract<GameMailData, { mode: "around" }>, heat: Heatmaps): ReportMessage {
  const winner = players.find(player => player.won);
  const subject = winner ? `${winner.name} wins Around the World` : "Around the World game report";
  const subtitle = `${mailDate(game.end_ts)} · ${game.direction} · ${game.finish}`;
  const stats = comparison(players, [
    { label: "Targets hit", value: p => p.hits }, { label: "Darts thrown", value: p => p.darts },
    { label: "Legs won", value: p => p.legs_won }, { label: "Sets won", value: p => p.sets_won },
  ]);
  const results = players.map(p => `${p.name}: ${p.hits} targets in ${p.darts} darts, ${p.legs_won} legs won, ${p.sets_won} sets won`);
  return { subject, html: mailDocument(subject, "Around the World", subject, subtitle, subtitle, section("Player statistics", stats) + heat.html, footer),
    text: `${subject}\n${subtitle}\n\n${results.join("\n")}\n` + heat.text, images: heat.images };
}

/** Include the complete throw board alongside Cricket target hits. */
function cricketMessage({ report: { game, players } }: Extract<GameMailData, { mode: "cricket" }>, heat: Heatmaps): ReportMessage {
  const winner = players.find(player => player.won);
  const subject = winner ? `${winner.name} wins Cricket` : "Cricket game report";
  const subtitle = `${mailDate(game.end_ts)} · ${game.variant}`;
  const targets = [20, 19, 18, 17, 16, 15, 25];
  const metrics: Metric<typeof players[number]>[] = [
    { label: "Marks per round", value: p => p.mpr, format: v => mailNumber(v, 2), best: "max" },
    { label: "Marks", value: p => p.marks, best: "max" },
    { label: "Points", value: p => p.points, best: game.variant === "Cut-Throat" ? "min" : "max" },
    { label: "Darts entered", value: p => p.darts }, { label: "Legs won", value: p => p.legs_won, best: "max" },
    ...targets.map(target => ({ label: target === 25 ? "Bull hits" : `${target} hits`,
      value: (p: typeof players[number]) => p.target_hits_available ? p.target_hits[target] : null, best: "max" as const })),
  ];
  const body = section("The game in numbers", figures([
    ["Duration", reportDuration(game.duration)], ["Legs played", game.legs_total], ["Darts entered", game.darts_total],
  ])) + section("Player statistics", comparison(players, metrics), "Target hits count singles, doubles and triples once each. Misses are omitted.");
  const results = players.map(p => `${p.name}${p.won ? " [WINNER]" : ""}: ${mailNumber(p.mpr, 2)} MPR, ${p.marks} marks, ${p.points} points, ${p.darts} darts\n` +
    (p.target_hits_available ? targets.map(target => `${target === 25 ? "Bull" : target}: ${p.target_hits[target]} hits; `).join("") : ""));
  return { subject, html: mailDocument(subject, "Cricket game report", subject, subtitle, subtitle, body + heat.html, footer),
    text: `${subject}\n${subtitle}\n\n${results.join("\n")}\n` + heat.text, images: heat.images };
}

type X01Data = Extract<GameMailData, { mode: "x01" }>;
type X01Player = X01Data["comparisons"][number];

function x01Comparison(players: X01Player[], sets: number) {
  const metrics: Metric<X01Player>[] = [
    { label: "3-dart average", value: p => p.darts >= minDartsForBestAverage ? p.average : null, format: v => mailNumber(v, 1), best: "max" },
    { label: "vs. previous average", value: p => p.previous && p.previous.games >= 3 && p.previous.average > 0 && p.darts >= minDartsForBestAverage
      ? p.average - p.previous.average : null, format: v => (v >= 0 ? "+" : "−") + mailNumber(Math.abs(v), 1) },
    { label: "Points scored", value: p => p.points, format: v => mailNumber(v), best: "max" },
    { label: "Darts thrown", value: p => p.darts, format: v => mailNumber(v) },
    { label: "Highest round", value: p => p.highest, best: "max" }, { label: "180s", value: p => p.n180, best: "max" },
    { label: "Rounds of 100+", value: p => p.n100, best: "max" }, { label: "Rounds of 60+", value: p => p.n60, best: "max" },
    { label: "60+ share of rounds", value: p => p.darts > 0 ? ratio(p.n60, p.darts / 3) * 100 : null, format: mailPercent, best: "max" },
    { label: "Checkout rate", value: p => p.co_opps > 0 ? p.co_rate : null,
      format: (v, p) => `${mailPercent(v)} (${p.co_hits}/${p.co_opps})`, best: "max" },
    { label: "Legs won", value: p => p.legs_won, best: "max" },
  ];
  if (sets > 1) metrics.push({ label: "Sets won", value: p => p.sets_won, best: "max" });
  return comparison(players, metrics);
}

function podium(players: X01Player[], sets: number) {
  return `<table role="presentation" width="100%">${players.map(p => `<tr><td style="padding:0 0 8px">
    <table role="presentation" width="100%" style="background:${p.won ? "#e8f7f0" : "#f5f7fa"};border:1px solid #e6eaf0;border-radius:10px"><tr>
    <td width="54" align="center" style="padding:14px;font-weight:800">${p.won ? "&#127942;" : reportOrdinal(p.rank)}</td>
    <td style="padding:14px 8px"><strong style="font-size:20px">${h(p.name)}</strong>${p.won ? " &nbsp;<b style=\"color:#17794f\">Winner</b>" : ""}
    <div style="color:#6b7685;font-size:13px">Average ${reportDecimal(p.average, 1)}${p.n180 ? ` · ${p.n180} x 180` : ""}</div></td>
    <td align="right" style="padding:14px;font-size:28px;font-weight:800">${sets > 1 ? p.sets_won : p.legs_won}
    <div style="color:#6b7685;font-size:12px;font-weight:400">${sets > 1 ? `${p.sets_won} sets · ` : ""}${p.legs_won} legs</div></td>
    </tr></table></td></tr>`).join("")}</table>`;
}

function averageBars(players: X01Player[]) {
  const eligible = players.filter(player => player.darts >= minDartsForBestAverage);
  if (!eligible.length) return "";
  const max = Math.max(1, ...eligible.map(player => player.average));
  return eligible.map(p => {
    const color = reportPalette[(p.rank - 1) % reportPalette.length];
    const width = Math.max(0, p.average / max * 100);
    return `<div style="padding-bottom:10px"><strong>${h(p.name)}</strong> &nbsp; ${mailNumber(p.average, 1)}
    <table role="presentation" width="100%" style="background:#eef1f5"><tr><td width="${width}%" height="8" bgcolor="${color}"></td><td></td></tr></table></div>`;
  }).join("");
}

type Heatmaps = Awaited<ReturnType<typeof throwHeatmaps>>;

/** Show this game's throws separately from the multi-game trend. */
async function x01Message({ report, comparisons: players, standings, avgDuration, chart }: X01Data, heat: Heatmaps): Promise<ReportMessage> {
  const { game, insights, similar_games } = report;
  const winner = players.find(p => p.won);
  const title = winner ? `${winner.name} wins` : "Game report";
  const gameTitle = `${game.type} · ${game.format} ${game.sets > 1 ? `${game.sets} sets, ` : ""}${game.legs} legs`;
  const when = mailDate(game.end_ts);
  const subtitle = `${when} · ${gameTitle}`;
  const duration = reportDuration(game.duration);
  const average = ratio(players.reduce((sum, p) => sum + p.points, 0), game.darts_total) * 3;
  const highest = players.find(p => p.highest === game.highest && p.highest > 0);
  const subject = winner && players.length === 2 ? `Dart game: ${winner.name} beats ${players[1].name} (${game.type})`
    : `Dart game report: ${players.map(p => p.name).join(", ")} (${game.type})`;
  const preheader = winner ? `${winner.name} won. Average ${reportDecimal(winner.average, 1)}. ${duration} min, ${when}.` : when;
  const trend = await trendChart(chart);
  const bars = averageBars(players);
  const highlights = insights.length ? `<table role="presentation" width="100%">${insights.map(i =>
    `<tr><td width="34" style="padding:7px 0" valign="top">${insightIcons[i.icon] ?? "ℹ️"}</td>
    <td style="padding:7px 0;border-bottom:1px solid #e6eaf0">${h(i.text)}</td></tr>`).join("")}</table>` : "Nothing special to report this time.";
  const body = section("Result", podium(players, game.sets)) + section("The game in numbers", figures([
    ["Duration", duration, avgDuration && similar_games >= 3 ? `avg ${reportDuration(Math.round(avgDuration))}` : undefined],
    ["Legs played", game.legs_total], ["Darts thrown", mailNumber(game.darts_total)],
    ["Group average", mailNumber(average, 1), "3-dart average"], ["180s", game.n180], ["Highest round", game.highest, highest?.name],
  ])) + section("Highlights", highlights) + section("Head to head", x01Comparison(players, game.sets), "Best value of each line highlighted") +
    heat.html + (bars ? section("Average comparison", bars, "Points per three darts") : "") +
    (trend ? section("Average over the last games", '<img src="cid:trend" width="576" alt="Average trend">', "Every dot is one game; the last dot is this game") : "") +
    section("Standing after this game", table(["Player", "Games", "Wins", "Win %", "Avg", { label: "Best", hide: true }, "Form"], standings.map(p => [
      p.name, p.games, p.wins, mailPercent(p.win_rate), p.darts > 0 ? mailNumber(p.average, 1) : "-",
      p.best_avg > 0 ? mailNumber(p.best_avg, 1) : "-", { text: p.form.join(" "), html: formBoxes(p.form) },
    ])), "All games of these players up to now; form = last five results, newest on the right") +
    section("Game details", table(["Detail", "Value"], [["Game", gameTitle], ["Rules", `Check-in ${game.checkin}, checkout ${game.checkout}`],
      ["Started", mailDate(game.start_ts, true)], ["Finished", mailDate(game.end_ts, true)], ["Duration", `${duration} (${game.legs_total} legs)`]]));
  const results = players.map(p => `${p.rank}. ${p.name}  ${p.won ? "[WINNER]" : ""}  avg ${reportDecimal(p.average, 1)}  highest ${p.highest}  ` +
    `180s ${p.n180}  checkout ${p.co_opps > 0 ? `${p.co_hits}/${p.co_opps}` : "-"}`);
  const text = `${title}\n${subtitle}\n\n${results.join("\n")}\n\nHighlights\n${insights.map(i => `- ${i.text}\n`).join("")}` +
    `\nDuration ${duration}, ${game.legs_total} legs, ${game.darts_total} darts\n`;
  return { subject, html: mailDocument(subject, "Game report", title, subtitle, preheader, body,
    `${footer}<br>Switch this e-mail off in the Game Settings on the start page.`), text: text + heat.text, trend, images: heat.images };
}

/** Render only boards belonging to players in the requested game. */
export async function gameReportMessage(data: GameMailData, appearance?: UiPreferences["heatmap"]): Promise<ReportMessage> {
  const heat = await throwHeatmaps(data.report.players, data.heatmaps, appearance);
  if (data.mode === "around") return aroundMessage(data, heat);
  if (data.mode === "cricket") return cricketMessage(data, heat);
  return x01Message(data, heat);
}
