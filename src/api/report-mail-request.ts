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

import { raw, type Request } from "express";
import { formEntries } from "./request-form.js";
import { jsonObject } from "./request-json.js";

export const reportMailBody = raw({ type: () => true, limit: "64kb" });

function mailFields(entries: Iterable<[string, string]>, names: readonly string[]) {
  const fields: Record<string, unknown> = {};
  const indexedPlayers = new Map<string, string>();
  let nextIndex = 0;
  for (const [name, value] of entries) {
    if (names.includes(name)) {
      fields[name] = value;
      if (name === "players") {
        indexedPlayers.clear();
        nextIndex = 0;
      }
    } else if (names.includes("players")) {
      const index = /^players\[([^\[\]]*)\]$/.exec(name)?.[1];
      if (index === undefined) continue;
      indexedPlayers.set(index || String(nextIndex++), value);
      if (/^(0|[1-9]\d*)$/.test(index)) nextIndex = Math.max(nextIndex, Number(index) + 1);
      fields.players = [...indexedPlayers.values()];
    }
  }
  return fields;
}

export async function reportMailRequest(request: Request, names: readonly string[]) {
  let json: Record<string, unknown> = {};
  if (Buffer.isBuffer(request.body)) {
    try {
      json = jsonObject(JSON.parse(request.body.toString("utf8")));
    } catch {
      // The legacy handler also allows a query or form when the body is not JSON.
    }
  }
  const url = new URL(request.originalUrl, "http://localhost");
  const query = mailFields(url.searchParams, names);
  const overrides = { ...query, ...json };
  if (names.every(name => Object.hasOwn(overrides, name))) return overrides;
  if (request.is(["application/x-www-form-urlencoded", "multipart/form-data"])) {
    return { ...mailFields(await formEntries(request), names), ...overrides };
  }
  return overrides;
}
