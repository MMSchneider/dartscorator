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

// Run with: node tests/js/minigames_multi_test.js
// Rule tests and the fuzz run for the group minigames of js/minigames/multi.js:
// 29 King of the Hill, 30 Bounty Hunter, 31 The Weakest Link, 32 Team Battle, 33 Boss Battle, 34 Minefield, 35 The Vault.
const M = require("../../js/minigames/index.js");
const { fuzz } = require("./minigames_fuzz.js");

let checks = 0;
let failures = 0;
function equal(actual, expected, label) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  }
}
const check = (condition, label) => equal(Boolean(condition), true, label);

const KEYS = ["kingOfTheHill", "bountyHunter", "weakestLink", "teamBattle", "bossBattle", "minefield", "theVault"];
const MISS = [0, "S"];
const S = (n) => [n, "S"];
const D = (n) => [n, "D"];
const Tr = (n) => [n, "T"];
/** A started game with n participants (slot = host index). options: {params, assist, context, seed}. */
function make(key, n, options = {}) {
  const players = Array.from({ length: n }, (_, i) => i);
  const m = M.create(key, { players, names: players.map((i) => `P${i}`), seed: options.seed || 1, params: options.params, assist: options.assist, context: options.context });
  M.ready(m);
  return m;
}
/** Throw the darts [n, ring] one after the other. */
const throwAll = (m, darts) => darts.forEach(([n, ring]) => M.dart(m, { n, m: ring }));
const prompt = (m) => M.view(m).prompt.key;
/**
 * A participant leaves: calls the forfeit handler of the game directly. (M.forfeit of core.js would cancel a game that the handler lets
 * go on; the handler returns true in that case, false when the game cannot go on.)
 */
const leave = (m, slot) => M.get(m.key).forfeit(m, slot);

// ---- registration
{
  for (const key of KEYS) {
    const def = M.get(key);
    check(def && def.art === key && def.rules.length >= 2 && def.rules.length <= 4 && def.sounds.length > 0 && def.summary && def.weight > 0 && def.duration > 0, `${key}: registered with the full definition`);
    check(Object.values(def.params).every((p) => p.label && (p.type === "bool" || (p.min <= p.default && p.default <= p.max))), `${key}: parameters have labels and sane defaults`);
    const m = make(key, def.minPlayers);
    check(M.view(m).input.buttons.length === 0 && M.view(m).input.dart, `${key}: dart input only (no button on the 0 key)`);
  }
  equal(KEYS.map((key) => [M.get(key).id, M.get(key).category]), [[29, "multi"], [30, "multi"], [31, "multi"], [32, "coop"], [33, "coop"], [34, "multi"], [35, "multi"]], "ids and categories");
  equal(KEYS.map((key) => [M.get(key).minPlayers, M.get(key).maxPlayers]), [[2, 8], [3, 8], [3, 8], [4, 8], [2, 8], [2, 8], [2, 8]], "player ranges");
}

