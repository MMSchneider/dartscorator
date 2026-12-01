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

/** SQLite storage for player-name recordings shared by profile edits and pronunciation routes. */

import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";

/** A regular profile joined to its optional pronunciation record. */
export interface NameAudioRow {
  name: string;
  /** The profile name at the time the clip was recorded. */
  recorded_name: string | null;
  voice: string | null;
  /** Opaque write token. Null indicates there is no pronunciation record yet. */
  revision: string | null;
  /** SQLite's 0 or 1 indicating whether the row holds a WAV blob. */
  has_wav: number;
  /** Included only on clip reads. Null also covers recordings for a previous name. */
  wav?: Uint8Array | null;
}

/** Parse a legacy player ID within SQLite's signed 64-bit range, or raise HTTP 400. */
export function playerId(value: unknown): bigint {
  const text = value === true ? "1" : typeof value === "number" || typeof value === "string" ? String(value).trim() : "";
  if (!/^\+?[1-9]\d{0,18}$/.test(text)) throw new HttpError(400, "Invalid player.");
  const id = BigInt(text);
  if (id > 9_223_372_036_854_775_807n) throw new HttpError(400, "Invalid player.");
  return id;
}

/** A saved clip is playable only while its recorded name still matches the profile name. */
export function hasNameAudio(record: NameAudioRow): boolean {
  return record.recorded_name === record.name && Boolean(record.has_wav);
}

/** Prepare name-audio reads and writes for regular profiles on one database connection. */
export function playerNameRecords(database: DatabaseSync) {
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

  /** Fetch metadata by default so availability checks can skip transferring the WAV blob. */
  const get = (id: bigint, withWav = false) => (withWav ? audio : metadata).get(id) as NameAudioRow | undefined;
  return {
    get,
    /**
     * Save against the expected name and revision under a write lock.
     * Return undefined if the player or revision changed during synthesis. A null WAV stores the voice choice alone.
     */
    save(id: bigint, name: string, voice: string, expectedRevision: string | null, wav: Buffer | null) {
      return writeTransaction(database, () => {
        const current = get(id);
        if (!current || current.name !== name || current.revision !== expectedRevision) return undefined;
        const revision = randomBytes(16).toString("hex");
        upsert.run(id, name, voice, revision, wav);
        return { ...current, recorded_name: name, voice, has_wav: Number(wav !== null), revision };
      });
    },
  };
}
