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

// Run with: node tests/js/royale_minigames_test.js
// The minigame cards of Dart Royale (js/royale.js): drawing, opponent choice, introduction, play, rewards, resuming the turn.
const assert = require("node:assert");
const R = require("../../js/royale.js");
const Mini = R.Minigames;

let checks = 0;
const check = (condition, message) => {
  checks++;
  assert.ok(condition, message);
};
const equal = (actual, expected, message) => {
  checks++;
  assert.deepStrictEqual(actual, expected, message);
};

const people = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `P${i + 1}` }));
/** Only the games of `keys` can be drawn (every other registered minigame is switched off). */
const only = (...keys) => Object.fromEntries(Mini.list().map((def) => [def.key, keys.includes(def.key)]));
/** A game with a prepared deck (drawn in the order of the list); the first card of a turn is the first number card. */
const game = (config, players, cards, starter = 0) => R.newGame(config, people(players), 7, starter, cards.slice().reverse());
const tug = (extra = {}) => ({ minigames: { frequency: "balanced", cooldown: 0, enabled: only("tugOfWar"), params: { tugOfWar: { winDistance: 2, fast: true } }, ...extra } });
const dart = (g, n, m = "S") => {
  if (g.retrieve) R.retrieved(g);
  return R.dart(g, { n, m });
};
/** The player in slot `slot` of the running Tug of War wins at once by hitting the target (fast mode, winning distance 2). */
function winTug(g, slot) {
  const m = g.mini.m;
  if (m.stage === "intro") R.miniReady(g);
  for (let i = 0; i < 12 && !m.done; i++) {
    if (m.active === slot) dart(g, m.data.target, "D");
    else dart(g, 0);
  }
}
const toMinigame = (g) => {
  dart(g, g.challenge.target); // the first number card: 1 point in the pot
  R.next(g); // the next card is the minigame card
};

// ---------------------------------------------------------------- a duel: draw, opponent, introduction, play, reward, resume
{
  const g = game(tug(), 2, ["number:5", "miniDuel", "number:7"]);
  toMinigame(g);
  equal([g.phase, g.card.type, g.mini.key, g.mini.kind, g.mini.m.players, g.mini.m.stage], ["MINIGAME", "miniDuel", "tugOfWar", "duel", [0, 1], "intro"], "two players: the opponent is clear, the introduction is shown");
  equal([g.pot, g.level, g.streak, g.current], [1, 1, 1, 0], "the turn is suspended untouched");
  equal(g.mini.plan.type, "standard", "a standard duel");
  check(g.mini.plan.lines.some((l) => l.values.points === 5), "the stake is shown: 5 points");
  equal(R.dart(g, { n: 5 }).reason, "not-throwing", "no dart before Ready");
  equal(R.bank(g).reason, "no-decision", "the main game waits");
  equal(R.actions(g).mini.canReady, true, "ready is offered");
  check(R.miniReady(g).ok, "ready");
  equal(R.miniReady(g).ok, false, "ready only once");
  equal(R.actions(g).canThrow, true, "darts are accepted");
  const darts = g.darts;
  winTug(g, 0);
  equal([g.mini.m.done, g.mini.applied.winners, g.mini.applied.draw], [true, [0], false], "the winner is decided");
  equal([g.players[0].banked, g.players[1].banked], [5, 0], "the winner banks 5 points at once");
  equal([g.pot, g.level, g.streak], [1, 1, 1], "minigame darts do not touch the pot, the level or the streak");
  equal([g.players[0].stats.minigames, g.players[0].stats.minigamesWon, g.players[1].stats.minigamesLost, g.players[0].stats.minigamePoints], [1, 1, 1, 5], "statistics");
  check(g.players[0].stats.minigameDarts + g.players[1].stats.minigameDarts === g.darts - darts, "every minigame dart is counted");
  equal(g.players[0].stats.normalThrows, 1, "the challenge statistics are not changed by the minigame");
  equal(R.dart(g, { n: 1 }).reason, "not-throwing", "no dart in the result");
  check(R.miniContinue(g).ok, "continue");
  equal([g.phase, g.current, g.pot, g.mini], ["DECISION", 0, 1, null], "the turn goes on with the decision, same player, same pot");
  check(R.actions(g).canBank && R.actions(g).canContinue, "the winning player can bank or draw again");
  equal(R.miniContinue(g).ok, false, "the result is applied and left only once");
  R.next(g);
  equal(g.card.value, 7, "the next card of the deck");
}

