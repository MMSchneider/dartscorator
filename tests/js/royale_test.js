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

// Tests of js/royale.js (the rules engine of Dart Royale): the deck and the presets, every card, the turn and the end of the game,
// undo / redo (a copy of the state replays the same cards) and random games that must always end in a consistent state.
//   node tests/js/royale_test.js
"use strict";

const assert = require("assert");
const R = require("../../js/royale.js");

let checks = 0;
const check = (condition, message) => {
  checks++;
  assert.ok(condition, message);
};
const equal = (actual, expected, message) => {
  checks++;
  assert.deepStrictEqual(actual, expected, message);
};

// A minigame in the middle of a game: the bot confirms, throws (aimed or random), takes the decisions and continues. Returns true when it acted.
const F = require("./minigames_fuzz.js");
function miniStep(g, a, rand, skill = 0.6) {
  if (!a.mini) return false;
  if (a.mustRetrieve) R.retrieved(g);
  else if (a.mini.canReady) R.miniReady(g);
  else if (a.mini.canContinue) R.miniContinue(g);
  else if (a.canThrow) R.dart(g, F.botDart(R.Minigames.view(g.mini.m), rand, skill));
  else {
    const options = [...a.mini.choices.map((c) => [c.action, c.payload]), ...a.mini.buttons.filter((b) => b.enabled !== false).map((b) => [b.id, b.payload])];
    if (!options.length) throw new Error(`stuck in the minigame ${g.mini.key}`);
    const [name, payload] = options[Math.floor(rand() * options.length)];
    R.miniAction(g, name, payload);
  }
  return true;
}
const people = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `P${i + 1}` }));
// A game with a prepared deck: the cards are drawn in the order of the list (the first one is the first number card of the turn)
const game = (config, players, cards, starter = 0) => R.newGame(config, people(players), 7, starter, cards.slice().reverse());
// A dart; the darts of the player are taken out of the board first, so the tests do not care about the third dart
const dart = (g, n, m = "S") => {
  if (g.retrieve) R.retrieved(g);
  return R.dart(g, { n, m });
};
// Tests that exercise scoring alone acknowledge retrieval before a turn decision.
const bank = (g) => { if (g.retrieve) R.retrieved(g); return R.bank(g); };
const cont = (g) => { if (g.retrieve) R.retrieved(g); return R.next(g); };
const player = (g, i = 0) => g.players[i];

// ---------------------------------------------------------------- deck and presets
{
  const classic = R.normalizeConfig({ minigames: { frequency: "off" } }); // the deck of the rules without minigame cards
  const deck = R.deckOf(classic);
  equal(deck.length, 200, "the classic deck has 200 cards");
  equal(deck.filter((c) => c.startsWith("number:")).length, 120, "120 number cards");
  for (let n = 1; n <= 20; n++) equal(deck.filter((c) => c === `number:${n}`).length, 6, `six cards of ${n}`);
  equal(R.BULL, 25, "bull");
  const count = (type) => classic.cards[type];
  equal([count("bull"), count("doubleHit"), count("tripleHit"), count("doubleChallenge"), count("tripleChallenge"), count("wildcard")], [2, 5, 1, 3, 1, 4], "throwing cards");
  equal([count("x2"), count("x3"), count("shield"), count("secondChance"), count("jackpot"), count("insurance"), count("freeze")], [7, 2, 5, 5, 1, 4, 6], "positive cards");
  equal(BONUS(deck), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "one bonus card per value");
  equal([count("prison"), count("tax"), count("halfIt"), count("thief"), count("forcedPlay"), count("highRisk")], [4, 3, 2, 2, 2, 1], "negative cards");
  equal([count("steal5"), count("steal10"), count("duel"), count("robinHood"), count("lock"), count("gift"), count("revenge"), count("gamble")], [3, 1, 2, 1, 1, 1, 1, 0], "interactive cards");

  const share = (config, category) => Object.entries(config.cards).filter(([type]) => R.CARD_TYPES[type].category === category).reduce((sum, [, q]) => sum + q, 0);
  for (const [name, pct] of Object.entries({
    family: [75, 18, 2, 0, 5], classic: [68, 17, 7, 5, 3], casino: [55, 23, 10, 10, 2], expert: [80, 10, 7, 2, 1],
  })) {
    const config = R.normalizeConfig({ preset: name, minigames: { frequency: "off" } });
    equal(R.deckOf(config).length, 200, `${name}: 200 cards`);
    equal(R.CATEGORIES.map((c) => share(config, c) / 2), [...pct, 0], `${name}: the shares of the categories`);
  }
  equal(R.normalizeConfig({ preset: "classic", minigames: { frequency: "off" } }).cards, classic.cards, "classic without minigames is the deck of the rules");
  {
    // the default deck: 120 throwing, 34 positive, 14 negative, 6 freeze, 10 interactive, 12 duel, 4 event cards
    const standard = R.normalizeConfig({});
    equal(R.deckOf(standard).length, 200, "the default deck has 200 cards");
    equal([standard.minigames.frequency, standard.cards.miniDuel, standard.cards.miniEvent], ["balanced", 12, 4], "the default: 12 duel and 4 event cards");
    equal(R.CATEGORIES.map((c) => share(standard, c)), [120, 34, 14, 10, 6, 16], "the default deck by category");
    equal(R.deckOf(standard).filter((c) => c === "miniDuel").length, 12, "the deck holds the duel cards");
    // the minigame frequency presets: 0, 4, 8, 12 and 20 percent, the deck stays at 200 cards, the rest is rebalanced
    equal(["off", "occasional", "balanced", "party", "madness"].map((frequency) => {
      const c = R.normalizeConfig({ minigames: { frequency } });
      return [R.deckOf(c).length, share(c, "minigame"), share(c, "throwing")];
    }), [[200, 0, 136], [200, 8, 128], [200, 16, 120], [200, 24, 112], [200, 40, 96]], "minigame frequency presets");
    equal([R.normalizeConfig({ preset: "family" }).minigames.frequency, share(R.normalizeConfig({ preset: "family" }), "minigame"), share(R.normalizeConfig({ preset: "casino" }), "minigame")], ["occasional", 8, 24], "presets have their own default frequency");
    equal(share(R.normalizeConfig({ preset: "casino", minigames: { frequency: "off" } }), "minigame"), 0, "a chosen frequency beats the one of the preset");
    equal(R.normalizeConfig({ cards: { number: 40, bull: 10 } }).cards.miniDuel, 0, "an explicit deck has no minigame cards unless it lists them");
  }
  const family = R.normalizeConfig({ preset: "family" });
  equal([family.attempts, R.normalizeConfig({ preset: "casino" }).attempts], [3, 1], "attempts of the presets");
  check(["doubleHit", "tripleHit", "doubleChallenge", "tripleChallenge", "highRisk", "steal5", "steal10", "duel", "robinHood", "revenge", "lock", "gift"].every((t) => family.cards[t] === 0), "family: no advanced challenges and no stealing");
  equal([classic.mode, classic.rounds, classic.preset], ["rounds", 10, "classic"], "default: classic, 10 rounds");

  const custom = R.normalizeConfig({ preset: "custom", cards: { number: 40, bull: 10, freeze: 3 }, disabled: ["freeze"] });
  equal([custom.cards.number, custom.cards.bull, custom.cards.freeze, custom.cards.prison], [40, 10, 0, 0], "a custom deck, cards can be switched off");
  equal(R.deckOf(custom).length, 50, "custom deck size");
  equal(R.normalizeConfig({ cards: { number: 0, bull: 0, wildcard: 0 } }).cards.number >= 1, true, "a deck always has a card for the first draw");
  equal(R.normalizeConfig({ rounds: 999, target: 1, lives: 99, attempts: 9 }).rounds, 50, "limits");
  equal(R.normalizeConfig({ handicaps: { 3: { points: 5, attempts: 2 }, x: { points: 1 } } }).handicaps, { 3: { points: 5, attempts: 2 } }, "handicaps of players");
  equal(R.normalizeConfig({ mode: "survival", potLimit: -4 }).potLimit, 0, "no negative pot limit");
  equal(R.allocate(10, [1, 1, 1]), [4, 3, 3], "largest remainder");
  const shares = R.deckShares(classic);
  check(Math.abs(shares.number - 60) < 1e-9, "shares in percent");
}
function BONUS(deck) {
  return deck.filter((c) => c.startsWith("bonus:")).map((c) => Number(c.split(":")[1])).sort((a, b) => a - b);
}