// ---- 29 King of the Hill
{
  const play = (n, darts, options) => {
    const m = make("kingOfTheHill", n, options);
    m.data.target = 7;
    throwAll(m, darts);
    return m;
  };
  let m = play(3, [S(7), D(7), S(7)]);
  equal([m.result.winners, m.result.scores, m.result.extra.king], [[1], { 0: 7, 1: 14, 2: 7 }, 1], "a double beats a single hit: the better challenger becomes king");
  equal(play(3, [S(7), S(7), S(7)]).result.winners, [0], "a tie keeps the king");
  equal(play(3, [MISS, MISS, MISS]).result.winners, [0], "everybody misses: the king stays");
  equal(play(2, [S(20), S(7)]).result.winners, [1], "another number is a miss; a hit of the target beats it");
  equal(play(3, [Tr(7), D(7), S(7)]).result.winners, [0], "a triple holds against a double");
  m = play(2, [S(7), S(1), MISS, Tr(7)], { params: { darts: 2 } });
  equal([m.result.winners, m.throws], [[1], 4], "two darts per player: the best dart of the visit counts");
  m = make("kingOfTheHill", 2, { params: { darts: 2 } });
  M.dart(m, { n: 1, m: "S" });
  equal(m.active, 0, "the second dart of the visit is still the same player's");
  m = play(2, [MISS, MISS, Tr(7)], { assist: [0, 1] });
  equal([m.result.winners, m.throws], [[1], 3], "assist +1: one extra dart");
  m = play(2, [MISS, MISS, Tr(7)], { assist: [0, -1] });
  equal([m.throws, m.result.winners], [2, [0]], "assist -1 never goes below one dart");
  m = make("kingOfTheHill", 3);
  m.data.target = 7;
  equal([prompt(m), M.view(m).slots.map((s) => s.tag)], ["{name} defends the hill: hit {n}", [undefined, undefined, undefined]], "the first thrower defends");
  M.dart(m, { n: 7, m: "S" });
  equal([prompt(m), M.view(m).slots[0].tag.key, M.view(m).input.dart], ["{name} challenges {king}: hit {n}", "King", true], "then the challengers throw");
  m = play(3, [S(7)]);
  leave(m, 0);
  throwAll(m, [MISS, S(7)]);
  equal([m.result.winners, m.result.scores], [[2], { 1: 0, 2: 7 }], "the king leaves: the best remaining result is the king");
  m = play(3, [S(7)]);
  leave(m, 1);
  equal(m.active, 2, "the active challenger leaves: the next one throws");
  throwAll(m, [D(7)]);
  equal(m.result.winners, [2], "...and the game goes on");
  m = play(2, []);
  leave(m, 0);
  equal(m.result.winners, [1], "the last one left wins");
  m = play(8, [MISS, MISS, MISS, MISS, MISS, MISS, MISS, S(7)]);
  equal([m.result.winners, m.throws, m.result.losers.length], [[7], 8, 7], "eight players: one dart each, the last challenger can take the hill");
}

