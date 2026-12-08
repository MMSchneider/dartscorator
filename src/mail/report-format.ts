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

import { applicationTimeZone } from "../configuration/core-config.js";

export const reportPalette = ["#4c9aff", "#34c98b", "#f5a623", "#a78bfa", "#ff5d6c", "#2dbed2"];

const htmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" };

export function escapeMarkup(value: string | number): string {
  return String(value).replace(/[&<>"']/g, character => htmlEntities[character]);
}

const numberFormats = [0, 1, 2].map(digits => new Intl.NumberFormat("en-US", {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
}));

export function mailNumber(value: number, precision: 0 | 1 | 2 = 0): string {
  return numberFormats[precision].format(value);
}

export function mailPercent(value: number): string {
  return mailNumber(value, value >= 10 || value === 0 ? 0 : 1) + "%";
}

const timeZone = applicationTimeZone();
const mailDateParts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric" });
const mailDayParts = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" });
const mailTime = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const timestampFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const chartDates = [
  new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "short" }),
  new Intl.DateTimeFormat("en-GB", { timeZone, month: "short", year: "numeric" }),
];

export function mailDate(timestamp: number, includeTime = false): string {
  const date = timestamp * 1000;
  return mailDateParts.format(date).replace("Sept", "Sep") + (includeTime ? ` at ${mailTime.format(date)}` : "");
}

export function mailTimestamp(): string {
  return timestampFormat.format(Date.now());
}

export function mailDay(timestamp: number): string {
  return mailDayParts.format(timestamp * 1000).replace("Sept", "Sep");
}

export function chartDate(timestamp: number, showYear: boolean): string {
  return chartDates[Number(showYear)].format(timestamp * 1000).replace("Sept", "Sep");
}
