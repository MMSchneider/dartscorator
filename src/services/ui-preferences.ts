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

/**
 * Save defaults for page scale, language, scoreboard layout and history dates when a browser has no local choice.
 * Heatmap appearance is shared by all browsers and email reports. Backups include both kinds of settings.
 */
import { normalizeHeatmapStyle } from "../../js/dartHeatmap.js";
import { join } from "node:path";
import { jsonObject } from "../api/request-json.js";
import { readJsonFile, writeJsonFile } from "./json-file.js";

/** The saved defaults. Every field is optional because a browser may never have chosen one. */
export interface UiPreferences {
  /** Page scale in percent, from 80 to 180 in steps of 10. */
  scale?: number;
  /** Five colour stops and wire width in the 414-unit board viewBox. */
  heatmap?: ReturnType<typeof normalizeHeatmapStyle>;
  language?: "en" | "de";
  /** Scoreboard layout, 2 or 3. */
  theme?: 2 | 3;
  dateFormat?: "german" | "browser";
}

/** File name inside the data directory, shared with backups. */
export const uiPreferencesFile = "ui_preferences.json";

/** Keep recognized, valid fields only. Unknown fields and invalid values are dropped. */
export function normalizeUiPreferences(value: unknown): UiPreferences {
  const input = jsonObject(value);
  const result: UiPreferences = {};
  const scale = typeof input.scale === "string" && input.scale.trim() !== "" ? Number(input.scale) : input.scale;
  if (typeof scale === "number" && Number.isFinite(scale)) {
    result.scale = Math.max(80, Math.min(180, Math.round(scale / 10) * 10));
  }
  if (input.language === "en" || input.language === "de") result.language = input.language;
  const theme = Number(input.theme);
  if (input.theme !== null && input.theme !== "" && (theme === 2 || theme === 3)) result.theme = theme;
  if (input.dateFormat === "german" || input.dateFormat === "browser") result.dateFormat = input.dateFormat;
  const heatmap = normalizeHeatmapStyle(input.heatmap);
  if (heatmap) result.heatmap = heatmap;
  return result;
}

/** Read the saved defaults. A missing or damaged file means no defaults. */
export async function loadUiPreferences(directory: string): Promise<UiPreferences> {
  return normalizeUiPreferences(await readJsonFile(join(directory, uiPreferencesFile)));
}

/** Merge valid fields of `changes` into the saved defaults and return the result. Returns undefined if nothing was valid. */
export async function saveUiPreferences(directory: string, changes: unknown): Promise<UiPreferences | undefined> {
  const accepted = normalizeUiPreferences(changes);
  if (Object.keys(accepted).length === 0) return undefined;
  const merged = { ...await loadUiPreferences(directory), ...accepted };
  await writeJsonFile(join(directory, uiPreferencesFile), merged, 2);
  return merged;
}
