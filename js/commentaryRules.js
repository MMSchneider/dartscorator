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

(function (root) {
  "use strict";

  const fields = new Set((
    "game.mode game.startScore game.startMode game.finishMode turn.score turn.misses turn.hits turn.hits.0 turn.triples turn.doubles turn.innerBulls turn.distinctMultipliers turn.t20Count turn.bust turn.legWon turn.activeSeconds turn.cricketMarks turn.cricketTargetsClosed " +
    "player.canWinMatchThisTurn player.firstNineAverage player.recentFiveAverage player.matchAverage player.checkoutRate player.trebleRate player.missRate player.bustRate player.scoreDeviation player.sameScoreStreak player.legTriples player.legDarts player.legAverage player.averageChangeLast3Turns player.lowScoreStreak player.tonStreak player.isNewPersonalBestVisit player.historicalDarts player.averageVsHistorical player.consecutiveMisses player.bustStreak player.remaining player.turnsAtSameRemaining player.leadOverNearestOpponent player.deficitToLeader player.justTookLead player.legWinStreak player.cricketPointsLead " +
    "leg.checkoutScore leg.finalHit leg.finalVisitDarts leg.winnerDarts leg.winnerMaxDeficit match.activePlayerCount match.remainingGap match.bothOnCheckout match.isDecidingLeg match.completedLegs match.isWhitewash match.winnerLegs match.idleSeconds match.elapsedMinutes"
  ).split(" "));
  const events = new Set(["turn_completed", "turn_started", "leg_started", "leg_won", "set_won", "match_won", "turn_idle", "safe_idle", "score_undone"]);
  const modes = new Set(["all", "x01", "cricket", "connect4", "around"]);
  const operators = new Set(["eq", "gte", "lte", "gt", "lt", "between", "in"]);
  const tokens = new Set("player opponent score average personalAverage remaining checkout leg set darts dartsThrown scoreDifference matchDuration consecutiveMisses".split(" "));
  const placeholder = /\{([A-Za-z]+)\}/g;
  const negative = /^(three_misses|one_point|very_low_score|low_score|three_single_ones|three_single_fives|low_average|average_under_30|average_declining|three_low_visits|long_leg|score_drought|bust|bust_streak|stuck_on_double_one|missed_|double_trouble|large_deficit|slow_turn|very_slow_turn|cricket_no_marks)/;
  const contextual = /^(low_average|average_|above_own_average|long_leg|large_lead|large_deficit|neck_and_neck|cricket_point_lead|long_match)/;
  const read = (input, key) => key.split(".").reduce((value, part) => value?.[part], input);

  function unsupported(rule) {
    if (rule.id === "undo" || rule.event === "score_undone") return "Corrections invalidate commentary without generating another remark.";
    const invalid = rule.conditions.filter((condition) => !fields.has(condition.field));
    return invalid.length ? "Metric unavailable: " + invalid.map((condition) => condition.field).join(", ") : "";
  }

  function validate(library) {
    if (library?.schemaVersion !== 1 || !Array.isArray(library.rules) || !library.rules.length || library.rules.length > 250) {
      throw new Error("Expected a version 1 library with 1–250 rules.");
    }
    const ids = new Set();
    for (const rule of library.rules) {
      if (!rule || typeof rule.id !== "string" || !/^[a-z0-9_-]{1,64}$/.test(rule.id) || ids.has(rule.id)) {
        throw new Error("Every rule needs a unique lowercase ID.");
      }
      const bad = (message) => { throw new Error(rule.id + ": " + message); };
      ids.add(rule.id);
      if (typeof rule.category !== "string" || !rule.category.trim() || rule.category.length > 40) bad("Invalid category.");
      if (rule.enabled !== undefined && typeof rule.enabled !== "boolean") bad("Enabled must be true or false.");
      if (rule.combination !== undefined && !["all", "any"].includes(rule.combination)) bad("Unknown condition grouping.");
      if (rule.relevance !== undefined && !["immediate", "recent", "context", "evergreen", "milestone"].includes(rule.relevance)) bad("Unknown relevance.");
      if (rule.sentiment !== undefined && !["positive", "neutral", "negative"].includes(rule.sentiment)) bad("Unknown sentiment.");
      if (!events.has(rule.event) || !Array.isArray(rule.gameModes) || !rule.gameModes.length || rule.gameModes.some((m) => !modes.has(m))) bad("Unknown event or game mode.");
      if (!Array.isArray(rule.conditions) || rule.conditions.length > 24 ||
        rule.conditions.some((c) => !c || !/^(?:[a-zA-Z][a-zA-Z0-9]*)(?:\.[a-zA-Z0-9]+){1,3}$/.test(c.field) ||
          !operators.has(c.operator) || !Object.hasOwn(c, "value") ||
          (["gte", "lte", "gt", "lt"].includes(c.operator) && !Number.isFinite(c.value)) ||
          (["in", "between"].includes(c.operator) && !Array.isArray(c.value)) ||
          (c.operator === "between" && (c.value.length !== 2 || !c.value.every(Number.isFinite))))) bad("Invalid condition.");
      if (!Number.isFinite(rule.priority) || rule.priority < 0 || rule.priority > 100 ||
        !Number.isFinite(rule.probability) || rule.probability < 0 || rule.probability > 1 ||
        !Number.isInteger(rule.minimumHumourLevel) || rule.minimumHumourLevel < 0 || rule.minimumHumourLevel > 4 ||
        !Number.isFinite(rule.cooldownSeconds) || rule.cooldownSeconds < 0 || rule.cooldownSeconds > 3600 ||
        !Number.isFinite(rule.expiresAfterSeconds) || rule.expiresAfterSeconds < 1 || rule.expiresAfterSeconds > 1200) bad("Invalid priority, probability, humour, cooldown or expiration.");
      const groups = Array.isArray(rule.announcements) ? [rule.announcements]
        : Object.values(rule.announcements ?? {}).flatMap((group) => [group?.named ?? [], group?.anonymous ?? []]);
      if (!groups.some((group) => Array.isArray(group) && group.length) ||
        groups.some((group) => !Array.isArray(group) || group.length > 15 || group.some((text) =>
          typeof text !== "string" || !text.trim() || text.length > 400 ||
          [...text.matchAll(placeholder)].some((match) => !tokens.has(match[1])) ||
          /[{}]/.test(text.replace(placeholder, ""))))) bad("Invalid announcement text or placeholder.");
    }
    return library;
  }

  function conditionMatches(metrics, condition) {
    const left = read(metrics, condition.field);
    const right = condition.value;
    if (left === undefined || left === null) return null;
    switch (condition.operator) {
      case "eq": return Array.isArray(left) ? Array.isArray(right) && left.length === right.length && left.every((v, i) => v === right[i]) : left === right;
      case "in": return right.includes(left);
      case "gte": return Number.isFinite(left) && left >= right;
      case "lte": return Number.isFinite(left) && left <= right;
      case "gt": return Number.isFinite(left) && left > right;
      case "lt": return Number.isFinite(left) && left < right;
      case "between": return Number.isFinite(left) && left >= right[0] && left <= right[1];
      default: return false;
    }
  }

  function variants(rule, language, names) {
    if (Array.isArray(rule.announcements)) {
      return language === "en" ? rule.announcements.filter((text) => names || !/\{(?:player|opponent)\}/.test(text)) : [];
    }
    const group = rule.announcements?.[language];
    return names ? [...(group?.named ?? []), ...(group?.anonymous ?? [])] : group?.anonymous ?? [];
  }

  function textFor(template, values, language, names) {
    let missing = false;
    const text = template.replace(placeholder, (_, key) => {
      const value = values[key];
      if ((!names && ["player", "opponent"].includes(key)) || value === undefined || value === null || value === "") {
        missing = true;
        return "";
      }
      return typeof value === "number" ? new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(value) : String(value);
    });
    return missing || /[{}\p{C}]/u.test(text) ? null : text.trim().slice(0, 512);
  }

  function evaluate(library, event, settings) {
    return library.rules.filter((rule) => rule.event === event.type).map((rule) => {
      const sentiment = rule.sentiment ?? (negative.test(rule.id) ? "negative" : "neutral");
      const relevance = rule.relevance ?? (rule.event === "safe_idle" ? (rule.conditions.some((c) => c.field !== "match.idleSeconds") ? "context" : "evergreen")
        : ["leg_won", "set_won", "match_won", "leg_started"].includes(rule.event) ? "milestone" : contextual.test(rule.id) ? "recent" : "immediate");
      const reason = unsupported(rule) || (rule.enabled === false || settings.disabledRules?.includes(rule.id) ? "Disabled"
        : !rule.gameModes.includes("all") && !rule.gameModes.includes(event.mode) ? "Other game mode"
        : rule.minimumHumourLevel > settings.humour ? "Humour level"
        : sentiment === "negative" && (!settings.negative || settings.optOut?.includes(event.player)) ? "Negative remarks disabled"
        : settings.categories?.length && !settings.categories.includes(rule.category) ? "Category disabled"
        : !settings.comparisons && /historical|own_average|personal_best/.test(rule.id) ? "Personal comparisons disabled"
        : "");
      if (reason) return { rule, reason };
      const checks = rule.conditions.map((c) => conditionMatches(event.metrics, c));
      const passes = rule.combination === "any" ? checks.some((check) => check === true) : checks.every((check) => check === true);
      if (!passes || (rule.minimumDarts && (event.metrics?.player?.legDarts ?? 0) < rule.minimumDarts)) {
        return { rule, reason: checks.includes(null) ? "Missing metric" : "Conditions or sample size" };
      }
      const texts = variants(rule, settings.language, settings.names).map((line) => textFor(line, event.values ?? {}, settings.language, settings.names)).filter(Boolean);
      return { rule, relevance, sentiment, texts, reason: texts.length ? "" : "No usable translation or placeholders" };
    });
  }

  function selector(random = Math.random) {
    const last = new Map();
    const phrases = new Map();
    const counts = new Map();
    const negativeLast = new Map();
    const negativeCounts = new Map();
    return (evaluations, event, now = Date.now(), options = {}) => {
      const eligible = evaluations.filter(({ rule, reason, texts, sentiment }) => {
        if (sentiment === "negative" && ((negativeCounts.get(event.player) ?? 0) >= 2 ||
          (negativeLast.get(event.player) ?? -Infinity) + 90000 > now)) return false;
        if (reason || !texts.some((text) => (phrases.get(text) ?? -Infinity) + 900000 <= now)) return false;
        const key = rule.id + ":" + event.player;
        if ((last.get(rule.id) ?? -Infinity) + 1000 * (rule.globalCooldownSeconds ?? 0) > now ||
          (last.get(key) ?? -Infinity) + rule.cooldownSeconds * 1000 > now ||
          (counts.get(rule.id) ?? 0) >= (rule.maxPerMatch ?? Infinity) ||
          (counts.get(rule.id + ":" + event.leg) ?? 0) >= (rule.maxPerLeg ?? Infinity)) return false;
        return options.ignoreProbability || random() < rule.probability;
      });
      if (!eligible.length) return null;
      const priority = Math.max(...eligible.map(({ rule }) => rule.priority));
      const top = eligible.filter(({ rule }) => rule.priority === priority);
      let weight = random() * top.reduce((sum, { rule }) => sum + (rule.probability || 1), 0);
      const choice = top.find(({ rule }) => (weight -= rule.probability || 1) <= 0) ?? top.at(-1);
      const texts = choice.texts.filter((text) => (phrases.get(text) ?? -Infinity) + 900000 <= now);
      const text = texts[Math.floor(random() * texts.length)];
      return { ...choice, text, alternatives: texts, commit(playedAt = now, spokenText = text) {
        if (choice.sentiment === "negative") {
          negativeLast.set(event.player, playedAt);
          negativeCounts.set(event.player, (negativeCounts.get(event.player) ?? 0) + 1);
        }
        last.set(choice.rule.id, playedAt);
        last.set(choice.rule.id + ":" + event.player, playedAt);
        phrases.set(spokenText, playedAt);
        for (const key of [choice.rule.id, choice.rule.id + ":" + event.leg]) counts.set(key, (counts.get(key) ?? 0) + 1);
      } };
    };
  }

  const api = { validate, evaluate, unsupported, variants, textFor, selector, conditionMatches, fields: [...fields], events: [...events], modes: [...modes], operators: [...operators] };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CommentaryRules = api;
})(globalThis);