// Starting and banking a turn must leave the mix and order of Continue cards intact.
{
  const g = R.newGame({ rounds: 10, tiebreak: "shared" }, people(3), 29);
  const deck = g.deck.slice();
  equal(deck.length, 200, "the first opening target does not consume a card from the configured deck");
  for (let turn = 0; turn < 23; turn++) {
    dart(g, g.challenge.target);
    if (g.retrieve) R.retrieved(g);
    check(R.bank(g).ok, "bank without drawing a card");
  }
  equal(g.deck, deck, "banking 23 opening targets leaves the Continue deck untouched");
  equal(g.discard, [], "opening targets do not accumulate in the discard pile");
  dart(g, g.challenge.target);
  if (g.retrieve) R.retrieved(g);
  const replay = R.restoreMinigames(R.clone(g));
  const next = R.parseCard(g.deck.at(-1));
  check(R.next(g).ok && R.next(replay).ok, "Continue draws one card");
  equal([g.card, replay.card], [next, next], "Continue draws the same shuffled card after restoration");
}

// Upgrade a saved shared deck without replacing the active card, changing scores or adding cards.
{
  const g = game({}, 2, ["number:7", "bonus:4", "number:3", "number:5"]);
  dart(g, 7);
  cont(g);
  g.discard.push(g.deck.pop());
  g.version = 1;
  const saved = R.clone(g);
  const restored = R.restoreMinigames(g);
  equal([restored.version, restored.current, restored.phase, restored.card, restored.pot], [2, saved.current, saved.phase, saved.card, saved.pot], "restore keeps the current turn intact");
  equal([...restored.deck].sort(), [...saved.deck, ...saved.discard].sort(), "only the remaining and discarded cards are shuffled");
  equal(restored.discard, [], "the discarded number targets rejoin the deck");
  equal(R.restoreMinigames(R.clone(saved)), restored, "the old checkpoint always migrates to the same shuffled deck");
  equal(R.restoreMinigames(R.clone(restored)), restored, "loading a migrated checkpoint does not shuffle again");
  check(bank(restored).ok, "the active player can bank the saved pot");
  equal(restored.deck.length, 3, "the next opening target leaves the repaired deck alone");
}

