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

import { join } from "node:path";
import { jsonObject, legacyTruthy } from "../api/request-json.js";
import { readJsonFile, writeJsonFile } from "./json-file.js";

/** Normalize persisted slide profiles and supply defaults for older installations. */
const tournament = { live: 40, bracket: 12, table: 8, highlights: 10, stats: 12, final: 15 };
const game = { live: 60, highlights: 10, stats: 12, versus: 10, records: 10, dual: 20 };
const modeValues = new Set(["off", "idle", "always"]);

function mode(value: unknown, fallback: string): string {
  return typeof value === "string" && modeValues.has(value) ? value : fallback;
}

/** Keep cameras opt-in even when upgrading profiles that predate the dual slide. */
function normalizeProfile(profile: Record<string, unknown>, durations: Record<string, number>, keys: string[]) {
  const orderInput = profile.order;
  const order = Array.isArray(orderInput) ? orderInput : orderInput !== null && typeof orderInput === "object"
    ? Object.values(orderInput) : [orderInput];
  const known = order.filter((key): key is string => typeof key === "string" && keys.includes(key));
  const overrides = jsonObject(profile.slides);
  const slides = Object.fromEntries(Object.entries(durations).map(([key, fallback]) => {
    const item = jsonObject(overrides[key]);
    const value = item.seconds;
    const numeric = typeof value === "number" || (typeof value === "string" &&
      /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()));
    const seconds = numeric && Number.isFinite(Number(value)) ? Math.round(Number(value)) : fallback;
    return [key, { on: item.on == null ? key !== "dual" : legacyTruthy(item.on), seconds: Math.max(3, Math.min(300, seconds)) }];
  }));
  return { order: [...new Set([...known, ...keys])], slides };
}

export function normalizeDisplaySlides(value: unknown) {
  const input = jsonObject(value);
  const gameInput = jsonObject(input.game);
  return {
    ...normalizeProfile(input, tournament, ["live", "bracket", "table", "highlights", "stats"]),
    board_mode: mode(input.board_mode, "idle"),
    game: { ...normalizeProfile(gameInput, game, Object.keys(game)), mode: gameInput.mode === "camera" ? "camera" : mode(gameInput.mode, "always") },
  };
}

export async function loadDisplaySlides(directory: string) {
  return normalizeDisplaySlides(await readJsonFile(join(directory, "display_slides.json")));
}

export async function saveDisplaySlides(directory: string, value: unknown) {
  const settings = normalizeDisplaySlides(value);
  await writeJsonFile(join(directory, "display_slides.json"), settings, 2);
  return settings;
}
