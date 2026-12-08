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

/** Describe the public tournament draw and derive its round labels and played-match counts. */

/** Match fields needed to describe a draw and calculate standings. IDs and scores are null until assigned. */
export interface DrawMatch {
  stage: string;
  round: number;
  status: string;
  p1_id: number | null;
  p2_id: number | null;
  p2_ref: string | null;
  p2_from: number | null;
  winner_id: number | null;
  p1_legs: number | null;
  p2_legs: number | null;
}

/** A named, one-based round within a bracket or league stage. */
export interface DrawRound {
  round: number;
  name: string;
  stage: string;
}

/** Compare group stages by their numeric suffix so G2 sorts before G10. */
export function compareGroupStages(a: string, b: string): number {
  return Number(a.slice(1)) - Number(b.slice(1));
}

/** Convert a numbered group stage such as G2 to its existing display label. */
export function groupName(stage: string): string {
  return "Group " + String.fromCharCode(64 + Number(stage.slice(1)));
}

/** Describe a knockout round by its distance from the final. */
function knockoutRoundName(round: number, lastRound: number): string {
  const fromEnd = lastRound - round;
  return ["Final", "Semi finals", "Quarter finals"][fromEnd] ?? `Round of ${2 ** (fromEnd + 1)}`;
}

/** Label league rounds, groups and brackets in the order the tournament clients display them. */
export function tournamentRounds(format: string, matches: readonly DrawMatch[]): DrawRound[] {
  if (format === "round_robin" || format === "swiss") {
    const stage = format === "swiss" ? "S" : "RR";
    return [...new Set(matches.map(match => match.round))].sort((a, b) => a - b)
      .map(round => ({ round, name: `Round ${round}`, stage }));
  }

  const groups = new Map<string, Set<number>>();
  const finals: DrawRound[] = [];
  let winnersRounds = 0;
  let losersRounds = 0;
  for (const { stage, round } of matches) {
    if (stage === "W") winnersRounds = Math.max(winnersRounds, round);
    if (stage === "L") losersRounds = Math.max(losersRounds, round);
    if (stage === "F") finals.push({ round, name: round === 1 ? "Grand final" : "Grand final (reset)", stage });
    if (format === "groups_ko" && /^G\d+$/.test(stage)) {
      if (!groups.has(stage)) groups.set(stage, new Set());
      groups.get(stage)!.add(round);
    }
  }

  const rounds: DrawRound[] = [];
  for (const stage of [...groups.keys()].sort(compareGroupStages)) {
    for (const round of [...groups.get(stage)!].sort((a, b) => a - b)) {
      rounds.push({ round, name: `${groupName(stage)} · Round ${round}`, stage });
    }
  }
  for (let round = 1; round <= winnersRounds; round++) {
    let name = knockoutRoundName(round, winnersRounds);
    if (format === "double_elim") name = round === winnersRounds ? "Winners final" : `Winners · ${name}`;
    rounds.push({ round, name, stage: "W" });
  }
  for (let round = 1; round <= losersRounds; round++) {
    rounds.push({ round, name: round === losersRounds ? "Losers final" : `Losers round ${round}`, stage: "L" });
  }
  return rounds.concat(finals);
}

/** Label individual matches, including the third-place match that shares the final round in the draw. */
export function matchRoundName(rounds: readonly DrawRound[], { stage, round }: DrawMatch): string {
  if (stage === "3") return "Third place";
  return rounds.find(candidate => candidate.stage === stage && candidate.round === round)?.name ?? `Round ${round}`;
}

/** Count playable matches and their results. A reserved Swiss bye slot stays excluded before the draw assigns it. */
export function tournamentProgress(matches: readonly DrawMatch[]): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const match of matches) {
    if (match.status === "bye" || (match.stage === "S" && match.p2_id === null && match.p2_ref === null && match.p2_from === null)) {
      continue;
    }
    total++;
    if (match.status === "finished") done++;
  }
  return { done, total };
}
