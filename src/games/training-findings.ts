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

/** Rank descriptive X01 comparisons without inferring intended fields or storing player data. */

/** Minimum independent support on each side. Rate differences use percentage points. */
export const trainingThresholds = {
  games: 3, scoring: 30, checkout: 20, points: 5, percentagePoints: 10,
  windowGames: 10,
};

/** A game's sums and eligible visit counts. Only games contributing a visit count toward support. */
export interface EvidenceGame {
  type: string;
  rule: "Double" | "Straight";
  /** Complete scoring visits and reachable starts for recent, single-window practice suggestions. */
  scores: number[];
  starts: Map<number, { attempts: number; wins: number }>;
  scoring: number;
  low: number;
  first: number;
  others: number;
  early: number;
  earlyPoints: number;
  later: number;
  laterPoints: number;
  finishes: number;
  busts: number;
  from32: number;
  wins32: number;
}

/** One row per eligible game, including games without a scoring or finishing sample. */
export function evidenceGame(type: string, rule: EvidenceGame["rule"]): EvidenceGame {
  return { type, rule, scores: [], starts: new Map(), scoring: 0, low: 0, first: 0, others: 0, early: 0, earlyPoints: 0,
    later: 0, laterPoints: 0, finishes: 0, busts: 0, from32: 0, wins32: 0 };
}

/** Stable identifiers shared with the practice controls. */
type Drill = "minimum" | "nine" | "first" | "safe" | "ladder";
type Count = "scoring" | "early" | "later" | "finishes" | "from32";
type Sum = "low" | "earlyPoints" | "laterPoints" | "first" | "others" | "busts" | "wins32";

/** Pool raw counts before dividing. For darts two and three, average both values within each visit. */
function pool(rows: EvidenceGame[], count: Count, sum: Sum) {
  let games = 0, visits = 0, total = 0;
  for (const row of rows) {
    if (!row[count]) continue;
    games++;
    visits += row[count];
    total += row[sum];
  }
  return { games, visits, total: sum === "others" ? total / 2 : total };
}

/** Split only games with an eligible opportunity, leaving an unmatched oldest game out. */
function windows(rows: EvidenceGame[], count: Count, sum: Sum, limit: number) {
  const eligible = rows.filter(row => row[count]);
  const size = Math.min(limit, Math.floor(eligible.length / 2));
  return [pool(eligible.slice(eligible.length - size), count, sum),
    pool(eligible.slice(eligible.length - 2 * size, eligible.length - size), count, sum)] as const;
}

/** Evidence is scoped to the reader's player and period. Strength describes volume, never significance. */
interface Finding {
  player: number;
  period: string;
  type: string;
  rule: EvidenceGame["rule"];
  drill: Drill;
  observed: ReturnType<typeof pool>;
  reference: ReturnType<typeof pool>;
  gap: number;
  strength: "standard" | "extended";
  rank: number;
}

/** Summarise recent play within one X01 type and out rule. Unlike trends, these observations
 * need no previous window. Count distinct games so a single long leg cannot establish a pattern. */
function recentProfile(group: EvidenceGame[], limits: typeof trainingThresholds) {
  const { type, rule } = group[0];
  const scoring = group.filter(row => row.scores.length).slice(-limits.windowGames);
  const scores = scoring.flatMap(row => row.scores).sort((a,b) => a-b);
  const n = scores.length;
  const median = n >= limits.scoring && scoring.length >= limits.games
    ? (scores[(n-1) >> 1] + scores[n >> 1]) / 2 : null;
  // A low visit is relative to the player's usual score, with a separate beginner check below 40.
  const cutoff = median === null ? 0 : Math.ceil(median * .75);
  const low = scores.filter(score => score < cutoff).length;
  const under40 = scores.filter(score => score < 40).length;
  const finishes = group.filter(row => row.finishes).slice(-limits.windowGames);
  const starts = new Map<number, { start:number; games:number; attempts:number; wins:number }>();
  for (const row of finishes) for (const [start, sample] of row.starts) {
    const total = starts.get(start) ?? { start, games:0, attempts:0, wins:0 };
    total.games++;
    total.attempts += sample.attempts;
    total.wins += sample.wins;
    starts.set(start, total);
  }
  const recurring = [...starts.values()].filter(s => s.games >= limits.games && s.attempts >= 6 && s.wins * 3 <= s.attempts)
    .sort((a,b) => b.attempts - a.attempts || a.wins - b.wins || a.start - b.start).slice(0,3);
  const busts = pool(finishes, "finishes", "busts");
  return { type, rule, median, visits:n, cutoff, low, under40, recurring,
    lowGames:scoring.filter(row => row.scores.some(score => score < cutoff)).length,
    under40Games:scoring.filter(row => row.low > 0).length,
    busts:busts.games >= limits.games && busts.visits >= limits.checkout ? busts : null };
}