// ---------------------------------------------------------------- challenges and rewards
{
  const g = game({}, 2, ["number:7", "number:5", "number:3", "number:9"]);
  equal([g.phase, g.card.type, g.card.value, g.pot, g.current], ["THROW", "number", 7, 0, 0], "the first card is a number card");
  equal(R.nextRewards(g), { single: 1, double: 2, triple: 3 }, "first challenge 1 / 2 / 3");
  equal(R.challengeRewards(g), [
    { segment: "single", points: 1 }, { segment: "double", points: 2 }, { segment: "triple", points: 3 },
  ], "a number card shows the pot gain for each ring");
  check(dart(g, 7).ok, "hit");
  equal(R.challengeRewards(g), [], "there is no throwing reward while deciding to bank or continue");
  equal([g.phase, g.pot, g.level], ["DECISION", 1, 1], "a single of the first challenge pays 1");
  cont(g);
  equal(R.nextRewards(g), { single: 2, double: 4, triple: 6 }, "second challenge 2 / 4 / 6");
  dart(g, 5, "D");
  equal(g.pot, 5, "a double of the second challenge pays 4");
  cont(g);
  equal(R.nextRewards(g), { single: 3, double: 6, triple: 9 }, "third challenge 3 / 6 / 9");
  dart(g, 3, "T");
  equal(g.pot, 14, "a triple of the third challenge pays 9");
  equal(player(g).stats.longestStreak, 3, "streak");
  equal(player(g).stats.highestPot, 14, "highest pot");
  bank(g);
  equal([player(g).banked, g.current, g.phase, g.card.value], [14, 1, "THROW", 9], "banked, the next player has a number card");
  equal([g.pot, g.level, g.streak], [0, 0, 0], "a new turn starts empty");
}
{
  // the number on the board does not matter, only the multiplier of the dart; the bull card
  const g = game({}, 1, ["number:7", "bull", "bull"]);
  dart(g, 7, "T");
  equal(g.pot, 3, "a triple of the first challenge pays 3");
  cont(g);
  equal(g.challenge.kind, "bull", "the bull card");
  equal(R.challengeRewards(g), [{ segment: "outerBull", points: 2 }, { segment: "innerBull", points: 4 }], "a bull card only shows the two bull segments");
  check(dart(g, 25, "D").ok, "inner bull");
  equal(g.pot, 3 + 4, "inner bull counts x2 on the second level");
  cont(g);
  check(dart(g, 25, "T").reason === "invalid-dart", "there is no triple bull");
  dart(g, 25);
  equal(g.pot, 7 + 3, "outer bull counts x1");
}
{
  const g = game({ potLimit: 4 }, 1, ["number:7", "doubleHit"]);
  dart(g, 7, "T");
  cont(g);
  equal(R.challengeRewards(g), [{ segment: "complete", points: 1 }], "a multi-hit card shows its completion reward capped by the remaining pot room");
}

// ---------------------------------------------------------------- misses: bust, attempts, shield, second chance
{
  const g = game({}, 2, ["number:7", "bonus:5", "number:4"]);
  dart(g, 7);
  cont(g);
  equal(g.pot, 6, "pot 1 + bonus 5 (the bonus does not raise the reward level)");
  equal(g.level, 1, "special cards do not raise the level");
  g.level = g.level; // unchanged
  cont(g);
  equal(g.card.value, 4, "next card");
  dart(g, 20);
  equal([g.current, player(g).banked, player(g).stats.busts, player(g).stats.potLost], [1, 0, 1, 6], "a miss loses the whole pot and ends the turn");
}
{
  const g = game({ attempts: 3 }, 1, ["number:7", "number:5"]);
  equal(g.challenge.attemptsLeft, 3, "three attempts");
  dart(g, 1);
  dart(g, 2);
  equal([g.phase, g.challenge.attemptsLeft], ["THROW", 1], "the target is still open after two misses");
  dart(g, 7, "D");
  equal([g.phase, g.pot], ["DECISION", 2], "hit with the third dart, the reward is the double of level 1");
}
{
  const g = game({}, 2, ["number:7", "shield", "number:4", "number:6"]);
  dart(g, 7);
  cont(g);
  equal(player(g).shield, true, "shield");
  cont(g);
  dart(g, 1);
  equal([g.phase, g.pot, player(g).shield, g.current, g.streak], ["DECISION", 1, false, 0, 0], "the shield protects the pot and the turn goes on");
  equal(player(g).stats.shieldsUsed, 1, "shield used");
  bank(g);
  equal(player(g).banked, 1, "the pot of the protected turn can be banked");
}
{
  const g = game({}, 1, ["number:7", "secondChance", "number:4"]);
  dart(g, 7);
  cont(g);
  cont(g);
  dart(g, 1);
  equal([g.phase, g.challenge.attemptsLeft, player(g).secondChance], ["THROW", 1, false], "a second chance gives one replacement dart");
  dart(g, 4);
  equal([g.phase, g.pot], ["DECISION", 1 + 2], "hit with the replacement dart");
}
{
  // second chance first, then the shield
  const g = game({}, 2, ["number:7", "secondChance", "shield", "number:4", "number:1"]);
  dart(g, 7);
  cont(g);
  cont(g);
  cont(g);
  dart(g, 20);
  dart(g, 20);
  equal([g.phase, player(g).shield, player(g).secondChance, g.pot], ["DECISION", false, false, 1], "second chance, then the shield");
}
{
  const g = game({}, 1, ["number:7", "shield", "shield"]);
  dart(g, 7);
  cont(g);
  cont(g);
  equal(player(g).shield, true, "shields do not stack");
  equal(g.events.filter((e) => e.type === "shield").pop().already, true, "the second shield is reported as already active");
}
{
  // protection ends with the turn
  const g = game({}, 2, ["number:7", "shield", "number:1"]);
  dart(g, 7);
  cont(g);
  bank(g);
  equal(player(g, 0).shield, false, "the shield ends with the turn");
}

