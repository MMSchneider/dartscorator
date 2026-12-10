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

// Dart Royale balancing simulator: the output formats. formatSummary() writes the console / Markdown summary, formatComparison() the
// difference of two results and renderHtml() the self-contained HTML report (inline CSS and inline SVG charts, no scripts, no external
// requests). All functions are pure: they only read the result of simulate().
"use strict";

const { NOTICE, THRESHOLDS } = require("./recommend.js");

const pct = (value, digits = 1) => `${(100 * value).toFixed(digits)}%`;
const num = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : "-");
const signed = (value, digits = 1) => `${value >= 0 ? "+" : "-"}${Math.abs(value).toFixed(digits)}`;
const esc = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One line that describes the configuration of the result. */
function configLine(result) {
  const { config, options } = result;
  const mode = config.mode === "rounds" ? `${config.rounds} rounds` : config.mode === "target" ? `target ${config.target} points` : `survival, ${config.lives} lives (max ${config.maxRounds} rounds)`;
  const deckSize = result.deck.reduce((sum, card) => sum + card.quantity, 0);
  return `preset ${config.preset}, ${mode}, ${config.attempts} attempt(s) per target, ${deckSize} cards, tiebreak ${config.tiebreak}, starter rotation ${config.rotation}; ${options.players} players, ${options.games} games, seed ${options.seed}, seats ${options.rotate ? "rotate" : "fixed"}`;
}

/** The cards of the main block with their figures, best effect first. */
function cardRows(result) {
  const main = result.main;
  return main.cards
    .map((card) => {
      const info = result.deck.find((entry) => entry.type === card.type) || { title: card.type, category: "", quantity: 0, percent: 0 };
      const averageFinal = card.n ? card.final / card.n : 0;
      return {
        type: card.type,
        title: info.title,
        category: info.category,
        quantity: info.quantity,
        percent: info.percent,
        drawsPerGame: card.drawn / main.games,
        drawShare: main.cardsDrawn ? card.drawn / main.cardsDrawn : 0,
        draws: card.n,
        avgImmediate: card.n ? card.immediate / card.n : 0,
        avgFinal: averageFinal,
        effect: card.n ? averageFinal - main.baseline.avgFinal : 0,
        bustAfter: card.n ? card.bustAfter / card.n : 0,
        bustDirect: card.n ? card.bustDirect / card.n : 0,
      };
    })
    .sort((a, b) => b.effect - a.effect || a.type.localeCompare(b.type));
}

// ------------------------------------------------------------------ plain text and Markdown
/** A table as Markdown (| a | b |) or as aligned plain text. */
function textTable(headers, rows, markdown) {
  if (markdown) {
    const line = (cells) => `| ${cells.join(" | ")} |`;
    return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
  }
  const widths = headers.map((header, i) => Math.max(header.length, ...rows.map((row) => String(row[i]).length)));
  const line = (cells) => cells.map((cell, i) => (i === 0 ? String(cell).padEnd(widths[i]) : String(cell).padStart(widths[i]))).join("  ");
  return [line(headers), widths.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)].join("\n");
}

/**
 * The console / Markdown summary of a result.
 * @param {object} result a result of simulate()
 * @param {{markdown?: boolean}} [format] Markdown headings and tables instead of plain text
 * @returns {string}
 */