// ---- 30 Bounty Hunter
{
  const hunt = (n, options, targets, darts) => {
    const m = make("bountyHunter", n, options);
    targets.forEach((t, i) => { if (t !== null) m.data.targets[i] = t; });
    throwAll(m, darts);
    return m;
  };
  const ctx = { context: { banked: [3, 12, 7, 9] } };
  let m = make("bountyHunter", 4, ctx);
  equal([m.data.leader, m.data.hunters, m.data.bounty, m.active], [1, [0, 2, 3], 5, 0], "the leader is the target and does not throw; the bounty is capped by maxBounty");
  equal(M.view(m).slots[1].tag.key, "Bounty target", "the leader is tagged");
  m = hunt(4, ctx, [5, null, 6, 7], [S(5), MISS, S(7)]);
  equal([m.result.winners, m.result.extra.transfers, m.result.extra.leaderHolds], [[0, 3], [{ from: 1, to: 0, amount: 3 }, { from: 1, to: 3, amount: 2 }], false], "two hunters share the capped bounty in throw order");
  equal(m.result.scores, { 0: 1, 2: 0, 3: 1, 1: -5 }, "scores: hits and the deduction of the leader");
  m = hunt(4, ctx, [5, null, 6, 7], [MISS, S(6), MISS]);
  equal([m.result.winners, m.result.extra.transfers], [[2], [{ from: 1, to: 2, amount: 5 }]], "a single hunter claims the whole bounty");
  m = hunt(4, ctx, [5, null, 6, 7], [S(20), S(20), S(20)]);
  equal([m.result.draw, m.result.winners, m.result.extra.leaderHolds, m.result.extra.transfers], [true, [], true, []], "nobody hits: no winners, the leader holds");
  m = hunt(4, { context: { banked: [3, 2, 0, 1] } }, [null, 5, 6, 7], [S(5), S(6), MISS]);
  equal([m.data.leader, m.result.extra.transfers], [0, [{ from: 0, to: 1, amount: 2 }, { from: 0, to: 2, amount: 1 }]], "the bounty is never more than the leader's points");
  m = hunt(4, { context: { banked: [0, 1, 0, 0] } }, [5, null, 6, 7], [S(5), S(6), MISS]);
  equal([m.result.winners, m.result.extra.transfers], [[0, 2], [{ from: 1, to: 0, amount: 1 }]], "one point cannot be split: only the first hunter gets it");
  m = hunt(3, { context: { banked: [0, 0, 0] } }, [null, 5, 6], [S(5), MISS]);
  equal([m.result.winners, m.result.extra.transfers, m.result.extra.bounty], [[1], [], 0], "a leader without points: a hit wins but nothing is transferred");
  m = make("bountyHunter", 3, { context: { banked: [5, 5, 1] } });
  equal(m.data.leader, 0, "a tie for the lead: the first slot");
  m = make("bountyHunter", 3);
  equal([m.data.leader, m.data.bounty, m.data.hunters], [0, 5, [1, 2]], "without context slot 0 is the leader and the bounty is maxBounty");
  equal(make("bountyHunter", 3, { params: { maxBounty: 2 }, context: { banked: [50, 1, 1] } }).data.bounty, 2, "param maxBounty");
  m = hunt(3, { params: { minMultiplier: 2 } }, [null, 5, 6], [S(5), S(6)]);
  equal(m.result.draw, true, "minMultiplier 2: singles do not claim");
  m = hunt(3, { params: { minMultiplier: 2 } }, [null, 5, 6], [D(5), Tr(6)]);
  equal(m.result.winners, [1, 2], "minMultiplier 2: doubles and triples claim");
  equal(M.view(make("bountyHunter", 3, { params: { minMultiplier: 3 } })).widgets[0].m, "T", "minMultiplier 3: the target asks for a triple");
  m = make("bountyHunter", 3, { params: { darts: 2 }, assist: [0, 1, 0] });
  m.data.targets[1] = 5;
  m.data.targets[2] = 6;
  throwAll(m, [MISS, MISS, S(5)]);
  equal([m.active, m.data.hit[1]], [2, true], "assist +1 gives a third dart; a hit ends the turn early and the next hunter throws");
  throwAll(m, [MISS]);
  equal(m.active, 2, "...who has the two darts of the parameter");
  m = hunt(3, {}, [null, 5, 6], []);
  leave(m, 1);
  equal([m.active, m.data.hunters], [2, [2]], "the active hunter leaves: the next one throws");
  throwAll(m, [S(6)]);
  equal([m.result.winners, m.result.extra.transfers], [[2], [{ from: 0, to: 2, amount: 5 }]], "...and the game goes on");
  m = hunt(3, {}, [null, 5, 6], [S(5)]);
  leave(m, 1);
  throwAll(m, [MISS]);
  equal([m.result.draw, m.result.extra.leaderHolds], [true, true], "a hunter who left loses a hit that he had");
  m = hunt(3, {}, [], []);
  equal(leave(m, 0), false, "the bounty target leaving: the game cannot go on");
  M.forfeit(m, 0);
  equal([m.result.cancelled, m.result.draw], [true, true], "the leader leaves: cancelled");
  m = make("bountyHunter", 8);
  for (let i = 0; i < 7; i++) {
    equal(m.active, i + 1, `eight players: hunter ${i + 1} throws`);
    M.dart(m, { n: 0, m: "S" });
  }
  equal([m.done, m.result.draw], [true, true], "eight players: seven hunters, nobody hit");
}