// ---------------------------------------------------------------- special cards
const at = (cards, setup) => {
  const g = game({}, 3, cards);
  if (setup) setup(g);
  return g;
};
{
  // bonus, multipliers, jackpot, pot limit
  const g = game({}, 1, ["number:7", "x2", "x3", "jackpot", "bonus:10"]);
  dart(g, 7, "T");
  cont(g);
  equal(g.pot, 6, "x2");
  cont(g);
  equal(g.pot, 18, "x3");
  cont(g);
  equal(g.pot, 33, "jackpot +15");
  cont(g);
  equal(g.pot, 43, "bonus +10");
  equal(player(g).stats.pointsGained, 43 - 3 + 0, "points gained by cards (not by throwing)");

  const limit = game({ potLimit: 10 }, 1, ["number:7", "x3", "bonus:5"]);
  dart(limit, 7, "T");
  cont(limit);
  equal(limit.pot, 9, "x3 of 3");
  cont(limit);
  equal(limit.pot, 10, "the pot limit");
}
{
  const g = game({}, 1, ["number:7", "number:7", "insurance", "freeze"]);
  dart(g, 7, "T");
  cont(g);
  dart(g, 7, "T");
  equal(g.pot, 9, "pot 3 + 6");
  cont(g);
  equal([player(g).banked, g.pot], [5, 4], "insurance banks five points and the game goes on");
  cont(g);
  equal([player(g).banked, g.pot, g.round], [9, 0, 2], "freeze banks everything and ends the turn");
  equal(player(g).stats.freezePotMax, 4, "freeze statistics");
}
{
  const g = game({}, 2, ["number:7", "prison", "number:3"]);
  dart(g, 7, "T");
  cont(g);
  equal([g.current, player(g).banked, player(g).stats.pointsLost, g.card.value], [1, 0, 3, 3], "prison: the pot is lost and the turn is over");
  equal(player(g).stats.prisons, 1, "prison counted");
}
{
  const g = game({}, 1, ["number:7", "number:7", "bonus:4", "tax", "halfIt", "thief", "thief"]);
  dart(g, 7, "T");
  cont(g);
  dart(g, 7, "T");
  equal(g.pot, 9, "pot 9");
  cont(g);
  equal(g.pot, 13, "bonus takes the pot to 13");
  cont(g);
  equal(g.pot, 10, "tax deducts three");
  cont(g);
  equal(g.pot, 4, "heavy tax deducts six");
  cont(g);
  equal(g.pot, 0, "thief: up to 5, but not more than the pot");
  equal([R.actions(g).canBank, bank(g).reason], [false, "empty-pot"], "thief: an empty pot cannot be banked");
  cont(g);
  equal(g.pot, 0, "a pot is never negative");
}
for (const [type, points, banked] of [["tax", 3, 0], ["halfIt", 6, 0], ["insurance", 5, 1]]) {
  const g = game({}, 2, ["number:7", type, "number:3"]);
  dart(g, 7);
  const result = cont(g);
  equal([g.card.points, g.pot, player(g).banked], [points, 0, banked], `${type} can only move the one point in the pot`);
  const event = result.events.find((e) => e.type === (type === "insurance" ? "bank" : "loss"));
  equal([event.cause, event.amount], [type, 1], `${type} reports the actual point moved`);
  equal([bank(g).reason, R.actions(g).canContinue], ["empty-pot", true], "the player can continue after the pot is emptied");
}
{
  const g = game({}, 1, ["number:7", "forcedPlay", "number:3", "number:2"]);
  dart(g, 7);
  cont(g);
  equal([g.phase, g.mustContinue, R.actions(g).canBank], ["DECISION", true, false], "forced play: banking is not possible");
  check(bank(g).reason === "must-continue", "bank refused");
  cont(g);
  check(dart(g, 3).events.some((e) => e.type === "forcedPlayCleared"), "the completed challenge announces that Forced Play cleared");
  equal([g.mustContinue, R.actions(g).canBank], [false, true], "the challenge was completed: banking is possible again");
}
{
  // the shielded miss does not complete the challenge: forced play goes on
  const g = game({}, 1, ["number:7", "shield", "forcedPlay", "number:3"]);
  dart(g, 7);
  cont(g);
  cont(g);
  cont(g);
  dart(g, 20);
  equal([g.mustContinue, R.actions(g).canBank], [true, false], "a protected miss does not release the player");
}

