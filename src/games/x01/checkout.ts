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

import { isDartAtFinish, route, type CheckoutRule } from "../../../js/finishes.js";

export interface CheckoutRequest {
  score: number;
  darts: number;
  rule: CheckoutRule;
}

export interface CheckoutResponse {
  route: string[];
  oneDartFinish: boolean;
}

export function suggestCheckout({ score, darts, rule }: CheckoutRequest): CheckoutResponse {
  return {
    route: route(score, darts, rule),
    oneDartFinish: isDartAtFinish(score, rule),
  };
}