// ---- 31 The Weakest Link
{
  const visit = (m, a, b, c) => throwAll(m, [a, b, c]);
  let m = make("weakestLink", 3);
  visit(m, S(20), S(20), S(20));
  visit(m, S(10), S(10), S(10));
  visit(m, S(15), S(15), S(15));
  equal([m.data.alive, m.data.out, m.active, m.data.round], [[0, 2], [1], 0, 2], "the lowest total is eliminated and the next round starts");
  equal(M.view(m).widgets.some((w) => w.type === "banner"), true, "the elimination is announced");
  visit(m, S(20), S(20), S(20));
  visit(m, S(20), S(20), S(20));
  equal([m.result.winners, m.result.scores, m.result.extra.out], [[2], { 0: 120, 1: 30, 2: 105 }, [1, 0]], "an exact tie: the earliest slot is eliminated");
  m = make("weakestLink", 3);
  visit(m, Tr(20), MISS, MISS);
  visit(m, MISS, MISS, Tr(20));
  visit(m, S(20), S(20), S(20));
  equal(m.data.out, [0], "the same total: the lower last dart is eliminated");
  m = make("weakestLink", 3);
  visit(m, MISS, S(20), S(10));
  visit(m, S(20), MISS, S(10));
  visit(m, S(20), S(20), S(20));
  equal(m.data.out, [1], "the same total and last dart: the lower second dart is eliminated");
  m = make("weakestLink", 3, { assist: [1, 0, 0] });
  visit(m, S(10), S(10), S(20));
  visit(m, S(15), S(15), S(15));
  visit(m, S(20), S(20), S(20));
  equal(m.data.out, [1], "assist +1: ten bonus points for the comparison");
  m = make("weakestLink", 3, { assist: [-1, 0, 0] });
  visit(m, S(15), S(15), S(15));
  visit(m, S(14), S(14), S(14));
  visit(m, S(20), S(20), S(20));
  equal([m.data.out, m.data.totals[0]], [[0], 45], "assist -1: ten points less for the comparison (the real total is kept)");
  m = make("weakestLink", 4, { params: { maxRounds: 2 } });
  for (const row of [[MISS, MISS, MISS], [S(20), S(20), S(20)], [S(20), S(20), S(20)], [S(20), S(20), S(20)]]) visit(m, ...row);
  for (const row of [[MISS, MISS, MISS], [S(20), S(20), S(20)], [S(19), S(19), S(19)]]) visit(m, ...row);
  equal([m.done, m.result.winners, m.result.draw], [true, [2], false], "round limit: the best total of the survivors wins");
  m = make("weakestLink", 4, { params: { maxRounds: 2 } });
  for (const row of [[MISS, MISS, MISS], [S(20), S(20), S(20)], [S(20), S(20), S(20)], [S(20), S(20), S(20)], [MISS, MISS, MISS], [S(20), S(20), S(20)], [S(20), S(20), S(20)]]) visit(m, ...row);
  equal([m.done, m.result.draw, m.result.winners], [true, true, []], "round limit with equal totals: a draw");
  m = make("weakestLink", 3);
  leave(m, 0);
  equal([m.data.alive, m.active], [[1, 2], 1], "the active player leaves: the next one throws");
  visit(m, S(20), S(20), S(20));
  visit(m, S(1), S(1), S(1));
  equal(m.result.winners, [1], "...the round is played without him and the game goes on");
  m = make("weakestLink", 3);
  visit(m, S(20), S(20), S(20));
  leave(m, 0);
  visit(m, S(1), S(1), S(1));
  visit(m, S(2), S(2), S(2));
  equal(m.result.winners, [2], "a player who already threw leaves: his visit is gone");
  m = make("weakestLink", 3);
  leave(m, 0);
  leave(m, 1);
  equal(m.result.winners, [2], "the last one left wins");
  m = make("weakestLink", 8);
  for (let round = 0; round < 7; round++) for (let slot = round; slot < 8; slot++) visit(m, S(slot + 1), S(slot + 1), S(slot + 1));
  equal([m.result.winners, m.throws, m.result.extra.out], [[7], 105, [0, 1, 2, 3, 4, 5, 6]], "eight players: seven rounds, one elimination per round");
  m = make("weakestLink", 5);
  equal([prompt(m), M.view(m).input.dart, M.view(m).slots.length], ["{name}: throw three darts", true, 5], "view with five players");
}

