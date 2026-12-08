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

/** Validate setup wizard inputs and produce the settings shared by preview and creation. */

import { jsonObject, legacyTruthy } from "../api/request-json.js";
import { HttpError } from "../server/http-error.js";
import { legacyInt, legacyText } from "../services/legacy-scalars.js";

const formats = ["single_elim", "round_robin", "double_elim", "groups_ko", "swiss"] as const;
/** API format names accepted by the wizard and used by the draw dispatcher. */
type Format = typeof formats[number];

/** An entrant in seed order, either an existing player or a guest to create on save. */
export type SetupPlayer = { id: number } | { guest: string; email: string };

/** The defaults and round overrides use the same fields as the X01 scorer. */
interface MatchSettings {
  gameType: string;
  gameFormat: string;
  numSets: number;
  numLegs: number;
  checkinRule: string;
  checkoutRule: string;
}

/** Validated setup fields. Group and Swiss counts are populated only for their respective formats. */
export interface TournamentSetup {
  name: string;
  format: Format;
  boards: number;
  keypad_pairing: string;
  players: SetupPlayer[];
  settings: {
    format: Format;
    third_place: boolean;
    double_round: boolean;
    grand_final_reset: boolean;
    groups: number | null;
    advance: number | null;
    swiss_rounds: number | null;
    points_win: number;
    seeding: string;
    match_settings: { default: MatchSettings; rounds: Record<string, MatchSettings> | MatchSettings[] };
  };
}

const defaults: MatchSettings = {
  gameType: "501", gameFormat: "First to", numSets: 1, numLegs: 3, checkinRule: "Straight", checkoutRule: "Double",
};

/** Preserve the legacy trim character set and count Unicode code points when applying name limits. */
function trimmed(value: unknown): string {
  return legacyText(value).replace(/^[\x00\x09-\x0d ]+|[\x00\x09-\x0d ]+$/g, "");
}

/** PHP casts a scalar to a one-entry array before iterating it. Null behaves as an empty list. */
function legacyEntries(value: unknown): [string, unknown][] {
  if (value == null) return [];
  return typeof value === "object" ? Object.entries(value) : [["0", value]];
}

/** Check a numeric option with the legacy integer syntax and an inclusive range. */
function integerInRange(value: unknown, min: number, max: number, error: string): number {
  const parsed = legacyInt(value);
  if (parsed === undefined || parsed < min || parsed > max) throw new HttpError(400, error);
  return parsed;
}

/** Resolve partial settings over the supplied defaults and enforce playable Best of counts. */
function matchSettings(input: unknown, fallback: MatchSettings): MatchSettings {
  const candidate = jsonObject(input);
  const result = { ...fallback };
  const rules = ["Straight", "Double", "Bulls"];
  const keys = ["gameType", "gameFormat", "checkinRule", "checkoutRule"] as const;
  const choices: Record<typeof keys[number], readonly string[]> = {
    gameType: ["301", "501", "701"], gameFormat: ["First to", "Best of"], checkinRule: rules, checkoutRule: rules,
  };
  for (const key of keys) {
    if (candidate[key] == null) continue;
    const value = legacyText(candidate[key]);
    if (!choices[key].includes(value)) throw new HttpError(400, `Invalid match setting: ${key}`);
    result[key] = value;
  }
  for (const key of ["numSets", "numLegs"] as const) {
    if (candidate[key] != null) result[key] = integerInRange(candidate[key], 1, 21, `Invalid match setting: ${key}`);
  }
  if (result.gameFormat === "Best of" && (result.numSets % 2 === 0 || result.numLegs % 2 === 0)) {
    throw new HttpError(400, "Best of needs an odd number of sets and legs");
  }
  return result;
}

/** Reject repeated roster IDs and case-insensitive guest names while retaining the submitted seed order. */
function cleanPlayers(input: unknown): SetupPlayer[] {
  const ids = new Set<number>();
  const guests = new Set<string>();
  return legacyEntries(input).map(([, item]) => {
    const ref = jsonObject(item);
    if (ref.id != null) {
      const error = "Invalid or duplicate player";
      const id = integerInRange(ref.id, 1, Number.MAX_SAFE_INTEGER, error);
      if (ids.has(id)) throw new HttpError(400, error);
      ids.add(id);
      return { id };
    }
    if (ref.guest != null) {
      const guest = trimmed(ref.guest);
      const key = guest.toLowerCase();
      if (!guest || [...guest].length > 60 || guests.has(key)) {
        throw new HttpError(400, "Invalid or duplicate guest name");
      }
      guests.add(key);
      return { guest, email: [...trimmed(ref.email)].slice(0, 255).join("") };
    }
    throw new HttpError(400, "Invalid player");
  });
}

