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

/** Aggregate recorded darts for player profiles and email reports within the caller's read transaction. */
import type { DatabaseSync } from "node:sqlite";

/** One scoring segment. Segment zero represents a miss. */
export interface ThrowBin { segment: number; multiplier: number; hits: number; points?: [number, number][] }

/** Allow measured misses up to two double radii from bull. Never coerce missing values to zero. */
export function validPoint(x: number, y: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Math.hypot(x, y) <= 340;
}

/** Keep legacy bins unchanged when a group has no measured darts. */
function unpack({ segment, multiplier, hits, coords }: ThrowBin & { coords: string }): ThrowBin {
  const bin: ThrowBin = { segment, multiplier, hits };
  if (coords !== "[]") bin.points = JSON.parse(coords);
  return bin;
}

/** Prepare indexed queries for one match or the X01 games in a statistics period. */
export function throwHeatmapReader(db: DatabaseSync) {
  const match = db.prepare(`
    SELECT segment, multiplier, COUNT(*) AS hits,
      json_group_array(json_array(hit_x, hit_y)) FILTER (WHERE hit_x IS NOT NULL) AS coords FROM game_throws
    WHERE game_id = ? AND player_id = ? GROUP BY segment, multiplier
  `);
  // Mirror the X01 scope and end-date filter used by the rest of the profile.
  const heat = db.prepare(`
    SELECT d.segment, d.multiplier, COUNT(*) AS lifetime,
      COUNT(*) FILTER (WHERE COALESCE(unixepoch(g.game_end_datetime), 0) >= ?) AS hits,
      json_group_array(json_array(d.hit_x,d.hit_y)) FILTER (WHERE d.hit_x IS NOT NULL
        AND COALESCE(unixepoch(g.game_end_datetime), 0) >= ?) AS coords
    FROM game_throws d JOIN game_history g ON g.game_id = d.game_id
    WHERE d.player_id = ?
      AND g.game_type NOT IN ('connect4', 'cricket', 'around', 'royale', 'arcade')
    GROUP BY d.segment, d.multiplier
  `);
  return {
    game: (gameId: string, playerId: number) => (match.all(gameId, playerId) as unknown as (ThrowBin & { coords: string })[]).map(unpack),
    /** Count the period and lifetime in one scan, including players idle during the period. */
    statistics(players: { id: number; name: string }[], since: number | null) {
      const heatmaps = new Map<number, ThrowBin[]>();
      const fieldHits = [];
      for (const { id, name } of players) {
        const rows = heat.all(since ?? Number.MIN_SAFE_INTEGER, since ?? Number.MIN_SAFE_INTEGER, id) as unknown as (ThrowBin & { lifetime: number; coords: string })[];
        heatmaps.set(id, rows.filter(row => row.hits).map(unpack));
        if (rows.length) fieldHits.push({ id, name, bins: rows.map(({ segment, multiplier, lifetime }) =>
          ({ segment, multiplier, hits: lifetime })) });
      }
      return { heatmaps, fieldHits };
    },
  };
}
