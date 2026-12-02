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

/** Preview, create and rebuild tournament drafts in SQLite. */

import type { DatabaseSync } from "node:sqlite";
import { readTransaction, writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { hashTournamentPin, tournamentPin } from "./admin-pin.js";
import type { tournamentTokens } from "./admin-token.js";
import type { tournamentDetailReader } from "./detail.js";
import { matchRoundName, tournamentRounds } from "./draw.js";
import type { tournamentWrites } from "./lifecycle.js";
import { decodeSettings, settingsForMatch, tournamentSettingRounds } from "./settings.js";
import { buildSetupDraw, type SetupMatch } from "./setup-draw.js";
import { cleanTournamentSetup, type TournamentSetup } from "./setup-input.js";
import { groupStandings } from "./standings.js";

/** Roster fields needed by setup. Career averages are stored in hundredths of a point. */
interface SetupPlayerRow {
  id: number;
  name: string;
  allTimeAverage: number | null;
}

/** Prepare setup operations. Preview reads a snapshot and creation writes the complete draft atomically. */
export function tournamentSetupOperations(
  db: DatabaseSync, readDetail: ReturnType<typeof tournamentDetailReader>,
  { issueAdmin }: ReturnType<typeof tournamentTokens>,
  { requireTournament }: ReturnType<typeof tournamentWrites>,
) {
  const findPlayer = db.prepare("SELECT id, name, allTimeAverage FROM players WHERE id = ?");
  const addGuest = db.prepare("INSERT INTO players (name, email, is_guest) VALUES (?, ?, 1)");
  const addTournament = db.prepare(`
    INSERT INTO tournaments (name, format, boards, admin_pin_hash, keypad_pairing, settings) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const addEntrant = db.prepare("INSERT INTO tournament_players (tournament_id, player_id, seed) VALUES (?, ?, ?)");
  const addMatch = db.prepare(`
    INSERT INTO tournament_matches
      (tournament_id, stage, round, slot, p1_id, p2_id, p1_from, p2_from, p1_kind, p2_kind,
       p1_ref, p2_ref, status, settings, winner_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const guestsFor = db.prepare(`
    SELECT tp.player_id FROM tournament_players tp JOIN players p ON p.id = tp.player_id
    WHERE tp.tournament_id = ? AND p.is_guest = 1
  `);
  const removeOrphanGuest = db.prepare(`
    DELETE FROM players WHERE id = ? AND is_guest = 1
    AND NOT EXISTS (SELECT 1 FROM tournament_players WHERE player_id = players.id)
  `);
  const clearMatches = db.prepare("DELETE FROM tournament_matches WHERE tournament_id = ?");
  const clearEntrants = db.prepare("DELETE FROM tournament_players WHERE tournament_id = ?");
  const removeBoards = db.prepare("DELETE FROM tournament_board_clients WHERE tournament_id = ? AND board_no > ?");
  const updateDraft = db.prepare(`
    UPDATE tournaments SET name = ?, format = ?, boards = ?, keypad_pairing = ?, settings = ?, version = version + 1 WHERE id = ?
  `);
  const updatePin = db.prepare("UPDATE tournaments SET admin_pin_hash = ?, pin_failures = 0, pin_locked_until = NULL WHERE id = ?");

  /** Fetch an existing roster entrant or reject a stale player selection. */
  const existingPlayer = (id: number): SetupPlayerRow => {
    const row = findPlayer.get(id) as unknown as SetupPlayerRow | undefined;
    if (!row) throw new HttpError(404, "Unknown player");
    return row;
  };

  /** Write the draw in dependency order, replacing local match IDs with their assigned database IDs. */
  const storeMatches = (id: number, draw: SetupMatch[], settings: ReturnType<typeof decodeSettings>) => {
    const stored: number[] = [];
    for (const match of draw) {
      const { stage, round, slot, p1_id, p2_id, p1_from, p2_from, p1_kind, p2_kind, p1_ref, p2_ref, status, winner_id } = match;
      const result = addMatch.run(
        id, stage, round, slot, p1_id, p2_id, p1_from === null ? null : stored[p1_from - 1],
        p2_from === null ? null : stored[p2_from - 1], p1_kind, p2_kind, p1_ref, p2_ref, status,
        JSON.stringify(settingsForMatch(settings, match)), winner_id,
      );
      stored.push(Number(result.lastInsertRowid));
    }
  };

  /** Resolve existing entrants and create guest profiles, preserving the wizard's seed order. */
  const resolveEntrants = (setup: TournamentSetup) => setup.players.map(ref => "id" in ref ? existingPlayer(ref.id).id
    : Number(addGuest.run(ref.guest, ref.email).lastInsertRowid));

  /** Save both sides of the draft within the surrounding write transaction. */
  function storeDraw(id: number, setup: TournamentSetup, ids: number[], settingsJson: string): void {
    ids.forEach((player, i) => addEntrant.run(id, player, i + 1));
    storeMatches(id, buildSetupDraw(setup, ids), decodeSettings(settingsJson));
  }

  /** Return the wizard's draw and rule blocks. Temporary negative guest IDs never enter storage. */
  function preview(input: Record<string, unknown>) {
    const setup = cleanTournamentSetup(input);
    const players = readTransaction(db, () => {
      let temporaryId = 0;
      return setup.players.map((ref, i) => {
        const seed = i + 1;
        if ("guest" in ref) return { id: --temporaryId, name: ref.guest, seed, average: 0, guest: true };
        const row = existingPlayer(ref.id);
        return { id: row.id, name: row.name, seed, average: (row.allTimeAverage ?? 0) / 100 };
      });
    });
    const draw = buildSetupDraw(setup, players.map(player => player.id));
    const rounds = tournamentRounds(setup.format, draw);
    const settings = decodeSettings(JSON.stringify(setup.settings));
    const matches = draw.map(match => ({
      ...match, settings: settingsForMatch(settings, match), round_name: matchRoundName(rounds, match),
    }));
    const data = { players, matches, rounds, setting_rounds: tournamentSettingRounds(setup.format, rounds), settings };
    if (setup.format !== "groups_ko") return data;

    // At preview time there are no tournament-game averages or points to rank.
    const seeds = new Map(players.map(player => [player.id, player.seed]));
    return { ...data, groups: groupStandings(draw, 2, new Map(), seeds) };
  }

  /** Validate and hash the PIN before locking SQLite, then save entrants, matches and the initial detail. */
  async function create(input: Record<string, unknown>) {
    const pin = tournamentPin(input.pin);
    const setup = cleanTournamentSetup(input);
    const pinHash = await hashTournamentPin(pin);
    const settingsJson = JSON.stringify(setup.settings);
    return writeTransaction(db, () => {
      const ids = resolveEntrants(setup);
      const id = Number(addTournament.run(setup.name, setup.format, setup.boards, pinHash, setup.keypad_pairing, settingsJson).lastInsertRowid);
      storeDraw(id, setup, ids, settingsJson);

      // Build the response under the same lock so a read or signing failure also rolls back the draft.
      return { ...readDetail(id), token: issueAdmin(id) };
    });
  }

  /** Replace the draw of a draft, keeping a blank replacement PIN and guests still in use. */
  async function update(id: number, input: Record<string, unknown>) {
    const pin = tournamentPin(input.new_pin, true);
    const setup = cleanTournamentSetup(input);
    const pinHash = pin ? await hashTournamentPin(pin) : null;
    const settingsJson = JSON.stringify(setup.settings);
    return writeTransaction(db, () => {
      if (requireTournament(id).status !== "setup") {
        throw new HttpError(409, "Only a tournament that is not started yet can be changed");
      }
      const removed = guestsFor.all(id);
      clearMatches.run(id);
      clearEntrants.run(id);
      storeDraw(id, setup, resolveEntrants(setup), settingsJson);
      updateDraft.run(setup.name, setup.format, setup.boards, setup.keypad_pairing, settingsJson, id);
      if (pinHash !== null) updatePin.run(pinHash, id);
      removeBoards.run(id, setup.boards);
      for (const { player_id } of removed) removeOrphanGuest.run(player_id);
      return { ...readDetail(id), token: issueAdmin(id) };
    });
  }

  return { preview, create, update };
}