// ---- 32 Team Battle
{
  /** A game with fixed teams and targets 5, 6, 7, 8, 9. */
  const setup = (teams, options = {}) => {
    const m = make("teamBattle", teams[0].length + teams[1].length, options);
    m.data.teams = teams.map((t) => t.slice());
    m.data.orig = teams.map((t) => t.slice());
    m.data.targets = [5, 6, 7, 8, 9];
    m.data.goal = 5;
    m.active = teams[0][0];
    return m;
  };
  const four = [[0, 1], [2, 3]];
  let m = setup(four);
  throwAll(m, [S(5), MISS, S(6), MISS, S(7), MISS, S(8), MISS, S(9)]);
  equal([m.done, m.active, m.data.progress], [false, 2, [5, 0]], "equal attempts: the second team still throws after the first finished");
  M.dart(m, { n: 0, m: "S" });
  equal([m.result.winners, m.result.losers, m.result.extra.winnerTeam, m.result.extra.teams[0].progress], [[0, 1], [2, 3], 0, 5], "the first team to complete the targets wins");
  m = setup(four, {});
  m.fair = false;
  throwAll(m, [S(5), MISS, S(6), MISS, S(7), MISS, S(8), MISS, S(9)]);
  equal([m.done, m.result.winners], [true, [0, 1]], "without equal attempts the first finisher wins at once");
  m = setup(four);
  throwAll(m, [S(5), S(5), S(6), S(6), S(7), S(7), S(8), S(8), S(9), D(9)]);
  equal([m.result.winners, m.result.extra.teams.map((t) => t.hits)], [[2, 3], [5, 6]], "both finish in the same round: the better rings decide");
  m = setup(four);
  throwAll(m, [S(5), S(5), S(6), S(6), S(7), S(7), S(8), S(8), S(9), S(9)]);
  equal([m.result.draw, m.result.extra.winnerTeam], [true, -1], "both finish with equal rings: a draw");
  m = setup(four, { params: { maxThrows: 10 } });
  for (let i = 0; i < 20; i++) M.dart(m, { n: 0, m: "S" });
  equal([m.result.draw, m.throws], [true, 20], "the throw limit with equal progress: a draw");
  m = setup(four, { params: { maxThrows: 10 } });
  throwAll(m, [MISS, S(5)]);
  for (let i = 0; i < 18; i++) M.dart(m, { n: 0, m: "S" });
  equal([m.result.winners, m.result.scores], [[2, 3], { 0: 0, 1: 0, 2: 1, 3: 1 }], "the throw limit: the team with more targets wins");
  m = setup(four);
  throwAll(m, [S(5), S(7), S(6)]);
  equal([m.data.progress, m.active], [[2, 0], 3], "members alternate within the team, teams alternate");
  m = setup(four, { assist: [1, 0, 0, 0] });
  throwAll(m, [S(20), S(20)]);
  equal(m.data.progress, [1, 0], "assist +1: a board neighbour of the number counts (only for that member)");
  m = setup(four);
  leave(m, 0);
  equal([m.active, m.data.teams[0]], [1, [1]], "a member leaves: the team goes on without him");
  leave(m, 1);
  equal([m.result.winners, m.result.losers], [[2, 3], [0, 1]], "a team without members loses");
  m = setup(four);
  throwAll(m, [S(5)]);
  leave(m, 2);
  equal([m.active, m.data.teams[1]], [3, [3]], "the active member of the other team leaves: the next one throws");
  for (const n of [4, 5, 6, 8]) {
    const sizes = new Set();
    for (let seed = 1; seed <= 20; seed++) {
      m = make("teamBattle", n, { seed });
      const [a, b] = m.data.teams;
      equal([[...a, ...b].sort((x, y) => x - y), a.length - b.length, new Set(m.data.targets).size, m.data.targets.length], [Array.from({ length: n }, (_, i) => i), n % 2, 5, 5], `${n} players, seed ${seed}: two balanced teams and five different targets`);
      sizes.add(a.join(","));
    }
    check(sizes.size > 1, `${n} players: the teams are shuffled by the seed`);
  }
  for (let seed = 1; seed <= 20; seed++) {
    const probe = { rng: seed };
    const extra = M.shuffle(probe, [0, 1, 2, 3, 4]).pop();
    m = make("teamBattle", 5, { seed, context: { banked: [9, 1, 1, 1, 1] } });
    const small = m.data.teams.find((t) => t.length === 2);
    if (extra !== 0) check(small.includes(0), `seed ${seed}: the odd extra player joins the team with fewer banked points`);
  }
  m = make("teamBattle", 8);
  equal([M.view(m).widgets.map((w) => w.type), M.view(m).widgets[1].teams.map((t) => t.slots.length)], [["target", "teams"], [4, 4]], "view of eight players: teams widget");
  m = make("teamBattle", 4, { params: { targets: 3 } });
  equal(m.data.goal, 3, "param targets");
}

