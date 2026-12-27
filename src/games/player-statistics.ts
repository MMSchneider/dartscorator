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

/** Build period-filtered player profiles and comparisons from game history. */
import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { legacyIntCast, legacyRound } from "../services/legacy-scalars.js";
import { tournamentPlayerRecords } from "../tournaments/player-records.js";
import { reportDecimal } from "./game-report-insights.js";
import {
  addPlayerResult, leaderboard, outStatistics, minDartsForBestAverage, playerTotals, ratio, scoredGamesReader,
  type GamePlayer, type PlayerAggregate, type ScoredGame,
} from "./game-statistics.js";
import { headToHead, pairFor, type GamePair } from "./head-to-head.js";
import { normalizeStatsPeriod, statsCalendar, statsPeriods } from "./statistics-calendar.js";

const nameOrder = new Intl.Collator("en", { sensitivity: "base" });
const emptySummary = { games: 0, wins: 0, points: 0, darts: 0 };

type Month = ReturnType<typeof statsCalendar>["months"][number];
type RankedPlayer = ReturnType<typeof playerTotals>;
type Summary = typeof emptySummary;

interface Appearance {
  player: GamePlayer;
  game: ScoredGame;
  month: string;
}

/** A record and its opponents in display order, with stable IDs for profile links. */
interface PersonalRecord {
  value: number;
  ts: number;
  game_id: string;
  opponents: string[];
  opponent_ids: number[];
}

function addToSummary(summary: Summary, player: GamePlayer) {
  summary.games++;
  summary.wins += Number(player.won);
  summary.points += player.points;
  summary.darts += player.darts;
}

function average(values: number[]) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function opponentsFor(id: number, aggregates: Map<number, PlayerAggregate>, pairs: ReadonlyMap<string, GamePair>) {
  return [...aggregates].flatMap(([otherId, { name }]) => {
    const pair = pairFor(pairs, id, otherId);
    if (!pair.games) return [];
    const { games, a_wins: wins, b_wins: losses } = pair;
    const decided = wins + losses;
    return [{ id: otherId, name, games, wins, losses, decided, win_rate: ratio(wins, decided) * 100 }];
  }).sort((a, b) => b.games - a.games);
}

function buildProfile(totals: RankedPlayer, rank: number, playersTotal: number, appearances: Appearance[], months: Month[],
  opponents: ReturnType<typeof opponentsFor>) {
  const series: (Omit<PersonalRecord, "value"> & { avg: number; won: boolean; type: string })[] = [];
  const recentAverages: number[] = [];
  const byType = new Map<string, Summary>();
  const byMonth = new Map(months.map(month => [month.key, { ...month, ...emptySummary }]));
  const records: Record<string, PersonalRecord> = {};
  let seconds = 0;

  for (const { player, game, month } of appearances) {
    const type = byType.get(game.type) ?? { ...emptySummary };
    addToSummary(type, player);
    byType.set(game.type, type);
    const monthSummary = byMonth.get(month);
    if (monthSummary) addToSummary(monthSummary, player);
    seconds += game.duration;

    const others = game.players.filter(other => other.id !== player.id);
    const context = {
      ts: game.end_ts, game_id: game.id, opponents: others.map(other => other.name),
      opponent_ids: others.map(other => other.id),
    };
    const consider = (key: string, value: number) => {
      if (!records[key] || value > records[key].value) records[key] = { value, ...context };
    };
    if (player.darts >= minDartsForBestAverage) {
      series.push({ ...context, avg: legacyRound(player.average, 100), won: player.won, type: game.type });
      if (series.length > 60) series.shift();
      recentAverages.push(player.average);
      if (recentAverages.length > 10) recentAverages.shift();
      consider("best_average", player.average);
    }
    if (player.highest > 0) consider("highest_round", player.highest);
    if (player.n180 > 0) consider("most_180s", player.n180);
    if (player.co_opps >= 3) consider("best_checkout", ratio(player.co_hits, player.co_opps) * 100);
  }

  const recent = recentAverages.length ? average(recentAverages.slice(-5)) : null;
  const trend = recentAverages.length === 10 && recent !== null ? recent - average(recentAverages.slice(0, 5)) : null;
  const rounds = Math.floor(totals.darts / 3);
  const legsPlayed = totals.legs_won + totals.legs_lost;
  return {
    ...totals, rank, players_total: playersTotal, losses: totals.games - totals.wins, recent_avg: recent, trend, seconds,
    rate60: ratio(totals.n60, totals.darts / 3) * 100, rate100: ratio(totals.n100, totals.darts / 3) * 100,
    legs_played: legsPlayed, darts_per_leg: legsPlayed > 0 ? totals.darts / legsPlayed : null,
    first_ts: appearances[0].game.end_ts, last_ts: appearances[appearances.length - 1].game.end_ts,
    series, opponents,
    by_type: [...byType].map(([type, stats]) => ({
      type, ...stats, win_rate: ratio(stats.wins, stats.games) * 100, average: ratio(stats.points, stats.darts) * 3,
    })).sort((a, b) => b.games - a.games),
    by_month: [...byMonth.values()].map(month => ({ ...month, average: ratio(month.points, month.darts) * 3 })),
    distribution: {
      rounds, r180: totals.n180, r100: Math.max(0, totals.n100 - totals.n180),
      r60: Math.max(0, totals.n60 - totals.n100), rest: Math.max(0, rounds - totals.n60),
    },
    records: Object.keys(records).length ? records : [],
  };
}

