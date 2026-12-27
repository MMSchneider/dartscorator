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

/** Build X01 statistics email data for the requested period and player selection. */
import { throwHeatmapReader } from "./throw-heatmaps.js";
import type { DatabaseSync } from "node:sqlite";
import { readTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { addPlayerResult, leaderboard, minDartsForBestAverage, ratio, scoredGamesReader, type PlayerAggregate } from "./game-statistics.js";
import { headToHead, pairFor } from "./head-to-head.js";
import { statsCalendar, statsPeriods, type StatsPeriod } from "./statistics-calendar.js";

type RecordKey = "average" | "highest" | "n180" | "checkout" | "longest" | "shortest";
interface PerformanceRecord { value: number; who: string; ts: number }
interface ChartPoint { ts: number; avg: number }
type Audience = { mode: "player"; playerId: number } | { mode: "overall"; toPlayers: boolean };

/** Read period results and lifetime hits for the report audience. */
export function statisticsReportReader(db: DatabaseSync) {
  const heat = throwHeatmapReader(db);
  const loadGames = scoredGamesReader(db);
  const roster = db.prepare("SELECT player_id FROM selected_players ORDER BY position, id");
  const addresses = db.prepare("SELECT id, name, email FROM players ORDER BY id");
  return (period: StatsPeriod, requested: number[], audience: Audience, now = Date.now()) => readTransaction(db, () => {
    let focus = requested;
    if (audience.mode === "player" && !focus.length) {
      focus = audience.playerId > 0 ? [audience.playerId] : roster.all().map(row => Number(row.player_id));
      if (!focus.length) throw new HttpError(404, "No players found");
    }

    const calendar = statsCalendar(period, now);
    const allGames = loadGames().filter(game => game.is_x01 && (calendar.since === null || game.end_ts >= calendar.since));
    const focusIds = new Set(focus);
    const aggregates = new Map<number, PlayerAggregate>();
    const series = new Map<number, ChartPoint[]>();
    const names = new Map<number, string>();
    const records = new Map<RecordKey, PerformanceRecord>();
    const monthly = new Map(calendar.months.slice(-6).map(month => [month.key, { ...month, games: 0 }]));
    let seconds = 0;
    const consider = (key: RecordKey, value: number, who: () => string, ts: number) => {
      const current = records.get(key);
      if (!current || (key === "shortest" ? value < current.value : value > current.value)) {
        records.set(key, { value, who: who(), ts });
      }
    };

    const games = allGames.filter(game => {
      const activity = monthly.get(calendar.monthOf(game.end_ts));
      if (activity) activity.games++;
      let included = false;
      for (const player of game.players) {
        names.set(player.id, player.name);
        if (focusIds.size && !focusIds.has(player.id)) continue;
        included = true;
        addPlayerResult(aggregates, player);
        const who = () => [player.name, game.players.filter(other => other.id !== player.id)
          .map(other => other.name).join(", ")].filter(Boolean).join(" vs ");
        if (player.darts >= minDartsForBestAverage) {
          const points = series.get(player.id) ?? [];
          points.push({ ts: game.end_ts, avg: player.average });
          if (points.length > 15) points.shift();
          series.set(player.id, points);
          consider("average", player.average, who, game.end_ts);
        }
        if (player.highest > 0) consider("highest", player.highest, who, game.end_ts);
        if (player.n180 > 0) consider("n180", player.n180, who, game.end_ts);
        if (player.co_opps >= 3) consider("checkout", ratio(player.co_hits, player.co_opps) * 100, who, game.end_ts);
      }
      if (included) {
        seconds += game.duration;
        if (game.duration > 0) {
          const who = () => game.players.map(player => player.name).join(" vs ");
          consider("longest", game.duration, who, game.end_ts);
          consider("shortest", game.duration, who, game.end_ts);
        }
      }
      return included;
    });

    const board = leaderboard(aggregates.values());
    const single = focus.length === 1 && board.length === 1 ? board[0] : undefined;
    const mostActive = [...board].sort((a, b) => b.games - a.games).slice(0, 6);
    const chart = mostActive.map(player => ({ name: player.name, points: series.get(player.id) ?? [] }))
      .filter(player => player.points.length);
    const activeIds = new Set(mostActive.map(player => player.id));
    const pairs = headToHead(games, (a, b) => single ? a === single.id || b === single.id : activeIds.has(a) && activeIds.has(b));
    const opponents = single ? [...names].filter(([id]) => id !== single.id)
      .map(([id, name]) => ({ name, ...pairFor(pairs, single.id, id) }))
      .filter(pair => pair.games)
      .sort((a, b) => b.games - a.games) : [];
    const bestStreak = [...aggregates.values()].reduce<PlayerAggregate | undefined>((best, player) =>
      player.best_streak >= 2 && player.best_streak > (best?.best_streak ?? 0) ? player : best, undefined);
    const totals = board.reduce((sum, player) => ({
      points: sum.points + player.points, darts: sum.darts + player.darts,
      n180: sum.n180 + player.n180, highest: Math.max(sum.highest, player.highest),
    }), { points: 0, darts: 0, n180: 0, highest: 0 });

    // Overall mail includes only people with results in the period. Player mail also reaches idle selections.
    const emailIds = audience.mode === "player" ? focusIds : new Set(audience.toPlayers ? aggregates.keys() : []);
    const contacts = emailIds.size ? addresses.all() : [];
    const playerEmails = new Map(contacts
      .filter(row => emailIds.has(Number(row.id))).map(row => [Number(row.id), String(row.email)] as const));
    const emails = audience.mode === "player" ? [...playerEmails.values()]
      : [...emailIds].map(id => playerEmails.get(id) ?? "");
    // Explicit player reports also show lifetime hits when the requested period has no games.
    const chartPlayers = audience.mode === "player"
      ? contacts.filter(row => focusIds.has(Number(row.id))).map(row => ({ id: Number(row.id), name: String(row.name) }))
      : board;
    return {
      ...heat.statistics(chartPlayers, calendar.since),
      periodLabel: statsPeriods[period], generated: Math.floor(now / 1000), emails,
      board, single, chart, mostActive, pairs, opponents, records, bestStreak,
      monthly: [...monthly.values()], recent: games.slice(-8).reverse(),
      totals: {
        ...totals, seconds, games: games.length, players: board.length, average: ratio(totals.points, totals.darts) * 3,
        first: games[0]?.end_ts ?? 0, last: games.at(-1)?.end_ts ?? 0,
      },
    };
  });
}

export type StatisticsReport = ReturnType<ReturnType<typeof statisticsReportReader>>;
