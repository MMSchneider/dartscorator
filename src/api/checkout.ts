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
