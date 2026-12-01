export type CheckoutRule = "Straight" | "Double" | "Bulls";

export function route(score: number, dartsLeft: number, rule: CheckoutRule): string[];
export function isDartAtFinish(score: number, rule: CheckoutRule): boolean;
