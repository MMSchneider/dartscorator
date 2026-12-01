import { join } from "node:path";
import { jsonObject, legacyTruthy } from "../api/request-json.js";
import { readJsonFile, writeJsonFile } from "./json-file.js";

const tournament = { live: 40, bracket: 12, table: 8, highlights: 10, stats: 12, final: 15 };
const game = { live: 60, highlights: 10, stats: 12, versus: 10, records: 10 };
const modeValues = new Set(["off", "idle", "always"]);

function mode(value: unknown, fallback: string): string {
  return typeof value === "string" && modeValues.has(value) ? value : fallback;
}

function normalizeProfile(profile: Record<string, unknown>, durations: Record<string, number>, keys: string[]) {
  const orderInput = profile.order;
  const order = Array.isArray(orderInput) ? orderInput : orderInput !== null && typeof orderInput === "object"
    ? Object.values(orderInput) : [orderInput];
  const known = order.filter((key): key is string => typeof key === "string" && keys.includes(key));
  const overrides = jsonObject(profile.slides);
  const slides = Object.fromEntries(Object.entries(durations).map(([key, fallback]) => {
    const item = jsonObject(overrides[key]);
    const value = item.seconds;
    const numeric = typeof value === "number" || (typeof value === "string" &&
      /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()));
    const seconds = numeric && Number.isFinite(Number(value)) ? Math.round(Number(value)) : fallback;
    return [key, { on: item.on == null || legacyTruthy(item.on), seconds: Math.max(3, Math.min(300, seconds)) }];
  }));
  return { order: [...new Set([...known, ...keys])], slides };
}

export function normalizeDisplaySlides(value: unknown) {
  const input = jsonObject(value);
  const gameInput = jsonObject(input.game);
  return {
    ...normalizeProfile(input, tournament, ["live", "bracket", "table", "highlights", "stats"]),
    board_mode: mode(input.board_mode, "idle"),
    game: { ...normalizeProfile(gameInput, game, Object.keys(game)), mode: mode(gameInput.mode, "always") },
  };
}

export async function loadDisplaySlides(directory: string) {
  return normalizeDisplaySlides(await readJsonFile(join(directory, "display_slides.json")));
}

export async function saveDisplaySlides(directory: string, value: unknown) {
  const settings = normalizeDisplaySlides(value);
  await writeJsonFile(join(directory, "display_slides.json"), settings, 2);
  return settings;
}
