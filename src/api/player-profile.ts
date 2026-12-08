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

/** Profile creation, editing and deletion through the legacy HTTP endpoints in the SQLite preview. */

import { Router, type Request } from "express";
import type { DatabaseSync } from "node:sqlite";
import type { CoreConfig } from "../configuration/core-config.js";
import { writeTransaction } from "../database/transaction.js";
import { hasNameAudio, playerId, type playerNameRecords } from "../games/player-name-record.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { legacyIntCast, legacyText } from "../services/legacy-scalars.js";
import type { playerNamePreviews } from "../services/player-name-previews.js";
import { pronunciationName, synthesizePlayerName } from "../services/player-name-synthesis.js";
import { configuredNameVoice, playerNameTtsConfig } from "../services/player-name-tts.js";
import { queryField } from "./request-form.js";
import { jsonObject, smallJsonBody } from "./request-json.js";

const audioWarning = "Player saved. Retry name audio from Add / Edit Players.";

/** Preserve the legacy field-level errors when the request body cannot be decoded. */
function profileBody(request: Request) {
  try {
    return jsonObject(JSON.parse(typeof request.body === "string" ? request.body : ""));
  } catch {
    return {};
  }
}

/** Map SQLite failures to the legacy profile error and log the error type on the server. */
function profileDatabaseWork<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    log("error", "player-profile-write-failed", { error: error instanceof Error ? error.name : "Unknown" });
    throw new HttpError(500, "The player could not be saved.");
  }
}

/** Register profile mutations, sharing recording state with the pronunciation routes. */
export function playerProfileRoutes(
  database: DatabaseSync,
  records: ReturnType<typeof playerNameRecords>,
  previews: ReturnType<typeof playerNamePreviews>,
  { dataDirectory, appRoot }: Pick<CoreConfig, "dataDirectory" | "appRoot">,
): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const insert = database.prepare("INSERT INTO players (name, email) VALUES (?, ?)");
  const update = database.prepare("UPDATE players SET name = ?, email = ? WHERE id = ?");
  const activeTournament = database.prepare(`
    SELECT t.name FROM tournament_players tp JOIN tournaments t ON t.id = tp.tournament_id
    WHERE tp.player_id = ? AND t.status IN ('setup', 'running') LIMIT 1
  `);
  const deletePlayer = database.prepare("DELETE FROM players WHERE id = ?");

  /** Reuse a matching preview or synthesize a clip. Return a warning if the profile was saved without the new audio. */
  async function savePronunciation(request: Request, preview: unknown, id: bigint, name: string, voice: string, revision: string | null) {
    try {
      const wav = previews.get(request, preview, name, voice) ?? (await synthesizePlayerName(appRoot, voice, name)).wav;
      if (records.save(id, name, voice, revision, wav)) return null;
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 503)) {
        log("error", "player-profile-audio-failed", { error: error instanceof Error ? error.name : "Unknown" });
      }
    }
    return audioWarning;
  }

  router.post("/php/players.php", smallJsonBody, async (request, response) => {
    const body = profileBody(request);
    const name = pronunciationName(body.name);
    const voice = configuredNameVoice(await playerNameTtsConfig(dataDirectory), body.voice);
    const id = profileDatabaseWork(() => BigInt(insert.run(name, legacyText(body.email)).lastInsertRowid));
    const warning = await savePronunciation(request, body.preview, id, name, voice, null);
    if (warning) {
      // Remember the selected voice for a later retry, provided a recording has not appeared in the meantime.
      try {
        records.save(id, name, voice, null, null);
      } catch (error) {
        log("error", "player-profile-voice-save-failed", { error: error instanceof Error ? error.name : "Unknown" });
      }
    }
    response.json({ success: true, id: Number(id), name_audio_warning: warning });
  });

  router.post("/php/update_player.php", smallJsonBody, async (request, response) => {
    const body = profileBody(request);
    const id = playerId(body.id);
    const name = pronunciationName(body.name);
    const tts = await playerNameTtsConfig(dataDirectory);
    const voice = body.voice == null ? null : configuredNameVoice(tts, body.voice);
    // Capture the previous recording in the profile transaction. Speech generation runs after the write lock is released.
    const before = profileDatabaseWork(() => writeTransaction(database, () => {
      const record = records.get(id);
      if (!record) throw new HttpError(404, "Player not found.");
      update.run(name, legacyText(body.email), id);
      return record;
    }));
    const voiceChanged = body.update_voice === true && voice !== null && (voice !== before.voice || !hasNameAudio(before));
    const warning = name === before.name && !voiceChanged ? null : await savePronunciation(
      request, body.preview, id, name, voice ?? before.voice ?? configuredNameVoice(tts, null), before.revision,
    );
    response.json({ success: true, name_audio_warning: warning });
  });
  router.all("/php/update_player.php", (_request, response) => {
    response.set("Allow", "POST");
    throw new HttpError(405, "Use POST.");
  });

  router.all("/php/delete_player.php", (request, response) => {
    const id = legacyIntCast(queryField(request, "id"));
    try {
      const result = writeTransaction(database, () => {
        // Hold the write lock across the membership check so a concurrent tournament change cannot bypass it.
        const tournament = activeTournament.get(id);
        if (tournament) return { error: `This player takes part in the tournament "${tournament.name}"` };
        // SQLite enforces the legacy history restriction and cascades. Roster reads hide unmatched IDs.
        deletePlayer.run(id);
        return { success: true };
      });
      response.json(result);
    } catch (error) {
      log("error", "player-delete-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "Failed to delete player.");
    }
  });
  return router;
}
