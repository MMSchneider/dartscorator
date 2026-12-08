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

import { jsonObject } from "../api/request-json.js";
import { HttpError } from "../server/http-error.js";
import { legacyBool, legacyInt, legacyText } from "../services/legacy-scalars.js";

const connectDefault = {
  rows: 4, columns: 5, singles: true, doubles: false, triples: false, multipliersCountAsSingles: true, multiStrike: false,
};
const cricketDefault = { variant: "standard" };
const aroundDefault = { direction: "ascending", bull: true, announcements: "off" };

function configObject(input: unknown, strict: boolean, message = "Invalid input data"): Record<string, unknown> {
  let value = input;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { value = null; }
  }
  if (strict && (value === null || typeof value !== "object")) throw new HttpError(400, message);
  return jsonObject(value);
}

function cleanConnect(input: unknown, strict: boolean) {
  const config = configObject(input, strict);
  const result = { ...connectDefault };
  for (const field of ["rows", "columns"] as const) {
    if (!Object.hasOwn(config, field)) continue;
    const size = legacyInt(config[field]);
    if (size !== undefined && size >= 4 && size <= 8) result[field] = size;
    else if (strict) throw new HttpError(400, "Invalid input data");
  }
  for (const field of ["singles", "doubles", "triples", "multipliersCountAsSingles", "multiStrike"] as const) {
    if (!Object.hasOwn(config, field)) continue;
    const value = legacyBool(config[field]);
    if (value !== undefined) result[field] = value;
    else if (strict) throw new HttpError(400, "Invalid input data");
  }
  if (result.multiStrike) result.multipliersCountAsSingles = true;
  if (!result.singles && !result.doubles && !result.triples) {
    if (strict) throw new HttpError(400, "Invalid input data");
    result.singles = true;
  }
  return result;
}

function cleanCricket(input: unknown, strict: boolean) {
  const config = configObject(input, strict);
  const value = config.variant;
  if (!Object.hasOwn(config, "variant")) return { ...cricketDefault };
  const variant = typeof value === "string" ? value.replace(/[^A-Za-z]/g, "").toLowerCase() : "";
  if (["standard", "cutthroat", "noscore"].includes(variant)) return { variant };
  if (strict) throw new HttpError(400, "Invalid input data");
  return { ...cricketDefault };
}

function cleanAround(input: unknown, strict: boolean) {
  const message = "Invalid Around the World settings";
  const config = configObject(input, strict, message);
  const options = { direction: ["ascending", "descending"], bull: [true, false], announcements: ["off", "turn", "target"] };
  const result = { ...aroundDefault };
  for (const field of ["direction", "bull", "announcements"] as const) {
    if (!Object.hasOwn(config, field)) continue;
    const value = config[field];
    if (!(options[field] as unknown[]).includes(value)) {
      if (strict) throw new HttpError(400, message);
      continue;
    }
    if (field === "bull") result.bull = value as boolean;
    else result[field] = value as string;
  }
  return result;
}

export function normalizedSettings(row: Record<string, unknown> | undefined) {
  const configs = {
    email_summary: Number(row?.email_summary ?? 0),
    connect_config: cleanConnect(row?.connect_config, false),
    cricket_config: cleanCricket(row?.cricket_config, false),
    around_config: cleanAround(row?.around_config, false),
  };
  if (row) return { ...row, ...configs };
  return {
    gameType: "501", checkinRule: "Straight", checkoutRule: "Straight", sets: 1, legs: 1, gameFormat: "First To",
    speechLanguage: "English", speechType: "WAV", ...configs,
  };
}

export function updatedSettings(input: Record<string, unknown>, row: Record<string, unknown> = {}) {
  function label(key: string, field: string, fallback: string): string {
    const value = legacyText(input[key] ?? row[field] ?? fallback).trim();
    if (!/^[\p{L}\p{N} ._-]{1,20}$/u.test(value)) throw new HttpError(400, "Invalid input data");
    return value;
  }
  const gameType = label("gameType", "game_type", "501");
  const checkin = label("checkinRule", "checkin_rule", "Straight");
  const checkout = label("checkoutRule", "checkout_rule", "Straight");
  const gameFormat = label("gameFormat", "game_format", "First to");
  const language = label("speechLanguage", "speech_language", "English");
  const speechType = label("speechType", "speech_type", "WAV");
  const sets = legacyInt(input.sets ?? row.sets ?? 1);
  const legs = legacyInt(input.legs ?? row.legs ?? 1);
  if (sets === undefined || legs === undefined) throw new HttpError(400, "Invalid input data");
  const email = Object.hasOwn(input, "emailSummary") ? Number(legacyBool(input.emailSummary) ?? false) : Number(row.email_summary ?? 0);
  const connect = Object.hasOwn(input, "connectConfig")
    ? cleanConnect(input.connectConfig, true) : cleanConnect(row.connect_config, false);
  const cricket = Object.hasOwn(input, "cricketConfig")
    ? cleanCricket(input.cricketConfig, true) : cleanCricket(row.cricket_config, false);
  const around = Object.hasOwn(input, "aroundConfig")
    ? cleanAround(input.aroundConfig, true) : cleanAround(row.around_config, false);
  return [gameType, checkin, checkout, sets, legs, gameFormat, language, speechType,
    email, JSON.stringify(connect), JSON.stringify(cricket), JSON.stringify(around)];
}
