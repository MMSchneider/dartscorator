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

/** Save tournament results with the draw, checkpoints, standings and shared game history. */

import type { DatabaseSync } from "node:sqlite";
import { jsonObject } from "../api/request-json.js";
import { writeTransaction } from "../database/transaction.js";
import { resultRecorder } from "../games/record-result.js";
import { HttpError } from "../server/http-error.js";
import { legacyIntCast } from "../services/legacy-scalars.js";
import { matchClosed, settleBracket, type RankingOptions } from "./bracket-progress.js";
import { tournamentAverages } from "./entrants.js";
import { finalRanks } from "./final-ranks.js";
import { requireRunning, type TournamentState, type tournamentWrites } from "./lifecycle.js";
import { tournamentGameId, tournamentMatchKey, tournamentMatchRows, type MatchRow } from "./match-rows.js";
import { tournamentScoringClaim } from "./scoring-lease.js";
import { decodeSettings, settingsForMatch } from "./settings.js";

/** Match score entries from the admin dialog or the finished scorer state. */
interface MatchScore {
  p1_legs: number | null;
  p2_legs: number | null;
  p1_sets: number | null;
  p2_sets: number | null;
}

/** Prepare manual and scored finish operations that share the same draw write. */
export function tournamentResults(db: DatabaseSync, { requireTournament, bumpVersion }: ReturnType<typeof tournamentWrites>) {
  const matchesFor = tournamentMatchRows(db);
  const hasClaim = tournamentScoringClaim(db);
  const recordGame = resultRecorder(db);
  const averagesFor = tournamentAverages(db);
  const seedsFor = db.prepare("SELECT player_id, seed FROM tournament_players WHERE tournament_id = ? ORDER BY seed");
  const save = db.prepare(`
    UPDATE tournament_matches SET p1_id = ?, p2_id = ?, status = ?, winner_id = ?, p1_legs = ?, p2_legs = ?,
      p1_sets = ?, p2_sets = ?, finished_at = CASE WHEN ? = 'finished' THEN CURRENT_TIMESTAMP ELSE finished_at END
    WHERE id = ? AND tournament_id = ?
  `);
  const release = db.prepare(`
    UPDATE tournament_matches SET claimed_by = NULL, claim_label = NULL, claim_expires = NULL, game_id = ?
    WHERE id = ? AND tournament_id = ?
  `);
  const forget = db.prepare("DELETE FROM active_games WHERE game_key = ?");
  const rank = db.prepare("UPDATE tournament_players SET final_rank = ? WHERE tournament_id = ? AND player_id = ?");
  const finish = db.prepare("UPDATE tournaments SET status = 'finished', finished_at = CURRENT_TIMESTAMP, winner_id = ? WHERE id = ?");

  /** Update affected matches and rankings inside the caller's transaction, after recording any game history. */
  function store(tournament: TournamentState, matches: MatchRow[], match: MatchRow, winner: number, score: MatchScore, gameId: string | null) {
    requireRunning(tournament);
    if (!["ready", "running"].includes(match.status)) {
      throw new HttpError(409, `This match cannot get a result (status ${match.status})`);
    }
    if (winner !== match.p1_id && winner !== match.p2_id) throw new HttpError(409, "The winner has to be one of the two players");

    const id = tournament.id;
    const settings = jsonObject(decodeSettings(tournament.settings));
    const options: RankingOptions = {
      pointsWin: legacyIntCast(settings.points_win ?? 2), averages: averagesFor(id),
      seeds: new Map(seedsFor.all(id).map(row => [Number(row.player_id), Number(row.seed)])),
    };
    const after = matches.map(row => row.id === match.id ? { ...row, ...score, status: "finished", winner_id: winner } : { ...row });
    settleBracket(after, tournament.format, options);
    for (const [i, row] of after.entries()) {
      const old = matches[i];
      if (row.id !== match.id && row.p1_id === old.p1_id && row.p2_id === old.p2_id &&
          row.status === old.status && row.winner_id === old.winner_id) continue;
      save.run(row.p1_id, row.p2_id, row.status, row.winner_id, row.p1_legs, row.p2_legs, row.p1_sets, row.p2_sets,
        row.status, row.id, id);
    }
    release.run(gameId, match.id, id);
    forget.run(tournamentMatchKey(id, match.id));
    if (after.length && after.every(matchClosed)) {
      let overallWinner: number | null = null;
      for (const [player, place] of finalRanks(tournament.format, after, options)) {
        rank.run(place, id, player);
        if (place === 1) overallWinner ??= player;
      }
      finish.run(overallWinner, id);
    }
    bumpVersion(id);
  }

  /** Enter a result from the admin dialog without writing a scored game. */
  function manual(id: number, matchId: number, winner: number, p1Legs: number | null, p2Legs: number | null): void {
    writeTransaction(db, () => {
      const tournament = requireTournament(id);
      requireRunning(tournament);
      const matches = matchesFor(id);
      const match = matches.find(row => row.id === matchId);
      if (!match) throw new HttpError(409, "Unknown match");
      store(tournament, matches, match, winner, { p1_legs: p1Legs, p2_legs: p2Legs, p1_sets: null, p2_sets: null }, null);
    });
  }

  /** Record a current or released page's result using the server's game ID, rules and entrants. */
  function scored(id: number, matchId: number, client: string, claim: unknown, input: unknown, players: unknown[]) {
    return writeTransaction(db, () => {
      const tournament = requireTournament(id);
      const matches = matchesFor(id);
      const match = matches.find(row => row.id === matchId);
      if (!match) throw new HttpError(404, "Match not found");
      if (match.status === "finished") return { status: "duplicate", winner_id: match.winner_id ?? 0 };
      requireRunning(tournament);
      if (match.status !== "running" || (match.claimed_by !== null && match.claimed_by !== client)) {
        throw new HttpError(409, "This match is held by another device");
      }
      // A released result stays retryable after the board starts another match, until this match is claimed again.
      if (!hasClaim(id, matchId, claim)) throw new HttpError(409, "This scoring claim has been replaced");
      const game = jsonObject(input);
      const winner = legacyIntCast(game.winnerId);
      const { p1_id: first, p2_id: second } = match;
      if (winner !== first && winner !== second) throw new HttpError(400, "The winner is not a player of this match");
      const byId = new Map(players.map(entry => {
        const row = jsonObject(entry);
        return [legacyIntCast(row.id), row];
      }));
      if (first === null || second === null || players.length !== 2 || !byId.has(first) || !byId.has(second)) {
        throw new HttpError(400, "The players do not belong to this match");
      }
      const gameId = tournamentGameId(id, matchId);
      const rules = settingsForMatch(decodeSettings(tournament.settings), match);
      const recorded = recordGame({ ...game, ...rules, gameId, winnerId: winner }, players, { id, matchId });
      const firstStats = jsonObject(byId.get(first)?.playerStats);
      const secondStats = jsonObject(byId.get(second)?.playerStats);
      store(tournament, matches, match, winner, {
        p1_legs: Math.max(0, legacyIntCast(firstStats.currentNumberOfLegsWon)),
        p2_legs: Math.max(0, legacyIntCast(secondStats.currentNumberOfLegsWon)),
        p1_sets: Math.max(0, legacyIntCast(firstStats.currentNumberOfSetsWon)),
        p2_sets: Math.max(0, legacyIntCast(secondStats.currentNumberOfSetsWon)),
      }, gameId);
      return { status: recorded.status, winner_id: winner, game_id: gameId };
    });
  }
  return { manual, scored };
}
