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

/** Persist game results, mode-specific details and career counters together. */
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { jsonObject } from "../api/request-json.js";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyRound as rounded, legacyText } from "../services/legacy-scalars.js";
import { validPoint } from "./throw-heatmaps.js";
import { careerCounters, gameAverageScale, nonCareerGameTypes } from "./career-statistics.js";

/** Validate optional per-game combinations without rejecting results from older scorers. */
function signatureCounts(fields: Record<string, unknown>, darts: number): number[] | null {
  const values = jsonObject(fields.signatureVisits);
  const counts = ["classic", "shanghai", "champagne", "big_fish"].map(key => values[key]);
  if (!counts.every((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)) return null;
  return counts.reduce((sum, n) => sum + n, 0) * 3 <= darts ? counts : null;
}

/** Map persisted counters to the field names sent by the scorer. */
const statFields = {
  total_game_points: "currentTotalGamePoints",
  highest_total: "currentHighestTotal",
  checkout_opportunities: "currentCheckoutOpportunities",
  checkout_quote: "currentCheckoutQuote",
  successful_checkouts: "currentSuccessfulCheckouts",
  game_average: "currentGameAverage",
  game_throws: "currentGameThrows",
  legs_played: "currentNumberOfLegsPlayed",
  sets_played: "currentNumberOfSetsPlayed",
  legs_lost: "currentNumberOfLegsLost",
  sets_lost: "currentNumberOfSetsLost",
  legs_won: "currentNumberOfLegsWon",
  sets_won: "currentNumberOfSetsWon",
  game_won: "currentNumberOfGamesWon",
  game_lost: "currentNumberOfGamesLost",
  num_180s: "currentNumberOf180s",
  num_140s: "currentNumberOf140s",
  num_100plus: "currentNumberOf100plus",
  num_60plus: "currentNumberOf60plus",
} as const;
const decimalScales: Readonly<Record<string, number>> = { checkout_quote: 100, game_average: gameAverageScale };
const requiredGameFields = ["gameId", "gameType", "gameFormat", "checkinRule", "checkoutRule", "numSets", "numLegs", "winnerId"];
type GameStats = Record<keyof typeof statFields, number>;

function numeric(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" ||
      !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function numberField(value: unknown): number {
  return numeric(value) ?? 0;
}

function resultDate(value: unknown, fallback: Date): Date {
  if (typeof value !== "string" || !value.trim()) return fallback;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function utcText(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function gameStats(input: Record<string, unknown>): GameStats {
  return Object.fromEntries(Object.entries(statFields).map(([field, source]) => [
    field, rounded(numberField(input[source]) * (decimalScales[field] ?? 1)),
  ])) as GameStats;
}

function targets(input: unknown) {
  const hits = jsonObject(input);
  return Object.fromEntries([20, 19, 18, 17, 16, 15, 25].map(target => [
    target, Math.max(0, Math.min(100000, Math.trunc(numberField(hits[target])))),
  ]));
}

// The counters of one player of a Dart Royale game (js/royale.js newStats) and the achievements that are known
const royaleCounters = [
  "turns", "darts", "normalThrows", "normalHits", "challenges", "challengesWon", "longestStreak", "busts", "banks", "continues",
  "bigContinues", "potBanked", "potLost", "highestPot", "highestBank", "pointsGained", "pointsLost", "pointsStolen", "pointsStolenFrom",
  "pointsGiven", "freezes", "freezePotMax", "prisons", "shieldsUsed", "secondChancesUsed", "lockHeld", "duelsWon", "duelsLost",
  "positiveInTurnMax", "minigames", "minigamesWon", "minigamesLost", "minigamesDrawn", "minigamePoints", "minigameDarts", "minigameHits",
];
const royaleAchievements = ["gambler", "banker", "thief", "jailbird", "iceCold", "lucky", "arcade", "unbeaten", "ropeMaster", "bossSlayer", "treasureCollector"];

/** Only the known counters are stored, as limited whole numbers; the cards are counted per type of card. */
function royaleStats(input: unknown) {
  const stats = jsonObject(input);
  const counters = Object.fromEntries(royaleCounters.map(name => [name, Math.max(0, Math.min(1_000_000, Math.trunc(numberField(stats[name]))))]));
  const cards = Object.fromEntries(Object.entries(jsonObject(stats.cards)).slice(0, 40)
    .filter(([name]) => /^[A-Za-z0-9]{1,20}$/.test(name))
    .map(([name, count]) => [name, Math.max(0, Math.min(100_000, Math.trunc(numberField(count))))]));
  // played and won per minigame (the Minigame Arcade and the minigame cards of Dart Royale)
  const minigameKinds = Object.fromEntries(Object.entries(jsonObject(stats.minigameKinds)).slice(0, 40)
    .filter(([name]) => /^[A-Za-z0-9]{1,30}$/.test(name))
    .map(([name, entry]) => {
      const kind = jsonObject(entry);
      return [name, { played: Math.max(0, Math.min(100_000, Math.trunc(numberField(kind.played)))), won: Math.max(0, Math.min(100_000, Math.trunc(numberField(kind.won)))) }];
    }));
  const achievements = Array.isArray(stats.achievements) ? stats.achievements.filter(name => royaleAchievements.includes(String(name))) : [];
  return { ...counters, cards, minigameKinds, achievements };
}

function careers(old: Record<string, SQLOutputValue>, row: GameStats, fields: Record<string, unknown>) {
  const counters = Object.entries(careerCounters).map(([column, stat]) => numberField(old[column]) + row[stat]);
  const opportunities = numberField(old.allTimeCheckoutOpportunities) + row.checkout_opportunities;
  const checkouts = numberField(old.allTimeSuccessfulCheckouts) + row.successful_checkouts;
  const previousGames = numberField(old.allTimeGamesPlayed);
  const games = previousGames + Math.max(1, rounded(numberField(fields.currentNumberOfGamesPlayed)));
  const average = numberField(fields.currentGameAverage);
  return [
    ...counters,
    Math.max(numberField(old.allTimeHighestTotal), row.highest_total),
    opportunities > 0 ? rounded(checkouts / opportunities * 10000) : 0,
    rounded((numberField(old.allTimeAverage) * previousGames + average * 100) / games),
    games,
  ];
}

/** Record each game and all dependent player rows once in the same transaction. */
export function resultRecorder(db: DatabaseSync) {
  const existing = db.prepare("SELECT 1 FROM game_history WHERE game_id = ?");
  const history = db.prepare(`
    INSERT INTO game_history (
      game_id, game_type, game_format, checkin_rule, checkout_rule, num_sets, num_legs,
      game_start_datetime, game_end_datetime, game_duration, winner_id, tournament_id, tournament_match_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const gameColumns = Object.keys(statFields);
  const stats = db.prepare(`
    INSERT INTO game_player_stats (game_id, player_id, ${gameColumns.join(", ")})
    VALUES (?, ?, ${gameColumns.map(() => "?").join(", ")})
  `);
  const dart = db.prepare(`
    INSERT INTO game_throws (game_id, ordinal, player_id, set_no, leg_no, round_no, segment, multiplier, hit_x, hit_y)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const signatures = db.prepare("INSERT INTO signature_visits (result_id, classic, shanghai, champagne, big_fish) VALUES (?, ?, ?, ?, ?)");
  const cricket = db.prepare("INSERT INTO cricket_player_stats VALUES (?, ?, ?, ?)");
  const royale = db.prepare("INSERT INTO royale_player_stats VALUES (?, ?, ?, ?)");
  const minigames = db.prepare("INSERT INTO royale_minigame_records VALUES (?, ?)");
  const player = db.prepare("SELECT * FROM players WHERE id = ?");
  const careerColumns = [...Object.keys(careerCounters), "allTimeHighestTotal", "allTimeCheckoutQuote", "allTimeAverage", "allTimeGamesPlayed"];
  const career = db.prepare(`UPDATE players SET ${careerColumns.map(column => column + " = ?").join(", ")} WHERE id = ?`);
  const average = db.prepare(`
    INSERT INTO player_averages (player_id, player_name, game_id, date_time, game_average) VALUES (?, ?, ?, ?, ?)
  `);

  return (info: Record<string, unknown>, players: unknown[], tournament?: { id: number; matchId: number }) => {
    for (const field of requiredGameFields) {
      if (info[field] == null || info[field] === "") throw new HttpError(400, `Missing game field: ${field}`);
    }
    const id = legacyText(info.gameId);
    if (Buffer.byteLength(id) > 50) throw new HttpError(400, "Game id is too long");
    const gameType = legacyText(info.gameType);
    const end = resultDate(info.gameEndDateTime, new Date());
    const start = resultDate(info.gameStartDateTime, end);
    const duration = Math.max(0, rounded(numeric(info.gameDuration) ??
      (Math.floor(end.getTime() / 1000) - Math.floor(start.getTime() / 1000))));
    const winner = rounded(numberField(info.winnerId));

    function record() {
      if (existing.get(id)) return { status: "duplicate", players: 0 };
      history.run(id, gameType, legacyText(info.gameFormat), legacyText(info.checkinRule), legacyText(info.checkoutRule),
        rounded(numberField(info.numSets)), rounded(numberField(info.numLegs)),
        utcText(start), utcText(end), duration, winner > 0 ? winner : null, tournament?.id ?? null, tournament?.matchId ?? null);
      if ((gameType === "royale" || gameType === "arcade") && Array.isArray(info.minigameRecords) && info.minigameRecords.length) {
        const records = info.minigameRecords.filter((entry) => {
          const record = jsonObject(entry);
          const game = jsonObject(record.game);
          return Number.isInteger(game.id) && game.done === true && Array.isArray(game.inputs) && game.inputs.length <= 1200
            && Array.isArray(game.players) && game.players.length >= 2 && game.players.length <= 8 && Boolean(record.outcome);
        });
        if (records.length) minigames.run(id, JSON.stringify(records));
      }
      const ordinals = new Set<number>();
      let recorded = 0;
      for (const entry of players) {
        const row = jsonObject(entry);
        const playerIdText = legacyText(row.id);
        const playerId = Number(playerIdText);
        if (!/^\d+$/.test(playerIdText) || playerId <= 0 || !Number.isSafeInteger(playerId) ||
            row.playerStats === null || typeof row.playerStats !== "object") continue;
        const current = player.get(playerId);
        if (!current) continue;
        const fields = jsonObject(row.playerStats);
        const values = gameStats(fields);
        const result = stats.run(id, playerId, ...Object.values(values));
        // Old clients have no log. A bust can charge more darts than were physically thrown.
        // Validate the entire submitted log inside the result transaction, including duplicate ordinals.
        if (fields.dartLog !== undefined) {
          const log = fields.dartLog;
          if (!Array.isArray(log) || log.length > values.game_throws) throw new HttpError(400, "Invalid dart count");
          for (const item of log) {
            if (!Array.isArray(item) || (item.length !== 6 && (item.length !== 8 || !validPoint(item[6], item[7]))) ||
                !item.slice(0, 6).every(Number.isSafeInteger) ||
                item.slice(0, 4).some(n => n < 1)) throw new HttpError(400, "Invalid dart record");
            const [ordinal, set, leg, round, segment, multiplier] = item;
            if (ordinals.has(ordinal) || segment < 0 || (segment > 20 && segment !== 25) ||
                multiplier < 1 || multiplier > (segment === 0 ? 1 : segment === 25 ? 2 : 3))
              throw new HttpError(400, "Invalid dart sequence or segment");
            ordinals.add(ordinal);
            dart.run(id, ordinal, playerId, set, leg, round, segment, multiplier, item[6] ?? null, item[7] ?? null);
          }
        }
        if (!nonCareerGameTypes.includes(gameType)) {
          const counts = signatureCounts(fields, values.game_throws);
          if (counts) signatures.run(result.lastInsertRowid, ...counts);
        }
        if (gameType === "cricket") {
          cricket.run(id, playerId, Math.max(0, rounded(numberField(row.cricketMarks))), JSON.stringify(targets(row.cricketTargetHits)));
        }
        if (gameType === "royale" || gameType === "arcade") {
          royale.run(id, playerId, Math.max(0, Math.min(100_000, rounded(numberField(row.royaleBanked)))), JSON.stringify(royaleStats(row.royaleStats)));
        }
        if (!nonCareerGameTypes.includes(gameType)) {
          career.run(...careers(current, values, fields), playerId);
          average.run(playerId, legacyText(row.name ?? current.name), id, utcText(end),
            Math.fround(numberField(fields.currentGameAverage)));
        }
        recorded++;
      }
      return { status: "recorded", players: recorded };
    }

    return db.isTransaction ? record() : writeTransaction(db, record);
  };
}