// A loss advances the existing turn order even when the winner is farther down the list.
{
  const g = game(tug(), 3, ["number:5", "miniDuel", "number:7"]);
  toMinigame(g);
  R.choose(g, 2);
  const savedIntro = R.clone(g);
  savedIntro.mini.plan.lines = [{ key: "Old stake", values: {} }];
  const restoredIntro = R.restoreMinigames(savedIntro);
  equal(restoredIntro.mini.plan, g.mini.plan, "an older introduction displays the current stake");
  equal(restoredIntro.rng, g.rng, "refreshing the stake preserves the draw sequence");
  winTug(g, 1);
  equal([g.current, g.phase, g.pot, g.mini.applied.winners], [0, "MINIGAME", 1, [2]], "the loss is displayed before the handoff");
  const resumed = R.restoreMinigames(R.clone(g));
  for (const state of [g, resumed]) {
    check(R.minigameLost(state) && R.miniContinue(state).ok, "confirm the lost minigame");
    equal([state.current, state.phase, state.pot, state.level, state.streak, state.mini], [1, "THROW", 0, 0, 0, null], "the next player in order starts a new turn");
    equal([state.players[0].banked, state.players[0].stats.potLost, state.players[2].banked], [0, 1, 5], "the discarded pot and the winner's reward settle once");
    check(state.players[0].stats.busts === 1 && state.events.some((e) => e.type === "bust" && e.cause === "minigame-loss"), "statistics count the lost pot as a bust");
    check(!R.actions(state).canBank && !R.miniContinue(state).ok, "there is no bank prompt or second handoff");
  }
}

for (const winner of [null, 2]) {
  const g = game({ minigames: { enabled: only("battleRoyale"), params: { battleRoyale: { maxRounds: 2 } } } }, 3, ["number:5", "miniEvent", "number:7"]);
  toMinigame(g);
  R.miniReady(g);
  for (let i = 0; i < 12 && !g.mini.m.done; i++) {
    dart(g, g.mini.m.active === winner ? g.mini.m.data.target : 0);
  }
  equal(g.mini.applied.winners, winner === null ? [] : [winner], "the group event resolves with the expected winner or draw");
  if (g.retrieve) R.retrieved(g);
  check(R.miniContinue(g).ok, "close the group result");
  equal([g.current, g.phase, g.pot], winner === null ? [0, "DECISION", 1] : [1, "THROW", 0], "a draw resumes play, a loss hands off");
}

// ---------------------------------------------------------------- the opponent: manual with three players, automatic modes
{
  const g = game(tug(), 3, ["number:5", "miniDuel", "number:7"]);
  toMinigame(g);
  equal([g.phase, g.pending.kind, g.pending.options, g.pending.game], ["CHOOSE_OPPONENT", "mini", [1, 2], "tugOfWar"], "manual: the player chooses, the game is already drawn");
  equal(R.choose(g, 0).reason, "invalid-choice", "not oneself");
  R.choose(g, 2);
  equal([g.phase, g.mini.m.players], ["MINIGAME", [0, 2]], "the chosen opponent plays");
}
for (const [mode, expect] of [["leader", 2], ["nearest", 1], ["leastRecent", 1]]) {
  const g = game(tug({ opponent: mode }), 3, ["number:5", "miniDuel", "number:7"]);
  g.players[0].banked = 10;
  g.players[1].banked = 9;
  g.players[2].banked = 30;
  if (mode === "leastRecent") g.miniChallenged = { 2: 3 };
  toMinigame(g);
  equal([g.phase, g.mini.m.players[1]], ["MINIGAME", expect], `opponent mode ${mode}`);
}
{
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const g = R.newGame(tug({ opponent: "random" }), people(4), seed, 0, ["miniDuel", "number:5"]);
    // the first card is always a number card: play it, then continue into the duel
    dart(g, g.challenge.target);
    g.deck.push("miniDuel");
    R.next(g);
    seen.add(g.mini.m.players[1]);
  }
  equal([...seen].sort(), [1, 2, 3], "random opponents are drawn from the others");
}