function formatSummary(result, { markdown = false } = {}) {
  const main = result.main;
  const out = [];
  const heading = (text) => out.push("", markdown ? `## ${text}` : `${text}\n${"=".repeat(text.length)}`);
  const table = (headers, rows) => out.push(textTable(headers, rows, markdown));
  out.push(markdown ? "# Dart Royale balancing simulation" : "Dart Royale balancing simulation", configLine(result));

  heading("Game");
  table(["Metric", "Value"], [
    ["Turns per game", num(main.game.avgTurns)],
    ["Rounds per game", num(main.game.avgRounds)],
    ["Darts per game (per player)", `${num(main.game.avgDarts)} (${num(main.game.avgDartsPerPlayer)})`],
    ["Bust rate per turn", pct(main.overall.bustRate)],
    ["Bank rate per turn", pct(main.overall.bankRate)],
    ["Freeze rate per turn", pct(main.overall.freezeRate)],
    ["Points banked per turn", num(main.overall.avgPointsPerTurn, 2)],
    ["Final score per player (sd)", `${num(main.overall.avgScore)} (${num(main.overall.sdScore)})`],
    ["Games with sudden death / shared win", `${pct(main.game.suddenDeathShare)} / ${pct(main.game.sharedWinShare)}`],
    ["Longest challenge streak", main.overall.longestStreak],
    ["Highest pot / highest bank", `${main.overall.highestPot} / ${main.overall.highestBank}`],
  ]);

  heading("Players (main block)");
  table(["Player", "Win", "Score", "Pts/turn", "Bust", "Bank", "Freeze", "Risk", "Target acc."], main.entries.map((e, i) => [
    `${e.key}${main.entries.filter((x) => x.key === e.key).length > 1 ? ` #${i + 1}` : ""}`, pct(e.winRate), num(e.avgScore), num(e.avgPointsPerTurn, 2), pct(e.bustRate), pct(e.bankRate), pct(e.freezeRate), pct(e.riskIndex, 0), pct(e.targetAccuracy, 0),
  ]));

  heading("Win probability by skill and by strategy");
  table(["Group", "Win rate"], [...main.byProfile.map((g) => [`skill ${g.name}`, pct(g.winRate)]), ...main.byStrategy.map((g) => [`strategy ${g.name} (main lineup)`, pct(g.winRate)]), ...(result.strategies ? result.strategies.entries.map((e) => [`strategy ${e.strategy} (equal skill)`, pct(e.winRate)]) : [])]);

  heading("Seats and starting-player advantage");
  table(["Seat", "Main lineup", ...(result.equal ? ["Identical players"] : [])], main.seats.map((s, i) => [s.seat + 1, pct(s.winRate), ...(result.equal ? [pct(result.equal.seats[i].winRate)] : [])]));
  if (result.equal) out.push(`Starter advantage (identical players): ${signed(100 * result.equal.seatAdvantage.difference)} percentage points, standard error ${pct(result.equal.seatAdvantage.standardError, 2)}.`);

  heading("Skill versus luck");
  table(["Measure", "Value"], [
    ["Win variance explained by skill and strategy (main lineup)", pct(result.skillLuck.explainedByEntry)],
    ...(result.skillLuck.explainedByStrategyBlock === null ? [] : [["Win variance explained by strategy (equal skill)", pct(result.skillLuck.explainedByStrategyBlock)]]),
    ...result.headToHead.map((h) => [`${h.a} vs ${h.b}`, pct(h.aWinRate)]),
    ...(result.skillLuck.equalScoreSd === null ? [] : [["Score sd between equal players (cv)", `${num(result.skillLuck.equalScoreSd)} (${pct(result.skillLuck.equalScoreCv, 0)})`]]),
  ]);

  heading("Special cards (effect on the turn against an average card)");
  table(["Card", "Qty", "Deck", "Drawn/game", "Turn result", "Effect", "Bust after"], cardRows(result).map((c) => [c.type, c.quantity, pct(c.percent / 100), num(c.drawsPerGame, 2), signed(c.avgFinal), signed(c.effect), pct(c.bustAfter, 0)]));

  heading("Pots");
  table(["Pot", "At banking", "Lost at a bust"], main.bankPots.bins.map((bin, i) => [bin.label, pct(bin.share), pct(main.bustPots.bins[i].share)]));
  out.push(`Average pot at banking ${num(main.bankPots.average)}, average pot lost at a bust ${num(main.bustPots.average)}.`);

  if (main.minigames?.played) {
    heading("Minigames");
    out.push(minigameSummary(main.minigames));
    table(minigameHeaders, minigameRows(main.minigames));
    table(["Skill", "Minigames played", "Win rate", "Points received"], main.byProfile.map((p) => [p.name, p.minigames, pct(p.minigameWinRate), p.minigamePoints]));
  }

  heading("Recommendations");
  out.push(...result.recommendations.map((r) => `${markdown ? "- " : ""}[${r.severity}] ${r.area}: ${r.text}`));
  out.push(`(${NOTICE})`);
  return out.join("\n");
}

