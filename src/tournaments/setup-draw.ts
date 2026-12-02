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

/** Build the initial draw in seed order for the tournament setup wizard. */

import { normalizeBracket, type BracketMatch } from "./bracket-progress.js";
import type { TournamentSetup } from "./setup-input.js";

/** Match feed kinds: winner, loser, or the same side of the grand final for a reset. */
type FeedKind = "W" | "L" | "A" | "B";

/** An initial match with one-based draw-local IDs. Every dependency refers to an earlier match. */
export interface SetupMatch extends BracketMatch {
  p1_kind: FeedKind | null;
  p2_kind: FeedKind | null;
  p1_sets: null;
  p2_sets: null;
}

/** Append a match with empty slots and scores. The insertion order defines its local ID. */
function addMatch(matches: SetupMatch[], stage: string, round: number, slot: number): SetupMatch {
  const match: SetupMatch = {
    id: matches.length + 1, stage, round, slot,
    p1_id: null, p2_id: null, p1_from: null, p2_from: null, p1_kind: null, p2_kind: null, p1_ref: null, p2_ref: null,
    status: "pending", winner_id: null, p1_legs: null, p2_legs: null, p1_sets: null, p2_sets: null,
  };
  matches.push(match);
  return match;
}

/** Populate both sides from earlier matches, for example the two semifinal losers. */
function feed(match: SetupMatch, left: SetupMatch, right: SetupMatch, first: FeedKind, second = first): SetupMatch {
  match.p1_from = left.id;
  match.p2_from = right.id;
  match.p1_kind = first;
  match.p2_kind = second;
  return match;
}

/** Mirror seed positions as the bracket doubles, yielding e.g. 1 vs 8 and 4 vs 5 in an eight-slot draw. */
function seedOrder(entrants: number): number[] {
  let order = [1];
  while (order.length < entrants) {
    const size = order.length * 2;
    order = order.flatMap(seed => [seed, size + 1 - seed]);
  }
  return order;
}

/** Add winners rounds seeded by player IDs or group-place references, returning matches grouped by round. */
function addKnockout(matches: SetupMatch[], seeds: readonly (number | string)[], thirdPlace: boolean): SetupMatch[][] {
  const order = seedOrder(seeds.length);
  const rounds: SetupMatch[][] = [];
  for (let count = order.length / 2; count >= 1; count /= 2) {
    const previous = rounds.at(-1);
    const round = rounds.length + 1;
    rounds.push(Array.from({ length: count }, (_, i) => {
      const match = addMatch(matches, "W", round, i + 1);
      if (previous) return feed(match, previous[i * 2], previous[i * 2 + 1], "W");

      const left = seeds[order[i * 2] - 1];
      const right = seeds[order[i * 2 + 1] - 1];
      match.p1_id = typeof left === "number" ? left : null;
      match.p2_id = typeof right === "number" ? right : null;
      match.p1_ref = typeof left === "string" ? left : null;
      match.p2_ref = typeof right === "string" ? right : null;
      return match;
    }));
  }
  if (thirdPlace && seeds.length >= 4) {
    const [left, right] = rounds[rounds.length - 2];
    feed(addMatch(matches, "3", rounds.length, 1), left, right, "L");
  }
  return rounds;
}

/** Schedule each pair once using a circle with a fixed first entrant. A second pass reverses the sides. */
function addRoundRobin(matches: SetupMatch[], ids: number[], doubleRound: boolean, stage = "RR"): void {
  const ring: (number | null)[] = ids.slice();
  if (ring.length % 2 !== 0) ring.push(null);
  const rounds = ring.length - 1;
  for (let pass = 0; pass < (doubleRound ? 2 : 1); pass++) {
    const rotation = ring.slice();
    for (let round = 0; round < rounds; round++) {
      let slot = 0;
      for (let i = 0; i < ring.length / 2; i++) {
        let left = rotation[i];
        let right = rotation[ring.length - 1 - i];
        if (left === null || right === null) continue;
        if ((i === 0 && round % 2 === 1) !== (pass === 1)) [left, right] = [right, left];
        const match = addMatch(matches, stage, pass * rounds + round + 1, ++slot);
        match.p1_id = left;
        match.p2_id = right;
      }
      rotation.splice(1, 0, rotation.pop()!);
    }
  }
}