// ---------------------------------------------------------------- limits: no opponent, cooldown, maximum per round, nothing eligible
{
  const g = game(tug(), 1, ["number:5", "miniDuel", "number:7"]);
  toMinigame(g);
  equal([g.phase, g.mini], ["DECISION", null], "alone: nobody to challenge, the card does nothing");
  check(g.events.some((e) => e.type === "miniSkipped" && e.reason === "noTarget"), "the skip is reported");
}
{
  const g = game(tug({ cooldown: 2, enabled: only("tugOfWar", "theVault") }), 2,
    ["number:5", "miniDuel", "miniEvent", "miniDuel", "number:7", "number:8", "number:9"]);
  // Keep the remaining scripted number cards in the Continue deck when a new turn starts.
  g.openingTargets = ["number:5"];
  R.setRetrieve(g, false);
  toMinigame(g);
  winTug(g, 0);
  R.miniContinue(g);
  const result = R.next(g);
  equal([g.phase, g.card.value, g.mini], ["THROW", 7, null], "cooldown: Continue draws a playable card in the same turn");
  equal(result.events.filter((e) => e.type === "card").map((e) => e.card.type), ["number"], "only the playable card is revealed");
  check(!result.events.some((e) => e.type === "miniSkipped"), "cooldown does not report a skipped minigame");
  equal(g.players[0].stats.cards.miniDuel, 1, "only the played minigame counts as a draw");
  equal(g.deck.slice(-2), ["miniDuel", "miniEvent"], "both deferred cards keep their order in the deck");
  for (const target of [8, 9]) {
    dart(g, g.challenge.target);
    R.bank(g);
    toMinigame(g);
    equal([g.phase, g.card.value], ["THROW", target], "the full cooldown also applies across turns");
  }
  dart(g, g.challenge.target);
  R.bank(g);
  toMinigame(g);
  equal([g.card.type, g.mini?.key], ["miniEvent", "theVault"], "the first deferred minigame can be drawn after cooldown expires");
}
{
  for (const [cards, recycle] of [
    [["number:5", "miniDuel", "miniEvent"], true],
    [["miniDuel", "miniEvent"], false],
  ]) {
    const g = game(tug({ cooldown: 2 }), 2, cards);
    toMinigame(g);
    winTug(g, 0);
    R.miniContinue(g);
    const result = R.next(g);
    equal([g.phase, g.card.type, g.openingCard], ["THROW", "number", !recycle], "a blocked deck uses a discarded number or generates a target");
    equal(g.deck, ["miniDuel", "miniEvent"], "an exhausted deck keeps both deferred minigame cards");
    check(!result.events.some((e) => e.type === "miniSkipped"), "the fallback also avoids a minigame skip");
  }
}
{
  const g = game(tug({ maxPerRound: 1 }), 2, ["number:5", "miniDuel", "miniDuel", "number:7"]);
  toMinigame(g);
  winTug(g, 0);
  R.miniContinue(g);
  R.next(g);
  equal(g.phase, "DECISION", "at most one minigame per round");
}
{
  const g = game({ minigames: { cooldown: 0, enabled: only() } }, 2, ["number:5", "miniDuel", "number:7"]);
  toMinigame(g);
  equal([g.phase, g.mini], ["DECISION", null], "no enabled minigame: the card does nothing");
}

