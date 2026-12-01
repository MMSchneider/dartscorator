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

const assert = require("node:assert/strict");
const rules = require("../../js/commentaryRules.js");
const metrics = require("../../js/commentaryMetrics.js");
const stock = require("../../dartscorator_commentary_rules.json");
const german = require("../../commentary/german.json");
const { cacheKey, cleanSettings } = require("../../commentary/server.js");

assert.equal(rules.validate(stock).rules.length, 83);
assert.equal(Object.keys(german).length, stock.rules.length);
assert.equal(cleanSettings({}).enabled, false);
assert.equal(cleanSettings({ humour: 200 }).humour, 4);

const settings = { ...cleanSettings({}), enabled: true };
const profile = (name, score, id) => ({ id, name, score, legThrows: 15, legAverage: 72,
  playerStats: { allTimeThrows: 300, allTimeAverage: 54, allTimeHighestTotal: 160 } });
const game = { gameType: "501", currentPlayerIndex: 0, gameId: "match-1", currentLeg: 1, currentSet: 1, currentSnapshotIndex: 6,
  initialScore: 501, checkoutRule: "Double", players: [profile("Alex", 180, 42), profile("Sam", 330, 43)],
  throwStats: [[null, [0, 0, 3]]], numLegs: 1, numSets: 1 };
const captured = metrics.capture(game, "turn_completed", { score: 180, darts: ["T20", "T20", "T20"], activeSeconds: 4 });
game.players[0].score = 20;
const event = metrics.enrich({ ...captured, epoch: 0, sequence: 1 }, []);
assert.equal(event.player, "42");
assert.equal(event.metrics.player.remaining, 180);
assert.equal(event.metrics.player.leadOverNearestOpponent, 150);
assert.equal(event.metrics.turn.t20Count, 3);
assert.equal(event.metrics.player.isNewPersonalBestVisit, true);
assert.equal(event.metrics.turn.hits[0], "T20");
assert.equal(event.rating, "above personal average");
assert.equal(metrics.rating(6, 100, 300, 54), "insufficient sample");
assert.equal(metrics.rating(15, 40, 300, 58), "below personal average");

const choices = rules.evaluate(stock, event, settings);
assert.ok(choices.filter((item) => !item.reason).length > 1);
const choose = rules.selector(() => 0);
const selected = choose(choices, event, 1000);
assert.equal(selected.rule.id, "score_180");
assert.ok(selected.text);
selected.commit(5000);
assert.equal(choose(choices.filter((item) => item.rule.id === "score_180"), event, 6000), null);
const samePhrase = [{ ...selected, rule: { ...selected.rule, id: "fresh_rule" }, texts: [selected.text] }];
assert.equal(choose(samePhrase, event, 6000), null);
assert.equal(rules.selector(() => 0.99)([{ ...selected, rule: { ...selected.rule, probability: 0.1 }, texts: [selected.text] }], event, 5000), null);

const scoreRule = stock.rules.find((rule) => rule.id === "score_180");
const bilingual = { schemaVersion: 1, rules: [{ ...scoreRule, announcements: {
  en: { named: ["{player} hit {score}!"], anonymous: ["That is {score}!"] },
  de: { named: ["{player} wirft {score}!"], anonymous: ["Das sind {score} Punkte!"] },
} }] };
rules.validate(bilingual);
assert.deepEqual(rules.evaluate(bilingual, event, { ...settings, language: "de" })[0].texts, ["Das sind 180 Punkte!"]);
assert.deepEqual(rules.evaluate(bilingual, event, { ...settings, names: true })[0].texts, ["Alex hit 180!", "That is 180!"]);
assert.equal(rules.textFor("Hello {player}", { player: "Alice" }, "en", false), null);
assert.equal(rules.textFor("{remaining} left", {}, "en", true), null);
assert.equal(rules.conditionMatches({ player: {} }, { field: "player.remaining", operator: "lte", value: 40 }), null);
assert.throws(() => rules.validate({ ...bilingual, rules: [{ ...scoreRule, probability: 2 }] }), /probability/);
assert.match(rules.unsupported(stock.rules.find((rule) => rule.id === "missed_match_darts")), /Metric unavailable/);
const missed = metrics.enrich(metrics.capture(game, "turn_completed", { score: 0, darts: [0, 0, 0] }), []);
const guarded = rules.evaluate(stock, missed, { ...settings, humour: 4, negative: true, optOut: ["42"] });
assert.equal(guarded.find((item) => item.rule.id === "three_misses").reason, "Negative remarks disabled");
assert.equal(metrics.enrich(metrics.capture(game, "turn_completed", { score: 0, bust: true, darts: ["D20"] }), []).metrics.turn.score, null);

const candidate = { choice: selected, event, expiresAt: 15000, configKey: "en:v1" };
const current = { matchId: event.matchId, leg: event.leg, sequence: 1, epoch: 0, configKey: "en:v1", latest: () => event };
assert.equal(metrics.stillRelevant(candidate, current, 9000), true);
for (const update of [{ sequence: 2 }, { epoch: 1 }, { matchId: "next-match" }, { leg: "1:2" }, { configKey: "de:v2" }]) {
  assert.equal(metrics.stillRelevant(candidate, { ...current, ...update }, 9000), false);
}
assert.equal(metrics.stillRelevant(candidate, current, 15000), false);
const recent = { ...candidate, expiresAt: 120000, choice: { relevance: "recent", rule: {
  conditions: [{ field: "player.legAverage", operator: "lt", value: 75 }],
} } };
assert.equal(metrics.stillRelevant(recent, { ...current, sequence: 5 }, 90000), true);
const improved = { ...event, metrics: { player: { legAverage: 90 } } };
assert.equal(metrics.stillRelevant(recent, { ...current, sequence: 5, latest: () => improved }, 90000), false);
const idle = { ...candidate, event: { ...event, type: "turn_idle", activity: 8 } };
assert.equal(metrics.stillRelevant(idle, { ...current, activity: 9 }, 9000), false);

const voice = { id: "voice-a", provider: "piper", model: "m1", revision: "r1" };
const key = cacheKey("Score!", "en", voice);
assert.equal(cacheKey("Score!", "en", voice), key);
for (const other of [{ id: "voice-b" }, { provider: "kokoro" }, { model: "m2" }, { revision: "r2" }]) {
  assert.notEqual(cacheKey("Score!", "en", { ...voice, ...other }), key);
}
assert.notEqual(cacheKey("Score!", "de", voice), key);
assert.notEqual(cacheKey("New score!", "en", voice), key);
console.log("Commentary rules, metrics, relevance and cache keys passed");
