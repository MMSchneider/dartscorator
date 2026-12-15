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

export const gameAverageScale = 1_000_000;
export const nonCareerGameTypes = ["connect4", "cricket", "around", "royale", "arcade"];

export const careerCounters = {
  allTimeTotalGamePoints: "total_game_points",
  allTimeCheckoutOpportunities: "checkout_opportunities",
  allTimeSuccessfulCheckouts: "successful_checkouts",
  allTimeThrows: "game_throws",
  allTimeLegsPlayed: "legs_played",
  allTimeSetsPlayed: "sets_played",
  allTimeLegsLost: "legs_lost",
  allTimeSetsLost: "sets_lost",
  allTimeGamesLost: "game_lost",
  allTimeLegsWon: "legs_won",
  allTimeSetsWon: "sets_won",
  allTimeGamesWon: "game_won",
  allTime180s: "num_180s",
  allTime140s: "num_140s",
  allTime100plus: "num_100plus",
  allTime60plus: "num_60plus",
} as const;