/**
 * The comparison of two results as text.
 * @param {{a: string, b: string, rows: {label: string, unit: string, a: number, b: number, diff: number}[]}} comparison from compareFiles
 * @param {{markdown?: boolean}} [format]
 */
function formatComparison(comparison, { markdown = false } = {}) {
  const show = (row, value) => (row.unit === "%" ? pct(value) : num(value, 2));
  const diff = (row) => (row.unit === "%" ? `${signed(100 * row.diff)} pp` : signed(row.diff, 2));
  const body = textTable(["Metric", comparison.a, comparison.b, "Difference"], comparison.rows.map((row) => [row.label, show(row, row.a), show(row, row.b), diff(row)]), markdown);
  return `${markdown ? "# Comparison" : "Comparison"} (difference = second minus first)\n${body}\n\n${NOTICE}`;
}

// ------------------------------------------------------------------ SVG charts
const COLORS = { gold: "#d4af37", green: "#3fae6a", red: "#c75146", blue: "#5a9bd4", purple: "#9b7bd0", muted: "#a9b8ae", text: "#f3ecd2", grid: "#2b4d3b" };
const SERIES_COLORS = [COLORS.gold, COLORS.green, COLORS.red, COLORS.blue, COLORS.purple];

/** An axis maximum for `value` such that a quarter of it is a round step (1, 2, 3, 4, 5, 6, 8 or 10 times a power of ten). */
function niceMax(value) {
  if (!(value > 0)) return 1;
  const power = Math.pow(10, Math.floor(Math.log10(value / 4)));
  const fraction = value / 4 / power;
  const step = [1, 2, 3, 4, 5, 6, 8, 10].find((candidate) => candidate >= fraction - 1e-9) || 10;
  return step * power * 4;
}

/** The label of a category as one or two lines of SVG text (a "profile:strategy" key is split at the colon). */
function svgLabel(label, x, y) {
  const parts = String(label).split(":");
  const tspans = parts.map((part, i) => `<tspan x="${x}" dy="${i === 0 ? 0 : 12}">${esc(part)}</tspan>`).join("");
  return `<text x="${x}" y="${y}" text-anchor="middle" font-size="11" fill="${COLORS.text}">${tspans}</text>`;
}

/**
 * A vertical (grouped) bar chart.
 * @param {{title: string, categories: string[], series: {name: string, values: number[], color?: string}[], format: function(number): string,
 *   reference?: {value: number, label: string}}} spec the data; a reference line (e.g. the fair win rate) is optional
 * @returns {string} SVG markup
 */
function barChart({ title, categories, series, format, reference }) {
  const width = 640;
  const height = 300;
  const left = 56;
  const right = 14;
  const top = 26;
  const bottom = 54;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const highest = Math.max(0, ...series.flatMap((s) => s.values), reference ? reference.value : 0);
  const max = niceMax(highest * 1.08);
  const y = (value) => top + plotH - (Math.max(0, value) / max) * plotH;
  const groupW = plotW / Math.max(1, categories.length);
  const barW = Math.min(46, (groupW * 0.78) / series.length);
  const parts = [`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">`];
  for (let i = 0; i <= 4; i++) {
    const value = (max * i) / 4;
    parts.push(`<line x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}" stroke="${COLORS.grid}" stroke-width="1"/>`, `<text x="${left - 6}" y="${y(value) + 4}" text-anchor="end" font-size="10" fill="${COLORS.muted}">${esc(format(value))}</text>`);
  }
  categories.forEach((category, c) => {
    const center = left + groupW * (c + 0.5);
    series.forEach((s, k) => {
      const x = center - (barW * series.length) / 2 + barW * k;
      const value = s.values[c];
      parts.push(`<rect x="${x.toFixed(1)}" y="${y(value).toFixed(1)}" width="${(barW - 2).toFixed(1)}" height="${(top + plotH - y(value)).toFixed(1)}" fill="${s.color || SERIES_COLORS[k % SERIES_COLORS.length]}" rx="2"><title>${esc(`${category} ${s.name}: ${format(value)}`)}</title></rect>`);
      if (series.length <= 3) parts.push(`<text x="${(x + (barW - 2) / 2).toFixed(1)}" y="${(y(value) - 4).toFixed(1)}" text-anchor="middle" font-size="10" fill="${COLORS.text}">${esc(format(value))}</text>`);
    });
    parts.push(svgLabel(category, center.toFixed(1), top + plotH + 16));
  });
  if (reference) parts.push(`<line x1="${left}" x2="${width - right}" y1="${y(reference.value)}" y2="${y(reference.value)}" stroke="${COLORS.gold}" stroke-dasharray="5 4" stroke-width="1.5"/>`, `<text x="${width - right}" y="${y(reference.value) - 4}" text-anchor="end" font-size="10" fill="${COLORS.gold}">${esc(reference.label)}</text>`);
  if (series.length > 1) {
    series.forEach((s, k) => parts.push(`<rect x="${left + k * 110}" y="6" width="10" height="10" fill="${s.color || SERIES_COLORS[k % SERIES_COLORS.length]}"/><text x="${left + k * 110 + 14}" y="15" font-size="11" fill="${COLORS.text}">${esc(s.name)}</text>`));
  }
  parts.push("</svg>");
  return parts.join("");
}