// ---- 33 Boss Battle
{
  const boss = (m, ring, n = 7) => {
    m.data.target = 7;
    M.dart(m, { n, m: ring });
  };
  let m = make("bossBattle", 2, { params: { bossHp: 5 } });
  boss(m, "T");
  boss(m, "D");
  equal([m.result.winners, m.result.contributions, m.result.extra.bossDefeated, m.result.draw], [[0, 1], { 0: 3, 1: 2 }, true, false], "the boss is defeated: everybody wins, contributions are the damage");
  m = make("bossBattle", 2, { params: { bossHp: 5 } });
  boss(m, "T");
  boss(m, "T");
  equal([m.result.contributions, m.data.hp], [{ 0: 3, 1: 2 }, 0], "damage is capped by the remaining health");
  m = make("bossBattle", 2, { params: { bossHp: 5, maxThrows: 6 } });
  boss(m, "S");
  boss(m, "S", 20);
  for (let i = 0; i < 4; i++) boss(m, "S", 0);
  equal([m.result.winners, m.result.losers, m.result.draw, m.result.extra.bossDefeated, m.result.contributions, m.throws], [[], [0, 1], true, false, { 0: 1, 1: 0 }, 6], "out of darts: nobody wins, extra.bossDefeated is false");
  m = make("bossBattle", 4, { params: { maxThrows: 6 } });
  for (let i = 0; i < 8; i++) boss(m, "S", 0);
  equal(m.throws, 8, "equal attempts: the round is played to the end");
  m = make("bossBattle", 4, { params: { maxThrows: 6 } });
  m.fair = false;
  for (let i = 0; i < 8 && !m.done; i++) boss(m, "S", 0);
  equal(m.throws, 6, "without equal attempts the limit is exact");
  m = make("bossBattle", 3, { params: { bossHp: 5 }, assist: [1, -1, 0] });
  boss(m, "S");
  boss(m, "S");
  boss(m, "D");
  equal([m.data.dmg, m.data.hp], [[2, 0, 2], 1], "assist: +1 adds 1 damage to a hit, -1 takes 1 (a single does nothing)");
  m = make("bossBattle", 2, { params: { bossHp: 5 } });
  boss(m, "T", 20);
  equal([m.data.hp, m.data.last.hit], [5, false], "another number does no damage");
  equal(m.data.target >= 1 && m.data.target <= 20, true, "every dart gets a new target");
  m = make("bossBattle", 3, { params: { bossHp: 5 } });
  leave(m, 0);
  equal([m.active, m.data.alive], [1, [1, 2]], "the active player leaves: the next one throws");
  boss(m, "T");
  boss(m, "D");
  equal([m.result.winners, m.result.losers], [[1, 2], [0]], "the others fight on; the leaver gets no reward");
  m = make("bossBattle", 2);
  M.forfeit(m, 0);
  equal(m.done, false, "the framework lets the game go on when the handler removed the participant");
  M.forfeit(m, 1);
  equal(m.result.cancelled, true, "nobody left: cancelled");
  m = make("bossBattle", 8, { params: { bossHp: 5 } });
  for (let i = 0; i < 8; i++) {
    equal(m.active, i, `eight players: player ${i} throws`);
    boss(m, "S", 0);
  }
  equal(m.active, 0, "a new round starts");
  equal([M.view(m).widgets.map((w) => w.type), M.view(m).widgets[1].max], [["target", "boss"], 5], "view: target and boss widget");
}

