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

/** Manage exclusive tournament scorer claims, board assignments and saved-session resets. */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyIntCast, legacyText } from "../services/legacy-scalars.js";
import { requireRunning, type tournamentWrites } from "./lifecycle.js";
import { tournamentLeaseSeconds, tournamentMatchKey } from "./match-rows.js";

/** Validate a client identifier shared by the scorer, phone keypad and device registry. */
export function tournamentClient(input: unknown): string {
  const client = legacyText(input);
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(client)) throw new HttpError(400, "Invalid client id");
  return client;
}

/** Collapse spaces and cap a display label at 40 Unicode code points. */
export function tournamentLabel(input: unknown): string {
  return [...legacyText(input).replace(/[\x09-\x0d ]+/g, " ").trim()].slice(0, 40).join("") || "Device";
}

/** Cast an optional board number or score using the compatibility behavior of the old actions. */
export function tournamentOptionalInt(input: unknown): number | null {
  return input == null || input === "" ? null : legacyIntCast(input);
}

/** Check a page's claim inside the write transaction. Sessions carried forward from schema v7 use their device ID. */
export function tournamentScoringClaim(db: DatabaseSync) {
  const read = db.prepare("SELECT scoring_claim FROM tournament_matches WHERE tournament_id = ? AND id = ?");
  return (id: number | string, matchId: number | string, claim: unknown) => {
    const row = read.get(id, matchId);
    return row !== undefined && (row.scoring_claim === null || row.scoring_claim === claim);
  };
}

/** Stored fields involved in a claim. A claim is active only before its UTC expiry. */
interface LeaseMatch {
  status: string;
  board: number | null;
  claimed_by: string | null;
  claim_label: string | null;
  claim_active: number;
}

