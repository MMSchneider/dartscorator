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

import type { GameMailData } from "../games/game-report.js";
import { reportDecimal, reportDuration, reportOrdinal } from "../games/game-report-insights.js";
import { minDartsForBestAverage, ratio } from "../games/game-statistics.js";
import type { ReportMessage } from "../services/report-smtp.js";
import { escapeMarkup as h, mailDate, mailNumber, mailPercent, reportPalette } from "./report-format.js";
import { trendChart } from "./trend-chart.js";

const font = "'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const footer = "Sent automatically by Dart Scorator after the game.";
const insightIcons: Record<string, string> = {
  trophy: "🏆", up: "📈", down: "📉", star: "⭐", bullseye: "🎯", target: "🏁", versus: "⚔️", fire: "🔥", flag: "🚩", clock: "⏱️",
};

function document(title: string, kicker: string, heading: string, subtitle: string, preheader: string, body: string, note = footer) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light only"><title>${h(title)}</title>
  <style>table{border-collapse:collapse}img{border:0;max-width:100%;height:auto}
  @media(max-width:660px){.wrap{width:100%!important}.pad{padding-left:16px!important;padding-right:16px!important}.cell{padding:8px 5px!important}.hide-sm{display:none!important}}</style></head>
  <body style="margin:0;padding:0;background:#eef1f5;color:#1f2733;font-family:${font}">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${h(preheader)}</div>
  <table role="presentation" width="100%"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" class="wrap" width="640" style="max-width:640px;background:white">
  <tr><td class="pad" style="background:#11161d;padding:28px 32px 26px;border-bottom:4px solid #2f7bf5;border-radius:14px 14px 0 0">
  <div style="font-size:12px;letter-spacing:2px;font-weight:700;color:#7fb2ff;text-transform:uppercase">&#9679; Dart Scorator &middot; ${h(kicker)}</div>
  <div style="font-size:32px;font-weight:800;color:white;padding-top:10px">${h(heading)}</div>
  <div style="font-size:15px;color:#aab4c3;padding-top:8px">${h(subtitle)}</div></td></tr>
  ${body}<tr><td class="pad" style="padding:22px 32px;text-align:center;background:#f5f7fa;color:#6b7685;font-size:12px;border-radius:0 0 14px 14px">${note}</td></tr>
  </table></td></tr></table></body></html>`;
}

function section(title: string, body: string, subtitle = "") {
  return `<tr><td class="pad" style="padding:26px 32px;border-top:1px solid #e6eaf0">
  <div style="font-size:19px;font-weight:800">${h(title)}</div>
  ${subtitle ? `<div style="font-size:13px;color:#6b7685;padding-top:3px">${h(subtitle)}</div>` : ""}
  <div style="padding-top:14px">${body}</div></td></tr>`;
}

interface Cell { text: string | number; best?: boolean; html?: string }
type TableCell = string | number | Cell;

function table(columns: string[], rows: TableCell[][], hideOnMobile = -1) {
  const align = (index: number) => index === 0 ? "left" : "right";
  const css = (index: number) => index === hideOnMobile ? "cell hide-sm" : "cell";
  const heading = columns.map((column, i) => `<th class="${css(i)}" scope="col" align="${align(i)}" style="padding:10px 8px;background:#eef1f5;color:#465260">${h(column)}</th>`).join("");
  const body = rows.map(row => `<tr>${row.map((raw, i) => {
    const cell = typeof raw === "object" ? raw : { text: raw };
    const colors = cell.best ? "background:#e8f7f0;color:#17794f;font-weight:700;" : "";
    return `<td class="${css(i)}" align="${align(i)}" style="padding:10px 8px;border-top:1px solid #e6eaf0;${colors}">${cell.html ?? h(cell.text)}</td>`;
  }).join("")}</tr>`).join("");
  return `<table width="100%" style="font-size:14px"><thead><tr>${heading}</tr></thead><tbody>${body}</tbody></table>`;
}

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

function figures(items: [label: string, value: string | number, sub?: string][]) {
  const rows = [];
  for (let i = 0; i < items.length; i += 3) {
    rows.push(`<tr>${items.slice(i, i + 3).map(([label, value, sub]) => `<td width="33%" style="padding:0 8px 8px 0">
    <div style="padding:12px;background:#f5f7fa;border-radius:8px"><strong style="font-size:24px">${h(value)}</strong>
    <div style="font-size:12px;color:#6b7685;text-transform:uppercase">${h(label)}</div>
    ${sub ? `<div style="font-size:12px;color:#6b7685">${h(sub)}</div>` : ""}</div></td>`).join("")}</tr>`);
  }
  return `<table role="presentation" width="100%">${rows.join("")}</table>`;
}

function formBoxes(form: ("W" | "L")[]) {
  return form.map(result => `<span style="display:inline-block;padding:3px 4px;margin:1px;border-radius:3px;font-weight:700;${result === "W"
    ? "background:#e8f7f0;color:#17794f" : "background:#fdecee;color:#c5303c"}">${result}</span>`).join("");
}