// ---- 34 Minefield
{
  const field = (n, options = {}) => {
    const m = make("minefield", n, options);
    m.data.mines = [1, 2, 3, 4, 5];
    return m;
  };
  let m = field(2);
  throwAll(m, [S(25), S(1)]);
  equal([m.result.winners, m.result.scores, m.result.extra.safeThrows, m.data.mines.length], [[0], { 0: 25, 1: 0 }, [1, 0], 6], "a safe throw adds a forbidden number; a forbidden number eliminates; the last survivor wins");
  m = field(2);
  throwAll(m, [S(1), S(25)]);
  equal(m.result.winners, [1], "equal attempts: the second player still has to throw");
  m = field(2);
  throwAll(m, [S(25), D(25), MISS, S(1)]);
  equal([m.result.winners, m.result.extra.out], [[1], [0, 1]], "everybody falls in the same round: the most safe points win");
  m = field(2);
  throwAll(m, [S(25), S(25), MISS, S(1)]);
  equal([m.result.draw, m.result.winners], [true, []], "everybody falls in the same round with equal points: a draw");
  m = field(2);
  m.fair = false;
  throwAll(m, [S(1)]);
  equal([m.result.winners, m.throws], [[1], 1], "without equal attempts the survivor wins at once");
  m = field(3);
  throwAll(m, [MISS, S(25), S(25), S(25), MISS]);
  equal([m.result.winners, m.result.extra.out], [[1], [0, 2]], "a miss eliminates; the eliminated player is skipped");
  m = field(2, { assist: [1, 0] });
  equal([M.view(m).slots[0].lives, M.view(m).slots[0].maxLives, M.view(m).slots[1].maxLives], [2, 2, 1], "assist +1: a second life");
  throwAll(m, [S(1), S(25)]);
  equal([m.done, m.data.lives[0], m.data.safe[0]], [false, 1, 0], "...the first mistake costs a life, not the game");
  throwAll(m, [S(2), S(25)]);
  equal(m.result.winners, [1], "...the second one eliminates");
  m = field(3, { params: { maxRounds: 3 } });
  for (let i = 0; i < 3; i++) throwAll(m, [S(25), D(25), S(25)]);
  equal([m.result.winners, m.result.scores, m.data.round], [[1], { 0: 75, 1: 150, 2: 75 }, 3], "round limit: the most safe points win");
  m = field(3, { params: { maxRounds: 3 } });
  for (let i = 0; i < 9; i++) M.dart(m, { n: 25, m: "S" });
  equal([m.result.draw, m.result.cancelled], [true, false], "round limit with equal points: a draw");
  m = field(2, { params: { maxRounds: 50 } });
  for (let i = 0; i < 80; i++) M.dart(m, { n: 25, m: "S" });
  equal([m.data.mines.length, new Set(m.data.mines).size, m.data.mines.every((n) => n >= 1 && n <= 20)], [18, 18, true], "at most 18 different forbidden numbers");
  equal(make("minefield", 2, { params: { mines: 10 } }).data.mines.length, 10, "param mines");
  m = field(3);
  leave(m, 0);
  equal([m.active, m.data.alive], [1, [1, 2]], "the active player leaves: the next one throws");
  leave(m, 2);
  equal(m.result.winners, [1], "the last one left wins");
  m = field(2);
  throwAll(m, [S(25), S(3)]);
  const dead = M.view(m);
  m = field(3);
  throwAll(m, [S(3)]);
  const view = M.view(m);
  equal([view.widgets[0].type, view.widgets[0].mode, view.widgets[0].items.length, view.widgets[0].items.filter((i) => ["forbidden", "mine"].includes(i.state)).length, view.widgets[0].items.find((i) => i.n === 3).state], ["numbers", "ring", 20, 5, "mine"], "view: forbidden numbers on the ring, the exploded one marked");
  check(dead.widgets[0].items.length === 20, "view after the end");
  m = field(8);
  for (let i = 0; i < 8; i++) M.dart(m, { n: i === 7 ? 25 : 1, m: "S" });
  equal([m.done, m.result.winners], [true, [7]], "eight players: only the bull-thrower survives");
}

