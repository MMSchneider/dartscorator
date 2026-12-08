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

import { text } from "express";
import { HttpError } from "../server/http-error.js";

// The legacy JSON routes parse the body regardless of its declared media type.
export const smallJsonBody = text({ type: () => true, defaultCharset: "utf-8", limit: "64kb" });

export function jsonObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function readJson(body: unknown, message = "Invalid JSON"): unknown {
  let decoded: unknown;
  try {
    decoded = JSON.parse(typeof body === "string" ? body : "");
  } catch {
    throw new HttpError(400, message);
  }
  return decoded;
}

export function readJsonObject(body: unknown, message = "Invalid JSON"): Record<string, unknown> {
  const decoded = readJson(body, message);
  if (decoded === null || typeof decoded !== "object") throw new HttpError(400, message);
  return jsonObject(decoded);
}

export function legacyTruthy(value: unknown): boolean {
  if (value === "0") return false;
  if (Array.isArray(value)) return value.length !== 0;
  if (value && typeof value === "object") return Object.keys(value).length !== 0;
  return Boolean(value);
}
