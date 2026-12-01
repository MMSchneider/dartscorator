import type { DatabaseSync } from "node:sqlite";
import { Router } from "express";
import { writeTransaction } from "../database/transaction.js";
import { normalizedSettings, updatedSettings } from "../games/settings.js";
import { HttpError } from "../server/http-error.js";
import { readJsonObject, smallJsonBody } from "./request-json.js";

export function gameSettingsRoutes(database: DatabaseSync): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const latest = database.prepare(`
    SELECT game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language, speech_type,
           email_summary, connect_config, cricket_config, around_config
    FROM game_settings ORDER BY created_at DESC, id DESC LIMIT 1
  `);
  const save = database.prepare(`
    INSERT INTO game_settings (
      id, game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language,
      speech_type, email_summary, connect_config, cricket_config, around_config
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  router.all("/php/load_settings.php", (_request, response) => {
    response.json(normalizedSettings(latest.get()));
  });
  router.post("/php/save_settings.php", smallJsonBody, (request, response) => {
    const input = readJsonObject(request.body, "Invalid input data");
    writeTransaction(database, () => {
      const values = updatedSettings(input, latest.get());
      database.exec("DELETE FROM game_settings; DELETE FROM sqlite_sequence WHERE name = 'game_settings'");
      save.run(...values);
    });
    response.json({ success: true });
  });
  router.all("/php/save_settings.php", () => { throw new HttpError(405, "Invalid request method"); });
  return router;
}