/** Include opponent identity on head-to-head notes while retaining plain text for mail. */
function profileInsights(player: ReturnType<typeof buildProfile>) {
  const insights: { icon: string; text: string; opponent?: { id: number; name: string } }[] = [];
  const add = (icon: string, text: string, opponent?: { id: number; name: string }) =>
    insights.push(opponent ? { icon, text, opponent: { id: opponent.id, name: opponent.name } } : { icon, text });
  const one = (value: number) => reportDecimal(value, 1);
  const percent = (value: number) => `${reportDecimal(value, 0)}%`;
  const { trend, recent_avg, streak, best_streak, average: allTime } = player;
  if (recent_avg !== null && trend !== null && Math.abs(trend) >= 1) {
    add(trend > 0 ? "up" : "down", `Averaging ${one(recent_avg)} over the last 5 games, ${one(Math.abs(trend))} ` +
      `${trend > 0 ? "better than" : "below"} the five games before.`);
  } else if (recent_avg !== null && player.games >= 6 && Math.abs(recent_avg - allTime) >= 1.5) {
    const diff = recent_avg - allTime;
    add(diff > 0 ? "up" : "down", `The last 5 games average ${one(recent_avg)}, ${one(Math.abs(diff))} ` +
      `${diff > 0 ? "above" : "below"} the overall average of ${one(allTime)}.`);
  }
  if (streak.type === "W" && streak.length >= 2) {
    add("fire", `On a winning streak of ${streak.length} games (best ever: ${best_streak}).`);
  } else if (best_streak >= 3) {
    add("fire", `Longest winning streak: ${best_streak} games in a row.`);
  }

  const eligible = player.opponents.filter(opponent => opponent.decided >= 3).sort((a, b) => b.win_rate - a.win_rate);
  if (eligible.length >= 2) {
    const best = eligible[0];
    const worst = eligible[eligible.length - 1];
    add("versus", `Best record against ${best.name}: ${best.wins}-${best.losses} (${percent(best.win_rate)}).`, best);
    add("versus", `Toughest opponent: ${worst.name}, ${worst.wins}-${worst.losses} (${percent(worst.win_rate)}).`, worst);
  }

  const types = player.by_type.filter(type => type.games >= 3).sort((a, b) => b.win_rate - a.win_rate);
  if (types.length >= 2) {
    const best = types[0];
    add("target", `Strongest game: ${best.type} with ${percent(best.win_rate)} wins and an average of ${one(best.average)}.`);
  }
  const bestMonth = player.by_month.filter(month => month.games >= 3).sort((a, b) => b.average - a.average)[0];
  if (bestMonth) add("star", `Best month: ${bestMonth.label} ${bestMonth.year} with an average of ${one(bestMonth.average)} over ${bestMonth.games} games.`);
  if (player.distribution.rounds >= minDartsForBestAverage) {
    add("bullseye", `Scores 60 or more in ${percent(player.rate60)} of the rounds and 100 or more in ${percent(player.rate100)}.`);
  }
  if (player.n180 > 0) add("bullseye", `${player.n180} x 180 so far, one in every ${one(player.games / player.n180)} games.`);
  if (player.co_opps >= 10) add("flag", `Finishes ${percent(player.co_rate)} of the checkout chances (${player.co_hits} of ${player.co_opps}).`);
  if (player.darts_per_leg !== null && player.legs_played >= 5) add("clock", `Needs ${one(player.darts_per_leg)} darts per leg on average.`);
  return insights;
}

function recentGames(games: ScoredGame[]) {
  return games.slice(-20).reverse().map(({ id, type, end_ts, duration, players, sets }) => ({
    id, type, end_ts, duration,
    players: players.map(player => ({
      id: player.id, name: player.name, won: player.won, average: legacyRound(player.average, 10),
      highest: player.highest, score: sets > 1 ? player.sets_won : player.legs_won,
    })),
  }));
}

