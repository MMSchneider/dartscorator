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

/** Resolve bracket feeds, automatic byes, group qualifiers and Swiss pairings after a result. */

import type { DrawMatch } from "./draw.js";
import { groupStandings, swissStandings } from "./standings.js";

/** Match fields needed to advance the draw without affecting stored scorer or board metadata. */
export interface BracketMatch extends DrawMatch {
  id: number;
  slot: number;
  p1_from: number | null;
  p1_kind: string | null;
  p2_kind: string | null;
  p1_ref: string | null;
}

/** Ranking inputs for a settlement. Averages are per tournament in points per three darts. */
export interface RankingOptions {
  pointsWin: number;
  averages: ReadonlyMap<number, number>;
  seeds: ReadonlyMap<number, number>;
}

/** A closed match no longer requires a result. An empty bye has neither a winner nor a loser. */
export function matchClosed({ status }: DrawMatch): boolean {
  return status === "finished" || status === "bye";
}

/** Return the losing player, if any, once the winning player is known. */
export function losingPlayer(match: DrawMatch): number | null {
  if (match.winner_id === null) return null;
  return match.winner_id === match.p1_id ? match.p2_id : match.p1_id;
}

/** Resolve a slot to a player, null for a vacancy, or undefined for a feed still waiting on play. */
function resolveSlot(
  source: BracketMatch | undefined, id: number | null, kind: string | null, ref: string | null,
): number | null | undefined {
  if (!source) return id ?? (ref === null ? null : undefined);
  if (!matchClosed(source)) return undefined;
  if (kind === "W") return source.winner_id;
  if (kind === "A") return source.p1_id;
  if (kind === "B") return source.p2_id;
  return losingPlayer(source);
}

/** Resolve feeds in dependency order, preserving sides already recorded on played and running matches. */
export function normalizeBracket<T extends BracketMatch>(matches: T[]): T[] {
  const byId = new Map(matches.map(match => [match.id, match]));
  const visited = new Set<number>();
  const visiting = new Set<number>();

  /** Visit each source before the dependent match, even for an imported draw whose IDs are out of order. */
  function resolve(match: T): void {
    if (visited.has(match.id)) return;
    if (visiting.has(match.id)) throw new Error("Circular tournament match dependency");
    visiting.add(match.id);
    const source1 = match.p1_from === null ? undefined : byId.get(match.p1_from);
    const source2 = match.p2_from === null ? undefined : byId.get(match.p2_from);
    if (source1) resolve(source1);
    if (source2) resolve(source2);

    const left = resolveSlot(source1, match.p1_id, match.p1_kind, match.p1_ref);
    const right = resolveSlot(source2, match.p2_id, match.p2_kind, match.p2_ref);
    if (match.status === "running" || match.status === "finished") {
      match.p1_id ??= left ?? null;
      match.p2_id ??= right ?? null;
    } else {
      match.p1_id = left ?? null;
      match.p2_id = right ?? null;
      match.winner_id = null;
      if (left === undefined || right === undefined) {
        match.status = "pending";
      } else if (left === null || right === null) {
        match.status = "bye";
        match.winner_id = left ?? right;
      } else if (match.stage === "F" && match.round === 2 && source1?.status === "finished"
                 && source1.winner_id === source1.p1_id) {
        // The winners-bracket player winning the first final makes the reset unnecessary.
        match.status = "bye";
        match.winner_id = source1.winner_id;
      } else {
        match.status = "ready";
      }
    }
    visited.add(match.id);
    visiting.delete(match.id);
  }
  matches.forEach(resolve);
  return matches;
}

/** Fill playoff references for completed groups, keeping sides already assigned. */
function resolveGroups(matches: BracketMatch[], options: RankingOptions): void {
  const groups = groupStandings(matches, options.pointsWin, options.averages, options.seeds);
  const qualifiers = new Map<string, number>();
  for (const group of groups) {
    if (matches.some(match => match.stage === group.stage && match.status !== "finished")) continue;
    for (const row of group.standings) qualifiers.set(`${group.stage}:${row.rank}`, row.player_id);
  }
  for (const match of matches) {
    if (match.p1_ref) match.p1_id ??= qualifiers.get(match.p1_ref) ?? null;
    if (match.p2_ref) match.p2_id ??= qualifiers.get(match.p2_ref) ?? null;
  }
}

/** Search in standings order, preferring a complete pairing without rematches. */
function swissPairs(ranked: number[], met: ReadonlyMap<number, Set<number>>, hadBye: ReadonlySet<number>) {
  const candidates = ranked.length % 2 === 0 ? [null] : ranked.slice().reverse()
    .sort((a, b) => Number(hadBye.has(a)) - Number(hadBye.has(b)));
  for (const strict of [true, false]) {
    for (const bye of candidates) {
      let steps = 0;
      /** Bound the backtracking work per bye candidate, as the legacy engine does. */
      function solve(list: number[]): [number, number][] | undefined {
        if (!list.length) return [];
        if (++steps > 40_000) return;
        const [first, ...others] = list;
        for (const [i, second] of others.entries()) {
          if (strict && met.get(first)?.has(second)) continue;
          const rest = others.slice();
          rest.splice(i, 1);
          const tail = solve(rest);
          if (tail) return [[first, second], ...tail];
        }
      }
      const pairs = solve(ranked.filter(id => id !== bye));
      if (pairs) return { pairs, bye };
    }
  }
  throw new Error("The Swiss pairing failed");
}

/** Pair the next Swiss round only once its predecessor is complete. */
function pairSwiss(matches: BracketMatch[], options: RankingOptions): void {
  const rounds = Map.groupBy(matches.filter(match => match.stage === "S"), match => match.round);
  const ids = (rounds.get(1) ?? []).flatMap(match => [match.p1_id, match.p2_id]).filter(id => id !== null);
  const earlier: BracketMatch[] = [];
  const met = new Map<number, Set<number>>(ids.map(id => [id, new Set()]));
  const hadBye = new Set<number>();
  for (const round of [...rounds.keys()].sort((a, b) => a - b)) {
    const list = rounds.get(round)!;
    const waiting = list.filter(match => match.p1_ref === "S" && match.p1_id === null).sort((a, b) => a.slot - b.slot);
    if (round > 1 && waiting.length) {
      if (!rounds.get(round - 1)?.every(matchClosed)) break;
      const order = swissStandings(ids, earlier, options.pointsWin, options.averages, options.seeds).map(row => row.player_id);
      const { pairs, bye } = swissPairs(order, met, hadBye);
      const normal = waiting.filter(match => match.p2_ref === "S");
      pairs.forEach(([left, right], i) => { normal[i].p1_id = left; normal[i].p2_id = right; });
      const byeMatch = waiting.find(match => match.p2_ref === null);
      if (byeMatch) byeMatch.p1_id = bye;
    }
    for (const match of list) {
      earlier.push(match);
      const { p1_id: left, p2_id: right } = match;
      if (match.status === "bye" && match.winner_id !== null) hadBye.add(match.winner_id);
      else if (left !== null && right !== null) {
        met.get(left)?.add(right);
        met.get(right)?.add(left);
      }
    }
  }
}

/** Settle newly available feeds and pairings after a match changes status. */
export function settleBracket(matches: BracketMatch[], format: string, options: RankingOptions): void {
  if (format === "groups_ko") resolveGroups(matches, options);
  if (format === "swiss") pairSwiss(matches, options);
  normalizeBracket(matches);
}