/**
 * A horizontal bar chart that may have negative values (the bars grow from a zero line).
 * @param {{title: string, items: {label: string, value: number}[], format: function(number): string, positive?: string, negative?: string}} spec
 * @returns {string} SVG markup, one row per item in the given order
 */
function hBarChart({ title, items, format, positive = COLORS.green, negative = COLORS.red }) {
  const width = 640;
  const rowH = 20;
  const labelW = 150;
  const valueW = 64;
  const pad = 56; // room for the value label of the longest negative bar
  const top = 8;
  const height = top + rowH * items.length + 8;
  const plotW = width - labelW - pad - valueW - 10;
  const low = Math.min(0, ...items.map((item) => item.value));
  const high = Math.max(0, ...items.map((item) => item.value));
  const span = high - low || 1;
  const x = (value) => labelW + pad + ((value - low) / span) * plotW;
  const zero = x(0);
  const parts = [`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">`];
  items.forEach((item, i) => {
    const yy = top + i * rowH;
    const x1 = Math.min(zero, x(item.value));
    const w = Math.abs(x(item.value) - zero);
    const labelX = item.value >= 0 ? x(item.value) + 4 : x(item.value) - 4;
    parts.push(
      `<text x="${labelW - 8}" y="${yy + 14}" text-anchor="end" font-size="11" fill="${COLORS.text}">${esc(item.label)}</text>`,
      `<rect x="${x1.toFixed(1)}" y="${yy + 3}" width="${Math.max(0.5, w).toFixed(1)}" height="${rowH - 7}" fill="${item.value >= 0 ? positive : negative}" rx="2"><title>${esc(`${item.label}: ${format(item.value)}`)}</title></rect>`,
      `<text x="${labelX.toFixed(1)}" y="${yy + 14}" text-anchor="${item.value >= 0 ? "start" : "end"}" font-size="10" fill="${COLORS.muted}">${esc(format(item.value))}</text>`,
    );
  });
  parts.push(`<line x1="${zero}" x2="${zero}" y1="${top}" y2="${height - 8}" stroke="${COLORS.gold}" stroke-width="1"/>`, "</svg>");
  return parts.join("");
}