function aroundMessage({ report: { game, players } }: Extract<GameMailData, { mode: "around" }>): ReportMessage {
  const winner = players.find(player => player.won);
  const subject = winner ? `${winner.name} wins Around the World` : "Around the World game report";
  const subtitle = `${mailDate(game.end_ts)} · ${game.direction} · ${game.finish}`;
  const stats = comparison(players, [
    { label: "Targets hit", value: p => p.hits }, { label: "Darts thrown", value: p => p.darts },
    { label: "Legs won", value: p => p.legs_won }, { label: "Sets won", value: p => p.sets_won },
  ]);
  const results = players.map(p => `${p.name}: ${p.hits} targets in ${p.darts} darts, ${p.legs_won} legs won, ${p.sets_won} sets won`);
  return { subject, html: document(subject, "Around the World", subject, subtitle, subtitle, section("Player statistics", stats)),
    text: `${subject}\n${subtitle}\n\n${results.join("\n")}\n` };
}

function cricketMessage({ report: { game, players } }: Extract<GameMailData, { mode: "cricket" }>): ReportMessage {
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
  return { subject, html: document(subject, "Cricket game report", subject, subtitle, subtitle, body),
    text: `${subject}\n${subtitle}\n\n${results.join("\n")}\n` };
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

async function x01Message({ report, comparisons: players, standings, avgDuration, chart }: X01Data): Promise<ReportMessage> {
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
    (bars ? section("Average comparison", bars, "Points per three darts") : "") +
    (trend ? section("Average over the last games", '<img src="cid:trend" width="576" alt="Average trend">', "Every dot is one game; the last dot is this game") : "") +
    section("Standing after this game", table(["Player", "Games", "Wins", "Win %", "Avg", "Best", "Form"], standings.map(p => [
      p.name, p.games, p.wins, mailPercent(p.win_rate), p.darts > 0 ? mailNumber(p.average, 1) : "-",
      p.best_avg > 0 ? mailNumber(p.best_avg, 1) : "-", { text: p.form.join(" "), html: formBoxes(p.form) },
    ]), 5), "All games of these players up to now; form = last five results, newest on the right") +
    section("Game details", table(["Detail", "Value"], [["Game", gameTitle], ["Rules", `Check-in ${game.checkin}, checkout ${game.checkout}`],
      ["Started", mailDate(game.start_ts, true)], ["Finished", mailDate(game.end_ts, true)], ["Duration", `${duration} (${game.legs_total} legs)`]]));
  const results = players.map(p => `${p.rank}. ${p.name}  ${p.won ? "[WINNER]" : ""}  avg ${reportDecimal(p.average, 1)}  highest ${p.highest}  ` +
    `180s ${p.n180}  checkout ${p.co_opps > 0 ? `${p.co_hits}/${p.co_opps}` : "-"}`);
  const text = `${title}\n${subtitle}\n\n${results.join("\n")}\n\nHighlights\n${insights.map(i => `- ${i.text}\n`).join("")}` +
    `\nDuration ${duration}, ${game.legs_total} legs, ${game.darts_total} darts\n`;
  return { subject, html: document(subject, "Game report", title, subtitle, preheader, body,
    `${footer}<br>Switch this e-mail off in the Game Settings on the start page.`), text, trend };
}

export async function gameReportMessage(data: GameMailData): Promise<ReportMessage> {
  if (data.mode === "around") return aroundMessage(data);
  if (data.mode === "cricket") return cricketMessage(data);
  return x01Message(data);
}
