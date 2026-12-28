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

/** Shared checkout rules and route checks for the scorer and training replay. */
export type CheckoutRule = "Straight" | "Double" | "Bulls";

export function route(score: number, dartsLeft: number, rule: CheckoutRule): string[];
export function isDartAtFinish(score: number, rule: CheckoutRule): boolean;
/** Whether a legal route exists within the specified dart budget. */
export function canFinish(score: number, dartsLeft: number, rule: CheckoutRule): boolean;
/** Validate an actual sequence of scoring labels under the requested finish rule. */
export function isValidRoute(labels: string[], score: number, rule: CheckoutRule): boolean;