// ---------------------------------------------------------------- multi hit and other throwing cards
{
  const g = game({}, 1, ["number:7", "doubleHit", "tripleHit"]);
  dart(g, 7);
  cont(g);
  const t = g.challenge.target;
  equal([g.challenge.kind, g.challenge.need], ["multi", 2], "double hit needs two darts");
  const other = t === 20 ? 19 : 20;
  dart(g, t, "T");
  equal([g.phase, g.challenge.done], ["THROW", 1], "one hit is not enough");
  dart(g, t);
  equal([g.phase, g.pot], ["DECISION", 1 + 2 * 2], "two hits: the reward of level 2 times 2, without the multiplier of the segments");
  cont(g);
  const t3 = g.challenge.target;
  dart(g, t3, "D");
  dart(g, t3);
  dart(g, t3, "T");
  equal(g.pot, 5 + 3 * 3, "triple hit: level 3 times 3");
  const m = game({}, 1, ["number:7", "doubleHit"]);
  dart(m, 7);
  cont(m);
  dart(m, m.challenge.target);
  dart(m, 0);
  equal([m.round, player(m).stats.busts], [2, 1], "a miss of the second dart is a bust");
  void other;
}
{
  const g = game({}, 1, ["number:7", "doubleChallenge", "tripleChallenge", "wildcard", "wildcard"]);
  dart(g, 7);
  cont(g);
  check(dart(g, 20).ok, "any single");
  equal(g.round, 2, "a single is a miss for the double challenge");
  const h = game({}, 1, ["number:7", "doubleChallenge", "tripleChallenge", "wildcard", "wildcard"]);
  dart(h, 7);
  cont(h);
  dart(h, 25, "D");
  equal(h.pot, 1 + 2 * 2, "the double bull is a double");
  cont(h);
  dart(h, 20, "D");
  equal(h.round, 2, "a double is a miss for the triple challenge");
  const w = game({}, 1, ["number:7", "wildcard", "wildcard"]);
  dart(w, 7);
  cont(w);
  dart(w, 3, "T");
  equal(w.pot, 1 + 2 * 3, "wildcard: any segment, the multiplier of the dart counts");
  cont(w);
  dart(w, 0);
  equal(w.round, 2, "a miss at the wildcard is a bust");
}
{
  const g = game({}, 1, ["number:7", "highRisk"]);
  dart(g, 7);
  cont(g);
  const seg = g.challenge.seg;
  check(seg.m === "D" || seg.m === "T", "a given double or triple");
  dart(g, seg.n, seg.m === "D" ? "T" : "D");
  equal(g.round, 2, "another segment of the number is a miss");
  const h = game({}, 1, ["number:7", "highRisk"]);
  dart(h, 7);
  cont(h);
  const s = h.challenge.seg;
  dart(h, s.n, s.m);
  equal(h.pot, 1 + 2 * (s.m === "D" ? 2 : 3), "high risk pays the level times the multiplier");
}
{
  const g = game({}, 1, ["number:7", "gamble", "gamble"]);
  dart(g, 7, "T");
  cont(g);
  equal(g.phase, "GAMBLE_OFFER", "the gamble is offered");
  R.gamble(g, false);
  equal([g.phase, g.pot], ["DECISION", 3], "declined");
  cont(g);
  R.gamble(g, true);
  dart(g, g.challenge.target);
  equal([g.pot, g.level], [6, 1], "won: the pot is doubled and the level stays");
  const lost = game({}, 1, ["number:7", "gamble"]);
  dart(lost, 7, "T");
  cont(lost);
  R.gamble(lost, true);
  dart(lost, 0);
  equal([lost.round, player(lost).stats.pointsLost], [2, 3], "lost: the whole pot");
  check(R.gamble(lost, true).reason === "no-gamble", "no gamble outside of the offer");
}

