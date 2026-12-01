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
