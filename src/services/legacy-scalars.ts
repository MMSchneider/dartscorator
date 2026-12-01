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

export function legacyInt(value: unknown): number | undefined {
  if (value === true) return 1;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim();
  const integer = Number(text);
  return /^[+-]?(?:0|[1-9]\d*)$/.test(text) && Number.isSafeInteger(integer) ? integer : undefined;
}

export function legacyIntCast(value: unknown): number {
  // PHP accepts the leading numeric portion of a string when casting to int.
  if (typeof value === "string") value = Number(value.trimStart().match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i)?.[0]);
  if (typeof value === "number") return Number.isFinite(value) ? Math.trunc(value) : 0;
  if (value && typeof value === "object") return Number(Object.keys(value).length !== 0);
  return Number(value === true);
}

export function legacyBool(value: unknown): boolean | undefined {
  if (value === null || value === false) return false;
  if (value === true) return true;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim().toLowerCase();
  if (["1", "true", "on", "yes"].includes(text)) return true;
  if (["0", "", "false", "off", "no"].includes(text)) return false;
  return undefined;
}

export function legacyText(value: unknown): string {
  if (value === true) return "1";
  if (value === false || value == null) return "";
  if (typeof value === "object") return "Array";
  return String(value);
}

export function legacyRound(value: number, scale = 1): number {
  // PHP rounds decimal halves away from zero. Correct binary error at the decimal boundary.
  const magnitude = Math.abs(value) * scale;
  return Math.sign(value) * Math.round(magnitude + magnitude * Number.EPSILON) / scale;
}