/** Compare chronological rows under like rules. Keep the highest ranked instance of each exercise. */
export function trainingFindings(rows: EvidenceGame[], player: number, period: string,
  config: Partial<typeof trainingThresholds> = {}) {
  const limits = { ...trainingThresholds, ...config };
  if (Object.values(limits).some(n => !Number.isFinite(n) || n <= 0) ||
      ![limits.games, limits.scoring, limits.checkout, limits.windowGames].every(Number.isInteger))
    throw new RangeError("Training thresholds must be positive with whole sample counts");
  const candidates: Finding[] = [];
  let supported = false;
  const groups = Map.groupBy(rows, row => row.type + row.rule);
  for (const group of groups.values()) {
    const { type, rule } = group[0];
    /** Direction is positive for more low visits or busts, negative for lost points or conversions. */
    function compare(drill: Drill, observed: ReturnType<typeof pool>, reference: ReturnType<typeof pool>) {
      const rate = drill !== "nine" && drill !== "first";
      const minimum = drill === "ladder" || drill === "safe" ? limits.checkout : limits.scoring;
      const threshold = rate ? limits.percentagePoints : limits.points;
      const games = Math.min(observed.games, reference.games);
      const visits = Math.min(observed.visits, reference.visits);
      if (!visits || games < limits.games || visits < minimum) return;
      supported = true;
      const direction = drill === "minimum" || drill === "safe" ? 1 : -1;
      // Cross multiply so a rate change exactly at the boundary cannot round below it.
      const numerator = direction * (observed.total * reference.visits - reference.total * observed.visits)
        * (rate ? 100 : 1);
      const denominator = observed.visits * reference.visits;
      if (numerator < threshold * denominator) return;
      const gap = numerator / denominator;
      const support = Math.min(visits / minimum, games / limits.games);
      // Cap the volume bonus. Prefer a specific checkout task over a pooled bust rate at equal gaps.
      const usefulness = drill === "ladder" ? 1.1 : drill === "safe" ? 0.9 : 1;
      const rank = gap / threshold * Math.min(1.5, Math.sqrt(support)) * usefulness;
      candidates.push({ player, period, type, rule, drill, observed, reference, gap, rank,
        strength: support >= 2 ? "extended" : "standard" });
    }
    compare("minimum", ...windows(group, "scoring", "low", limits.windowGames));
    compare("nine", pool(group, "early", "earlyPoints"), pool(group, "later", "laterPoints"));
    compare("first", pool(group, "scoring", "first"), pool(group, "scoring", "others"));
    compare("ladder", ...windows(group, "from32", "wins32", limits.windowGames));
    compare("safe", ...windows(group, "finishes", "busts", limits.windowGames));
  }
  candidates.sort((a,b) => b.rank - a.rank || a.drill.localeCompare(b.drill) || a.type.localeCompare(b.type));
  const priorities: Finding[] = [];
  // A bust and a failed checkout can describe the same visit. Offer just one finishing priority.
  const family = (drill: Drill) => drill === "safe" ? "ladder" : drill;
  for (const candidate of candidates) {
    if (priorities.some(item => family(item.drill) === family(candidate.drill))) continue;
    priorities.push(candidate);
    if (priorities.length === 3) break;
  }
  const profiles = [...groups.values()].map(group => recentProfile(group, limits));
  return { profiles, priorities, thresholds: limits, recommendation: priorities.length ? "focus" : supported ? "maintenance" : "starter" };
}
