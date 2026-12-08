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

/** Legacy name-audio endpoints for voice settings, session previews, saved recordings, and WAV delivery. */

import { Router } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { hasNameAudio, playerId, type NameAudioRow, type playerNameRecords } from "../games/player-name-record.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import type { playerNamePreviews } from "../services/player-name-previews.js";
import { synthesizePlayerName } from "../services/player-name-synthesis.js";
import { configuredNameVoice, playerNameTtsConfig, savedVoiceLabels, type NameTtsConfig } from "../services/player-name-tts.js";
import { queryField } from "./request-form.js";
import { readJsonObject, smallJsonBody } from "./request-json.js";

/** Report the saved voice separately from the active voice catalog used by the pronunciation form. */
function nameAudioMetadata(record: NameAudioRow, tts: NameTtsConfig) {
  return {
    name: record.name, voice: record.voice ?? configuredNameVoice(tts, null), ...savedVoiceLabels(record.voice),
    tts, has_audio: hasNameAudio(record), revision: record.revision,
  };
}

/** Preserve the public error contract without exposing SQLite diagnostics to the browser. */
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

/** Register the GET, HEAD and POST handlers for player name audio in the SQLite preview. */
export function playerNameAudioRoutes(
  records: ReturnType<typeof playerNameRecords>,
  previews: ReturnType<typeof playerNamePreviews>,
  { dataDirectory, appRoot }: Pick<CoreConfig, "dataDirectory" | "appRoot">,
): Router {
  const router = Router({ caseSensitive: true, strict: true });

  router.post("/php/player_name_audio.php", smallJsonBody, async (request, response) => {
    const body = readJsonObject(request.body, "Invalid request.");
    const tts = await playerNameTtsConfig(dataDirectory);
    const voice = configuredNameVoice(tts, body.voice);
    if (body.action === "preview") {
      const { name, wav } = await synthesizePlayerName(appRoot, voice, body.name);
      response.json({ preview: previews.remember(request, response, name, voice, wav), audio: wav.toString("base64") });
      return;
    }
    if (body.action !== "save") throw new HttpError(400, "Invalid action.");

    const id = playerId(body.id ?? queryField(request, "id"));
    const record = audioDatabaseWork(() => records.get(id));
    if (!record) throw new HttpError(404, "Player not found.");
    if ((body.revision ?? null) !== record.revision || body.name !== record.name) throw new HttpError(409, conflict);
    const { name } = record;
    const wav = previews.get(request, body.preview, name, voice) ?? (await synthesizePlayerName(appRoot, voice, name)).wav;
    // The store rechecks the name and revision because synthesis can overlap a rename or another save.
    const saved = audioDatabaseWork(() => records.save(id, name, voice, record.revision, wav));
    if (!saved) throw new HttpError(409, conflict);
    response.json(nameAudioMetadata(saved, await playerNameTtsConfig(dataDirectory)));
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
    // HEAD is used by clients that need to know whether a clip exists before downloading it.
    const record = audioDatabaseWork(() => records.get(id, serveWav && method === "GET"));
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
