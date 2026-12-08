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

/** Read the stored match fields shared by the public tournament draw and scorer. */

import type { DatabaseSync } from "node:sqlite";
import type { BracketMatch } from "./bracket-progress.js";
import { matchRoundName, type DrawRound } from "./draw.js";
import { decodeSettings } from "./settings.js";

/** Scoring lease duration in seconds, shared by claims, heartbeat and the match response. */
export const tournamentLeaseSeconds = 45;

/** Durable game ID for a scored tournament match. */
export const tournamentGameId = (id: number, match: number) => `T${id}M${match}`;

/** Checkpoint key used by the scoring browser for a tournament match. */
export const tournamentMatchKey = (id: number, match: number) => `t${id}-m${match}`;

/** Public match data as read from storage. Claim activity is derived from the UTC expiry at read time. */
export interface MatchRow extends BracketMatch {
  p1_sets: number | null;
  p2_sets: number | null;
  board: number | null;
  game_id: string | null;
  claimed_by: string | null;
  claim_label: string | null;
  claim_active: number;
  settings: string;
}

/** Prepare a tournament match query in match ID order. The raw expiry stays in storage. */
export function tournamentMatchRows(db: DatabaseSync) {
  const matches = db.prepare(`
    SELECT id, stage, round, slot, p1_id, p2_id, p1_from, p2_from, p1_kind, p2_kind, p1_ref, p2_ref,
           status, winner_id, p1_legs, p2_legs, p1_sets, p2_sets, board, game_id, claimed_by, claim_label,
           CASE WHEN claim_expires > CURRENT_TIMESTAMP THEN 1 ELSE 0 END AS claim_active, settings
    FROM tournament_matches WHERE tournament_id = ? ORDER BY id
  `);
  return (id: number) => matches.all(id) as unknown as MatchRow[];
}

/** Format a stored match with its decoded rules, boolean lease state and display round name. */
export function matchForBrowser(match: MatchRow, rounds: readonly DrawRound[]) {
  return {
    ...match, claim_active: Boolean(match.claim_active), settings: decodeSettings(match.settings),
    round_name: matchRoundName(rounds, match),
  };
}
