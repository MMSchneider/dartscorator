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

import type { ScoredGame } from "./game-statistics.js";

export interface GamePair {
  a: number;
  b: number;
  games: number;
  a_wins: number;
  b_wins: number;
}

// Store each pair once, in chronological order of its first match.
export function headToHead(games: ScoredGame[], include: (a: number, b: number) => boolean) {
  const pairs = new Map<string, GamePair>();
  for (const { players, winner_id } of games) {
    const ids = players.map(player => player.id).sort((a, b) => a - b);
    for (const [index, a] of ids.entries()) {
      for (const b of ids.slice(index + 1)) {
        if (!include(a, b)) continue;
        const key = `${a}|${b}`;
        let pair = pairs.get(key);
        if (!pair) {
          pair = { a, b, games: 0, a_wins: 0, b_wins: 0 };
          pairs.set(key, pair);
        }
        pair.games++;
        pair.a_wins += Number(winner_id === a);
        pair.b_wins += Number(winner_id === b);
      }
    }
  }
  return pairs;
}

export function pairFor(pairs: ReadonlyMap<string, GamePair>, a: number, b: number): GamePair {
  const pair = pairs.get(a < b ? `${a}|${b}` : `${b}|${a}`);
  if (!pair) return { a, b, games: 0, a_wins: 0, b_wins: 0 };
  if (a < b) return pair;
  return { a, b, games: pair.games, a_wins: pair.b_wins, b_wins: pair.a_wins };
}
