export function legacyInt(value: unknown): number | undefined {
  if (value === true) return 1;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim();
  const integer = Number(text);
  return /^[+-]?(?:0|[1-9]\d*)$/.test(text) && Number.isSafeInteger(integer) ? integer : undefined;
}

export function legacyBool(value: unknown): boolean | undefined {
  if (value === null || value === false) return false;
  if (value === true) return true;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim().toLowerCase();
  if (["1", "true", "on", "yes"].includes(text)) return true;
  if (["0", "", "false", "off", "no"].includes(text)) return false;
  return undefined;
}

export function legacyText(value: unknown): string {
  if (value === true) return "1";
  if (value === false || value == null) return "";
  if (typeof value === "object") return "Array";
  return String(value);
}
