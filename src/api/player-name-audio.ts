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

import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { playerNameTtsConfig, savedVoiceLabels } from "../services/player-name-tts.js";
import { queryField } from "./request-form.js";

interface NameAudioRow {
  name: string;
  recorded_name: string | null;
  voice: string | null;
  revision: string | null;
  has_wav: number;
  wav?: Uint8Array | null;
}

function playerId(value: string | undefined): bigint {
  const text = value?.trim() ?? "";
  if (!/^\+?[1-9]\d{0,18}$/.test(text)) throw new HttpError(400, "Invalid player.");
  const id = BigInt(text);
  if (id > 9_223_372_036_854_775_807n) throw new HttpError(400, "Invalid player.");
  return id;
}

export function playerNameAudioRoutes(database: DatabaseSync, dataDirectory: string): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const fields = "p.name, a.recorded_name, a.voice, a.revision, a.wav IS NOT NULL AS has_wav";
  const source = `FROM players AS p LEFT JOIN player_name_audio AS a ON a.player_id = p.id
    WHERE p.id = ? AND p.is_guest = 0`;
  const metadata = database.prepare(`SELECT ${fields} ${source}`);
  const audio = database.prepare(`SELECT ${fields}, CASE WHEN p.name = a.recorded_name THEN a.wav END AS wav ${source}`);

  router.all("/php/player_name_audio.php", async (request, response) => {
    const { method } = request;
    if (method !== "GET" && method !== "HEAD") {
      response.set("Allow", "GET, HEAD");
      throw new HttpError(405, "Unsupported request.");
    }
    if (method === "GET" && queryField(request, "config") !== undefined) {
      response.json({ tts: await playerNameTtsConfig(dataDirectory) });
      return;
    }

    const id = playerId(queryField(request, "id"));
    const serveWav = queryField(request, "wav") !== undefined;
    let record: NameAudioRow | undefined;
    try {
      const statement = serveWav && method === "GET" ? audio : metadata;
      record = statement.get(id) as NameAudioRow | undefined;
    } catch (error) {
      log("error", "player-name-audio-read-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "Name audio could not be accessed. Try again.");
    }
    if (!record) throw new HttpError(404, "Player not found.");

    const hasAudio = record.recorded_name === record.name && Boolean(record.has_wav);
    if (serveWav) {
      if (!hasAudio) throw new HttpError(404, "Name audio is not available.");
      const revision = record.revision?.replace(/[^a-zA-Z0-9._-]/g, "_") ?? "";
      response.set("Content-Type", "audio/wav");
      response.set("Content-Disposition", `inline; filename="player-${id}-${revision}.wav"`);
      if (record.wav) response.set("Content-Length", String(record.wav.byteLength));
      response.end(record.wav ?? undefined);
      return;
    }

    const tts = await playerNameTtsConfig(dataDirectory);
    response.json({
      name: record.name, voice: record.voice ?? Object.keys(tts.voices)[0], ...savedVoiceLabels(record.voice),
      tts, has_audio: hasAudio, revision: record.revision,
    });
  });
  return router;
}
