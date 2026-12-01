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

import { minDartsForBestAverage, type GamePlayer, type ScoredGame } from "./game-statistics.js";
import { legacyRound } from "../services/legacy-scalars.js";

interface InsightTotals {
  games: number;
  average: number;
  best_avg: number;
  highest: number;
  streak: { type: "W" | "L"; length: number };
}

interface InsightPlayer extends GamePlayer {
  co_rate: number;
  previous?: InsightTotals;
  total: InsightTotals;
}

export interface GamePair {
  a: number;
  b: number;
  games: number;
  a_wins: number;
  b_wins: number;
}

const milestones = new Set([1, 10, 25, 50, 100, 250, 500, 1000]);

export function reportOrdinal(n: number): string {
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`;
  return n + (["th", "st", "nd", "rd"][n % 10] ?? "th");
}

export function reportDuration(seconds: number): string {
  const hours = Math.trunc(seconds / 3600);
  const minutes = Math.trunc(seconds % 3600 / 60);
  const remainder = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}` : `${minutes}:${remainder}`;
}

export function reportDecimal(value: number, precision: 0 | 1): string {
  // PHP sprintf and toFixed round the stored binary value, but sprintf rounds exact ties to even.
  const magnitude = Math.abs(value);
  const integer = Math.floor(magnitude);
  const fraction = magnitude - integer;
  const sign = value < 0 ? "-" : "";
  if (precision === 0 && fraction === 0.5 && integer % 2 === 0) return sign + integer;
  if (precision === 1 && fraction === 0.25) return `${sign}${integer}.2`;
  return value.toFixed(precision);
}

export function gameReportInsights(game: ScoredGame, players: InsightPlayer[], pairs: GamePair[],
  avgDuration: number, similarGames: number) {
  const insights: { icon: string; text: string }[] = [];
  const add = (icon: string, text: string) => insights.push({ icon, text });
  const winner = players.find(player => player.won);
  if (winner) {
    if (players.length === 2) {
      const opponent = players[1];
      const score = game.sets > 1 ? `${winner.sets_won} sets to ${opponent.sets_won}`
        : `${winner.legs_won} legs to ${opponent.legs_won}`;
      add("trophy", `${winner.name} wins ${score} against ${opponent.name}.`);
    } else {
      add("trophy", `${winner.name} wins the game against ${players.length - 1} opponents.`);
    }
  }

  for (const player of players) {
    const prev = player.previous;
    if (!prev || player.darts < minDartsForBestAverage || prev.average <= 0) continue;
    const diff = player.average - prev.average;
    if (prev.games >= 3 && Math.abs(diff) >= 0.5) {
      const direction = diff > 0 ? "above" : "below";
      add(diff > 0 ? "up" : "down", `${player.name} averaged ${reportDecimal(player.average, 1)}, ` +
        `${reportDecimal(Math.abs(diff), 1)} ${direction} the average of ${reportDecimal(prev.average, 1)} over the previous ${prev.games} games.`);
    }
    if (player.average > prev.best_avg && prev.best_avg > 0) {
      add("star", `New personal best average for ${player.name}: ${reportDecimal(player.average, 1)} (previous best ${reportDecimal(prev.best_avg, 1)}).`);
    }
    if (player.highest > prev.highest && prev.highest > 0) {
      add("star", `New highest round for ${player.name}: ${player.highest} (previous best ${prev.highest}).`);
    }
  }

  const most180 = Math.max(0, ...players.map(player => player.n180));
  let best: InsightPlayer | undefined;
  let bestCheckout: InsightPlayer | undefined;
  for (const player of players) {
    if (player.n180 > 0 && player.n180 === most180) {
      add("bullseye", player.n180 === 1 ? `${player.name} hit a 180.` : `${player.name} hit ${player.n180} x 180.`);
    }
    if (player.highest > 0 && (!best || player.highest > best.highest)) best = player;
    if (player.co_opps >= 2 && (!bestCheckout || player.co_rate > bestCheckout.co_rate)) bestCheckout = player;
  }
  if (best && best.n180 === 0) add("bullseye", `Highest round of the game: ${best.highest} by ${best.name}.`);
  if (bestCheckout && bestCheckout.co_hits > 0) {
    add("target", `Best checkout rate: ${bestCheckout.name} with ${reportDecimal(bestCheckout.co_rate, 0)}% ` +
      `(${bestCheckout.co_hits} of ${bestCheckout.co_opps}).`);
  }

  const names = new Map(players.map(player => [player.id, player.name]));
  for (const pair of pairs.filter(pair => pair.games >= 2).slice(0, 3)) {
    add("versus", `Head-to-head ${names.get(pair.a)} vs ${names.get(pair.b)}: ${pair.a_wins}-${pair.b_wins} over ${pair.games} games.`);
  }
  for (const { name, total } of players) {
    if (total.streak.type === "W" && total.streak.length >= 2) {
      add("fire", `${name} has now won ${total.streak.length} games in a row.`);
    }
    if (milestones.has(total.games)) add("flag", `${name} played the ${reportOrdinal(total.games)} game.`);
  }

  if (similarGames >= 3 && game.duration > 0) {
    const diff = (game.duration - avgDuration) / avgDuration * 100;
    if (Math.abs(diff) >= 10) {
      add("clock", `The game lasted ${reportDuration(game.duration)}, ${reportDecimal(Math.abs(diff), 0)}% ` +
        `${diff > 0 ? "longer" : "shorter"} than the average ${game.type} game (${reportDuration(legacyRound(avgDuration))}).`);
    }
  }
  return insights;
}
