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

import { Temporal } from "@js-temporal/polyfill";
import { applicationTimeZone } from "../configuration/core-config.js";

export const statsPeriods = { all: "All time", "12m": "Last 12 months", "30d": "Last 30 days" } as const;
export type StatsPeriod = keyof typeof statsPeriods;

export function normalizeStatsPeriod(value: unknown): StatsPeriod {
  return typeof value === "string" && Object.hasOwn(statsPeriods, value) ? value as StatsPeriod : "all";
}

const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function statsCalendar(period: StatsPeriod, now = Date.now(), timeZone = applicationTimeZone()) {
  const local = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(timeZone).toPlainDateTime();
  const start = local.with({ day: 1 });
  const months = Array.from({ length: 12 }, (_, i) => {
    const { year, month } = start.subtract({ months: 11 - i });
    return { key: monthKey(year, month), label: monthLabels[month - 1], year: String(year) };
  });
  // PHP's relative month arithmetic carries excess days into the following month.
  const cutoff = period === "30d" ? local.subtract({ days: 30 })
    : period === "12m" ? start.subtract({ months: 12 }).add({ days: local.day - 1 }) : null;
  return {
    months, since: cutoff ? Math.floor(cutoff.toZonedDateTime(timeZone).epochMilliseconds / 1000) : null,
    monthOf(timestamp: number) {
      const { year, month } = Temporal.Instant.fromEpochMilliseconds(timestamp * 1000).toZonedDateTimeISO(timeZone);
      return monthKey(year, month);
    },
  };
}
