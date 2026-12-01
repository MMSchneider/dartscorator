import { Router } from "express";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyInt } from "../services/legacy-scalars.js";
import { jsonObject, readJson, smallJsonBody } from "./request-json.js";

function playerForBrowser(player: Record<string, SQLOutputValue>): Record<string, SQLOutputValue> {
  return {
    ...player,
    allTimeCheckoutQuote: player.allTimeCheckoutQuote == null ? null : (Number(player.allTimeCheckoutQuote) / 100).toFixed(2),
    allTimeAverage: player.allTimeAverage == null ? null : (Number(player.allTimeAverage) / 100).toFixed(2),
  };
}

function selectedIds(input: unknown): number[] {
  if (!Array.isArray(input)) throw new HttpError(400, "Invalid selected players");
  return input.map((entry) => {
    const id = legacyInt(jsonObject(entry).id);
    if (id === undefined) throw new HttpError(400, "Invalid selected players");
    return id;
  });
}

export function rosterRoutes(database: DatabaseSync): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const select = database.prepare(`
    SELECT sp.position, p.* FROM selected_players AS sp
    JOIN players AS p ON p.id = sp.player_id ORDER BY sp.position, sp.id
  `);
  const insert = database.prepare("INSERT INTO selected_players (game_id, player_id, position) VALUES (1, ?, ?)");
  function reset(): void {
    database.exec("DELETE FROM selected_players; DELETE FROM sqlite_sequence WHERE name = 'selected_players'");
  }

  router.all("/php/load_players.php", (_request, response) => {
    response.set("Content-Type", "text/html; charset=UTF-8").end(JSON.stringify(select.all().map(playerForBrowser)));
  });
  router.all("/php/selected_players.php", (_request, response) => {
    const selected = select.all().map(row => {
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
