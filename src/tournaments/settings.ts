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

/** Decode stored tournament settings and select the rules for the match's format and round. */

import type { DrawMatch, DrawRound } from "./draw.js";

/** Values stored in the tournament or per-match settings JSON. */
type SettingsValue = null | boolean | number | string | SettingsValue[] | { [key: string]: SettingsValue };

/** Match PHP's associative decoding, which serializes empty and zero-based contiguous objects as arrays. */
function legacySettingsArrays(value: SettingsValue): SettingsValue {
  if (Array.isArray(value)) return value.map(legacySettingsArrays);
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value);
  if (entries.every(([key], i) => key === String(i))) return entries.map(([, item]) => legacySettingsArrays(item));
  return Object.fromEntries(entries.map(([key, item]) => [key, legacySettingsArrays(item)]));
}

/** Decode stored settings and use the legacy empty array for an unset value. */
export function decodeSettings(json: string): Exclude<SettingsValue, null> {
  const value = JSON.parse(json) as SettingsValue;
  return !value || value === "0" ? [] : legacySettingsArrays(value) ?? [];
}

/** Compute the override key from the saved format. Older tournaments use the round number alone. */
function settingsKey(format: unknown, { stage, round }: Pick<DrawMatch, "stage" | "round">): string {
  switch (format) {
    case "double_elim":
      // The grand final and its reset share a rules block.
      return stage === "F" ? "F1" : stage + round;
    case "groups_ko":
      return /^G\d+$/.test(stage) ? "G" : "W" + round;
    case "swiss":
      return "S" + round;
    default:
      return String(round);
  }
}

/** Return the round override or the stored default. Missing or invalid rules fail the match read. */
export function settingsForMatch(settings: ReturnType<typeof decodeSettings>, match: DrawMatch): object {
  const { format, match_settings } = settings as {
    format?: SettingsValue;
    match_settings?: { rounds?: Record<string, SettingsValue>; default?: SettingsValue };
  };
  const rules = match_settings?.rounds?.[settingsKey(format, match)] ?? match_settings?.default;
  if (rules === null || typeof rules !== "object") throw new Error("Missing or invalid tournament match settings");
  return rules;
}

/** List the rule blocks the wizard can customize, merging group rounds and the final reset. */
export function tournamentSettingRounds(format: string, rounds: readonly DrawRound[]) {
  if (format === "round_robin") return [];
  const blocks = new Map<string, { key: string; name: string }>();
  for (const round of rounds) {
    const key = settingsKey(format, round);
    if (!blocks.has(key)) blocks.set(key, { key, name: key === "G" ? "Group stage" : round.name });
  }
  return [...blocks.values()];
}