// ---- 35 The Vault
{
  const vault = (n, options = {}) => {
    const m = make("theVault", n, options);
    m.data.code = [20, 9, 14, 7, 3].slice(0, m.data.code.length);
    return m;
  };
  let m = vault(2);
  throwAll(m, [S(1)]);
  const hot = M.view(m).widgets[1];
  equal([hot.text.key, hot.tone, m.data.index], ["{name}: {n} is hot. The target is 1 or 2 wedges away.", "warn", 0], "a near miss gives an amber hint and leaves the lock closed");
  throwAll(m, [S(10)]);
  equal(M.view(m).widgets[1].text.key, "{name}: {n} is cold", "far away is cold");
  throwAll(m, [S(4)]);
  equal([M.view(m).widgets[1].text.key, M.view(m).widgets[1].text.values], ["{name}: {n} is warm", { name: "P0", n: 4 }], "three places away is warm");
  throwAll(m, [S(20)]);
  const open = M.view(m);
  equal([open.widgets[0].digits, open.widgets[0].index, open.widgets[1].text.key, open.widgets[1].tone, m.data.opened], [[20, null, null], 1, "{name} opened lock {lock}!", "good", [0, 1]], "a hit gives green confirmation; the other digits stay hidden");
  check(!JSON.stringify(open.widgets).includes("14") && !JSON.stringify(open.prompt).includes("14"), "the view does not leak the combination");
  throwAll(m, [D(9), Tr(14)]);
  equal([m.result.winners, m.result.scores, m.result.extra.code, m.throws], [[1], { 0: 1, 1: 2 }, [20, 9, 14], 6], "whoever opens the last lock wins");
  equal(M.view(m).widgets[0].digits, [20, 9, 14], "the combination is shown when the game is over");
  m = vault(2, { params: { hints: false } });
  throwAll(m, [S(1)]);
  equal(M.view(m).widgets.length, 1, "without hints there is no hot / cold banner");
  m = vault(2);
  throwAll(m, [MISS]);
  equal(M.view(m).widgets.length, 1, "a miss gives no hint");
  m = vault(2, { params: { maxThrows: 10 } });
  throwAll(m, [MISS, S(20)]);
  for (let i = 0; i < 8; i++) M.dart(m, { n: 0, m: "S" });
  equal([m.result.winners, m.throws], [[1], 10], "dart limit: the most opened locks win");
  const closed = M.view(m).widgets[0];
  equal([prompt(m), closed.digits, closed.opened], ["The vault stays closed", [20, 9, 14], 1], "the result reveals the code and reports how many locks actually opened");
  m = vault(2, { params: { maxThrows: 10 } });
  throwAll(m, [S(20), S(9)]);
  for (let i = 0; i < 8; i++) M.dart(m, { n: 0, m: "S" });
  equal([m.result.draw, m.result.cancelled], [true, false], "dart limit with equal locks: a draw");
  m = vault(2, { params: { maxThrows: 10 } });
  for (let i = 0; i < 10; i++) M.dart(m, { n: 0, m: "S" });
  equal([m.result.draw, m.result.winners], [true, []], "dart limit and nothing opened: a draw");
  m = vault(2, { assist: [1, 0] });
  throwAll(m, [S(1)]);
  equal(m.data.index, 1, "assist +1: a board neighbour opens the lock");
  m = vault(2, { assist: [0, 0] });
  throwAll(m, [S(1), S(1)]);
  equal(m.data.index, 0, "without assist only the exact number opens it");
  equal(vault(2, { params: { digits: 5 } }).data.code.length, 5, "param digits");
  m = make("theVault", 2);
  equal(new Set(m.data.code).size, 3, "the digits are different numbers");
  m = vault(3);
  leave(m, 0);
  equal([m.active, m.data.alive], [1, [1, 2]], "the first player leaves: the order goes on with the next one");
  throwAll(m, [MISS, MISS]);
  equal(m.active, 1, "alternating between the two remaining players");
  leave(m, 2);
  equal(m.result.winners, [1], "the last one left wins");
  m = vault(3);
  throwAll(m, [MISS]);
  leave(m, 0);
  equal(m.active, 1, "a player who already threw leaves: the active player stays");
  m = vault(8);
  for (let i = 0; i < 9; i++) {
    equal(m.active, i % 8, `eight players: throw ${i}`);
    M.dart(m, { n: 0, m: "S" });
  }
}

// ---- fuzz: every game keeps the invariants with random and aimed darts
{
  const bool = (rand, p) => rand() < p;
  const report = fuzz(M, {
    keys: KEYS,
    seeds: 40,
    aim: {
      // survive: throw an allowed number most of the time (the games then end at the round limit)
      minefield: (view, m, rand) => {
        const free = view.widgets[0].items.filter((i) => i.state === "normal").map((i) => i.n);
        return free.length && bool(rand, 0.9) ? { n: free[Math.floor(rand() * free.length)], m: "S" } : null;
      },
      // the bot knows the combination half of the time
      theVault: (view, m, rand) => (bool(rand, 0.5) ? { n: m.data.code[m.data.index], m: "S" } : null),
      // keep every player alive for a while
      weakestLink: (view, m, rand) => (bool(rand, 0.5) ? { n: 1 + Math.floor(rand() * 20), m: "S" } : null),
    },
  });
  report.failures.slice(0, 20).forEach((message) => console.error(`FAIL: ${message}`));
  equal(report.failures.length, 0, "fuzz: the group minigames keep the invariants");
  check(report.games > 0, "fuzz played games");
  check(report.cancelled <= report.games * 0.02, `fuzz: few games are cancelled (${report.cancelled} of ${report.games})`);
  KEYS.forEach((key) => check(report.darts[key] && report.darts[key].max < 400, `fuzz: ${key} ends within the throw limit (max ${report.darts[key] && report.darts[key].max})`));
}

console.log(`minigames multi: ${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