/** Pair the first Swiss round by seed and reserve later rounds for results-based pairing. */
function addSwiss(matches: SetupMatch[], ids: number[], rounds: number): void {
  const pairs = Math.floor(ids.length / 2);
  for (let round = 1; round <= rounds; round++) {
    for (let i = 0; i < ids.length - pairs; i++) {
      const match = addMatch(matches, "S", round, i + 1);
      // An odd roster reserves a last slot with no second side, even in later rounds.
      if (round === 1) {
        match.p1_id = i < pairs ? ids[i] : ids[ids.length - 1];
        if (i < pairs) match.p2_id = ids[i + pairs];
      } else {
        match.p1_ref = "S";
        if (i < pairs) match.p2_ref = "S";
      }
    }
  }
}

/** Attach the losers bracket and final to the winners bracket, with an optional grand-final reset. */
function addDoubleElimination(matches: SetupMatch[], ids: number[], reset: boolean): void {
  const winners = addKnockout(matches, ids, false);
  let loserRound = 0;
  // Odd losers rounds pair their own bracket except for the first, which uses W1's losers.
  const pair = (source: SetupMatch[], kind: FeedKind) => {
    const round = ++loserRound;
    return Array.from({ length: source.length / 2 }, (_, i) =>
      feed(addMatch(matches, "L", round, i + 1), source[i * 2], source[i * 2 + 1], kind));
  };
  let losers = pair(winners[0], "L");
  for (const [index, round] of winners.entries()) {
    if (index === 0) continue;
    const next = ++loserRound;
    // Drop winners-bracket losers in reverse order to reduce immediate rematches.
    losers = losers.map((match, i) => feed(addMatch(matches, "L", next, i + 1), match, round[round.length - 1 - i], "W", "L"));
    if (index < winners.length - 1) losers = pair(losers, "W");
  }
  const final = feed(addMatch(matches, "F", 1, 1), winners.at(-1)![0], losers[0], "W");
  if (reset) feed(addMatch(matches, "F", 2, 1), final, final, "A", "B");
}

/** Count first-round playoff pairs from the same group, excluding unfilled seed positions. */
function groupClashes(seeds: string[]): number {
  const order = seedOrder(seeds.length);
  let clashes = 0;
  for (let i = 0; i < order.length; i += 2) {
    const left = seeds[order[i] - 1];
    const right = seeds[order[i + 1] - 1];
    if (left && right && left.split(":")[0] === right.split(":")[0]) clashes++;
  }
  return clashes;
}

/** Snake seeds across groups and draw the knockout using placeholders for qualifying positions. */
function addGroups(matches: SetupMatch[], ids: number[], count: number, advance: number, thirdPlace: boolean): void {
  const groups = Array.from({ length: count }, (): number[] => []);
  ids.forEach((id, i) => {
    const pos = i % count;
    const group = Math.floor(i / count) % 2 === 0 ? pos : count - pos - 1;
    groups[group].push(id);
  });
  const stages = groups.map((members, i) => {
    const stage = `G${i + 1}`;
    addRoundRobin(matches, members, false, stage);
    return stage;
  });
  const firsts = stages.map(stage => `${stage}:1`);
  const seconds = advance === 2 ? stages.map(stage => `${stage}:2`) : [];
  const ordered = firsts.concat(seconds);
  const reversed = firsts.concat(seconds.reverse());
  addKnockout(matches, groupClashes(reversed) < groupClashes(ordered) ? reversed : ordered, thirdPlace);
}

/** Draw a validated setup for real or temporary player IDs in one-based seed order. */
export function buildSetupDraw(setup: TournamentSetup, ids: number[]): SetupMatch[] {
  const settings = setup.settings;
  const matches: SetupMatch[] = [];
  switch (setup.format) {
    case "single_elim": addKnockout(matches, ids, settings.third_place); break;
    case "round_robin": addRoundRobin(matches, ids, settings.double_round); break;
    case "double_elim": addDoubleElimination(matches, ids, settings.grand_final_reset); break;
    case "groups_ko": addGroups(matches, ids, settings.groups!, settings.advance!, settings.third_place); break;
    case "swiss": addSwiss(matches, ids, settings.swiss_rounds!); break;
  }
  return normalizeBracket(matches);
}
