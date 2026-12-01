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

import { randomBytes } from "node:crypto";
import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import type { CoreConfig } from "../configuration/core-config.js";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { playerNamePreviews } from "../services/player-name-previews.js";
import { synthesizePlayerName } from "../services/player-name-synthesis.js";
import { configuredNameVoice, playerNameTtsConfig, savedVoiceLabels, type NameTtsConfig } from "../services/player-name-tts.js";
import { queryField } from "./request-form.js";
import { readJsonObject, smallJsonBody } from "./request-json.js";

interface NameAudioRow {
  name: string;
  recorded_name: string | null;
  voice: string | null;
  revision: string | null;
  has_wav: number;
  wav?: Uint8Array | null;
}

function playerId(value: unknown): bigint {
  const text = value === true ? "1" : typeof value === "number" || typeof value === "string" ? String(value).trim() : "";
  if (!/^\+?[1-9]\d{0,18}$/.test(text)) throw new HttpError(400, "Invalid player.");
  const id = BigInt(text);
  if (id > 9_223_372_036_854_775_807n) throw new HttpError(400, "Invalid player.");
  return id;
}

function hasNameAudio(record: NameAudioRow): boolean {
  return record.recorded_name === record.name && Boolean(record.has_wav);
}

function nameAudioMetadata(record: NameAudioRow, tts: NameTtsConfig) {
  return {
    name: record.name, voice: record.voice ?? configuredNameVoice(tts, null), ...savedVoiceLabels(record.voice),
    tts, has_audio: hasNameAudio(record), revision: record.revision,
  };
}

function audioDatabaseWork<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    log("error", "player-name-audio-database-failed", { error: error instanceof Error ? error.name : "Unknown" });
    throw new HttpError(500, "Name audio could not be accessed. Try again.");
  }
}

const conflict = "The player or pronunciation changed. Reopen the form and try again.";

export function playerNameAudioRoutes(database: DatabaseSync, { dataDirectory, appRoot }: Pick<CoreConfig, "dataDirectory" | "appRoot">): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const fields = "p.name, a.recorded_name, a.voice, a.revision, a.wav IS NOT NULL AS has_wav";
  const source = `FROM players AS p LEFT JOIN player_name_audio AS a ON a.player_id = p.id
    WHERE p.id = ? AND p.is_guest = 0`;
  const metadata = database.prepare(`SELECT ${fields} ${source}`);
  const audio = database.prepare(`SELECT ${fields}, CASE WHEN p.name = a.recorded_name THEN a.wav END AS wav ${source}`);
  const upsert = database.prepare(`
    INSERT INTO player_name_audio (player_id, recorded_name, voice, revision, wav) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(player_id) DO UPDATE SET recorded_name = excluded.recorded_name,
      voice = excluded.voice, revision = excluded.revision, wav = excluded.wav
  `);
  const previews = playerNamePreviews();

  router.post("/php/player_name_audio.php", smallJsonBody, async (request, response) => {
    const body = readJsonObject(request.body, "Invalid request.");
    const tts = await playerNameTtsConfig(dataDirectory);
    const voice = configuredNameVoice(tts, body.voice);
    if (body.action === "preview") {
      const { name, wav } = await synthesizePlayerName(appRoot, tts, voice, body.name);
      response.json({ preview: previews.remember(request, response, name, voice, wav), audio: wav.toString("base64") });
      return;
    }
    if (body.action !== "save") throw new HttpError(400, "Invalid action.");

    const id = playerId(body.id ?? queryField(request, "id"));
    const record = audioDatabaseWork(() => metadata.get(id) as NameAudioRow | undefined);
    if (!record) throw new HttpError(404, "Player not found.");
    if ((body.revision ?? null) !== record.revision || body.name !== record.name) throw new HttpError(409, conflict);
    const { name } = record;
    const wav = previews.get(request, body.preview, name, voice) ?? (await synthesizePlayerName(appRoot, tts, voice, name)).wav;
    const revision = randomBytes(16).toString("hex");
    audioDatabaseWork(() => writeTransaction(database, () => {
      const current = metadata.get(id) as NameAudioRow | undefined;
      if (!current || current.name !== name || current.revision !== record.revision) throw new HttpError(409, conflict);
      upsert.run(id, name, voice, revision, wav);
    }));
    response.json(nameAudioMetadata({ ...record, recorded_name: name, voice, has_wav: 1, revision }, await playerNameTtsConfig(dataDirectory)));
  });

  router.all("/php/player_name_audio.php", async (request, response) => {
    const { method } = request;
    if (method !== "GET" && method !== "HEAD") {
      response.set("Allow", "GET, HEAD, POST");
      throw new HttpError(405, "Unsupported request.");
    }
    if (method === "GET" && queryField(request, "config") !== undefined) {
      response.json({ tts: await playerNameTtsConfig(dataDirectory) });
      return;
    }

    const id = playerId(queryField(request, "id"));
    const serveWav = queryField(request, "wav") !== undefined;
    const statement = serveWav && method === "GET" ? audio : metadata;
    const record = audioDatabaseWork(() => statement.get(id) as NameAudioRow | undefined);
    if (!record) throw new HttpError(404, "Player not found.");

    if (serveWav) {
      if (!hasNameAudio(record)) throw new HttpError(404, "Name audio is not available.");
      const revision = record.revision?.replace(/[^a-zA-Z0-9._-]/g, "_") ?? "";
      response.set("Content-Type", "audio/wav");
      response.set("Content-Disposition", `inline; filename="player-${id}-${revision}.wav"`);
      if (record.wav) response.set("Content-Length", String(record.wav.byteLength));
      response.end(record.wav ?? undefined);
      return;
    }

    response.json(nameAudioMetadata(record, await playerNameTtsConfig(dataDirectory)));
  });
  return router;
}
