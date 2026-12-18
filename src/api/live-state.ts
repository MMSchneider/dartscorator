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

/** Publish versioned scoreboard snapshots for display and keypad polling clients. */

import { renameSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { text, Router, type ErrorRequestHandler } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { readJsonFile, writeJsonFile } from "../services/json-file.js";
import { tournamentGameId } from "../tournaments/match-rows.js";
import { queryField } from "./request-form.js";
import { jsonObject, readJsonObject } from "./request-json.js";

const maxStateBytes = 200000;
const publicationField = "_publication";
const body = text({ type: () => true, defaultCharset: "utf-8", limit: maxStateBytes });
const bodyLimit: ErrorRequestHandler = (error, _request, _response, next) => {
  next(error?.type === "entity.too.large" ? new HttpError(400, "Invalid state") : error);
};

/** Read the display cursor or start a channel's version at zero. */
function versionOf(value: unknown): number {
  return Number.parseInt(String(jsonObject(value).version), 10) || 0;
}

/** Hide the writer's ordering metadata from the existing display and keypad response contracts. */
function publicSnapshot(value: unknown): Record<string, unknown> {
  const { [publicationField]: _publication, ...snapshot } = jsonObject(value);
  return snapshot;
}

/** Validate a snapshot at the final rename using the previously published state. */
type PublishSnapshot = (stage: string, target: string, previous: Record<string, unknown>) => void;

/** Protect SQLite tournament boards while preserving the existing snapshot files and polling responses. */
export function liveStateRoutes(config: CoreConfig, database?: DatabaseSync, mainScorer = { page: "" }): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const routes = ["/api/live-state", "/php/live_state.php"];
  const directory = config.dataDirectory;
  const pendingWrites = new Map<string, Promise<number>>();
  const path = (channel: string) => join(directory, channel === "main" ? "live_state.json" : `live_state-${channel}.json`);
  const checkpoint = database?.prepare("SELECT state FROM active_games WHERE game_key = 'main' AND game_id = ?");
  const publisher = database?.prepare(`
    SELECT tm.id, tm.status, tm.game_id, tm.claimed_by, t.status AS tournament_status, p.display_claim
    FROM tournament_board_publishers AS p
    JOIN tournament_matches AS tm ON tm.id = p.match_id AND tm.board = p.board
    JOIN tournaments AS t ON t.id = p.tournament_id
    WHERE p.tournament_id = ? AND p.board = ? AND p.client_id = ?
  `);

  /** Stage and publish in channel order so long-poll cursors advance exactly once per accepted snapshot. */
  async function writeState(file: string, state: Record<string, unknown>, publish?: PublishSnapshot) {
    const queued = pendingWrites.get(file);
    const next = (queued?.catch(() => undefined) ?? Promise.resolve()).then(async () => {
      try {
        await mkdir(directory, { recursive: true, mode: 0o775 });
      } catch {
        throw new HttpError(500, "Cannot create the data folder");
      }
      const previous = jsonObject(await readJsonFile(file));
      const version = versionOf(previous) + 1;
      try {
        const commit = publish && ((stage: string, target: string) => publish(stage, target, previous));
        await writeJsonFile(file, { ...state, version, updated_at: Math.floor(Date.now() / 1000) }, undefined, commit);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(500, "Cannot write the state");
      }
      return version;
    });
    pendingWrites.set(file, next);
    try {
      return await next;
    } finally {
      if (pendingWrites.get(file) === next) pendingWrites.delete(file);
    }
  }

  /** Aggregate the four supported board streams and retain the existing per-board event limit. */
  async function tournamentState(tournament: string) {
    const versions = await Promise.all([1, 2, 3, 4].map(board => readJsonFile(path(`t${tournament}-b${board}`))));
    const boards: Record<string, unknown> = {};
    let version = 0;
    versions.forEach((value, index) => {
      const state = publicSnapshot(value);
      if (!Object.keys(state).length) return;
      const events = Array.isArray(state.events) ? state.events.slice(-5) : [];
      boards[index + 1] = { ...state, events };
      version += versionOf(state);
    });
    return { version, boards };
  }

  router.all(routes, (request, _response, next) => {
    const channel = queryField(request, "channel") ?? "main";
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(channel)) throw new HttpError(400, "Invalid channel");
    next();
  });
  router.post(routes, body, async (request, response) => {
    if (!request.body) throw new HttpError(400, "Invalid state");
    const state = publicSnapshot(readJsonObject(request.body));
    const channel = queryField(request, "channel") ?? "main";
    const board = /^t([1-9][0-9]{0,8})-b([1-4])$/.exec(channel);
    const scorer = queryField(request, "scorer") ?? "";
    const claim = queryField(request, "display_claim") ?? null;
    const sequenceText = queryField(request, "sequence");
    const sequence = sequenceText && /^[1-9]\d*$/.test(sequenceText) ? Number(sequenceText) : NaN;
    const ordered = claim !== null && Number.isSafeInteger(sequence);
    const protectedBoard = board && database && publisher;
    if (protectedBoard && (claim !== null || sequenceText !== undefined) && !ordered) {
      throw new HttpError(400, "Invalid display sequence");
    }
    if (protectedBoard && ordered) state[publicationField] = { claim, sequence };
    const main = channel === "main" && database && typeof state.event_source === "string";
    if (main && scorer && Number.isSafeInteger(sequence)) state[publicationField] = { scorer, sequence };
    const publish: PublishSnapshot | undefined = main ? (stage, target, previous) => {
      // Check at rename time: a takeover can happen while an earlier POST is writing its staging file.
      const last = jsonObject(previous[publicationField]);
      const owner = mainScorer.page || last.scorer;
      if (owner && (owner !== scorer || scorer !== state.event_source)) {
        throw new HttpError(409, "This scoring page has been replaced", { status: "replaced" });
      }
      if (scorer && scorer === last.scorer && sequence <= Number(last.sequence)) {
        throw new HttpError(409, "This score update was superseded");
      }
      // Older open tabs have no claim. If they disagree, protect the display that matches
      // the saved game from a different page's periodic refresh, without using client clocks.
      if (!owner && !scorer && state.game_id === previous.game_id && typeof state.game_id === "string" &&
          previous.event_source && previous.event_source !== state.event_source && previous.active && state.active) {
        const saved = checkpoint?.get(state.game_id);
        if (saved) {
          const game = jsonObject(jsonObject(JSON.parse(String(saved.state))).state);
          const players = game.players;
          const matches = (snapshot: Record<string, unknown>) => {
            const rows = snapshot.players;
            return Array.isArray(players) && Array.isArray(rows) && rows.length === players.length &&
              rows.every((row, i) => jsonObject(row).score === jsonObject(players[i]).score &&
                Boolean(jsonObject(row).active) === (game.currentPlayerIndex === i));
          };
          if (matches(previous) && !matches(state)) throw new HttpError(409, "A different page has the saved score");
        }
      }
      renameSync(stage, target);
    } : board && database && publisher ? (stage, target, previous) => {
      // Takeover and the final rename share the SQLite write lock. File staging stays asynchronous.
      writeTransaction(database, () => {
        const match = publisher.get(board[1], board[2], scorer);
        const running = match?.tournament_status === "running" && match.status === "running" && match.claimed_by === scorer;
        const finished = match?.status === "finished" && match.game_id === state.game_id && state.finished === true;
        if (!match || state.game_id !== tournamentGameId(Number(board[1]), Number(match.id)) || (!running && !finished)) {
          throw new HttpError(409, "This match is no longer held by this device");
        }
        // A pre-upgrade board with a null claim can publish until its scorer claims again.
        if (match.display_claim !== claim) throw new HttpError(409, "This display claim has been replaced");
        const last = jsonObject(previous[publicationField]);
        if (ordered && last.claim === claim && sequence <= Number(last.sequence)) {
          throw new HttpError(409, "This display update has already been applied or superseded");
        }
        renameSync(stage, target);
      });
    } : undefined;
    const version = await writeState(path(channel), state, publish);
    response.json({ version });
  });
  router.use(routes, bodyLimit);
  router.all(routes, async (request, response) => {
    const file = path(queryField(request, "channel") ?? "main");
    const tournament = queryField(request, "tournament");
    if (tournament !== undefined && !/^[1-9][0-9]{0,8}$/.test(tournament)) {
      throw new HttpError(400, "Invalid tournament");
    }
    const sinceText = queryField(request, "since");
    const since = sinceText === undefined ? undefined : (Number.parseInt(sinceText, 10) || 0);
    const deadline = Date.now() + 12000;
    const controller = new AbortController();
    const disconnected = () => controller.abort();
    response.once("close", disconnected);
    try {
      while (!controller.signal.aborted) {
        const state = tournament !== undefined ? await tournamentState(tournament)
          : publicSnapshot(await readJsonFile(file) ?? { version: 0, players: [] });
        if (since === undefined || versionOf(state) !== since || Date.now() >= deadline) {
          response.json({ ...state, server_time: Math.floor(Date.now() / 1000) });
          return;
        }
        await setTimeout(200, undefined, { signal: controller.signal }).catch((error: unknown) => {
          if (!controller.signal.aborted) throw error;
        });
      }
    } finally {
      response.removeListener("close", disconnected);
    }
  });
  return router;
}
