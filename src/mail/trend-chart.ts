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

/** Rasterize the average trend and throw boards with the bundled font for portable email. */
import { readFile } from "node:fs/promises";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { chartDate, escapeMarkup, reportPalette } from "./report-format.js";

interface Series {
  name: string;
  points: { ts: number; avg: number }[];
}

let fontReady: Promise<Uint8Array<ArrayBuffer>> | undefined;

/** Initialize the WebAssembly renderer once, including concurrent mail requests. */
function chartFont() {
  fontReady ??= Promise.all([
    readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm")).then(wasm => initWasm(wasm)),
    readFile(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")),
  ]).then(([, font]) => font);
  return fontReady;
}

const width = 820;
const height = 540;
const left = 92;
const right = width - 28;
const top = 84;
const bottom = height - 72;

function line(x1: number, y1: number, x2: number, y2: number, color: string) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}"/>`;
}

function label(x: number, y: number, text: string | number, anchor = "start") {
  const xmlText = String(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "\ufffd");
  return `<text x="${x}" y="${y}" text-anchor="${anchor}">${escapeMarkup(xmlText)}</text>`;
}

/** Skip the trend when the report has no qualifying averages. */
export async function trendChart(series: Series[]): Promise<Buffer | undefined> {
  if (!series.length) return undefined;
  const points = series.flatMap(player => player.points);
  const values = points.map(point => point.avg);
  const min = Math.max(0, Math.floor((Math.min(...values) - 5) / 10) * 10);
  const max = Math.max(min + 20, Math.ceil((Math.max(...values) + 5) / 10) * 10);
  const dates = points.map(point => point.ts);
  const first = Math.min(...dates);
  const last = Math.max(...dates);
  const x = (ts: number) => left + (right - left) * (last === first ? 0.5 : (ts - first) / (last - first));
  const y = (average: number) => bottom - (bottom - top) * (average - min) / (max - min);
  const lines = [];
  const step = max - min <= 40 ? 10 : 20;
  for (let value = min; value <= max; value += step) {
    lines.push(line(left, y(value), right, y(value), "#e4e8ee"), label(left - 12, y(value) + 6, value, "end"));
  }
  lines.push(line(left, bottom, right, bottom, "#78808c"));
  const ticks = first === last ? [first] : [first, Math.trunc((first + last) / 2), last];
  for (const [index, time] of ticks.entries()) {
    const anchor = ticks.length === 1 ? "middle" : ["start", "middle", "end"][index];
    lines.push(label(x(time), bottom + 44, chartDate(time, last - first > 86400 * 200), anchor));
  }

  let legendX = left;
  for (const [index, player] of series.entries()) {
    const color = reportPalette[index % reportPalette.length];
    const coordinates = player.points.map(point => [x(point.ts), y(point.avg)]);
    lines.push(`<polyline points="${coordinates.map(point => point.join(",")).join(" ")}" fill="none" stroke="${color}" stroke-width="5"/>`);
    for (const [cx, cy] of coordinates) {
      lines.push(`<circle cx="${cx}" cy="${cy}" r="6" fill="white" stroke="${color}" stroke-width="4"/>`);
    }
    const characters = Array.from(player.name);
    const name = characters.length > 13 ? characters.slice(0, 12).join("") + "." : player.name;
    lines.push(`<rect x="${legendX}" y="24" width="26" height="14" fill="${color}"/>`, label(legendX + 36, 40, name));
    legendX += 66 + Math.trunc(Array.from(name).length * 21 * 0.62);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="white"/>
    <g font-family="DejaVu Sans" font-size="21" fill="#464e5c">${lines.join("")}</g>
  </svg>`;
  return renderPng(svg);
}

/** Render trusted report SVG and release both WebAssembly handles before the next image. */
export async function renderPng(svg: string): Promise<Buffer> {
  const renderer = new Resvg(svg, { font: { fontBuffers: [await chartFont()], defaultFontFamily: "DejaVu Sans" } });
  try {
    const image = renderer.render();
    try {
      return Buffer.from(image.asPng());
    } finally {
      image.free();
    }
  } finally {
    renderer.free();
  }
}