// ---------------------------------------------------------------- the rewards
function playDuel(reward, setup, outcome = 0) {
  const g = game(tug({ duelReward: reward }), 2, ["number:5", "miniDuel", "number:7"]);
  if (setup) setup(g);
  toMinigame(g);
  R.miniReady(g);
  if (outcome === "draw") R.miniCancel(g);
  else winTug(g, outcome);
  return g;
}
{
  let g = playDuel("highStakes");
  equal(g.players[0].banked, 10, "high stakes: 10 points");
  g = playDuel("jackpot", null, 1);
  equal([g.players[1].banked, g.players[0].banked], [15, 0], "jackpot: 15 points for the winner, also when it is the opponent");
  g = playDuel("standard", null, "draw");
  equal([g.players[0].banked, g.players[1].banked, g.mini.applied.draw], [0, 0, true], "a draw (cancelled) changes nothing");
  equal(R.miniContinue(g).ok, true, "and the turn goes on");

  g = playDuel("steal", (s) => { s.players[1].banked = 3; });
  equal([g.players[0].banked, g.players[1].banked], [3, 0], "steal: up to 5 points, never more than the loser has");
  g = playDuel("steal", (s) => { s.players[1].banked = 12; });
  equal([g.players[0].banked, g.players[1].banked], [5, 7], "steal: 5 points");
  g = playDuel("steal", (s) => { s.players[1].banked = 12; s.players[1].lock = true; });
  equal([g.players[0].banked, g.players[1].banked, g.players[1].lock], [0, 12, false], "a Lock stops the theft and is used up");
  g = playDuel("steal", (s) => { s.players[0].banked = 4; s.players[1].banked = 12; }, 1);
  equal([g.players[0].banked, g.players[1].banked], [0, 16], "the opponent wins: he takes the points of the drawing player (never below zero)");

  g = playDuel("doubleOrNothing");
  equal([g.pot, g.players[0].banked, R.minigameLost(g)], [2, 0, false], "double or nothing: the pot doubles on a win (1 -> 2), nothing is banked");
  g = playDuel("doubleOrNothing", null, 1);
  check(R.minigameLost(g), "double or nothing: a defeat loses the pot");
  R.miniContinue(g);
  equal([g.pot, g.current, g.phase], [0, 1, "THROW"], "the pot is gone and the turn is over");
  g = playDuel("doubleOrNothing", (s) => { s.players[0].shield = true; }, 1);
  R.miniContinue(g);
  equal([g.pot, g.current, g.players[0].stats.shieldsUsed, g.phase], [0, 1, 0, "THROW"], "a lost double or nothing passes the turn even when the drawing player had a shield");

  g = playDuel("shield");
  equal([g.players[0].shield, g.players[1].shield], [true, false], "shield duel: the winner gets a shield");
  g = playDuel("survival");
  equal([g.players[0].banked, g.mini.plan.type], [5, "standard"], "survival rewards fall back to points in the other modes");
}
{
  const g = R.newGame({ ...tug({ duelReward: "survival" }), mode: "survival", lives: 2 }, people(2), 7, 0, ["miniDuel", "number:5", "number:7"].reverse());
  // the first card is a number card: take it, then draw the minigame card
  dart(g, g.challenge.target);
  g.deck.push("miniDuel");
  R.next(g);
  R.miniReady(g);
  winTug(g, 0);
  equal([g.players[0].lives, g.players[1].lives], [3, 1], "survival duel: the winner gains a life, the loser loses one");
}
{
  const g = game({ ...tug({ duelReward: "survival" }), mode: "survival", lives: 2 }, 3, ["number:5", "miniDuel", "number:7"]);
  toMinigame(g);
  R.choose(g, 2);
  winTug(g, 1);
  R.miniContinue(g);
  equal([g.current, g.phase, g.players[0].lives, g.players[2].lives], [1, "THROW", 1, 3], "turn handoff after a Survival duel does not deduct a second life");
}

// ---------------------------------------------------------------- undo / redo and saved games
{
  const g = game(tug({ duelReward: "highStakes" }), 2, ["number:5", "miniDuel", "number:7"]);
  toMinigame(g);
  R.miniReady(g);
  const snapshot = JSON.parse(JSON.stringify(g));
  winTug(g, 0);
  const replay = JSON.parse(JSON.stringify(snapshot));
  winTug(replay, 0);
  equal(replay, g, "a copy of the state plays the same minigame to the same result and reward");
  const again = JSON.parse(JSON.stringify(snapshot));
  winTug(again, 1);
  equal([again.players[1].banked, again.players[0].banked], [10, 0], "the other result is a different outcome of the same state");
  equal([snapshot.players[0].banked], [0], "the snapshot itself is untouched (no reward applied twice)");
}

// ---------------------------------------------------------------- all minigames inside a game, whatever is registered
{
  for (const def of Mini.list()) {
    const players = Math.max(def.minPlayers, 3);
    if (players > def.maxPlayers) continue;
    const event = def.category !== "duel";
    const g = R.newGame({ minigames: { cooldown: 0, enabled: only(def.key), duelReward: "highStakes" } }, people(Math.max(players, 3)), 5, 0, ["number:5", event ? "miniEvent" : "miniDuel", "number:7"].reverse());
    dart(g, g.challenge.target);
    R.next(g);
    if (g.phase === "CHOOSE_OPPONENT") R.choose(g, g.pending.options[0]);
    equal([g.phase, g.mini && g.mini.key], ["MINIGAME", def.key], `${def.key}: drawn by its card`);
    const total = g.players.reduce((s, p) => s + p.banked, 0);
    R.miniReady(g);
    const F = require("./minigames_fuzz.js");
    const rand = F.botRandom(def.id);
    for (let i = 0; i < 900 && !g.mini.m.done; i++) {
      const a = R.actions(g);
      if (a.mustRetrieve) R.retrieved(g);
      else if (a.canThrow) R.dart(g, F.botDart(Mini.view(g.mini.m), rand, 0.7));
      else {
        const options = [...a.mini.choices.map((c) => [c.action, c.payload]), ...a.mini.buttons.filter((b) => b.enabled !== false).map((b) => [b.id, b.payload])];
        if (!options.length) assert.fail(`${def.key}: stuck`);
        const [name, payload] = options[Math.floor(rand() * options.length)];
        R.miniAction(g, name, payload);
      }
    }
    check(g.mini.m.done, `${def.key}: finished inside the game`);
    check(g.players.every((p) => p.banked >= 0 && Number.isInteger(p.banked)), `${def.key}: no negative or fractional points`);
    check(g.players.reduce((s, p) => s + p.banked, 0) - total <= 30 * g.players.length, `${def.key}: rewards stay within the stake`);
    check(R.miniContinue(g).ok, `${def.key}: the turn goes on`);
  }
}

