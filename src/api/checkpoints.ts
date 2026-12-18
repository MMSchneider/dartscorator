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

/** Serve versioned scorer checkpoints for normal games and leased tournament matches. */

import { text, Router, type Request } from "express";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyText } from "../services/legacy-scalars.js";
import { tournamentScoringClaim } from "../tournaments/scoring-lease.js";
import { jsonObject, legacyTruthy, readJsonObject } from "./request-json.js";

const checkpointBody = text({ type: () => true, defaultCharset: "utf-8", limit: "2mb" });
const allowedKey = /^[A-Za-z0-9_-]{1,40}$/;
const allowedClient = /^[A-Za-z0-9_-]{8,40}$/;
const tournamentKey = /^t([1-9]\d*)-m([1-9]\d*)$/;
const stateByteLimit = 1500000;

function savedKey(input: unknown): string {
  const key = legacyText(input ?? "main");
  if (!allowedKey.test(key)) throw new HttpError(400, "Invalid key");
  return key;
}

/** Accept a finite legacy numeric version and truncate it to the stored integer. */
function baseVersion(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? Math.trunc(input) : null;
  if (typeof input !== "string" || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(input.trim())) return null;
  return Number.isFinite(Number(input)) ? Math.trunc(Number(input)) : null;
}

/** Encode the checkpoint and enforce the legacy serialized size limit. */
function checkpointText(state: object): string {
  const text = JSON.stringify(state);
  // PHP's JSON encoder escapes Unicode code units and forward slashes before checking the byte length.
  const serializedLength = text.length + (text.match(/[\u007f-\uffff]/g)?.length ?? 0) * 5 + (text.match(/\//g)?.length ?? 0);
  if (serializedLength > stateByteLimit) throw new HttpError(413, "The game state is too large");
  return text;
}

function queryKey(request: Request): unknown {
  const key = request.query.key;
  return Array.isArray(key) ? key.at(-1) : key;
}

/** Preserve the normal game's version checks and bind match mutations to the current scoring page. */
export function checkpointRoutes(database: DatabaseSync, mainScorer = { page: "" }): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const select = database.prepare("SELECT version, client_id, game_id, updated_at, state FROM active_games WHERE game_key = ?");
  const version = database.prepare("SELECT version, client_id FROM active_games WHERE game_key = ?");
  const sameCheckpoint = database.prepare("SELECT 1 FROM active_games WHERE game_key = ? AND state = ?");
  const remove = database.prepare("DELETE FROM active_games WHERE game_key = ?");
  const hasClaim = tournamentScoringClaim(database);
  const ownsMatch = database.prepare(`
    SELECT 1 FROM tournament_matches AS tm
    JOIN tournaments AS t ON t.id = tm.tournament_id
    WHERE t.id = ? AND tm.id = ? AND t.status = 'running' AND tm.status = 'running' AND tm.claimed_by = ?
  `);
  const save = database.prepare(`
    INSERT INTO active_games (game_key, client_id, game_id, state, version) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (game_key) DO UPDATE SET client_id = excluded.client_id, game_id = excluded.game_id,
      state = excluded.state, version = excluded.version
  `);
  const updateTimes = database.prepare(`
    SELECT COALESCE((SELECT unixepoch(MAX(created_at)) FROM players), 0) AS playersUpdated,
           COALESCE((SELECT unixepoch(MAX(created_at)) FROM selected_players), 0) AS selected_playersUpdated,
           COALESCE((SELECT unixepoch(MAX(created_at)) FROM game_settings), 0) AS game_settingsUpdated,
           COALESCE((SELECT unixepoch(MAX(updated_at)) FROM active_games), 0) AS active_gameUpdated
  `);

  /** Check ownership inside the checkpoint transaction, serialized with claims and match resets. */
  function requireMatchOwner(key: string, client: string, claim: unknown): void {
    const match = tournamentKey.exec(key);
    // An expired claim can still be renewed by its holder until another device takes over.
    if (match) {
      if (!ownsMatch.get(match[1], match[2], client)) throw new HttpError(409, "This match is no longer held by this device");
      if (!hasClaim(match[1], match[2], claim)) throw new HttpError(409, "This scoring claim has been replaced");
    }
  }

  router.all("/php/check_updates.php", (_request, response) => {
    response.json(updateTimes.get());
  });
  router.post("/php/active_game.php", checkpointBody, (request, response) => {
    const body = readJsonObject(request.body);
    const key = savedKey(body.key);
    const client = legacyText(body.client_id);
    // Only the scoring page claims the main game. Home and display tabs never take it over.
    if (key === "main" && body.action === "claim") {
      const page = legacyText(body.page);
      if (!allowedClient.test(page) || !allowedClient.test(client)) throw new HttpError(400, "Invalid scoring page");
      mainScorer.page = page;
      response.json({ claimed: true });
      return;
    }
    const replaced = key === "main" && mainScorer.page && body.page !== mainScorer.page;
    if (replaced && body.action === "delete" && body.page) {
      response.status(409).json({ status: "replaced", error: "Another page is scoring this game" });
      return;
    }
    if (body.action === "delete") {
      writeTransaction(database, () => {
        requireMatchOwner(key, client, body.display_claim);
        remove.run(key);
      });
      response.json({ deleted: true });
      return;
    }
    if (body.action !== "save") throw new HttpError(400, "Unknown action");
    const state = body.state;
    if (!allowedClient.test(client) || state === null || typeof state !== "object") {
      throw new HttpError(400, "client_id and state are required");
    }
    const text = checkpointText(state);
    const id = Array.from(legacyText(jsonObject(jsonObject(state).state).gameId)).slice(0, 50).join("");
    const base = baseVersion(body.base_version);
    const retry = body.retry === true;
    const force = !retry && legacyTruthy(body.force);
    const result = writeTransaction(database, () => {
      requireMatchOwner(key, client, body.display_claim);
      const current = version.get(key);
      // Only acknowledge the same client's exact current snapshot. A different score still requires a current base version.
      if (retry && current?.client_id === client && sameCheckpoint.get(key, text)) {
        return { version: current.version };
      }
      if (!force && base !== (current?.version ?? null)) {
        return current ? { status: "conflict", version: current.version, client_id: current.client_id } : { status: "gone" };
      }
      if (replaced) return { status: "replaced" };
      const next = Number(current?.version ?? 0) + 1;
      save.run(key, client, id, text, next);
      return { version: next };
    });
    if (result.status) {
      response.status(409).json({ error: "The game was changed on another device", ...result });
    } else {
      response.json(result);
    }
  });
  router.all("/php/active_game.php", (request, response) => {
    if (request.method !== "GET") throw new HttpError(405, "Use GET or POST");
    const key = savedKey(queryKey(request));
    if (key === "main" && mainScorer.page && request.query.page && request.query.page !== mainScorer.page) {
      response.status(409).json({ status: "replaced" });
      return;
    }
    const row = select.get(key);
    response.json(row ? { exists: true, key, ...row, state: JSON.parse(String(row.state)) } : { exists: false });
  });
  return router;
}
