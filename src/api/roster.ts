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

/** Legacy HTTP reads for the player directory and the shared game roster, plus roster replacement and reset. */

import { Router } from "express";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyInt } from "../services/legacy-scalars.js";
import { jsonObject, readJson, smallJsonBody } from "./request-json.js";

/** Convert SQLite hundredths to the decimal strings returned by MariaDB and preserve null statistics. */
function playerForBrowser(player: Record<string, SQLOutputValue>): Record<string, SQLOutputValue> {
  return {
    ...player,
    allTimeCheckoutQuote: player.allTimeCheckoutQuote == null ? null : (Number(player.allTimeCheckoutQuote) / 100).toFixed(2),
    allTimeAverage: player.allTimeAverage == null ? null : (Number(player.allTimeAverage) / 100).toFixed(2),
  };
}

/** Read player IDs in request order and reject a malformed roster before entering the write transaction. */
function selectedIds(input: unknown): number[] {
  if (!Array.isArray(input)) throw new HttpError(400, "Invalid selected players");
  return input.map((entry) => {
    const id = legacyInt(jsonObject(entry).id);
    if (id === undefined) throw new HttpError(400, "Invalid selected players");
    return id;
  });
}

/** Register the legacy directory and roster contracts backed by the preview database. */
export function rosterRoutes(database: DatabaseSync): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const directory = database.prepare("SELECT * FROM players WHERE is_guest = 0 ORDER BY id");
  const selectRoster = database.prepare(`
    SELECT sp.position, p.* FROM selected_players AS sp
    JOIN players AS p ON p.id = sp.player_id ORDER BY sp.position, sp.id
  `);
  const insert = database.prepare("INSERT INTO selected_players (game_id, player_id, position) VALUES (1, ?, ?)");
  /** Reset the legacy roster's sequence along with its rows, inside the caller's transaction. */
  function reset(): void {
    database.exec("DELETE FROM selected_players; DELETE FROM sqlite_sequence WHERE name = 'selected_players'");
  }

  router.all("/php/players.php", (request, response) => {
    if (request.method !== "GET") {
      response.set("Allow", "GET, POST");
      throw new HttpError(405, "Use GET or POST.");
    }
    response.json(directory.all().map(playerForBrowser));
  });
  router.all("/php/load_players.php", (_request, response) => {
    // This older URL serves JSON with a text/html content type.
    response.set("Content-Type", "text/html; charset=UTF-8").end(JSON.stringify(selectRoster.all().map(playerForBrowser)));
  });
  router.all("/php/selected_players.php", (_request, response) => {
    const selected = selectRoster.all().map(row => {
      const projection = playerForBrowser(row);
      delete projection.position;
      delete projection.is_guest;
      delete projection.created_at;
      return projection;
    });
    response.json(selected);
  });
  router.post("/php/save_selected_players.php", smallJsonBody, (request, response) => {
    const invalid = "Invalid selected players";
    const ids = selectedIds(readJson(request.body, invalid));
    writeTransaction(database, () => {
      reset();
      ids.forEach((id, position) => insert.run(id, position));
    });
    response.json({ success: true });
  });
  router.all("/php/save_selected_players.php", () => { throw new HttpError(405, "Invalid request method"); });
  router.all("/php/reset_selected_players.php", (_request, response) => {
    writeTransaction(database, reset);
    response.json({ success: true });
  });
  return router;
}
