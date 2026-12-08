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

/** Calculate the public standings from stored results for round robin, groups, and Swiss tournaments. */

import { compareGroupStages, groupName, type DrawMatch } from "./draw.js";

/** A ranked member of a league or group. Average is points per three darts across the tournament. */
interface Standing {
  player_id: number;
  seed: number;
  played: number;
  wins: number;
  losses: number;
  points: number;
  legs_for: number;
  legs_against: number;
  leg_diff: number;
  average: number;
  rank: number;
}

/** Swiss standings also report awarded byes and Buchholz, the sum of opponents' current points. */
interface SwissStanding extends Standing {
  byes: number;
  buchholz: number;
}

/** Initialize a row using one-based seed order and a zero average for players without a recorded game. */
function standing(id: number, seed: number, averages: ReadonlyMap<number, number>): Standing {
  return {
    player_id: id, seed, played: 0, wins: 0, losses: 0, points: 0,
    legs_for: 0, legs_against: 0, leg_diff: 0, average: averages.get(id) ?? 0, rank: 0,
  };
}

/** Record each side's appearance, treating omitted manual leg scores as zero. */
function recordLegs(rows: ReadonlyMap<number, Standing>, { p1_id, p2_id, p1_legs, p2_legs }: DrawMatch): void {
  for (const [id, legs, otherLegs] of [[p1_id, p1_legs, p2_legs], [p2_id, p2_legs, p1_legs]]) {
    const row = id === null ? undefined : rows.get(id);
    if (!row) continue;
    row.played++;
    row.legs_for += legs ?? 0;
    row.legs_against += otherLegs ?? 0;
    row.leg_diff = row.legs_for - row.legs_against;
  }
}

/** Compare round robin rows before looking up results between tied players. */
function compareLeagueTotals(a: Standing, b: Standing): number {
  return b.points - a.points || b.leg_diff - a.leg_diff || b.legs_for - a.legs_for;
}

/** Rank league or group players by totals, wins against tied players, average, then seed. */
export function roundRobinStandings(
  players: readonly number[], matches: readonly DrawMatch[], pointsWin: number,
  averages: ReadonlyMap<number, number>, stage = "RR",
): Standing[] {
  const rows = new Map(players.map((id, i) => [id, standing(id, i + 1, averages)]));
  const finished = matches.filter((match): match is DrawMatch & { winner_id: number } =>
    match.stage === stage && match.status === "finished" && match.winner_id !== null);
  for (const match of finished) {
    recordLegs(rows, match);
    const winner = rows.get(match.winner_id);
    const loserId = match.p1_id === match.winner_id ? match.p2_id : match.p1_id;
    const loser = loserId === null ? undefined : rows.get(loserId);
    // Historical matches can keep a winner ID after the roster row is deleted.
    if (winner) {
      winner.wins++;
      winner.points += pointsWin;
    }
    if (loser) loser.losses++;
  }

  const ordered = [...rows.values()].sort(compareLeagueTotals);
  const ranked: Standing[] = [];
  for (let start = 0; start < ordered.length;) {
    let end = start + 1;
    while (end < ordered.length && compareLeagueTotals(ordered[start], ordered[end]) === 0) end++;
    const tied = ordered.slice(start, end);
    if (tied.length > 1) {
      // Only matches between members of this tied group count toward its head-to-head result.
      const wins = new Map(tied.map(row => [row.player_id, 0]));
      for (const { p1_id, p2_id, winner_id } of finished) {
        const count = wins.get(winner_id);
        if (p1_id !== null && p2_id !== null && wins.has(p1_id) && wins.has(p2_id) && count !== undefined) {
          wins.set(winner_id, count + 1);
        }
      }
      tied.sort((a, b) => wins.get(b.player_id)! - wins.get(a.player_id)! || b.average - a.average || a.seed - b.seed);
    }
    ranked.push(...tied);
    start = end;
  }
  return ranked.map((row, i) => ({ ...row, rank: i + 1 }));
}

/** Build tables from each group's scheduled matches, including groups with no finished results yet. */
export function groupStandings(
  matches: readonly DrawMatch[], pointsWin: number, averages: ReadonlyMap<number, number>, seeds: ReadonlyMap<number, number>,
) {
  const groups = new Map<string, DrawMatch[]>();
  for (const match of matches) {
    if (!/^G\d+$/.test(match.stage)) continue;
    if (!groups.has(match.stage)) groups.set(match.stage, []);
    groups.get(match.stage)!.push(match);
  }
  return [...groups.keys()].sort(compareGroupStages).map(stage => {
    const scheduled = groups.get(stage)!;
    const players = new Set<number>();
    for (const { p1_id, p2_id } of scheduled) {
      if (p1_id !== null) players.add(p1_id);
      if (p2_id !== null) players.add(p2_id);
    }
    const player_ids = [...players].sort((a, b) => (seeds.get(a) ?? a) - (seeds.get(b) ?? b));
    return { stage, name: groupName(stage), player_ids, standings: roundRobinStandings(player_ids, scheduled, pointsWin, averages, stage) };
  });
}

/** Rank Swiss players by points, Buchholz, leg difference, legs won, average, then seed. */
export function swissStandings(
  players: readonly number[], matches: readonly DrawMatch[], pointsWin: number,
  averages: ReadonlyMap<number, number>, seeds: ReadonlyMap<number, number>,
): SwissStanding[] {
  const rows = new Map<number, SwissStanding>(players.map((id, i) => [
    id, { ...standing(id, seeds.get(id) ?? i + 1, averages), byes: 0, buchholz: 0 },
  ]));
  const opponents = new Map(players.map(id => [id, [] as number[]]));
  for (const match of matches) {
    const { p1_id, p2_id, winner_id, status, stage } = match;
    if (stage !== "S" || winner_id === null) continue;
    const winner = rows.get(winner_id);
    if (!winner) continue;
    if (status === "bye") {
      // Awarded byes earn a win without adding legs or an opponent to Buchholz.
      winner.played++;
      winner.byes++;
    } else {
      if (status !== "finished" || p1_id === null || p2_id === null) continue;
      recordLegs(rows, match);
      opponents.get(p1_id)?.push(p2_id);
      opponents.get(p2_id)?.push(p1_id);
      const loser = rows.get(winner_id === p1_id ? p2_id : p1_id);
      if (loser) loser.losses++;
    }
    winner.wins++;
    winner.points += pointsWin;
  }

  // Use each opponent's final point total in this snapshot. Repeat opponents count for each meeting.
  for (const [id, row] of rows) {
    for (const other of opponents.get(id)!) row.buchholz += rows.get(other)?.points ?? 0;
  }
  return [...rows.values()].sort((a, b) => b.points - a.points || b.buchholz - a.buchholz || b.leg_diff - a.leg_diff
    || b.legs_for - a.legs_for || b.average - a.average || a.seed - b.seed)
    .map((row, i) => ({ ...row, rank: i + 1 }));
}
