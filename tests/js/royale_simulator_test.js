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

// Tests of the Dart Royale balancing simulator (tools/royale-simulator.js and tools/royale-sim/): the seeded randomness, the profiles and
// strategies, the dart model against the real engine, reproducibility, smoke runs of every preset and mode, the metrics, the HTML /
// JSON / Markdown output, the comparison, the command line and the speed. The whole file runs in about 15 seconds.
//   node tests/js/royale_simulator_test.js
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Royale = require("../../js/royale.js");
const sim = require("../../tools/royale-simulator.js");

const { bots } = sim;

let checks = 0;
const check = (condition, message) => {
  checks++;
  assert.ok(condition, message);
};
const equal = (actual, expected, message) => {
  checks++;
  assert.deepStrictEqual(actual, expected, message);
};
const near = (actual, expected, tolerance, message) => check(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} is not ${expected} +-${tolerance}`);

const tmpFile = (name) => path.join(os.tmpdir(), `royale-sim-test-${process.pid}-${name}`);
const people = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `P${i + 1}` }));

async function run() {
  // ---------------------------------------------------------------- seeded randomness
  {
    const a = bots.makeRng(42);
    const b = bots.makeRng(42);
    const c = bots.makeRng(43);
    const first = Array.from({ length: 5 }, a);
    equal(first, Array.from({ length: 5 }, b), "the same seed gives the same numbers");
    check(first.some((value, i) => value !== c()), "another seed gives other numbers");
    check(first.every((value) => value >= 0 && value < 1), "numbers are in [0, 1)");
    equal(bots.deriveSeed(1, 2, 3), bots.deriveSeed(1, 2, 3), "derived seeds are deterministic");
    check(bots.deriveSeed(1, 2, 3) !== bots.deriveSeed(1, 2, 4) && bots.deriveSeed(1, 2, 3) !== bots.deriveSeed(2, 2, 3), "derived seeds differ");
  }

  // ---------------------------------------------------------------- profiles and the dart model
  {
    const p = sim.PROFILES;
    equal(Object.keys(p), ["beginner", "casual", "advanced", "expert"], "four profiles");
    equal(Object.values(p).map((x) => [x.target, x.double, x.triple]), [[0.35, 0.1, 0.05], [0.6, 0.25, 0.12], [0.8, 0.45, 0.25], [0.9, 0.6, 0.4]], "accuracies of the profiles");
    near(bots.kindModel("wildcard", p.beginner).p, 0.35 + 0.65 * 0.7, 1e-12, "wildcard of the beginner");
    near(bots.kindModel("wildcard", p.expert).p, 0.97, 1e-12, "wildcard of the expert");
    check(bots.kindModel("wildcard", { target: 0.99, double: 0, triple: 0 }).p === 0.98, "wildcard is capped at 98%");
    equal([bots.kindModel("anyDouble", p.casual).p, bots.kindModel("anyTriple", p.casual).p, bots.kindModel("number", p.casual).p, bots.kindModel("bull", p.casual).p], [0.25, 0.12, 0.6, 0.6], "double, triple, number and bull accuracy");
    near(bots.kindModel("exact", p.expert, { seg: { n: 5, m: "D" } }).p, 0.6 * 0.6, 1e-12, "exact double is 0.6 times the double accuracy");
    near(bots.kindModel("exact", p.expert, { seg: { n: 5, m: "T" } }).p, 0.4 * 0.6, 1e-12, "exact triple is 0.6 times the triple accuracy");
    near(bots.kindModel("number", p.expert).mult, 1 + 0.4 * 0.6 + 2 * 0.4 * 0.4, 1e-12, "expected multiplier of a hit on a number");
    near(bots.completionProbability(0.5, 1, 3, false), 0.875, 1e-12, "three attempts");
    near(bots.completionProbability(0.5, 1, 1, true), 0.75, 1e-12, "second chance is one more dart");
    near(bots.completionProbability(0.5, 2, 1, false), 0.25, 1e-12, "two hits in a row");
    near(bots.completionProbability(0.5, 2, 1, true), 0.25 * (1 + 2 * 0.5), 1e-12, "two hits with a second chance");
  }

  // a hit dart must be a hit for the real engine, a miss dart a miss, for every kind of challenge; Royale does the judging
  {
    const profile = sim.PROFILES.advanced;
    const kinds = {
      number: ["number:3"], bull: ["bull"], wildcard: ["wildcard"], anyDouble: ["doubleChallenge"], anyTriple: ["tripleChallenge"],
      multi2: ["doubleHit"], multi3: ["tripleHit"], exact: ["highRisk"], gamble: ["gamble"],
    };
    for (const [kind, [card]] of Object.entries(kinds)) {
      for (let seed = 1; seed <= 40; seed++) {
        for (const wantHit of [true, false]) {
          const rng = bots.makeRng(seed);
          const g = Royale.newGame({ preset: "custom", cards: { number: 20, bull: 1 }, attempts: 1 }, people(2), seed, 0, ["number:1", card, "number:2"].reverse());
          // throw until the challenge is decided (a hit completes it, a miss busts: the next player's challenge is another object)
          const play = (win) => {
            const before = g.challenge;
            for (let guard = 0; g.challenge === before && !g.over && guard < 6; guard++) {
              if (g.retrieve) Royale.retrieved(g);
              Royale.dart(g, win ? bots.hitDart(g.challenge, profile, rng) : bots.missDart(g.challenge, rng));
            }
          };
          play(true); // the opener
          if (card === "gamble") {
            Royale.next(g);
            Royale.gamble(g, true);
          } else {
            Royale.next(g);
          }
          const challenge = g.challenge;
          check(challenge !== null, `${kind}: a challenge is active`);
          const potBefore = g.pot;
          const bustsBefore = g.players[0].stats.busts;
          play(wantHit);
          if (wantHit) check(g.pot > potBefore && g.phase === "DECISION", `${kind}: the hit dart is a hit (seed ${seed})`);
          else check(g.players[0].stats.busts === bustsBefore + 1, `${kind}: the miss dart is a miss (seed ${seed})`);
        }
      }
    }
    // the accuracy of the dart choice
    const rng = bots.makeRng(9);
    let hits = 0;
    for (let i = 0; i < 20000; i++) if (bots.chooseDart({ kind: "number", target: 7 }, sim.PROFILES.expert, rng).n === 7) hits++;
    near(hits / 20000, 0.9, 0.01, "an expert hits a number in 90% of the darts");
    let doubles = 0;
    let numberHits = 0;
    for (let i = 0; i < 40000; i++) {
      const dart = bots.chooseDart({ kind: "number", target: 7 }, sim.PROFILES.expert, rng);
      if (dart.n === 7) {
        numberHits++;
        if (dart.m === "D") doubles++;
      }
    }
    near(doubles / numberHits, 0.4 * 0.6, 0.01, "a hit is a double with 0.4 * the double accuracy");
  }

  // ---------------------------------------------------------------- lineups
  {
    const lineup = sim.parseLineup("expert:balanced, casual:aggressive,beginner:conservative,advanced:ev,casual");
    equal(lineup.map((bot) => bot.key), ["expert:balanced", "casual:aggressive", "beginner:conservative", "advanced:ev", "casual:balanced"], "lineup keys (strategy defaults to balanced)");
    equal(sim.parseLineup("Expert:Expected-Value")[0].key, "expert:ev", "aliases and case");
    equal(sim.defaultLineup(4).map((bot) => bot.key), ["beginner:balanced", "casual:balanced", "advanced:balanced", "expert:balanced"], "default lineup: the four profiles, balanced");
    equal(sim.defaultLineup(6).map((bot) => bot.profileName), ["beginner", "casual", "advanced", "expert", "beginner", "casual"], "default lineup repeats the profiles");
    for (const bad of ["", "pro:balanced", "expert:wild", "expert:balanced:x"]) {
      let thrown = false;
      try { sim.parseLineup(bad); } catch (error) { thrown = true; }
      check(thrown, `lineup "${bad}" is rejected`);
    }
    equal(sim.resolveOptions({ lineup: "expert,casual,beginner" }).players, 3, "the lineup sets the number of players");
    equal(sim.resolveOptions({ lineup: "expert,casual,beginner", players: 2 }).lineup.length, 2, "a lineup is cut to --players");
    for (const bad of [{ players: 1 }, { players: 7 }, { games: 0 }, { games: 1.5 }, { seed: "x" }, { preset: "nope" }, { mode: "nope" }, { lineup: "expert" }]) {
      let thrown = false;
      try { sim.resolveOptions(bad); } catch (error) { thrown = true; }
      check(thrown, `options ${JSON.stringify(bad)} are rejected`);
    }
    const resolved = sim.resolveOptions({ config: { preset: "custom", cards: { number: 40, bull: 4 }, mode: "target", target: 60 }, rounds: 3 });
    equal([resolved.config.mode, resolved.config.target, resolved.config.rounds, resolved.config.cards.number], ["target", 60, 3, 40], "config file plus shortcuts");
  }

  // ---------------------------------------------------------------- strategies
  {
    const fake = (pot, extra = {}, banked = 0) => ({ pot, mustContinue: false, current: 0, config: { mode: "rounds", target: 100, potLimit: 0 }, players: [{ banked }], ...extra });
    const profile = sim.PROFILES.advanced;
    const decide = (name, state) => sim.STRATEGIES[name](state, profile);
    for (const [name, limit] of [["conservative", 5], ["balanced", 12], ["aggressive", 25], ["reckless", 60]]) {
      equal([decide(name, fake(limit - 1)), decide(name, fake(limit))], ["continue", "bank"], `${name} banks from a pot of ${limit}`);
      equal(decide(name, fake(500, { mustContinue: true })), "continue", `${name}: Forced Play always continues`);
      equal(decide(name, fake(1, { config: { mode: "target", target: 50, potLimit: 0 }, players: [{ banked: 49 }] })), "bank", `${name}: banks when the target is reached`);
      equal(decide(name, fake(500, { config: { mode: "rounds", target: 100, potLimit: 400 } })), "bank", `${name}: banks at the pot limit`);
    }
    equal(sim.STRATEGY_NAMES.slice().sort(), ["aggressive", "balanced", "conservative", "ev", "reckless"], "five strategies");

    // the expected value strategy on real states
    const real = (pot, level = 0, mode = "rounds") => {
      const g = Royale.newGame({ mode, target: 1000 }, people(3), 11, 0);
      g.phase = "DECISION";
      g.challenge = null;
      g.pot = pot;
      g.level = level;
      return g;
    };
    for (const name of ["conservative", "balanced", "aggressive", "reckless", "ev"]) {
      for (const pot of [0, 3, 12, 40, 120]) {
        for (const profileName of sim.PROFILE_NAMES) {
          const state = real(pot);
          const answer = sim.STRATEGIES[name](state, sim.PROFILES[profileName]);
          check(answer === "bank" || answer === "continue", `${name} answers bank or continue`);
          state.mustContinue = true;
          equal(sim.STRATEGIES[name](state, sim.PROFILES[profileName]), "continue", `${name} (${profileName}, pot ${pot}): must continue`);
        }
      }
    }
    const expert = sim.PROFILES.expert;
    const beginner = sim.PROFILES.beginner;
    equal(sim.STRATEGIES.ev(real(0), expert), "continue", "ev: an empty pot is always worth a card");
    equal(sim.STRATEGIES.ev(real(1000, 40), expert), "bank", "ev: even an expert banks a huge pot");
    equal(sim.STRATEGIES.ev(real(150, 8), beginner), "bank", "ev: a beginner banks a big pot");
    check(bots.expectedPotAfterDraw(real(10), expert) > bots.expectedPotAfterDraw(real(10), beginner), "ev: the expert expects more from the next card than the beginner");
    // the break-even pot of the expert is higher than the one of the beginner
    const breakEven = (profileOfBot) => {
      let pot = 0;
      while (pot < 400 && sim.STRATEGIES.ev(real(pot, 1), profileOfBot) === "continue") pot++;
      return pot;
    };
    check(breakEven(expert) > breakEven(beginner), "ev: the expert keeps going longer than the beginner");
    check(bots.expectedPotAfterDraw({ ...real(10), deck: [], discard: [] }, expert) === 10, "ev: nothing left in the deck means no change");
  }

  // ---------------------------------------------------------------- reproducibility, smoke runs, metrics
  const small = { games: 400, seed: 5 };
  {
    const a = sim.simulate(small);
    const b = sim.simulate(small);
    equal(a, b, "the same seed gives the identical result");
    check(JSON.stringify(sim.simulate({ ...small, seed: 6 })) !== JSON.stringify(a), "another seed gives another result");
    equal(JSON.parse(JSON.stringify(a)), a, "the result is plain JSON data");
  }

  for (const preset of Object.keys(Royale.PRESETS)) {
    for (const mode of ["rounds", "target", "survival"]) {
      const result = sim.simulate({ games: 150, seed: 3, preset, mode, rounds: 4, target: 40, lives: 2, blocks: false });
      check(result.main.games === 150 && result.main.overall.appearances === 600, `${preset}/${mode}: all games were played`);
      check(Math.abs(result.main.entries.reduce((sum, e) => sum + e.wins, 0) - 150) < 1e-9, `${preset}/${mode}: exactly one win per game`);
      check(result.main.game.avgRounds >= 1 && result.main.overall.bustRate > 0, `${preset}/${mode}: plausible figures`);
    }
  }

  const full = sim.simulate({ games: 2000, seed: 7 });
  {
    const main = full.main;
    equal(main.entries.map((e) => e.key), ["beginner:balanced", "casual:balanced", "advanced:balanced", "expert:balanced"], "the default lineup is played");
    const o = main.overall;
    near(o.bustRate + o.bankRate + o.freezeRate, 1, 1e-9, "every turn ends with a bust, a bank or a freeze");
    near(main.seats.reduce((sum, s) => sum + s.winRate, 0), 1, 1e-9, "the seat win rates add up to 1");
    near(main.entries.reduce((sum, e) => sum + e.winRate, 0), 1, 1e-9, "the player win rates add up to 1");
    check(main.entries.every((e) => e.appearances === 2000), "rotation: every entry plays every game");
    check(main.entries[3].winRate > main.entries[0].winRate && main.entries[3].avgPointsPerTurn > main.entries[0].avgPointsPerTurn, "the expert beats the beginner");
    check(main.entries[3].bustRate < main.entries[0].bustRate, "the expert busts less");
    near(main.entries[0].targetAccuracy, 0.35, 0.03, "the observed accuracy of the beginner");
    near(main.entries[3].targetAccuracy, 0.9, 0.02, "the observed accuracy of the expert");
    check(main.game.avgTurnsPerPlayer >= 10 && main.game.avgRounds >= 10 && main.game.avgDarts > 0, "game duration: 10 rounds at least");
    check(main.cards.reduce((sum, c) => sum + c.drawn, 0) === main.cardsDrawn, "every drawn card is counted");
    near(main.bankPots.bins.reduce((sum, b) => sum + b.share, 0), 1, 1e-9, "the banking pot histogram adds up to 1");
    near(main.bustPots.bins.reduce((sum, b) => sum + b.share, 0), 1, 1e-9, "the bust pot histogram adds up to 1");
    check(main.bankPots.average > 0 && main.bustPots.n > 0, "pots are recorded");
    check(o.longestStreak >= 3 && o.highestPot >= o.highestBank, "streaks and highest pot");
    const prison = main.cards.find((c) => c.type === "prison");
    check(prison.bustDirect === prison.n && prison.final / prison.n < 0, "a prison always busts and costs points");
    const freeze = main.cards.find((c) => c.type === "freeze");
    check(Math.abs(freeze.final) < 1e-9 && freeze.bustAfter === 0, "a freeze keeps the pot and ends the turn");
    check(main.cards.find((c) => c.type === "jackpot").immediate / main.cards.find((c) => c.type === "jackpot").n === 15, "a jackpot adds 15 at once");
    check(full.equal.seats.length === 4 && full.strategies.entries.length === 5 && full.headToHead.length === 3, "the extra blocks are there");
    check(full.equal.games >= 200 && full.strategies.games >= 200, "the extra blocks have a size");
    check(Math.abs(full.equal.seatAdvantage.difference) < 0.08, "the starting-player advantage is small");
    check(full.skillLuck.explainedByEntry > 0.2 && full.skillLuck.explainedByEntry <= 1, "skill explains a share of the win variance");
    check(full.skillLuck.expertVsBeginner > 0.9, "the expert beats the beginner head to head");
    check(full.skillLuck.equalScoreSd > 0, "identical players still differ in score (luck)");
    const noBlocks = sim.simulate({ games: 300, seed: 7, blocks: false });
    check(noBlocks.equal === null && noBlocks.strategies === null && noBlocks.headToHead.length === 0, "--no-blocks skips the extra blocks");
  }

  // a head-to-head block and the seat rotation
  {
    const config = Royale.normalizeConfig({});
    const lineup = sim.parseLineup("expert,beginner");
    const rotating = sim.runBlock({ config, lineup, games: 800, seed: 2, blockId: 99, rotate: true });
    const fixed = sim.runBlock({ config, lineup, games: 800, seed: 2, blockId: 99, rotate: false });
    check(rotating.entries[0].winRate > 0.95 && rotating.entries[1].winRate < 0.05, "expert beats beginner head to head");
    check(rotating.seats[0].winRate > 0.35 && rotating.seats[0].winRate < 0.65, "with rotation seat 1 wins about half of the games");
    check(fixed.seats[0].winRate > 0.95, "without rotation the expert keeps seat 1 and wins from there");
    const equalSeats = sim.runBlock({ config, lineup: [sim.makeBot("advanced", "ev"), sim.makeBot("advanced", "ev")], games: 600, seed: 3, blockId: 98, rotate: false });
    near(equalSeats.seatAdvantage.starterWinRate, 0.5, 0.1, "identical players: the starter wins about half");
    // the strategies play complete games
    const all = sim.runBlock({ config: Royale.normalizeConfig({ preset: "casino", mode: "target", target: 80 }), lineup: sim.STRATEGY_NAMES.map((name) => sim.makeBot("casual", name)), games: 150, seed: 4, blockId: 97, rotate: true });
    check(all.games === 150 && all.entries.every((e) => e.appearances === 150), "all five strategies play complete games");
  }

  // ---------------------------------------------------------------- recommendations never change anything
  {
    const configBefore = JSON.stringify(full.config);
    const defaultsBefore = JSON.stringify(Royale.DEFAULT_CONFIG);
    const first = sim.buildRecommendations(full);
    equal(first, sim.buildRecommendations(full), "recommendations are deterministic");
    equal(first, full.recommendations, "the result contains the recommendations");
    check(first.length > 0 && first.every((r) => r.id && r.text && ["warning", "info", "ok"].includes(r.severity)), "recommendations have a severity and a text");
    equal(first.map((r) => r.severity), first.map((r) => r.severity).slice().sort((a, b) => ({ warning: 0, info: 1, ok: 2 })[a] - ({ warning: 0, info: 1, ok: 2 })[b]), "warnings come first");
    // the thresholds are applied to the numbers: a made-up result triggers the rules
    const made = JSON.parse(JSON.stringify(full));
    made.main.byProfile.forEach((g) => (g.bustRate = g.name === "expert" ? 0.04 : g.bustRate));
    made.equal.seatAdvantage = { fair: 0.25, starterWinRate: 0.3, difference: 0.05, standardError: 0.002, bestSeat: 0, worstSeat: 3 };
    made.skillLuck.explainedByEntry = 0.02;
    made.headToHead[0].aWinRate = 0.55;
    const ids = sim.buildRecommendations(made).map((r) => r.id);
    check(ids.includes("bust-strongest-low") && ids.includes("seat-advantage") && ids.includes("skill-low") && ids.includes("expert-beginner-low"), "rules fire at their thresholds");
    check(sim.buildRecommendations(made).find((r) => r.id === "bust-strongest-low").text.includes("4.0%"), "the text names the bust rate");
    const calm = JSON.parse(JSON.stringify(made));
    calm.equal.seatAdvantage = { fair: 0.25, starterWinRate: 0.2505, difference: 0.0005, standardError: 0.002, bestSeat: 1, worstSeat: 0 };
    check(sim.buildRecommendations(calm).some((r) => r.id === "seat-ok"), "no starting-player warning below the threshold");
    equal([JSON.stringify(full.config), JSON.stringify(Royale.DEFAULT_CONFIG)], [configBefore, defaultsBefore], "the configuration is never changed");
  }

  // ---------------------------------------------------------------- output formats
  {
    const html = sim.renderHtml(full);
    check(html.startsWith("<!DOCTYPE html>") && html.includes("#0f2a1f") && html.includes("#d4af37"), "HTML: a document in the casino colours");
    check((html.match(/<svg /g) || []).length >= 13, "HTML: the charts are inline SVG");
    check(!/<script|src=|href=|http:|https:|@import|url\(/i.test(html), "HTML: self-contained, no scripts and no external requests");
    check(html.includes("Recommendations") && html.includes("never changes the configuration"), "HTML: recommendations and the notice");
    check(full.deck.filter((c) => c.quantity > 0).every((c) => html.includes(c.title)), "HTML: the deck of the configuration");
    const file = tmpFile("report.html");
    fs.writeFileSync(file, html);
    check(fs.readFileSync(file, "utf8") === html, "HTML: written and read back");
    fs.unlinkSync(file);

    const markdown = sim.formatSummary(full, { markdown: true });
    check(markdown.startsWith("# Dart Royale") && markdown.includes("| --- |") && markdown.includes("## Recommendations") && markdown.includes("never changes"), "Markdown summary");
    const plain = sim.formatSummary(full);
    check(!plain.includes("| --- |") && plain.includes("Starter advantage") && plain.includes("Special cards"), "plain text summary");
    const jsonFile = tmpFile("result.json");
    fs.writeFileSync(jsonFile, JSON.stringify(full));
    equal(JSON.parse(fs.readFileSync(jsonFile, "utf8")), full, "JSON: written and read back");
    fs.unlinkSync(jsonFile);
  }

  // ---------------------------------------------------------------- comparing
  {
    const classic = sim.simulate({ games: 400, seed: 1, blocks: false });
    const casino = sim.simulate({ games: 400, seed: 1, blocks: false, preset: "casino" });
    const rows = sim.compareResults(classic, casino);
    check(rows.length >= 10 && rows.every((row) => row.diff === row.b - row.a), "compare: the difference is second minus first");
    equal(rows.find((row) => row.id === "bust").b, casino.main.overall.bustRate, "compare: values come from the results");
    check(sim.compareResults(classic, classic).every((row) => row.diff === 0), "compare: a result against itself has no difference");
    check(!rows.some((row) => row.id === "starter"), "compare: metrics that a result does not have are skipped");
    check(sim.compareResults(full, full).some((row) => row.id === "starter"), "compare: all metrics with the extra blocks");
    const fileA = tmpFile("a.json");
    const fileB = tmpFile("b.json");
    const fileC = tmpFile("c.json");
    fs.writeFileSync(fileA, JSON.stringify({ preset: "classic" }));
    fs.writeFileSync(fileB, JSON.stringify({ preset: "custom", cards: { number: 120, bull: 10, prison: 30 }, mode: "target", target: 40 }));
    fs.writeFileSync(fileC, JSON.stringify(classic));
    const byFiles = await sim.compareFiles(fileA, fileB, { games: 400, seed: 1, blocks: false }, { workers: 1 });
    check(byFiles.rows.length > 5 && byFiles.rows.find((row) => row.id === "bust").diff > 0, "compare files: a deck with many prisons busts more");
    const mixed = await sim.compareFiles(fileC, fileA, { games: 400, seed: 1, blocks: false }, { workers: 1 });
    check(mixed.rows.every((row) => row.diff === 0), "compare files: a saved result and its own configuration are identical");
    for (const file of [fileA, fileB, fileC]) fs.unlinkSync(file);
    const text = sim.formatComparison(byFiles);
    check(text.includes("Bust rate per turn") && text.includes("never changes"), "compare: printed table");
  }

  // ---------------------------------------------------------------- the command line
  {
    const out = [];
    const err = [];
    const io = { log: (text) => out.push(text), error: (text) => err.push(text) };
    equal(await sim.main(["--help"], io), 0, "--help works");
    check(out.join("\n").includes("--games") && out.join("\n").includes("--lineup") && out.join("\n").includes("--compare") && out.join("\n").includes("never changes"), "--help lists the options");
    const html = tmpFile("cli.html");
    const json = tmpFile("cli.json");
    out.length = 0;
    equal(await sim.main(["--games", "300", "--seed=4", "--players", "3", "--lineup", "expert:ev,casual:reckless,beginner:conservative", "--no-rotate-seats", "--no-blocks", "--markdown", "--out", html, "--json", json, "--workers", "1"], io), 0, "a CLI run");
    check(fs.existsSync(html) && fs.existsSync(json), "the CLI writes the HTML and the JSON");
    const written = JSON.parse(fs.readFileSync(json, "utf8"));
    equal([written.options.games, written.options.seed, written.options.players, written.options.rotate], [300, 4, 3, false], "the CLI options reach the simulation");
    equal(written.options.lineup, ["expert:ev", "casual:reckless", "beginner:conservative"], "the CLI lineup");
    check(out.join("\n").includes("## ") && out.join("\n").includes("never changes a configuration"), "the CLI prints a Markdown summary and the notice");
    fs.unlinkSync(html);
    fs.unlinkSync(json);
    for (const bad of [["--games", "0"], ["--bogus"], ["--players", "9"], ["--games"], ["--preset", "x"], ["--lineup", "nobody"]]) {
      err.length = 0;
      equal(await sim.main(bad, io), 2, `CLI error for ${bad.join(" ")}`);
      check(err.length === 1 && err[0].startsWith("Error:"), "CLI error message");
    }
  }

  // ---------------------------------------------------------------- threads give the same result; speed
  {
    equal(await sim.simulateAsync({ games: 2000, seed: 7 }, { workers: 3 }), full, "worker threads give the identical result");
    const started = Date.now();
    const big = await sim.simulateAsync({ games: 20000, seed: 11, blocks: false });
    const seconds = (Date.now() - started) / 1000;
    check(big.main.games === 20000 && big.main.overall.appearances === 80000, "20000 games were played");
    check(seconds < 60, `20000 games take ${seconds.toFixed(1)} s (limit 60 s)`);
  }

  console.log(`royale simulator: ${checks} checks, 0 failures`);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