// ------------------------------------------------------------------ HTML report
const CSS = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0f2a1f;color:#f3ecd2;font:15px/1.5 "Segoe UI",system-ui,-apple-system,Roboto,Helvetica,Arial,sans-serif}
header{padding:28px 24px 18px;border-bottom:2px solid #d4af37;background:linear-gradient(180deg,#143626,#0f2a1f)}
h1{margin:0 0 6px;color:#d4af37;font-size:28px;letter-spacing:.5px}
h2{margin:34px 0 12px;color:#d4af37;font-size:21px;border-bottom:1px solid #2b4d3b;padding-bottom:6px}
h3{margin:0 0 8px;color:#e8cf7a;font-size:15px}
main{max-width:1320px;margin:0 auto;padding:0 20px 40px}
p,li{color:#d9e2d6}
.muted{color:#a9b8ae;font-size:13px}
.notice{margin:14px 0;padding:10px 14px;border:1px solid #d4af37;border-radius:8px;background:#1a3a2a;color:#f3ecd2}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,430px),1fr));gap:16px}
.card{background:#143626;border:1px solid #2b4d3b;border-radius:10px;padding:14px 16px;overflow:hidden}
.card svg{width:100%;height:auto;display:block}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:5px 8px;border-bottom:1px solid #24432f;text-align:right;white-space:nowrap}
th:first-child,td:first-child{text-align:left}
th{color:#d4af37;font-weight:600;position:sticky;top:0;background:#143626}
.scroll{overflow-x:auto}
tr:hover td{background:#1a3d2b}
.rec{margin:8px 0;padding:10px 14px;border-radius:8px;border-left:5px solid #a9b8ae;background:#143626}
.rec.warning{border-left-color:#d4af37}.rec.info{border-left-color:#5a9bd4}.rec.ok{border-left-color:#3fae6a}
.badge{display:inline-block;margin-right:8px;padding:1px 8px;border-radius:10px;font-size:11px;font-weight:700;text-transform:uppercase;color:#0f2a1f;background:#a9b8ae}
.badge.warning{background:#d4af37}.badge.info{background:#5a9bd4}.badge.ok{background:#3fae6a}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:16px 0}
.kpi{background:#143626;border:1px solid #2b4d3b;border-radius:10px;padding:10px 14px}
.kpi b{display:block;color:#d4af37;font-size:22px}
@media print{body{background:#fff;color:#000}}
`;

/** An HTML table; numbers are right aligned by the CSS. */
function htmlTable(headers, rows) {
  const head = `<tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>`;
  const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("");
  return `<div class="scroll"><table>${head}${body}</table></div>`;
}

const chartCard = (title, svg, note = "") => `<div class="card"><h3>${esc(title)}</h3>${svg}${note ? `<p class="muted">${esc(note)}</p>` : ""}</div>`;

/** The rows of the main block with a number for duplicate lineup entries (two players with the same key). */
const entryLabels = (entries) => entries.map((e, i) => (entries.filter((x) => x.key === e.key).length > 1 ? `${e.key} #${i + 1}` : e.key));

/**
 * The self-contained HTML report: one file, inline CSS and SVG, no scripts and no external requests.
 * @param {object} result a result of simulate()
 * @returns {string} the HTML document
 */
function renderHtml(result) {
  const { main, config, options } = result;
  const labels = entryLabels(main.entries);
  const fair = 1 / main.players;
  const strategyRows = result.strategies ? result.strategies.entries : null;
  const sections = [];

  const kpi = (label, value) => `<div class="kpi"><b>${esc(value)}</b>${esc(label)}</div>`;
  sections.push(`<div class="kpis">${[
    kpi("games simulated", String(main.games)),
    kpi("turns per game", num(main.game.avgTurns)),
    kpi("darts per game", num(main.game.avgDarts)),
    kpi("busts per turn", pct(main.overall.bustRate)),
    kpi("points banked per turn", num(main.overall.avgPointsPerTurn, 2)),
    kpi("final score per player", num(main.overall.avgScore)),
  ].join("")}</div>`);

  // recommendations first: that is what a balancer wants to read
  sections.push(`<h2>Recommendations</h2><div class="notice"><strong>${esc(NOTICE)}</strong> The rules below use fixed thresholds (see the documentation); the same results always give the same text.</div>`);
  sections.push(result.recommendations.map((r) => `<div class="rec ${esc(r.severity)}"><span class="badge ${esc(r.severity)}">${esc(r.severity)}</span><strong>${esc(r.area)}.</strong> ${esc(r.text)}</div>`).join(""));

  sections.push("<h2>Winning probability</h2>");
  sections.push(`<div class="grid">${[
    chartCard("Win probability by skill (main lineup)", barChart({ title: "Win probability by skill", categories: main.byProfile.map((g) => g.name), series: [{ name: "win rate", values: main.byProfile.map((g) => g.winRate) }], format: (v) => pct(v, 0), reference: { value: fair, label: `fair ${pct(fair, 0)}` } }), "Shared wins count fractionally. The dashed line is the share of a player of equal strength."),
    chartCard(strategyRows ? "Win probability by strategy (equal skill)" : "Win probability by strategy (main lineup)", barChart({ title: "Win probability by strategy", categories: (strategyRows || main.byStrategy).map((g) => g.strategy || g.name), series: [{ name: "win rate", values: (strategyRows || main.byStrategy).map((g) => g.winRate), color: COLORS.blue }], format: (v) => pct(v, 0), reference: strategyRows ? { value: 1 / strategyRows.length, label: `fair ${pct(1 / strategyRows.length, 0)}` } : { value: fair, label: `fair ${pct(fair, 0)}` } }), strategyRows ? "Five players of the same skill (advanced), one per strategy, seats rotating." : "From the main lineup: the skill of the players is mixed in."),
    chartCard("Win probability by seat (main lineup)", barChart({ title: "Win probability by seat", categories: main.seats.map((s) => `seat ${s.seat + 1}`), series: [{ name: "win rate", values: main.seats.map((s) => s.winRate), color: COLORS.gold }], format: (v) => pct(v, 1), reference: { value: fair, label: `fair ${pct(fair, 0)}` } }), options.rotate ? "The lineup rotates through the seats: the seats see an even mix of skills." : "The lineup does not rotate: a seat is also a skill and a strategy."),
    result.equal ? chartCard("Starting-player advantage (identical players)", barChart({ title: "Win probability by seat, identical players", categories: result.equal.seats.map((s) => `seat ${s.seat + 1}`), series: [{ name: "win rate", values: result.equal.seats.map((s) => s.winRate), color: COLORS.gold }], format: (v) => pct(v, 1), reference: { value: fair, label: `fair ${pct(fair, 0)}` } }), `Seat 1 starts round 1: ${signed(100 * result.equal.seatAdvantage.difference, 2)} percentage points (standard error ${pct(result.equal.seatAdvantage.standardError, 2)}).`) : "",
  ].join("")}</div>`);

  sections.push("<h2>Busts, banking and points</h2>");
  sections.push(`<div class="grid">${[
    chartCard("Bust, bank and freeze frequency per turn", barChart({ title: "Turn endings", categories: labels, series: [{ name: "bust", values: main.entries.map((e) => e.bustRate), color: COLORS.red }, { name: "bank", values: main.entries.map((e) => e.bankRate), color: COLORS.green }, { name: "freeze", values: main.entries.map((e) => e.freezeRate), color: COLORS.blue }], format: (v) => pct(v, 0) })),
    chartCard("Average points banked per turn", barChart({ title: "Points per turn", categories: labels, series: [{ name: "points per turn", values: main.entries.map((e) => e.avgPointsPerTurn) }], format: (v) => num(v, 1) }), "Points taken out of the pot per turn (bank, freeze, insurance)."),
    chartCard("Average final score per game", barChart({ title: "Final score per game", categories: labels, series: [{ name: "score", values: main.entries.map((e) => e.avgScore), color: COLORS.green }], format: (v) => num(v, 0) }), "Banked points at the end, including steals and gifts."),
    chartCard("Pot when banking (share of the banked pots)", barChart({ title: "Pot at banking", categories: main.bankPots.bins.map((b) => b.label), series: [{ name: "share", values: main.bankPots.bins.map((b) => b.share), color: COLORS.green }], format: (v) => pct(v, 0) }), `Average ${num(main.bankPots.average)}, largest ${main.bankPots.max}.`),
    chartCard("Pot lost at a bust (share of the busts)", barChart({ title: "Pot lost at a bust", categories: main.bustPots.bins.map((b) => b.label), series: [{ name: "share", values: main.bustPots.bins.map((b) => b.share), color: COLORS.red }], format: (v) => pct(v, 0) }), `Average ${num(main.bustPots.average)}, largest ${main.bustPots.max}. A pot of 0 is a miss on the first card.`),
  ].join("")}</div>`);

  const cards = cardRows(result).filter((c) => c.draws > 0);
  sections.push("<h2>Special card effectiveness</h2>");
  sections.push(`<div class="grid">${[
    chartCard("Effect of drawing the card on the turn (points against an average card)", hBarChart({ title: "Card effect", items: cards.map((c) => ({ label: c.type, value: c.effect })), format: (v) => signed(v) }), "The turn result (points banked in the turn) minus the pot before the card, against the average of all cards drawn by continuing. Sorted, best first."),
    chartCard("Turns that end in a bust after the card", hBarChart({ title: "Bust after the card", items: cards.slice().sort((a, b) => b.bustAfter - a.bustAfter).map((c) => ({ label: c.type, value: c.bustAfter })), format: (v) => pct(v, 0), positive: COLORS.red }), "Share of the draws after which the turn ended with a bust (immediately or later)."),
  ].join("")}</div>`);
  sections.push(htmlTable(["Card", "Category", "Qty", "% of deck", "Drawn / game", "Share of draws", "Immediate", "Turn result", "Effect", "Bust on card", "Bust after"], cards.map((c) => [c.title, c.category, c.quantity, num(c.percent, 1), num(c.drawsPerGame, 2), pct(c.drawShare, 1), signed(c.avgImmediate), signed(c.avgFinal), signed(c.effect), pct(c.bustDirect, 0), pct(c.bustAfter, 0)])));

  sections.push("<h2>Skill versus luck</h2>");
  const explained = [["by skill + strategy (main)", result.skillLuck.explainedByEntry], ["by skill (main)", result.skillLuck.explainedByProfile], ["by strategy (main)", result.skillLuck.explainedByStrategy]];
  if (result.skillLuck.explainedByStrategyBlock !== null) explained.push(["by strategy (equal skill)", result.skillLuck.explainedByStrategyBlock]);
  sections.push(`<div class="grid">${[
    chartCard("Share of the win variance explained", barChart({ title: "Variance explained", categories: explained.map((e) => e[0]), series: [{ name: "explained", values: explained.map((e) => e[1]), color: COLORS.purple }], format: (v) => pct(v, 0) }), "Eta squared of the win indicator, corrected for sampling noise. The rest is luck."),
    result.headToHead.length ? chartCard("Head-to-head: win rate of the stronger player", barChart({ title: "Head-to-head", categories: result.headToHead.map((h) => `${h.a.split(":")[0]} vs ${h.b.split(":")[0]}`), series: [{ name: "win rate", values: result.headToHead.map((h) => h.aWinRate), color: COLORS.gold }], format: (v) => pct(v, 0), reference: { value: 0.5, label: "even" } }), "Two players, seats rotating, both balanced.") : "",
  ].join("")}</div>`);
  sections.push(htmlTable(["Measure", "Value"], [
    ["Win variance explained by skill and strategy (main lineup)", pct(result.skillLuck.explainedByEntry)],
    ...result.headToHead.map((h) => [`${h.a} vs ${h.b} (${h.games} games)`, `${pct(h.aWinRate)} +-${pct(2 * h.standardError)}`]),
    ...(result.skillLuck.equalScoreSd === null ? [] : [["Final score of identical players: average / sd / coefficient of variation", `${num(result.skillLuck.equalScoreAverage)} / ${num(result.skillLuck.equalScoreSd)} / ${pct(result.skillLuck.equalScoreCv, 0)}`]]),
  ]));

  sections.push("<h2>Numbers</h2><h3>Players of the main block</h3>");
  sections.push(htmlTable(["Player", "Games", "Win rate", "Avg score", "Score sd", "Pts / turn", "Bust", "Bank", "Freeze", "Risk index", "Target acc.", "Avg longest streak", "Best streak", "Highest pot", "Highest bank", "Stolen / game"], main.entries.map((e, i) => [labels[i], e.appearances, pct(e.winRate), num(e.avgScore), num(e.sdScore), num(e.avgPointsPerTurn, 2), pct(e.bustRate), pct(e.bankRate), pct(e.freezeRate), pct(e.riskIndex, 0), pct(e.targetAccuracy, 1), num(e.avgLongestStreak, 2), e.longestStreak, e.highestPot, e.highestBank, num(e.avgStolen, 2)])));
  if (strategyRows) {
    sections.push("<h3>Strategies at equal skill (advanced)</h3>");
    sections.push(htmlTable(["Strategy", "Win rate", "Avg score", "Pts / turn", "Bust", "Bank", "Risk index"], strategyRows.map((e) => [e.strategy, pct(e.winRate), num(e.avgScore), num(e.avgPointsPerTurn, 2), pct(e.bustRate), pct(e.bankRate), pct(e.riskIndex, 0)])));
  }
  sections.push("<h3>The game</h3>");
  const game = main.game;
  sections.push(htmlTable(["Measure", "Value"], [
    ["Turns per game", num(game.avgTurns)], ["Rounds per game (most)", `${num(game.avgRounds)} (${game.maxRounds})`], ["Darts per game / per player", `${num(game.avgDarts)} / ${num(game.avgDartsPerPlayer)}`],
    ["Games with sudden death", pct(game.suddenDeathShare, 2)], ["Extra rounds per game", num(game.avgExtraRounds, 3)], ["Games with a shared win", pct(game.sharedWinShare, 2)], ["Shared after the sudden-death limit", pct(game.tieLimitShare, 2)],
    ["Longest challenge streak of all games", main.overall.longestStreak],
  ]));

  if (main.minigames?.played) {
    sections.push(`<h2>Minigames</h2><p>${esc(minigameSummary(main.minigames))}</p>`);
    sections.push(htmlTable(minigameHeaders, minigameRows(main.minigames)));
    sections.push(htmlTable(["Skill", "Minigames played", "Win rate", "Points received"], main.byProfile.map((p) => [p.name, p.minigames, pct(p.minigameWinRate), p.minigamePoints])));
  }
  sections.push("<h2>Configuration used</h2>");
  sections.push(`<p>${esc(configLine(result))}</p>`);
  sections.push(htmlTable(["Card", "Category", "Quantity", "% of the deck"], result.deck.filter((c) => c.quantity > 0).map((c) => [c.title, c.category, c.quantity, num(c.percent, 1)])));
  sections.push(`<p class="muted">Reward of the n-th challenge: ${config.reward.base} + (n - 1) x ${config.reward.step}, times the multiplier. Pot limit: ${config.potLimit || "none"}. Lineup: ${esc(options.lineup.join(", "))}.</p>`);
  sections.push(`<h2>Method and limits</h2><p class="muted">The simulated players are bots with fixed accuracies and risk strategies (see docs/royale-simulator.md); real players differ. The effect of a card is a simple average over many turns, it is not a proof of cause. Thresholds of the recommendations: ${esc(Object.entries(THRESHOLDS).map(([key, value]) => `${key} = ${value}`).join(", "))}.</p>`);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dart Royale balancing report</title>
<style>${CSS}</style>
</head>
<body>
<header><h1>Dart Royale balancing report</h1><div class="muted">${esc(configLine(result))}</div></header>
<main>
${sections.join("\n")}
</main>
</body>
</html>
`;
}

const minigameHeaders = ["Minigame", "Played", "Draws", "Avg darts", "Most darts", "1st participant wins", "Points received", "Points taken"];

/** Present the host rewards and measured throw counts for minigames that were played. */
function minigameRows(stats) {
  return stats.games.filter((game) => game.played).map((game) => [
    game.name, game.played, game.draws, num(game.avgThrows, 1), game.maxThrows,
    pct(game.firstSeatWinRate), game.pointsAwarded, game.pointsTaken,
  ]);
}

/** Describe the actual draw rate and the number of skipped cards in the same block. */
function minigameSummary(stats) {
  return `${stats.played} played (${num(stats.perGame, 2)} per game), ${stats.skipped} skipped. First-participant wins exclude draws.`;
}

module.exports = { formatSummary, formatComparison, renderHtml, barChart, hBarChart, textTable, cardRows, configLine };
