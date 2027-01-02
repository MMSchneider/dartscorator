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

/** Read-only X01 analysis. Official totals and physical darts have different denominators on a bust. */
import type { DatabaseSync } from "node:sqlite";
import { canFinish, isValidRoute } from "../../js/finishes.js";
import { readTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { statsCalendar, statsPeriods, type StatsPeriod } from "./statistics-calendar.js";
import { evidenceGame, trainingFindings, trainingThresholds, type EvidenceGame } from "./training-findings.js";
import type { ThrowBin } from "./throw-heatmaps.js";

/** Only automatic rule sets can be replayed without assumptions about intent. */
type Out = "Double" | "Straight";
interface Dart { segment: number; multiplier: number }
interface Logged extends Dart { hit_x?: number; hit_y?: number; ordinal: number; set_no: number; leg_no: number; round_no: number }
interface Result { id: string; type: string; opening: string; rule: string; points: number; darts: number }
/** A replayed visit retains the recorded fields separately from potentially ambiguous point totals. */
interface Visit { fields: Dart[]; start: number; values: number[]; score: number; won: boolean; bust: boolean; round: number; openingLeg: boolean }
interface Finish { start: number; rule: Out; attempts: number; wins: number; busts: number }

/** Replay an observed visit. Unknown tails and darts after a terminal dart are not completed visits. */
export function replayVisit(start: number, rule: Out, darts: Dart[]) {
  if (!darts.length || darts.length > 3) return null;
  let left = start;
  const values = [];
  for (const { segment, multiplier } of darts) {
    const value = segment * multiplier;
    values.push(value);
    const before = left;
    left -= value;
    const label = multiplier === 1 ? String(segment) : multiplier === 2 ? segment === 25 ? "Bull" : "D" + segment : "T" + segment;
    const won = left === 0 && isValidRoute([label], before, rule);
    const bust = !won && left < (rule === "Double" ? 2 : 1);
    if (won || bust) return values.length === darts.length
      ? { start, values, score: won ? start : 0, won, bust } : null;
  }
  return values.length === 3 ? { start, values, score: start - left, won: false, bust: false } : null;
}

/** Never carry a guessed remainder over a missing visit. Check the charged budget against the saved result. */
function replay(game: Result, log: Logged[], rule: Out): Visit[] {
  const visits: Visit[] = [];
  let charged = 0, leg = "", score = 0, round = 0;
  for (let i = 0; i < log.length;) {
    const first = log[i];
    const key = first.set_no + "/" + first.leg_no;
    if (leg !== key) {
      leg = key;
      score = Number(game.type);
      round = 0;
    }
    if (++round !== first.round_no || score <= 0) return [];
    const darts = [];
    while (i < log.length && log[i].set_no === first.set_no && log[i].leg_no === first.leg_no &&
      log[i].round_no === round) darts.push(log[i++]);
    const visit = replayVisit(score, rule, darts);
    if (!visit) return [];
    visits.push({ ...visit, fields: darts, round, openingLeg: key === "1/1" });
    score -= visit.score;
    charged += visit.bust ? 3 : darts.length;
  }
  return charged === game.darts ? visits : [];
}

/** One possible repeat number per visit. Decide before reading dart three. Above 230 even
 * a maximum single-dart score cannot leave a three-dart double-out finish. Straight out
 * can reach 180, so use its higher boundary. Avoid double setups and mixed-number visits. */
function repeatNumber(start: number, rule: Out, first: Dart, second: Dart) {
  if ((first.segment !== 20 && first.segment !== 19) || second.segment !== first.segment ||
      first.multiplier === 2 || second.multiplier === 2 ||
      (first.multiplier !== 3 && second.multiplier !== 3)) return;
  const left = start - first.segment * first.multiplier - second.segment * second.multiplier;
  if (left > (rule === "Double" ? 230 : 240)) return first.segment;
}

/** Separate descriptive sample. The counts include every third dart, including zero and both bulls. */
interface RepeatSample {
  type: string;
  rule: Out;
  number: number;
  games: number;
  visits: number;
  counts: Record<number, number>;
}

/** Empty samples stay unavailable. */
function mean(values: number[]) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

/** Per-game counts used to compare adjacent equal-size windows under identical rules. */
interface Sample { count: number; low: number; points: number }

/** Pool visits within a window, never average per-game percentages. */
function windowStats(samples: Sample[]) {
  const visits = samples.reduce((n, s) => n + s.count, 0);
  const low = samples.reduce((n, s) => n + s.low, 0);
  return { games: samples.length, visits, low, lowRate: 100 * low / visits,
    average: samples.reduce((n, s) => n + s.points, 0) / visits };
}

/** Consume chronological results exactly once; callbacks only fetch this player's canonical ordinal stream. */
export function analyseTraining(games: Result[], load: (id: string) => Logged[], player = 0, period = "all") {
  const evidence: EvidenceGame[] = [];
  const distribution = new Map<number, ThrowBin>();
  const finishing = new Map<string, Finish>();
  const repeats = new Map<string, RepeatSample>();
  const series = new Map<string, Sample[]>();
  const scoring: number[] = [], firstNine: number[] = [], opening: number[] = [], later: number[] = [];
  const positions = [0, 0, 0];
  let darts = 0, points = 0, recorded = 0, replayed = 0, low = 0;
  for (const game of games) {
    darts += game.darts;
    points += game.points;
    const log = load(game.id);
    // Primary key (game_id, ordinal) also prevents a retried finish from duplicating a dart.
    for (const { segment, multiplier, hit_x, hit_y } of log) {
      recorded++;
      const key = segment * 4 + multiplier;
      const bin: ThrowBin = distribution.get(key) ?? { segment, multiplier, hits: 0 };
      bin.hits++;
      if (hit_x != null && hit_y != null) (bin.points ??= []).push([hit_x, hit_y]);
      distribution.set(key, bin);
    }
    const rule = game.rule;
    if (game.opening !== "Straight" || (rule !== "Double" && rule !== "Straight")) continue;
    const visits = replay(game, log, rule);
    if (!visits.length) continue;
    replayed++;
    const rowEvidence = evidenceGame(game.type, rule);
    evidence.push(rowEvidence);
    const contributed = new Set<string>();
    const sample = { count: 0, low: 0, points: 0 };
    let nine = 0;
    for (const v of visits) {
      // Commentary counts the first three turn_completed events in a leg, excluding the winning visit.
      if (v.round === 1) nine = 0;
      if (v.round <= 3) {
        nine += v.score;
        if (v.round === 3 && !v.won) firstNine.push(nine / 3);
      }
      if (v.start > 170 && v.values.length === 3) {
        const number = repeatNumber(v.start, rule, v.fields[0], v.fields[1]);
        if (number) {
          const key = [game.type, rule, number].join("/");
          let group = repeats.get(key);
          if (!group) {
            group = { type: game.type, rule, number, games: 0, visits: 0, counts: {} };
            repeats.set(key, group);
          }
          if (!contributed.has(key)) group.games++;
          contributed.add(key);
          group.visits++;
          const actual = v.fields[2].segment;
          group.counts[actual] = (group.counts[actual] ?? 0) + 1;
        }
        scoring.push(v.score);
        rowEvidence.scores.push(v.score);
        (v.openingLeg ? opening : later).push(v.score);
        v.values.forEach((value, i) => { positions[i] += value; });
        rowEvidence.first += v.values[0];
        rowEvidence.others += v.values[1] + v.values[2];
        if (v.round <= 3) {
          rowEvidence.early++;
          rowEvidence.earlyPoints += v.score;
        } else {
          rowEvidence.later++;
          rowEvidence.laterPoints += v.score;
        }
        sample.count++;
        sample.points += v.score;
        if (v.score < 40) { low++; sample.low++; }
      }
      if (canFinish(v.start, 3, rule)) {
        rowEvidence.finishes++;
        const start = rowEvidence.starts.get(v.start) ?? { attempts:0, wins:0 };
        start.attempts++;
        if (v.won) start.wins++;
        rowEvidence.starts.set(v.start, start);
        if (v.bust) rowEvidence.busts++;
        if (v.start === 32) {
          rowEvidence.from32++;
          if (v.won) rowEvidence.wins32++;
        }
        const key = rule + v.start;
        const row = finishing.get(key) ?? { rule, start: v.start, attempts: 0, wins: 0, busts: 0 };
        row.attempts++;
        if (v.won) row.wins++;
        if (v.bust) row.busts++;
        finishing.set(key, row);
      }
    }
    rowEvidence.scoring = sample.count;
    rowEvidence.low = sample.low;
    if (sample.count) {
      const key = game.type + " " + rule;
      const group = series.get(key) ?? [];
      group.push(sample);
      series.set(key, group);
    }
  }
  scoring.sort((a, b) => a - b);
  const n = scoring.length;
  const trends = [...series].flatMap(([rules, group]) => {
    const size = Math.min(10, Math.floor(group.length / 2));
    if (!size) return [];
    const previous = windowStats(group.slice(-2 * size, -size));
    const recent = windowStats(group.slice(-size));
    return [{ rules, previous, recent, change: recent.lowRate - previous.lowRate }];
  });
  return {
    ...trainingFindings(evidence, player, period),
    estimatedRepeats: [...repeats.values()].filter(group =>
      group.games >= trainingThresholds.games && group.visits >= trainingThresholds.scoring),
    games: games.length, darts, average: darts ? 3 * points / darts : null, recorded, replayed,
    bins: [...distribution.values()], firstNine: mean(firstNine), nineLegs: firstNine.length,
    visits: n, low, median: n ? (scoring[(n - 1) >> 1] + scoring[n >> 1]) / 2 : null,
    range: n ? [scoring[0], scoring[n - 1]] : null, positions: n ? positions.map(sum => sum / n) : [],
    opening: { visits: opening.length, average: mean(opening) }, later: { visits: later.length, average: mean(later) },
    finishes: [...finishing.values()].sort((a, b) => b.attempts - a.attempts || a.start - b.start), trends,
  };
}

/** Scope every read to one non-guest directory identity and a supported period and mode. No result cache. */
export function trainingReader(db: DatabaseSync) {
  const roster = db.prepare(`SELECT p.id, p.name, MIN(s.position) AS position FROM players p
    LEFT JOIN selected_players s ON s.player_id = p.id WHERE p.is_guest = 0
    GROUP BY p.id ORDER BY position IS NULL, position, p.name COLLATE NOCASE, p.id`);
  const allowed = db.prepare("SELECT id FROM players WHERE is_guest = 0 AND id = ?");
  const history = db.prepare(`SELECT g.game_id AS id, g.game_type AS type, g.checkin_rule AS opening,
    g.checkout_rule AS rule, s.total_game_points AS points, s.game_throws AS darts
    FROM game_player_stats s JOIN game_history g ON g.game_id=s.game_id
    WHERE s.player_id=? AND g.winner_id IS NOT NULL AND g.game_type IN ('301','501','701')
    AND (?='all' OR g.game_type=?) AND COALESCE(unixepoch(g.game_end_datetime),0)>=?
    ORDER BY g.game_end_datetime,g.game_id`);
  // Practice has no X01 game type. Keep it separate from every match denominator.
  const practice = db.prepare(`SELECT ordinal,segment,multiplier,hit_x,hit_y,target FROM practice_throws
    WHERE player_id=? AND recorded_at>=? ORDER BY recorded_at,session_id,ordinal`);
  const thrown = db.prepare(`SELECT ordinal,set_no,leg_no,round_no,segment,multiplier,hit_x,hit_y FROM game_throws
    WHERE player_id=? AND game_id=? ORDER BY ordinal`);
  return (player: string | undefined, period = "all", mode = "all") => readTransaction(db, () => {
    if (player === undefined) return { players: roster.all() };
    if (!/^[1-9]\d*$/.test(player) || !Number.isSafeInteger(Number(player)) ||
        !Object.hasOwn(statsPeriods, period) || !["all", "301", "501", "701"].includes(mode))
      throw new HttpError(400, "Invalid training selection");
    const id = Number(player);
    if (!allowed.get(id)) throw new HttpError(404, "Player unavailable");
    const since = statsCalendar(period as StatsPeriod).since ?? Number.MIN_SAFE_INTEGER;
    const games = history.all(id, mode, mode, since) as unknown as Result[];
    const analysis = analyseTraining(games, game => thrown.all(id, game) as unknown as Logged[], id, period);
    const measured = practice.all(id, since).map(Object.values);
    return measured.length ? { ...analysis, practiceDarts: measured } : analysis;
  });
}
