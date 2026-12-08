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

/** Serve the tournament and keypad workflows at their legacy URLs in the SQLite preview. */

import { Router, text } from "express";
import type { DatabaseSync } from "node:sqlite";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { legacyIntCast, legacyText } from "../services/legacy-scalars.js";
import { tournamentUnlock } from "../tournaments/admin-pin.js";
import { tournamentTokens } from "../tournaments/admin-token.js";
import { boardDevices } from "../tournaments/board-devices.js";
import { tournamentBoardsReader } from "../tournaments/boards.js";
import { tournamentDetailReader } from "../tournaments/detail.js";
import { tournamentHallOfFameReader } from "../tournaments/hall-of-fame.js";
import { tournamentListReader } from "../tournaments/list.js";
import { tournamentLifecycle, tournamentWrites } from "../tournaments/lifecycle.js";
import { tournamentMatchReader } from "../tournaments/match-play.js";
import { tournamentResults } from "../tournaments/result.js";
import { tournamentResultMailer } from "../tournaments/result-mail.js";
import { scoringLeases, tournamentClient, tournamentLabel, tournamentOptionalInt } from "../tournaments/scoring-lease.js";
import { tournamentSetupOperations } from "../tournaments/setup.js";
import { tournamentStatisticsReader } from "../tournaments/statistics.js";
import { queryField } from "./request-form.js";
import { legacyTruthy, readJsonObject } from "./request-json.js";
import { remoteKeyRoutes } from "./remote-keys.js";

// Scored finishes carry the same statistics payload as the ordinary game finish.
const tournamentJson = text({ type: () => true, defaultCharset: "utf-8", limit: "2mb" });

/** Convert an optional manual score to a nonnegative count while preserving unspecified scores. */
function manualScore(value: unknown): number | null {
  const score = tournamentOptionalInt(value);
  return score === null ? null : Math.max(0, score);
}

