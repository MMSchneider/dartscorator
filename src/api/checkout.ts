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

import type { Request, Response } from "express";
import { suggestCheckout, type CheckoutResponse } from "../games/x01/checkout.js";
import { HttpError } from "../server/http-error.js";

function integer(value: unknown, min: number, max: number, field: string): number {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new HttpError(400, `${field} must be an integer from ${min} to ${max}`);
  }
  const number = Number(value);
  if (number < min || number > max) {
    throw new HttpError(400, `${field} must be an integer from ${min} to ${max}`);
  }
  return number;
}

export function checkout(request: Request, response: Response<CheckoutResponse>): void {
  const score = integer(request.query.score, 0, 701, "score");
  const darts = integer(request.query.darts ?? "3", 1, 3, "darts");
  const rule = request.query.rule ?? "Straight";
  if (rule !== "Straight" && rule !== "Double" && rule !== "Bulls") {
    throw new HttpError(400, "rule must be Straight, Double, or Bulls");
  }

  response.json(suggestCheckout({ score, darts, rule }));
}