// ---------------------------------------------------------------- the Minigame Arcade
{
  const arcade = (arcadeConfig, players, extra = {}) => R.newGame({ kind: "arcade", arcade: arcadeConfig, minigames: { enabled: only("tugOfWar", "powerPull"), params: { tugOfWar: { winDistance: 2, fast: true }, powerPull: { winDistance: 20, fast: true } } }, ...extra }, people(players), 3, 0);
  const g = arcade({ mode: "single", game: "tugOfWar", rounds: 3 }, 3);
  equal([g.phase, g.mini.key, g.mini.m.players, g.round, g.card, g.deck.length], ["MINIGAME", "tugOfWar", [0, 1], 1, null, 0], "the arcade starts the chosen minigame at once, without a deck");
  const seen = [];
  const results = [];
  for (let i = 0; i < 3; i++) {
    seen.push(g.mini.m.players.join(""));
    R.miniReady(g);
    winTug(g, 0);
    results.push(g.mini.applied.winners.join(""));
    R.miniContinue(g);
  }
  equal(seen, ["01", "02", "12"], "duels cycle through all pairs");
  equal([g.over, g.round, g.winners, g.players.map((p) => p.banked)], [true, 3, [0], [10, 5, 0]], "the arcade ends after the rounds, the player with the most points wins");
  equal(R.miniContinue(g).ok, false, "nothing to continue after the end");

  const t = arcade({ mode: "tournament", rounds: 6, games: ["tugOfWar", "powerPull"] }, 2);
  const keys = new Set();
  for (let i = 0; i < 6; i++) {
    keys.add(t.mini.key);
    R.miniReady(t);
    const m = t.mini.m;
    for (let k = 0; k < 400 && !m.done; k++) R.dart(t, { n: m.active === 0 ? 20 : 0, m: "T" }), t.retrieve && R.retrieved(t);
    R.miniContinue(t);
  }
  check(t.over && [...keys].every((key) => ["tugOfWar", "powerPull"].includes(key)), "a tournament plays the selected games only");
}

// Gold Rush pays for every find before the next dart. Cancelling leaves the settled treasure in the journal once.
{
  const g = R.newGame({ kind: "arcade", arcade: { mode: "single", game: "goldRush", rounds: 1 } }, people(3), 34);
  R.miniReady(g);
  const { n, value } = g.mini.m.data.items[0];
  R.dart(g, { n, m: "S" });
  equal(g.players[0].banked, value, "gold is banked on the collecting dart");
  const saved = R.clone(g);
  R.miniCancel(g);
  equal([g.players[0].banked, g.minigameRecords[0].game.inputs.at(-1), g.minigameRecords[0].outcome.changes.length],
    [value, ["cancel", null], 1], "cancel keeps gold and records each reward once");
  R.miniCancel(g);
  equal(g.minigameRecords.length, 1, "an already settled minigame cannot be recorded twice");
  R.miniCancel(saved);
  equal(g.minigameRecords, saved.minigameRecords, "restoring and replaying keeps the ledger deterministic");
}

// Forfeiting a group member must keep the group playing, with the same handler state after restoration.
{
  const g = R.newGame({ kind: "arcade", arcade: { mode: "single", game: "battleRoyale", rounds: 1 } }, people(4), 12);
  R.miniReady(g);
  check(R.miniForfeit(g, 1).ok && !g.mini.m.done, "one departure does not cancel a group game");
  check(!R.miniForfeit(g, 1).ok, "repeated departure is ignored");
  equal(R.clone(g).mini.m.inputs.at(-1), ["forfeit", 1], "the departure is journalled");
}

{
  const cards = R.presetCards("classic");
  for (const [frequency, percent] of Object.entries(Mini.FREQUENCY)) {
    const changed = R.rebalanceMinigameCards(cards, frequency);
    equal([R.deckOf({ cards: changed }).length, changed.miniDuel + changed.miniEvent], [200, percent * 2], `custom deck keeps its size at ${frequency}`);
  }
  const config = Mini.normalizeConfig({});
  equal(R.arcadeGames({ mode: "tournament", games: ["bountyHunter"] }, config, 2), [], "ineligible selected tournament games do not fall back to another game");
}

console.log(`royale minigames: ${checks} checks, 0 failures`);