/** Check format limits and default group and Swiss counts from the size of the roster. */
function formatCounts(input: Record<string, unknown>, format: Format, count: number) {
  const ranges = {
    single_elim: [2, 32, "Single elimination"], round_robin: [3, 12, "Round robin"], double_elim: [4, 32, "Double elimination"],
  } as const;
  let groups = null;
  let advance = null;
  let swiss_rounds = null;

  if (format === "groups_ko") {
    groups = legacyInt(input.groups ?? Math.max(2, Math.min(8, Math.round(count / 4))));
    advance = legacyInt(input.advance ?? 2);
    if (groups === undefined || advance === undefined) throw new HttpError(400, "Invalid groups");
    if (groups < 2 || groups > 8) throw new HttpError(400, "Groups: 2 to 8");
    if (count < 3 * groups || count > 5 * groups) {
      throw new HttpError(400, `${count} players do not fit into ${groups} groups of 3 to 5`);
    }
    if (advance !== 1 && advance !== 2) throw new HttpError(400, "Advancing from every group: 1 or 2");
  } else if (format === "swiss") {
    const max = Math.min(9, count - 1);
    const defaultRounds = Math.max(2, Math.min(max, Math.ceil(Math.log2(Math.max(count, 2)))));
    swiss_rounds = legacyInt(input.swiss_rounds ?? defaultRounds);
    if (swiss_rounds === undefined) throw new HttpError(400, "Invalid number of rounds");
    if (count < 4 || count > 32) throw new HttpError(400, "Swiss needs 4 to 32 players");
    if (swiss_rounds < 2 || swiss_rounds > max) throw new HttpError(400, `Swiss rounds: 2 to ${max} for ${count} players`);
  } else {
    const [min, max, label] = ranges[format];
    if (count < min || count > max) throw new HttpError(400, `${label} needs ${min} to ${max} players`);
  }
  return { groups, advance, swiss_rounds };
}

/** Return the validated setup and its persisted settings without touching player storage. */
export function cleanTournamentSetup(input: Record<string, unknown>): TournamentSetup {
  const name = trimmed(input.name);
  if (!name || [...name].length > 100) throw new HttpError(400, "Please enter a name (up to 100 characters)");
  const format = formats.find(option => option === legacyText(input.format));
  if (format === undefined) throw new HttpError(400, "Unknown format");
  const boards = integerInRange(input.boards ?? 1, 1, 4, "Boards: 1 to 4");
  const keypad_pairing = legacyText(input.keypad_pairing ?? "both");
  if (!["both", "qr", "chooser"].includes(keypad_pairing)) throw new HttpError(400, "Unknown keypad pairing");

  const players = cleanPlayers(input.players);
  const counts = formatCounts(input, format, players.length);
  const rules = jsonObject(input.match_settings);
  const defaultRules = matchSettings(rules.default, defaults);
  const roundEntries = legacyEntries(rules.rounds).map(([key, value]) => {
    if (!/^(?:\d{1,2}|[WLFS]\d{1,2}|G)$/.test(key) || key.endsWith("\n") || key.endsWith("\r")) {
      throw new HttpError(400, "Invalid round in the match settings");
    }
    return [key, matchSettings(value, defaultRules)] as const;
  });
  // PHP serializes an unset or zero-based sequence of override keys as a JSON array.
  const rounds = roundEntries.every(([key], i) => key === String(i))
    ? roundEntries.map(([, value]) => value) : Object.fromEntries(roundEntries);
  const points_win = integerInRange(input.points_win ?? 2, 1, 5, "Points per win: 1 to 5");
  const seeding = ["random", "average", "manual"].find(option => option === input.seeding) ?? "manual";
  return {
    name, format, boards, keypad_pairing, players,
    settings: {
      format, ...counts, points_win, seeding,
      third_place: (format === "single_elim" || format === "groups_ko") && legacyTruthy(input.third_place),
      double_round: format === "round_robin" && legacyTruthy(input.double_round),
      grand_final_reset: format === "double_elim" && legacyTruthy(input.grand_final_reset),
      match_settings: { default: defaultRules, rounds },
    },
  };
}