/** Prepare scoring-session mutations. The write lock serializes match and board ownership decisions. */
export function scoringLeases(db: DatabaseSync, { requireTournament, bumpVersion }: ReturnType<typeof tournamentWrites>) {
  const hasClaim = tournamentScoringClaim(db);
  const read = db.prepare(`
    SELECT status, board, claimed_by, claim_label, CASE WHEN claim_expires > CURRENT_TIMESTAMP THEN 1 ELSE 0 END AS claim_active
    FROM tournament_matches WHERE tournament_id = ? AND id = ?
  `);
  const otherClaim = db.prepare(`
    SELECT 1 FROM tournament_matches WHERE tournament_id = ? AND claimed_by = ? AND id <> ? AND claim_expires > CURRENT_TIMESTAMP
  `);
  const busy = db.prepare(`
    SELECT board FROM tournament_matches WHERE tournament_id = ? AND id <> ? AND status = 'running'
      AND claim_expires > CURRENT_TIMESTAMP AND board IS NOT NULL
  `);
  const expiry = `datetime('now', '+${tournamentLeaseSeconds} seconds')`;
  const take = db.prepare(`
    UPDATE tournament_matches SET claimed_by = ?, claim_label = ?, claim_expires = ${expiry}, status = 'running', scoring_claim = ?,
      board = ?, started_at = COALESCE(started_at, CURRENT_TIMESTAMP) WHERE id = ?
  `);
  const setPublisher = db.prepare(`
    INSERT INTO tournament_board_publishers (tournament_id, board, match_id, client_id, display_claim) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (tournament_id, board) DO UPDATE SET match_id = excluded.match_id,
      client_id = excluded.client_id, display_claim = excluded.display_claim
  `);
  const renew = db.prepare(`UPDATE tournament_matches SET claim_expires = ${expiry} WHERE id = ?`);
  const releaseClaim = db.prepare("UPDATE tournament_matches SET claimed_by = NULL, claim_label = NULL, claim_expires = NULL WHERE id = ?");
  const reset = db.prepare(`
    UPDATE tournament_matches SET status = 'ready', claimed_by = NULL, claim_label = NULL, claim_expires = NULL,
      board = NULL, started_at = NULL, scoring_claim = NULL WHERE id = ?
  `);
  const forget = db.prepare("DELETE FROM active_games WHERE game_key = ?");
  const assign = db.prepare("UPDATE tournament_matches SET board = ? WHERE id = ?");

  /** Fetch a match scoped to the current tournament. */
  function matchFor(id: number, matchId: number): LeaseMatch {
    const match = read.get(id, matchId) as unknown as LeaseMatch | undefined;
    if (!match) throw new HttpError(404, "Match not found");
    return match;
  }

  /** Pick or take over a board and hold its match exclusively for this client. */
  function claim(id: number, matchId: number, client: string, label: string, wanted: number | null, force: boolean) {
    return writeTransaction(db, () => {
      const tournament = requireTournament(id);
      requireRunning(tournament);
      const match = matchFor(id, matchId);
      if (!["ready", "running"].includes(match.status)) throw new HttpError(409, "This match cannot be played now");
      const takenOver = match.claimed_by !== null && match.claimed_by !== client;
      if (takenOver && match.claim_active && !force) {
        throw new HttpError(409, `This match is being scored on ${match.claim_label || "another device"}`,
          { claimed_by: match.claimed_by, claim_label: match.claim_label });
      }
      if (otherClaim.get(id, client, matchId)) throw new HttpError(409, "This device is already scoring another match");
      let board = match.board;
      if (wanted !== null) {
        if (wanted < 1 || wanted > tournament.boards) throw new HttpError(400, "Unknown board");
        if (board !== null && board !== wanted && !force) throw new HttpError(409, `This match belongs to board ${board}`);
        board = wanted;
      }
      const busyBoards = new Set(busy.all(id, matchId).map(row => row.board));
      if (board === null) {
        board = Array.from({ length: tournament.boards }, (_, index) => index + 1).find(number => !busyBoards.has(number)) ?? null;
        if (board === null) throw new HttpError(409, "All boards are in use");
      } else if (busyBoards.has(board)) {
        throw new HttpError(409, `Board ${board} is in use by another match`);
      }
      // The display and match mutations share the page's claim. Reloading retires both together.
      const displayClaim = randomUUID();
      take.run(client, label, displayClaim, board, matchId);
      setPublisher.run(id, board, matchId, client, displayClaim);
      bumpVersion(id);
      return { board, taken_over: takenOver, display_claim: displayClaim };
    });
  }

  /** Extend the current page's claim, or tell a stale page that its claim ended. */
  function heartbeat(id: number, matchId: number, client: string, claim: unknown) {
    return writeTransaction(db, () => {
      const tournament = requireTournament(id);
      const match = matchFor(id, matchId);
      if (match.status === "finished") return { finished: true };
      if (tournament.status !== "running" || match.status !== "running" || match.claimed_by !== client) {
        throw new HttpError(409, "This match is no longer held by this device", { claim_label: match.claim_label });
      }
      if (!hasClaim(id, matchId, claim)) throw new HttpError(409, "This scoring claim has been replaced");
      renew.run(matchId);
      return { lease: tournamentLeaseSeconds };
    });
  }

  /** Let the current page release its match while preserving the checkpoint and any pending result. */
  function release(id: number, matchId: number, client: string, claim: unknown) {
    return writeTransaction(db, () => {
      requireTournament(id);
      if (matchFor(id, matchId).claimed_by === client) {
        if (!hasClaim(id, matchId, claim)) throw new HttpError(409, "This scoring claim has been replaced");
        releaseClaim.run(matchId);
        bumpVersion(id);
      }
      return { released: true };
    });
  }

  /** Clear both claim and checkpoint when an admin restarts a match. */
  function resetMatch(id: number, matchId: number): void {
    writeTransaction(db, () => {
      requireRunning(requireTournament(id));
      if (matchFor(id, matchId).status !== "running") throw new HttpError(409, "Only a match in progress can be reset");
      reset.run(matchId);
      forget.run(tournamentMatchKey(id, matchId));
      bumpVersion(id);
    });
  }

  /** Set or clear a board assignment before scoring starts. */
  function assignBoard(id: number, matchId: number, board: number | null): void {
    writeTransaction(db, () => {
      const tournament = requireTournament(id);
      requireRunning(tournament);
      if (board !== null && (board < 1 || board > tournament.boards)) throw new HttpError(400, "Unknown board");
      if (!["pending", "ready"].includes(matchFor(id, matchId).status)) {
        throw new HttpError(409, "The board of this match cannot be changed any more");
      }
      assign.run(board, matchId);
      bumpVersion(id);
    });
  }
  return { claim, heartbeat, release, resetMatch, assignBoard };
}
