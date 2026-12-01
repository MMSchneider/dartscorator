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

import { escapeMarkup as h } from "./report-format.js";

const font = "'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";

export function mailDocument(title: string, kicker: string, heading: string, subtitle: string, preheader: string, body: string, note: string) {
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

export function section(title: string, body: string, subtitle = "") {
  return `<tr><td class="pad" style="padding:26px 32px;border-top:1px solid #e6eaf0">
  <div style="font-size:19px;font-weight:800">${h(title)}</div>
  ${subtitle ? `<div style="font-size:13px;color:#6b7685;padding-top:3px">${h(subtitle)}</div>` : ""}
  <div style="padding-top:14px">${body}</div></td></tr>`;
}

interface Cell { text: string | number; best?: boolean; html?: string }
type TableCell = string | number | Cell;

interface Column { label: string; align?: "left" | "center" | "right"; hide?: boolean }

export function table(columns: (string | Column)[], rows: TableCell[][]) {
  const descriptors = columns.map(column => typeof column === "string" ? { label: column } : column);
  const align = (index: number) => descriptors[index].align ?? (index === 0 ? "left" : "right");
  const css = (index: number) => descriptors[index].hide ? "cell hide-sm" : "cell";
  const heading = descriptors.map(({ label }, i) => `<th class="${css(i)}" scope="col" align="${align(i)}" style="padding:10px 8px;background:#eef1f5;color:#465260">${h(label)}</th>`).join("");
  const body = rows.map(row => `<tr>${row.map((raw, i) => {
    const cell = typeof raw === "object" ? raw : { text: raw };
    const colors = cell.best ? "background:#e8f7f0;color:#17794f;font-weight:700;" : "";
    return `<td class="${css(i)}" align="${align(i)}" style="padding:10px 8px;border-top:1px solid #e6eaf0;${colors}">${cell.html ?? h(cell.text)}</td>`;
  }).join("")}</tr>`).join("");
  return `<table width="100%" style="font-size:14px"><thead><tr>${heading}</tr></thead><tbody>${body}</tbody></table>`;
}

export function figures(items: [label: string, value: string | number, sub?: string][]) {
  const rows = [];
  for (let i = 0; i < items.length; i += 3) {
    rows.push(`<tr>${items.slice(i, i + 3).map(([label, value, sub]) => `<td width="33%" style="padding:0 8px 8px 0">
    <div style="padding:12px;background:#f5f7fa;border-radius:8px"><strong style="font-size:24px">${h(value)}</strong>
    <div style="font-size:12px;color:#6b7685;text-transform:uppercase">${h(label)}</div>
    ${sub ? `<div style="font-size:12px;color:#6b7685">${h(sub)}</div>` : ""}</div></td>`).join("")}</tr>`);
  }
  return `<table role="presentation" width="100%">${rows.join("")}</table>`;
}

export function formBoxes(form: ("W" | "L")[]) {
  return form.map(result => `<span style="display:inline-block;padding:3px 4px;margin:1px;border-radius:3px;font-weight:700;${result === "W"
    ? "background:#e8f7f0;color:#17794f" : "background:#fdecee;color:#c5303c"}">${result}</span>`).join("");
}