/** Read profile totals and tracking coverage from the same period and database snapshot. */
export function playerStatsReader(db: DatabaseSync) {
  const scoredGames = scoredGamesReader(db);
  // Mirror the X01 scope and end-date filter used by the rest of the profile.
  const heat = db.prepare(`
    SELECT d.segment, d.multiplier, COUNT(*) AS hits
    FROM game_throws d JOIN game_history g ON g.game_id = d.game_id
    WHERE d.player_id = ? AND COALESCE(unixepoch(g.game_end_datetime), 0) >= ?
      AND g.game_type NOT IN ('connect4', 'cricket', 'around', 'royale', 'arcade')
    GROUP BY d.segment, d.multiplier
  `);
  const visits = db.prepare(`
    SELECT s.player_id, COUNT(*) AS tracked, SUM(v.classic) AS classic, SUM(v.shanghai) AS shanghai,
           SUM(v.champagne) AS champagne, SUM(v.big_fish) AS big_fish
    FROM signature_visits v JOIN game_player_stats s ON s.id = v.result_id
    JOIN game_history g ON g.game_id = s.game_id
    WHERE COALESCE(unixepoch(g.game_end_datetime), 0) >= ?
    GROUP BY s.player_id
  `);
  const players = db.prepare("SELECT id, name FROM players ORDER BY id");
  const roster = db.prepare("SELECT player_id FROM selected_players ORDER BY position, id");
  const tournamentRecords = tournamentPlayerRecords(db);

  return (playersQuery = "", periodQuery = "", now = Date.now()) => {
    const period = normalizeStatsPeriod(periodQuery);
    const calendar = statsCalendar(period, now);
    const requested = [...new Set(playersQuery.split(",").map(legacyIntCast).filter(Boolean))];
    const { games, aggregate, allPlayers, selection, source, shown, tournaments, signatures, heatmaps } = readTransaction(db, () => {
      const games = scoredGames().filter(game => game.is_x01 && (calendar.since === null || game.end_ts >= calendar.since));
      const aggregate = new Map<number, PlayerAggregate>();
      for (const { players } of games) {
        for (const player of players) addPlayerResult(aggregate, player, 10);
      }
      const allPlayers = (players.all() as unknown as { id: number; name: string }[]).map(player => ({
        ...player, games: aggregate.get(player.id)?.games ?? 0,
      })).sort((a, b) => nameOrder.compare(a.name.trimEnd(), b.name.trimEnd()) || a.id - b.id);
      const rosterIds = requested.length ? [] : roster.all().map(row => Number(row.player_id));
      const source = requested.length ? "url" : rosterIds.length ? "selected" : "active";
      const ids = requested.length ? requested : rosterIds.length ? rosterIds : [...aggregate.values()]
        .sort((a, b) => b.games - a.games).slice(0, 3).map(player => player.id);
      const known = new Set(allPlayers.map(player => player.id));
      const selection = ids.filter(id => known.has(id));
      const shown = new Set(selection.filter(id => aggregate.has(id)));
      const signatures = new Map(visits.all(calendar.since ?? Number.MIN_SAFE_INTEGER).map(row => [Number(row.player_id), row]));
      const heatmaps = new Map([...shown].map(id => [id, heat.all(id, calendar.since ?? Number.MIN_SAFE_INTEGER)]));
      return { games, aggregate, allPlayers, selection, source, shown, signatures, heatmaps, tournaments: tournamentRecords(shown) };
    });

    const pairs = headToHead(games, (a, b) => shown.has(a) || shown.has(b));
    const appearances = new Map<number, Appearance[]>([...shown].map(id => [id, []]));
    const activity = new Map(calendar.months.map(month => [month.key, { ...month, games: 0 }]));
    const relevantGames = games.filter(game => game.players.some(player => shown.has(player.id)));
    for (const game of relevantGames) {
      const month = calendar.monthOf(game.end_ts);
      const activityMonth = activity.get(month);
      if (activityMonth) activityMonth.games++;
      for (const player of game.players) appearances.get(player.id)?.push({ game, player, month });
    }
    const byOut = outStatistics(games);
    const ranked = new Map(leaderboard(aggregate.values()).map((player, index) => [player.id, { player, rank: index + 1 }]));
    const profiles = selection.filter(id => shown.has(id)).map(id => {
      const { player, rank } = ranked.get(id)!;
      const profile = buildProfile(player, rank, aggregate.size, appearances.get(id)!, calendar.months, opponentsFor(id, aggregate, pairs));
      return { ...profile, heatmap: heatmaps.get(id), signature_visits: signatures.get(id) ?? null, by_out: byOut(id), insights: profileInsights(profile) };
    });

    return {
      period, periods: statsPeriods, source, all_players: allPlayers, selected: selection, profiles, tournaments,
      pairs: [...pairs.values()].filter(pair => shown.has(pair.a) && shown.has(pair.b)),
      activity: [...activity.values()], recent: recentGames(relevantGames), server_time: Math.floor(now / 1000),
    };
  };
}