/** Register migrated actions. The installed app serves tournaments through PHP during the transition. */
export function tournamentRoutes(db: DatabaseSync, dataDirectory: string): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const listTournaments = tournamentListReader(db);
  const readTournament = tournamentDetailReader(db);
  const readMatch = tournamentMatchReader(db);
  const readBoards = tournamentBoardsReader(db);
  const readStatistics = tournamentStatisticsReader(db);
  const readHall = tournamentHallOfFameReader(db);
  const tokens = tournamentTokens(db);
  const writes = tournamentWrites(db);
  const setup = tournamentSetupOperations(db, readTournament, tokens, writes);
  const unlock = tournamentUnlock(db, tokens.issueAdmin);
  const lifecycle = tournamentLifecycle(db, writes);
  const leases = scoringLeases(db, writes);
  const devices = boardDevices(db, writes, tokens);
  const results = tournamentResults(db, writes);
  const emailResult = tournamentResultMailer(db, dataDirectory, readStatistics);
  router.use(remoteKeyRoutes(db, devices));

  /** Refresh the authorized session when a mutation returns public detail. */
  const adminDetail = (id: number) => ({ ...readTournament(id), token: tokens.issueAdmin(id) });

  router.post("/php/tournament.php", tournamentJson, async (request, response) => {
    const body = readJsonObject(request.body);
    const action = legacyText(body.action);
    const id = legacyIntCast(body.id);
    const matchId = legacyIntCast(body.match_id);
    const admin = request.get("X-Admin-Token");
    try {
      switch (action) {
        case "preview":
          response.json(setup.preview(body));
          break;
        case "create":
          response.json(await setup.create(body));
          break;
        case "unlock":
          response.json(await unlock(id, body.pin));
          break;
        case "update":
          tokens.requireAdmin(admin, id);
          response.json(await setup.update(id, body));
          break;
        case "start":
          tokens.requireAdmin(admin, id);
          lifecycle.startTournament(id);
          response.json(adminDetail(id));
          break;
        case "abort":
          tokens.requireAdmin(admin, id);
          lifecycle.abortTournament(id);
          response.json(adminDetail(id));
          break;
        case "delete":
          tokens.requireAdmin(admin, id);
          response.json(lifecycle.deleteTournament(id));
          break;
        case "assign_board":
          tokens.requireAdmin(admin, id);
          leases.assignBoard(id, matchId, tournamentOptionalInt(body.board));
          response.json(adminDetail(id));
          break;
        case "reset_match":
          tokens.requireAdmin(admin, id);
          leases.resetMatch(id, matchId);
          response.json(adminDetail(id));
          break;
        case "claim": {
          const force = legacyTruthy(body.force);
          if (force) tokens.requireAdmin(admin, id);
          const claim = leases.claim(id, matchId, tournamentClient(body.client_id),
            tournamentLabel(body.label), tournamentOptionalInt(body.board), force);
          response.json({ ...claim, ...readMatch(id, matchId) });
          break;
        }
        case "heartbeat":
          response.json(leases.heartbeat(id, matchId, tournamentClient(body.client_id), body.display_claim));
          break;
        case "release":
          response.json(leases.release(id, matchId, tournamentClient(body.client_id), body.display_claim));
          break;
        case "set_result":
          tokens.requireAdmin(admin, id);
          results.manual(id, matchId, legacyIntCast(body.winner_id), manualScore(body.p1_legs), manualScore(body.p2_legs));
          response.json(adminDetail(id));
          break;
        case "finish_match": {
          const { gameInfo, players } = body;
          if (gameInfo === null || typeof gameInfo !== "object" || players === null || typeof players !== "object") {
            throw new HttpError(400, "gameInfo and players are required");
          }
          const list = Array.isArray(players) ? players : Object.values(players);
          response.json({ success: true, ...results.scored(id, matchId, tournamentClient(body.client_id), body.display_claim, gameInfo, list) });
          break;
        }
        case "board_join":
          response.json(devices.join(id, tournamentClient(body.client_id), tournamentLabel(body.label), body.board,
            legacyText(body.role), legacyText(body.via), tokens.isAdmin(admin, id)));
          break;
        case "board_ping":
          response.json(devices.ping(id, tournamentClient(body.client_id), body.board, legacyText(body.role ?? "scorer")));
          break;
        case "board_leave":
          devices.remove(id, tournamentClient(body.client_id), legacyText(body.role ?? "scorer"));
          response.json({ ok: true });
          break;
        case "board_remove":
          tokens.requireAdmin(admin, id);
          devices.remove(id, tournamentClient(body.client_id), body.role == null ? null : legacyText(body.role));
          response.json({ boards: readBoards(id), token: tokens.issueAdmin(id) });
          break;
        case "email_result":
          tokens.requireAdmin(admin, id);
          response.json({ success: true, recipients: await emailResult(id), token: tokens.issueAdmin(id) });
          break;
        default:
          throw new HttpError(400, "Unknown action");
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      log("error", "tournament-write-failed", { action, error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "The tournament request failed");
    }
  });
  router.all("/php/tournament.php", (request, response, next) => {
    if (request.method === "POST") return next();
    if (request.method !== "GET") throw new HttpError(405, "Use GET or POST");
    const action = queryField(request, "action") ?? "list";

    try {
      const id = legacyIntCast(queryField(request, "id"));
      switch (action) {
        case "list":
          response.json({ tournaments: listTournaments() });
          break;
        case "get": {
          const since = queryField(request, "since");
          response.json(readTournament(id, since === undefined ? undefined : legacyIntCast(since)));
          break;
        }
        case "match":
          response.json(readMatch(id, legacyIntCast(queryField(request, "match_id"))));
          break;
        case "boards":
          response.json({ boards: readBoards(id) });
          break;
        case "stats":
          response.json(readStatistics(id));
          break;
        case "hall":
          response.json(readHall());
          break;
        default:
          throw new HttpError(400, "Unknown action");
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      log("error", "tournament-read-failed", { action, error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "The tournament request failed");
    }
  });
  return router;
}