// ---------------------------------------------------------------- opponents: steal, lock, duel, gift, revenge
{
  const g = at(["number:7", "steal5", "number:1"], (x) => {
    x.players[1].banked = 3;
    x.players[2].banked = 8;
  });
  dart(g, 7);
  cont(g);
  equal([g.phase, g.pending.options], ["CHOOSE_OPPONENT", [1, 2]], "an opponent has to be chosen");
  check(R.choose(g, 0).reason === "invalid-choice", "not oneself");
  R.choose(g, 2);
  equal([g.pot, g.players[2].banked, g.phase], [1 + 5, 3, "DECISION"], "steal 5 from the chosen opponent");
  equal([g.players[0].stats.pointsStolen, g.players[2].stats.pointsStolenFrom, g.players[2].stolenBy[0]], [5, 5, 5], "statistics of the theft");
  const small = at(["number:7", "steal10"], (x) => (x.players[1].banked = 4));
  dart(small, 7);
  cont(small);
  equal([small.pot, small.players[1].banked, small.phase], [1 + 4, 0, "DECISION"], "only one opponent has points: chosen at once, never more than he has");
}
{
  const none = game({}, 1, ["number:7", "steal5"]);
  dart(none, 7);
  cont(none);
  equal([none.phase, none.pot], ["DECISION", 1], "no opponent: the card has no effect");
  equal(none.events.some((e) => e.type === "noTarget"), true, "reported");
  const broke = at(["number:7", "steal5"]);
  dart(broke, 7);
  cont(broke);
  equal(broke.phase, "DECISION", "opponents without points: no effect");
}
{
  const g = at(["number:7", "robinHood", "number:1"], (x) => {
    x.players[1].banked = 4;
    x.players[2].banked = 9;
  });
  dart(g, 7);
  cont(g);
  equal([g.players[2].banked, g.pot], [4, 6], "robin hood takes up to 5 from the leading opponent");
}
{
  const g = at(["number:7", "lock", "number:1"]);
  dart(g, 7);
  cont(g);
  equal(g.players[0].lock, true, "lock");
  bank(g);
  g.players[0].banked = 6;
  // P2 steals from P1: held by the lock, once
  g.card = null;
  const h = game({}, 2, ["number:7", "lock", "number:2", "steal5", "number:1"]);
  dart(h, 7);
  cont(h);
  bank(h);
  h.players[0].banked = 6;
  dart(h, 2);
  cont(h);
  equal([h.players[0].banked, h.players[0].lock, h.pot], [6, false, 1], "the lock holds against the next theft and is used up");
  equal(h.players[0].stats.lockHeld, 1, "counted");
}
{
  const g = game({ reward: { base: 5 } }, 3, ["number:7", "gift", "number:1"]);
  g.players[0].banked = 20;
  g.players[1].banked = 4;
  g.players[2].banked = 1;
  dart(g, 7);
  const result = cont(g);
  equal([g.phase, g.pot, ...g.players.map((p) => p.banked)], ["DECISION", 0, 20, 4, 6], "Gift immediately moves the full 5-point pot to the lowest-scoring opponent");
  check(result.events.some((e) => e.type === "gift" && e.to === 2 && e.amount === 5), "Gift reports the actual transfer");
  equal([g.players[0].stats.pointsGiven, g.players[0].stats.potLost], [5, 5], "Gift records the points given away from the pot");
  equal([R.actions(g).canBank, R.actions(g).canContinue, bank(g).reason], [false, true, "empty-pot"], "Gift leaves only Continue when it empties the pot");
  equal([g.current, g.darts, g.players[0].stats.banks], [0, 1, 0], "the refused bank changes neither the turn nor the statistics");
  check(cont(g).ok && g.phase === "THROW" && g.challenge.target === 1, "Continue draws the next challenge");

  const large = game({ mode: "survival", reward: { base: 5 } }, 4, ["number:7", "gift", "number:1"], 2);
  large.players[0].lives = 0;
  large.players[1].banked = large.players[3].banked = 4;
  dart(large, 7, "T");
  cont(large);
  equal([large.pot, ...large.players.map((p) => p.banked)], [5, 0, 4, 0, 14], "Gift caps the transfer at 10 and breaks a tie in turn order among surviving opponents");
  check(R.actions(large).canBank && bank(large).ok, "the remaining pot can be banked");
  equal(large.players[2].banked, 5, "only the remaining five points are banked");

  const alone = game({}, 1, ["number:7", "gift"]);
  dart(alone, 7);
  cont(alone);
  equal([alone.pot, R.actions(alone).canBank], [1, true], "Gift leaves the pot intact when there is no recipient");
  check(alone.events.some((e) => e.type === "noTarget" && e.kind === "gift"), "the skipped Gift is reported");
}
{
  // duel: the challenger hits and the opponent misses
  const g = at(["number:7", "duel", "number:1"], (x) => {
    x.players[1].banked = 7;
    x.players[2].banked = 3;
  });
  dart(g, 7);
  cont(g);
  equal(g.phase, "CHOOSE_OPPONENT", "choose an opponent for the duel");
  R.choose(g, 1);
  equal([g.phase, R.actions(g).thrower], ["DUEL", 0], "the challenger throws first");
  const t = g.duel.target;
  dart(g, t);
  equal(R.actions(g).thrower, 1, "then the opponent");
  dart(g, 0);
  equal([g.phase, g.pot, g.players[1].banked], ["DECISION", 1 + 5, 2], "challenger hits, opponent misses: 5 points are stolen");
  equal(g.players[0].stats.duelsWon, 1, "duel won");
  // the other outcomes steal nothing and never bust the challenger
  for (const [a, b] of [[true, true], [false, false], [false, true]]) {
    const d = at(["number:7", "duel", "number:1"], (x) => (x.players[1].banked = 7));
    dart(d, 7);
    cont(d);
    const target = d.duel.target; // the only opponent with points is chosen at once
    dart(d, a ? target : 0);
    dart(d, b ? target : 0);
    equal([d.phase, d.pot, d.players[1].banked, d.current], ["DECISION", 1, 7, 0], `duel ${a}/${b}: nothing is stolen`);
  }
}
{
  // revenge: only somebody who stole from the player can be challenged
  const lonely = game({}, 2, ["number:7", "revenge"]);
  dart(lonely, 7);
  cont(lonely);
  equal([lonely.phase, lonely.events.some((e) => e.type === "noTarget")], ["DECISION", true], "nobody stole from the player: no effect");

  const g = game({ rotation: "fixed" }, 2, ["number:7", "number:1", "steal5", "number:1", "revenge"]);
  g.players[0].banked = 10;
  dart(g, 7);
  bank(g);
  dart(g, 1);
  cont(g);
  equal([g.players[0].banked, g.pot, g.players[0].stolenBy[1]], [6, 6, 5], "P1 banked 11, P2 stole 5 from him (the ledger of the victim)");
  equal(g.players[0].stats.pointsStolenFrom, 5, "P1 lost 5");
  bank(g);
  dart(g, 1);
  cont(g);
  equal([g.phase, g.duel.opponent, g.duel.limit], ["DUEL", 1, 5], "P1 takes revenge on P2: a duel for what was stolen");
}
// ---------------------------------------------------------------- the end of the game
{
  // fixed rounds: everybody has the same number of turns
  const g = game({ rounds: 2 }, 3, ["number:1", "number:2", "number:3", "number:4", "number:5", "number:6"]);
  dart(g, 1);
  bank(g);
  for (let turn = 1; turn < 6; turn++) {
    dart(g, 20);
  }
  equal([g.over, g.winners], [true, [0]], "the game is over after the last round");
  equal(g.players.map((p) => p.stats.turns), [2, 2, 2], "equal numbers of turns");
}
{
  const g = game({ rounds: 1 }, 2, ["number:1", "number:2"]);
  dart(g, 1);
  bank(g);
  dart(g, 20);
  equal([g.over, g.winners, g.phase], [true, [0], "GAME_OVER"], "the player with the most points wins");
  check(dart(g, 1).reason === "game-over", "no input after the end");
  check(bank(g).ok === false, "no bank after the end");
  check(player(g).stats.turns === 1, "stats");
}
{
  // target score: the round is played to the end
  const g = game({ mode: "target", target: 10 }, 3, ["number:1", "number:1", "number:1", "number:2", "number:3"]);
  dart(g, 1, "T");
  cont(g);
  dart(g, 1, "T"); // 3 + 6 = 9
  cont(g);
  R.dart(g, { n: 1, m: "T" }); // third dart: the player has to retrieve the darts
  equal(g.retrieve, true, "darts have to be retrieved after three darts");
  check(R.dart(g, { n: 1 }).reason === "retrieve-darts", "no dart before the darts are retrieved");
  check(R.bank(g).reason === "retrieve-darts" && R.next(g).reason === "retrieve-darts", "bank and Continue wait for dart retrieval");
  R.retrieved(g);
  equal(g.pot, 9 + 9, "pot 18 after three hits (3 + 6 + 9)");
  bank(g);
  equal(g.over, false, "the target is reached, but the round is not over");
  dart(g, 20);
  dart(g, 20);
  equal([g.over, g.winners, g.round], [true, [0], 1], "the round is finished, then the player with the most points wins");
  equal(g.players.map((p) => p.stats.turns), [1, 1, 1], "equal turns");
}
{
  // without a camera the darts need not be taken out: no step after the third dart, a waiting step is released
  const g = game({ mode: "target", target: 10 }, 3, ["number:1", "number:1", "number:1", "number:2", "number:3"]);
  R.setRetrieve(g, false);
  dart(g, 1, "T");
  cont(g);
  dart(g, 1, "T");
  cont(g);
  R.dart(g, { n: 1, m: "T" }); // the third dart
  equal([g.retrieve, g.pot, R.actions(g).mustRetrieve], [false, 18, false], "no retrieve step without Vision");
  const h = game({ rounds: 2 }, 2, ["number:1", "number:1", "number:1", "number:1"]);
  R.dart(h, { n: 1 });
  cont(h);
  R.dart(h, { n: 1 });
  cont(h);
  R.dart(h, { n: 1 });
  equal(h.retrieve, true, "the step is on by default");
  R.setRetrieve(h, false);
  equal([h.retrieve, h.retrieveDarts, R.actions(h).mustRetrieve], [false, false, false], "turning it off releases a waiting step");
}
{
  // a tie in the last round: sudden death between the tied players
  const g = game({ rounds: 1, rotation: "fixed" }, 3, ["number:1", "number:1", "number:1", "number:2", "number:2", "number:2", "number:3"]);
  dart(g, 1);
  bank(g);
  dart(g, 1);
  bank(g);
  dart(g, 20);
  equal([g.over, g.round, g.tiebreak.players], [false, 2, [0, 1]], "sudden death for the tied leaders");
  equal(g.order, [0, 1], "only the tied players play");
  dart(g, 2, "D");
  bank(g);
  dart(g, 20);
  equal([g.over, g.winners], [true, [0]], "the sudden death decides");
  equal(g.players[2].stats.turns, 1, "the third player does not play again");
  const shared = game({ rounds: 1, tiebreak: "shared" }, 2, ["number:1", "number:1"]);
  dart(shared, 1);
  bank(shared);
  dart(shared, 1);
  bank(shared);
  equal([shared.over, shared.winners], [true, [0, 1]], "a tie can be shared");
}
{
  // survival: a bust costs a life, the last player standing wins
  const g = game({ mode: "survival", lives: 2, rotation: "fixed" }, 2, ["number:1", "number:1", "number:1", "number:1", "number:1", "number:1"]);
  dart(g, 20);
  dart(g, 1);
  bank(g);
  dart(g, 20);
  dart(g, 20);
  equal([g.players[0].lives, g.players[1].lives, g.over], [0, 1, true], "P1 is out of lives, P2 is the last one standing");
  equal(g.winners, [1], "winner");
  const solo = game({ mode: "survival", lives: 1 }, 2, ["number:1", "number:1", "number:1"]);
  dart(solo, 20);
  dart(solo, 20);
  equal([solo.over, solo.winners.length], [true, 2], "everybody is out in the same round: the most points win, a tie is shared");
}
{
  const fixed = game({ rounds: 3, rotation: "random" }, 3, new Array(12).fill("number:1"), 1);
  equal(fixed.order, [1, 2, 0], "the game starts from the selected starter and follows the player list");
  dart(fixed, 0);
  equal(fixed.current, 2, "a miss passes play to the next player");
  dart(fixed, 20);
  equal(fixed.current, 0, "a wrong number passes play to the next player");
  dart(fixed, 1);
  check(bank(fixed).ok, "the last player banks");
  equal([fixed.round, fixed.current, fixed.order], [2, 1, [1, 2, 0]], "banking at the round boundary also passes play to the next player");
  const handicap = R.newGame({ handicaps: { 2: { points: 7, attempts: 3 } } }, people(2), 1, 0, ["number:1", "number:2"]);
  equal([handicap.players[1].banked, handicap.players[1].attempts, handicap.players[0].attempts], [7, 3, 1], "player handicaps");
}

