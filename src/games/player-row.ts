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

/** Convert stored player rows to the profile shape shared by the directory, roster, and tournament scorer. */

import type { SQLOutputValue } from "node:sqlite";

/** Return fixed-point career statistics as MariaDB decimal strings and preserve null statistics. */
export function playerForBrowser(player: Record<string, SQLOutputValue>): Record<string, SQLOutputValue> {
  return {
    ...player,
    allTimeCheckoutQuote: player.allTimeCheckoutQuote == null ? null : (Number(player.allTimeCheckoutQuote) / 100).toFixed(2),
    allTimeAverage: player.allTimeAverage == null ? null : (Number(player.allTimeAverage) / 100).toFixed(2),
  };
}
