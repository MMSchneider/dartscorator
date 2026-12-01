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

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { text, Router, type ErrorRequestHandler } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "../server/http-error.js";
import { readJsonFile, writeJsonFile } from "../services/json-file.js";
import { queryField } from "./request-form.js";
import { jsonObject, readJsonObject } from "./request-json.js";

const maxStateBytes = 200000;
const body = text({ type: () => true, defaultCharset: "utf-8", limit: maxStateBytes });
const bodyLimit: ErrorRequestHandler = (error, _request, _response, next) => {
  next(error?.type === "entity.too.large" ? new HttpError(400, "Invalid state") : error);
};

function versionOf(value: unknown): number {
  return Number.parseInt(String(jsonObject(value).version), 10) || 0;
}

export function liveStateRoutes(config: CoreConfig): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const routes = ["/api/live-state", "/php/live_state.php"];
  const directory = join(config.appRoot, "data");
  const pendingWrites = new Map<string, Promise<number>>();
  const path = (channel: string) => join(directory, channel === "main" ? "live_state.json" : `live_state-${channel}.json`);

  async function writeState(file: string, state: Record<string, unknown>) {
    const queued = pendingWrites.get(file);
    const next = (queued?.catch(() => undefined) ?? Promise.resolve()).then(async () => {
      try {
        await mkdir(directory, { recursive: true, mode: 0o775 });
      } catch {
        throw new HttpError(500, "Cannot create the data folder");
      }
      const version = versionOf(await readJsonFile(file)) + 1;
      try {
        await writeJsonFile(file, { ...state, version, updated_at: Math.floor(Date.now() / 1000) });
      } catch {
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

  async function tournamentState(tournament: string) {
    const versions = await Promise.all([1, 2, 3, 4].map(board => readJsonFile(path(`t${tournament}-b${board}`))));
    const boards: Record<string, unknown> = {};
    let version = 0;
    versions.forEach((value, index) => {
      const state = jsonObject(value);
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
    const state = readJsonObject(request.body);
    const version = await writeState(path(queryField(request, "channel") ?? "main"), state);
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
          : jsonObject(await readJsonFile(file) ?? { version: 0, players: [] });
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