// ---------------------------------------------------------------- invalid input and transitions
{
  const g = game({}, 2, ["number:7", "number:3"]);
  check(bank(g).reason === "no-decision", "no bank while a dart is expected");
  check(cont(g).reason === "no-decision", "no continue while a dart is expected");
  check(R.choose(g, 1).reason === "invalid-choice", "no opponent to choose");
  check(R.gamble(g, true).reason === "no-gamble", "no gamble");
  check(R.retrieved(g).reason === "nothing-to-retrieve", "nothing to retrieve");
  check(R.dart(g, { n: 21, m: "S" }).reason === "invalid-dart", "invalid dart");
  check(R.dart(g, { n: 25, m: "T" }).reason === "invalid-dart", "no triple bull");
  dart(g, 7);
  check(R.dart(g, { n: 7, m: "S" }).reason === "not-throwing", "no dart while the decision is open (the camera is paused)");
  equal(g.darts, 1, "a refused dart is not counted");
}

// ---------------------------------------------------------------- undo / redo: the same state replays the same cards
{
  const g = R.newGame({}, people(3), 12345, 0);
  const before = R.clone(g);
  const play = (state) => {
    const rand = F.botRandom(99);
    for (let i = 0; i < 40 && !state.over; i++) {
      const a = R.actions(state);
      if (miniStep(state, a, rand)) continue;
      if (a.canThrow) {
        const wanted = state.challenge && state.challenge.target ? state.challenge.target : state.challenge && state.challenge.seg ? state.challenge.seg.n : 20;
        dart(state, state.phase === "DUEL" ? state.duel.target : wanted, "D");
      } else if (a.canChoose.length) R.choose(state, a.canChoose[0]);
      else if (a.canAnswerGamble) R.gamble(state, true);
      else if (a.canContinue && state.pot < 12) cont(state);
      else if (a.canBank) bank(state);
      else if (a.canContinue) cont(state);
    }
  };
  play(g);
  const copy = R.clone(before);
  play(copy);
  equal(copy, g, "a copy of the state plays exactly the same game (cards, deck, effects on the opponents)");
  const draws = R.clone(before);
  // a decision that is taken back and taken again draws the same card
  dart(draws, draws.challenge.target);
  const snapshot = R.clone(draws);
  cont(draws);
  const first = R.clone(draws.card);
  const restored = R.clone(snapshot);
  cont(restored);
  equal(restored.card, first, "undo and replay: the same card");
  equal(restored, draws, "undo and replay: the same state");
}

