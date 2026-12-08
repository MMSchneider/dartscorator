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

/** Calculate persisted final ranks after every playable match in a tournament closes. */

import { losingPlayer, type BracketMatch, type RankingOptions } from "./bracket-progress.js";
import { groupStandings, roundRobinStandings, swissStandings } from "./standings.js";

/** Place the grand finalists and rank the eliminated players by their last losers-bracket round. */
function doubleRanks(matches: BracketMatch[]): Map<number, number> {
  const finals = matches.filter(match => match.stage === "F" && match.status === "finished");
  const final = finals.find(match => match.round === 2) ?? finals.find(match => match.round === 1);
  const ranks = new Map<number, number>();
  if (!final || final.winner_id === null) return ranks;
  const runnerUp = losingPlayer(final);
  if (runnerUp === null) return ranks;
  ranks.set(final.winner_id, 1);
  ranks.set(runnerUp, 2);

  const rounds = Map.groupBy(matches.filter(match => match.stage === "L" && match.status === "finished"), match => match.round);
  let place = 3;
  for (const round of [...rounds.keys()].sort((a, b) => b - a)) {
    const eliminated = rounds.get(round)!.map(losingPlayer).filter(id => id !== null);
    for (const id of eliminated) ranks.set(id, place);
    place += eliminated.length;
  }
  return ranks;
}

/** Place finished knockout losers by round and use the explicit third-place result when present. */
function knockoutRanks(matches: BracketMatch[]): Map<number, number> {
  let finalRound = 0;
  for (const match of matches) if (match.stage === "W") finalRound = Math.max(finalRound, match.round);
  const ranks = new Map<number, number>();
  for (const match of matches) {
    if (match.status !== "finished" || match.winner_id === null) continue;
    const loser = losingPlayer(match);
    if (loser === null) continue;
    if (match.stage === "W" && match.round === finalRound) {
      ranks.set(match.winner_id, 1);
      ranks.set(loser, 2);
    } else if (match.stage === "W") {
      ranks.set(loser, 2 ** (finalRound - match.round) + 1);
    } else if (match.stage === "3") {
      ranks.set(match.winner_id, 3);
      ranks.set(loser, 4);
    }
  }
  return ranks;
}

/** Return the final rank of each placed player, preserving joint places for bracket exits. */
export function finalRanks(format: string, matches: BracketMatch[], options: RankingOptions): Map<number, number> {
  const { pointsWin, averages, seeds } = options;
  const players = [...seeds.keys()];
  if (format === "round_robin" || format === "swiss") {
    const standings = format === "swiss" ? swissStandings(players, matches, pointsWin, averages, seeds)
      : roundRobinStandings(players, matches, pointsWin, averages);
    return new Map(standings.map(row => [row.player_id, row.rank]));
  }
  if (format === "double_elim") return doubleRanks(matches);
  const ranks = knockoutRanks(matches);
  if (format === "groups_ko") {
    const eliminated = groupStandings(matches, pointsWin, averages, seeds).flatMap(group => group.standings)
      .filter(row => !ranks.has(row.player_id));
    eliminated.sort((a, b) => a.rank - b.rank || b.points - a.points || b.leg_diff - a.leg_diff
      || b.legs_for - a.legs_for || b.average - a.average
      || (seeds.get(a.player_id) ?? a.seed) - (seeds.get(b.player_id) ?? b.seed));
    for (const row of eliminated) ranks.set(row.player_id, ranks.size + 1);
  }
  return ranks;
}
