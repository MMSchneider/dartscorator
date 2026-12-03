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

/** Build the single-game display's Head to Head and Club Records slides from SQLite. */

import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { legacyIntCast, legacyRound } from "../services/legacy-scalars.js";
import { addPlayerResult, leaderboard, minDartsForBestAverage, ratio, scoredGamesReader,
  type PlayerAggregate, type ScoredGame } from "./game-statistics.js";
import { headToHead } from "./head-to-head.js";

/** Display record with a single player's name or the participants in a timed game. */
interface ClubRecord {
  value: number;
  name: string | null;
  names: string[] | null;
  /** Game end in Unix seconds, or null for a career total. */
  ts: number | null;
}

/** Apply legacy eligibility thresholds and retain the first result on a tie. */
function clubRecords(games: ScoredGame[], leader: ReturnType<typeof leaderboard>[number] | undefined) {
  const records: Record<string, ClubRecord> = {};
  const consider = (key: string, value: number, ts: number, name: string | null, names: string[] | null = null) => {
    const previous = records[key];
    if (!previous || (key === "shortest_game" ? value < previous.value : value > previous.value)) {
      records[key] = { value, name, names, ts };
    }
  };
  for (const { players, end_ts, duration } of games) {
    for (const { name, average, highest, darts, n180, co_hits, co_opps } of players) {
      if (darts >= minDartsForBestAverage) consider("best_average", average, end_ts, name);
      if (highest > 0) consider("highest_round", highest, end_ts, name);
      if (n180 > 0) consider("most_180s", n180, end_ts, name);
      if (co_opps >= 3) consider("best_checkout", ratio(co_hits, co_opps) * 100, end_ts, name);
    }
    if (duration > 0) {
      const names = players.map(player => player.name);
      consider("longest_game", duration, end_ts, null, names);
      consider("shortest_game", duration, end_ts, null, names);
    }
  }
  if (leader && leader.wins > 0) records.most_wins = { value: leader.wins, name: leader.name, names: null, ts: null };
  return records;
}

/** Read the display roster and club records together, using IDs, names or the saved roster in that order. */
export function displayRecordsReader(db: DatabaseSync) {
  const loadGames = scoredGamesReader(db);
  const loadPlayers = db.prepare("SELECT id, name FROM players ORDER BY id");
  const loadRoster = db.prepare("SELECT player_id FROM selected_players ORDER BY position, id");
  return (playersQuery = "", namesQuery = "") => {
    const { names, games, selection } = readTransaction(db, () => {
      const names = new Map(loadPlayers.all().map(row => [Number(row.id), String(row.name)]));
      const ids = [...new Set(playersQuery.split(",").map(legacyIntCast).filter(Boolean))];
      if (!ids.length && namesQuery) {
        const byName = new Map([...names].map(([id, name]) => [name.toLowerCase(), id]));
        for (const name of namesQuery.split(",").map(name => name.trim().toLowerCase())) {
          const id = byName.get(name);
          if (id !== undefined) ids.push(id);
        }
      }
      const selection = ids.length ? ids : loadRoster.all().map(row => Number(row.player_id));
      return { names, games: loadGames().filter(game => game.is_x01), selection: selection.slice(0, 8) };
    });

    const aggregates = new Map<number, PlayerAggregate>();
    for (const { players } of games) for (const player of players) addPlayerResult(aggregates, player);
    const board = leaderboard(aggregates.values());
    const ranked = new Map(board.map((player, index) => [player.id, { ...player, rank: index + 1 }]));
    const players = selection.filter(id => names.has(id)).map(id => {
      const player = ranked.get(id);
      return {
        id, name: names.get(id), rank: player?.rank ?? null, players_total: aggregates.size,
        games: player?.games ?? 0, wins: player?.wins ?? 0, win_rate: legacyRound(player?.win_rate ?? 0, 10),
        average: legacyRound(player?.average ?? 0, 10), best_avg: legacyRound(player?.best_avg ?? 0, 10),
        highest: player?.highest ?? 0, n180: player?.n180 ?? 0, co_rate: legacyRound(player?.co_rate ?? 0, 10),
        form: player?.form ?? [], streak: player?.streak ?? null,
      };
    });
    const shown = new Set(players.map(player => player.id));
    return {
      players, pairs: [...headToHead(games, (a, b) => shown.has(a) && shown.has(b)).values()],
      records: clubRecords(games, board[0]), club: { games: games.length, players: aggregates.size },
      server_time: Math.floor(Date.now() / 1000),
    };
  };
}