// ---------------------------------------------------------------- random games: consistent in every situation
{
  let games = 0;
  for (let seed = 1; seed <= 600; seed++) {
    const preset = ["family", "classic", "casino", "expert"][seed % 4];
    const mode = ["rounds", "target", "survival"][seed % 3];
    const count = 1 + (seed % 6);
    const g = R.newGame({ preset, mode, rounds: 5, target: 40, lives: 2, potLimit: seed % 5 === 0 ? 25 : 0 }, people(count), seed, seed % count);
    const rng = R.clone(g);
    let steps = 0;
    while (!g.over && steps++ < 20000) {
      const a = R.actions(g);
      if (a.mustRetrieve) R.retrieved(g);
      else if (miniStep(g, a, () => R.random(rng))) { /* a minigame step */ }
      else if (a.canThrow) {
        const ch = g.phase === "DUEL" ? { target: g.duel.target } : g.challenge;
        const want = ch.target || (ch.seg && ch.seg.n) || 1 + Math.floor(R.random(rng) * 20);
        const roll = R.random(rng);
        if (roll < 0.55) R.dart(g, { n: want, m: ["S", "D", "T"][Math.floor(R.random(rng) * 3)] });
        else if (roll < 0.62) R.dart(g, { n: 1 + Math.floor(R.random(rng) * 20), m: "D" });
        else R.dart(g, { n: 0, m: "S" });
      } else if (a.canChoose.length) R.choose(g, a.canChoose[Math.floor(R.random(rng) * a.canChoose.length)]);
      else if (a.canAnswerGamble) R.gamble(g, R.random(rng) < 0.5);
      else if (a.canBank && (g.pot >= 8 || R.random(rng) < 0.3)) R.bank(g);
      else if (a.canContinue) R.next(g);
      for (const p of g.players) {
        if (p.banked < 0 || !Number.isInteger(p.banked)) throw new Error(`banked ${p.banked} (seed ${seed})`);
      }
      if (g.pot < 0 || !Number.isInteger(g.pot)) throw new Error(`pot ${g.pot} (seed ${seed})`);
      if (g.config.potLimit && g.pot > g.config.potLimit) throw new Error(`pot above the limit (seed ${seed})`);
    }
    check(g.over && g.winners.length >= 1, `game ${seed} ends with a winner`);
    if (mode === "rounds" && g.tiebreak === null) {
      check(g.players.every((p) => p.stats.turns === g.config.rounds), `game ${seed}: equal turns`);
    }
    if (mode === "target") check(g.players.some((p) => p.banked >= 40) || g.round > 1, "target reached");
    const total = g.deck.length + g.discard.length + (g.card && !g.openingCard ? 1 : 0);
    check(total <= R.deckOf(g.config).length, `game ${seed}: no card appears twice`);
    games++;
  }
  equal(games, 600, "600 random games");
}

// ---------------------------------------------------------------- statistics and achievements
{
  const g = R.newGame({}, people(2), 5, 0, ["number:1", "number:1"].reverse());
  dart(g, 1, "T");
  bank(g);
  const report = R.playerReport(g, 0);
  equal([report.banks, report.riskIndex, report.bankingEfficiency, report.targetAccuracy], [1, 0, 1, 1], "report: bank, risk index, efficiency and accuracy");
  equal(R.achievements({ bigContinues: 5, banks: 5, busts: 0, pointsStolen: 15, prisons: 2, freezePotMax: 15, positiveInTurnMax: 3 }), ["gambler", "banker", "thief", "jailbird", "iceCold", "lucky"], "achievements");
  equal(R.achievements({ banks: 5, busts: 1 }), [], "no achievement for a bust game");
}

console.log(`royale: ${checks} checks, 0 failures`);
