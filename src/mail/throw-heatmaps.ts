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

/** Build inline dartboard PNGs and matching text summaries without remote image requests. */
import { fieldChart, heatmapBoard } from "../../js/dartHeatmap.js";
import type { ThrowBin } from "../games/throw-heatmaps.js";
import type { UiPreferences } from "../services/ui-preferences.js";
import { escapeMarkup as h } from "./report-format.js";
import { section } from "./report-layout.js";
import { renderPng } from "./trend-chart.js";

/** Preserve report order and omit players whose earlier results have no recorded throws. */
export async function throwHeatmaps(players: { id: number; name: string }[], bins: Map<number, ThrowBin[]>, appearance?: UiPreferences["heatmap"]) {
  const images: { cid: string; content: Buffer }[] = [];
  const cards: string[] = [];
  const lines: string[] = [];
  for (const player of players) {
    const { svg, total, misses, peak, top, palette, measured } = heatmapBoard(bins.get(player.id) ?? [], true, appearance);
    if (!total) continue;
    const cid = `heatmap-${player.id}`;
    images.push({ cid, content: await renderPng(svg) });
    const best = peak ? top.slice(0, 3).join(" / ") + (top.length > 3 ? " …" : "") + " × " + peak : "No board hits";
    const count = `${total} recorded ${total === 1 ? "dart" : "darts"} · ${misses} ${misses === 1 ? "miss" : "misses"}`;
    const scale = measured ? "<div>" + measured + " measured · landing density and points</div>" : peak > 1 ? `<div style="font-size:12px;margin:6px auto">1 &nbsp;${palette.map((colour: string) =>
      `<span style="display:inline-block;width:25px;height:9px;background:${colour}"></span>`).join("")}&nbsp; ${peak}</div>` : "";
    lines.push(`${player.name}: ${count} · ${best}`);
    cards.push(`<div style="display:inline-block;vertical-align:top;width:280px;max-width:100%;padding-bottom:8px">
      <div style="background:#111c2c;color:#fff;border-radius:12px;margin:0 4px;padding:14px 12px;font-size:16px;overflow-wrap:anywhere">
      <strong>${h(player.name)}</strong>
      <img src="cid:${cid}" width="248" style="display:block;width:100%;max-width:248px;height:auto;margin:8px auto" alt="${h(player.name)} throw heatmap">
      ${scale}<strong style="color:#ffda69">${h(best)}</strong>
      <div style="color:#c3d3e6;font-size:13px;padding-top:5px">${count}</div></div></div>`);
  }
  const html = cards.length ? section("Throw heatmaps", `<div style="text-align:center;font-size:0">${cards.join("")}</div>`,
    "Each board uses its own hit scale. Both single areas share a count. Only recorded darts are included.") : "";
  return { html, text: lines.length ? "\nThrow heatmaps\n" + lines.join("\n") + "\n" : "", images };
}

/** Embed the lifetime breakdown in statistics mail, with every field also available as plain text. */
export async function fieldHitCharts(players: { id: number; name: string; bins: ThrowBin[] }[]) {
  const images: { cid: string; content: Buffer }[] = [];
  const cards: string[] = [];
  const lines: string[] = [];
  for (const { id, name, bins } of players) {
    const { svg, rows, total, misses } = fieldChart(bins);
    const cid = `fields-${id}`;
    images.push({ cid, content: await renderPng(svg) });
    const summary = `${total - misses} hits · Misses ${misses}`;
    lines.push(name + " · " + summary, "Field | Singles | Doubles | Triples | Total",
      ...rows.map(row => [row.field, ...row.counts, row.sum].join(" | ")), "");
    cards.push(`<div style="background:#111c2c;color:white;border-radius:12px;padding:14px 10px;margin-bottom:12px;text-align:center">
      <strong>${h(name)}</strong><div style="color:#c3d3e6;font-size:14px;padding:5px 0">${summary}</div>
      <div style="font-size:13px;padding:6px 0"><span style="color:#62b6ff">S · Singles</span> &nbsp;
      <span style="color:#50dfba">D · Doubles</span> &nbsp; <span style="color:#ffba65">T · Triples</span> &nbsp; Σ · Total</div>
      <img src="cid:${cid}" width="480" style="display:block;width:100%;max-width:480px;height:auto;margin:auto" alt="${h(name)} all-time hits by field"></div>`);
  }
  const html = cards.length ? section("All-time hits by field", cards.join(""),
    "All recorded X01 darts, regardless of the report period. Each dart counts once. Bull includes outer (S) and inner (D) hits.") : "";
  return { html, text: lines.length ? "\nAll-time hits by field\n" + lines.join("\n") : "", images };
}
