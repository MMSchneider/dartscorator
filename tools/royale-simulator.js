#!/usr/bin/env node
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

// Dart Royale balancing simulator: the command line tool and the module. Simulated players (skill profiles with risk strategies) play
// thousands of complete games on the rules engine of the real game (js/royale.js) with reproducible seeds; the results are reported
// as numbers, a console / Markdown summary, a JSON file and a self-contained HTML report with charts and recommendations.
// The simulator only measures and suggests: it NEVER changes a configuration or a deck.
//   node tools/royale-simulator.js --help
// The bots and the dart model live in tools/royale-sim/bots.js, the metrics in metrics.js, the game loop of a chunk of games and the
// worker threads in runner.js / worker.js, the rules of the recommendations in recommend.js and the output formats in report.js.
// Documentation: docs/royale-simulator.md.
"use strict";

const fs = require("fs");
const os = require("os");
const Royale = require("../js/royale.js");
const bots = require("./royale-sim/bots.js");
const metrics = require("./royale-sim/metrics.js");
const { chunkRanges, runChunk, runJobsInWorkers } = require("./royale-sim/runner.js");
const { buildRecommendations } = require("./royale-sim/recommend.js");
const report = require("./royale-sim/report.js");

const { PROFILES, STRATEGY_NAMES, makeBot, parseLineup, defaultLineup, makeRng, deriveSeed, playGame } = bots;

const DEFAULTS = { games: 10000, seed: 1, players: 4, rotate: true, blocks: true };
const MAX_GAMES = 10000000;
const MIN_BLOCK_GAMES = 200; // the extra blocks never run fewer games than this (unless the main block is smaller)

// The extra blocks of a simulation and their size relative to the number of games of the main block.
const EQUAL_BLOCK = { id: 1, share: 0.25, bot: "advanced:balanced" }; // identical players: the seat (starting player) effect
const STRATEGY_BLOCK = { id: 2, share: 0.25, profile: "advanced" }; // all strategies with the same skill: the effect of the strategy
const HEAD_TO_HEAD = { firstId: 10, share: 0.05, pairs: [["expert:balanced", "beginner:balanced"], ["advanced:balanced", "casual:balanced"], ["expert:balanced", "advanced:balanced"]] };

// ------------------------------------------------------------------ options
const isInt = (value) => Number.isInteger(value);

/** The engine configuration from the options: a config object plus the shortcuts (preset, mode, rounds, target, lives). */
function buildConfig(options) {
  const config = options.config && typeof options.config === "object" ? { ...options.config } : {};
  if (options.preset !== undefined) {
    if (options.preset !== "custom" && !Royale.PRESETS[options.preset]) throw new Error(`Unknown preset "${options.preset}" (${Object.keys(Royale.PRESETS).join(", ")})`);
    config.preset = options.preset;
  }
  if (options.mode !== undefined) {
    if (!["rounds", "target", "survival"].includes(options.mode)) throw new Error(`Unknown mode "${options.mode}" (rounds, target, survival)`);
    config.mode = options.mode;
  }
  for (const key of ["rounds", "target", "lives"]) {
    if (options[key] === undefined) continue;
    if (!isInt(options[key]) || options[key] < 1) throw new Error(`--${key} must be a positive integer`);
    config[key] = options[key];
  }
  return Royale.normalizeConfig(config);
}

/** Cycle or cut a lineup to the number of seats. */
const fitLineup = (lineup, players) => Array.from({ length: players }, (_, i) => lineup[i % lineup.length]);

/**
 * Validate the options and fill in the defaults.
 * @param {object} [input] games, seed, players, lineup (text or array), preset, config, mode, rounds, target, lives, rotate, blocks
 * @returns {{games: number, seed: number, players: number, rotate: boolean, blocks: boolean, lineup: object[], config: object}}
 */
function resolveOptions(input = {}) {
  const games = input.games === undefined ? DEFAULTS.games : input.games;
  if (!isInt(games) || games < 1 || games > MAX_GAMES) throw new Error(`--games must be an integer from 1 to ${MAX_GAMES}`);
  const seed = input.seed === undefined ? DEFAULTS.seed : input.seed;
  if (!isInt(seed)) throw new Error("--seed must be an integer");
  const given = input.lineup === undefined ? null : parseLineup(input.lineup);
  const players = input.players === undefined ? (given ? given.length : DEFAULTS.players) : input.players;
  if (!isInt(players) || players < 2 || players > 6) throw new Error("--players must be an integer from 2 to 6 (the number of players or lineup entries)");
  return {
    games,
    seed: seed >>> 0,
    players,
    rotate: input.rotate === undefined ? DEFAULTS.rotate : Boolean(input.rotate),
    blocks: input.blocks === undefined ? DEFAULTS.blocks : Boolean(input.blocks),
    lineup: given ? fitLineup(given, players) : defaultLineup(players),
    config: buildConfig(input),
  };
}

// ------------------------------------------------------------------ running blocks of games
/**
 * Play a block of games with the same lineup (one thread) and summarize it. The block is run in chunks that are merged in order, so the
 * result is identical to the one of simulateAsync() with any number of workers.
 * @param {{config: object, lineup: object[], games: number, seed: number, blockId: number, rotate: boolean}} block
 * @returns {object} the summary (see metrics.summarizeBlock)
 */
function runBlock({ config, lineup, games, seed, blockId, rotate }) {
  const keys = lineup.map((bot) => bot.key);
  const stats = metrics.newBlockStats(lineup.length, lineup.length);
  for (const [start, end] of chunkRanges(games)) metrics.mergeBlockStats(stats, runChunk({ config, lineup: keys, seed, blockId, rotate, start, end }));
  return metrics.summarizeBlock(stats, lineup);
}

/** The size of an extra block: a share of the main block, at least MIN_BLOCK_GAMES and never more than the main block. */
const blockGames = (games, share) => Math.min(games, Math.max(MIN_BLOCK_GAMES, Math.round(games * share)));

/**
 * The blocks of games of a simulation: the main block (the lineup) and, unless disabled, the extra blocks for the starting-player
 * advantage (identical players), the strategies (equal skill) and the skill versus luck (head-to-head blocks of two players).
 * @param {object} options from resolveOptions
 * @returns {{name: string, blockId: number, games: number, rotate: boolean, lineup: object[]}[]}
 */
function planBlocks(options) {
  const { games, players, rotate } = options;
  const blocks = [{ name: "main", blockId: 0, games, rotate, lineup: options.lineup }];
  if (!options.blocks) return blocks;
  blocks.push({ name: "equal", blockId: EQUAL_BLOCK.id, games: blockGames(games, EQUAL_BLOCK.share), rotate: false, lineup: Array.from({ length: players }, () => parseLineup(EQUAL_BLOCK.bot)[0]) });
  blocks.push({ name: "strategies", blockId: STRATEGY_BLOCK.id, games: blockGames(games, STRATEGY_BLOCK.share), rotate: true, lineup: STRATEGY_NAMES.map((name) => makeBot(STRATEGY_BLOCK.profile, name)) });
  HEAD_TO_HEAD.pairs.forEach((pair, i) => {
    blocks.push({ name: `headToHead${i}`, blockId: HEAD_TO_HEAD.firstId + i, games: blockGames(games, HEAD_TO_HEAD.share), rotate: true, lineup: parseLineup(pair) });
  });
  return blocks;
}

/** The deck of a configuration: the quantity and the share of every card type. */
function deckTable(config) {
  const total = Royale.deckOf(config).length;
  return Royale.TYPE_NAMES.map((type) => ({
    type,
    title: Royale.CARD_TYPES[type].title,
    category: Royale.CARD_TYPES[type].category,
    quantity: config.cards[type] || 0,
    percent: total ? (100 * (config.cards[type] || 0)) / total : 0,
  }));
}

/**
 * Build the result from the options and the accumulators of every job (in the order of jobsOf).
 * @param {object} options from resolveOptions
 * @param {object[]} blocks from planBlocks
 * @param {object[]} jobStats the accumulators of the jobs, in the order of jobsOf(options, blocks)
 */
function assemble(options, blocks, jobStats) {
  const { games, seed, players, rotate, config } = options;
  const merged = blocks.map((block) => metrics.newBlockStats(block.lineup.length, block.lineup.length));
  jobsOf(options, blocks).forEach((job, i) => metrics.mergeBlockStats(merged[job.blockIndex], jobStats[i]));
  const summaries = Object.fromEntries(blocks.map((block, i) => [block.name, metrics.summarizeBlock(merged[i], block.lineup)]));
  const main = summaries.main;
  const equal = summaries.equal || null;
  const strategies = summaries.strategies || null;
  const headToHead = [];
  HEAD_TO_HEAD.pairs.forEach(([a, b], i) => {
    const summary = summaries[`headToHead${i}`];
    if (!summary) return;
    const [first, second] = summary.entries;
    headToHead.push({ a, b, games: summary.games, aWinRate: first.winRate, bWinRate: second.winRate, aAvgScore: first.avgScore, bAvgScore: second.avgScore, standardError: metrics.standardError(first.winRate, summary.games) });
  });
  const result = {
    kind: "royale-simulation",
    version: 1,
    options: { games, seed, players, rotate, blocks: options.blocks, lineup: options.lineup.map((bot) => bot.key) },
    config,
    deck: deckTable(config),
    main,
    equal,
    strategies,
    headToHead,
    skillLuck: {
      explainedByEntry: main.explained.byEntry,
      explainedByProfile: main.explained.byProfile,
      explainedByStrategy: main.explained.byStrategy,
      explainedByStrategyBlock: strategies ? strategies.explained.byStrategy : null,
      expertVsBeginner: headToHead.length ? headToHead[0].aWinRate : null,
      equalScoreAverage: equal ? equal.score.average : null,
      equalScoreSd: equal ? equal.score.sd : null,
      equalScoreCv: equal && equal.score.average ? equal.score.sd / equal.score.average : null,
    },
    recommendations: [],
  };
  result.recommendations = buildRecommendations(result);
  return result;
}

/** The chunk jobs of all blocks, in a fixed order: [{blockIndex, config, lineup, seed, blockId, rotate, start, end}]. */
function jobsOf(options, blocks) {
  const jobs = [];
  blocks.forEach((block, blockIndex) => {
    for (const [start, end] of chunkRanges(block.games)) {
      jobs.push({ blockIndex, config: options.config, lineup: block.lineup.map((bot) => bot.key), seed: options.seed, blockId: block.blockId, rotate: block.rotate, start, end });
    }
  });
  return jobs;
}

/**
 * Run a complete simulation on one thread: the main block (the lineup) and, unless blocks is false, the extra blocks.
 * The result is plain JSON data and depends only on the options (never on the time, the number of threads or Math.random).
 * @param {object} [input] games, seed, players, lineup, preset, config, mode, rounds, target, lives, rotate, blocks (see --help)
 * @returns {object} {kind, version, options, config, deck, main, equal, strategies, headToHead, skillLuck, recommendations}
 */
function simulate(input = {}) {
  const options = resolveOptions(input);
  const blocks = planBlocks(options);
  return assemble(options, blocks, jobsOf(options, blocks).map(runChunk));
}

/**
 * The same as simulate(), with the chunks of games spread over worker threads (the result is identical).
 * @param {object} [input] see simulate
 * @param {{workers?: number}} [settings] number of threads (default: the number of CPU cores, at most 8; 1 = this thread)
 * @returns {Promise<object>}
 */
async function simulateAsync(input = {}, settings = {}) {
  const options = resolveOptions(input);
  const blocks = planBlocks(options);
  const jobs = jobsOf(options, blocks);
  const workers = settings.workers === undefined ? Math.min(8, os.cpus().length) : settings.workers;
  const stats = workers > 1 && jobs.length > 1 ? await runJobsInWorkers(jobs, workers) : jobs.map(runChunk);
  return assemble(options, blocks, stats);
}

// ------------------------------------------------------------------ comparing two simulations
/** The key figures of a comparison: id, label, unit ("%" values are shares 0-1 shown as percent) and how to read them from a result. */
const COMPARE_METRICS = [
  { id: "turns", label: "Turns per game", unit: "", get: (r) => r.main.game.avgTurns },
  { id: "rounds", label: "Rounds per game", unit: "", get: (r) => r.main.game.avgRounds },
  { id: "darts", label: "Darts per game", unit: "", get: (r) => r.main.game.avgDarts },
  { id: "bust", label: "Bust rate per turn", unit: "%", get: (r) => r.main.overall.bustRate },
  { id: "bank", label: "Bank rate per turn", unit: "%", get: (r) => r.main.overall.bankRate },
  { id: "freeze", label: "Freeze rate per turn", unit: "%", get: (r) => r.main.overall.freezeRate },
  { id: "pointsPerTurn", label: "Points banked per turn", unit: "", get: (r) => r.main.overall.avgPointsPerTurn },
  { id: "score", label: "Final score per player", unit: "", get: (r) => r.main.overall.avgScore },
  { id: "potAtBank", label: "Average pot at banking", unit: "", get: (r) => r.main.bankPots.average },
  { id: "potLost", label: "Average pot lost at a bust", unit: "", get: (r) => r.main.bustPots.average },
  { id: "suddenDeath", label: "Games with sudden death", unit: "%", get: (r) => r.main.game.suddenDeathShare },
  { id: "starter", label: "Starting-player advantage (equal players)", unit: "%", get: (r) => (r.equal ? r.equal.seatAdvantage.difference : null) },
  { id: "skill", label: "Win variance explained by skill / strategy", unit: "%", get: (r) => r.skillLuck.explainedByEntry },
  { id: "expertVsBeginner", label: "Expert vs beginner win rate", unit: "%", get: (r) => r.skillLuck.expertVsBeginner },
  { id: "scoreSd", label: "Score spread between equal players (sd)", unit: "", get: (r) => r.skillLuck.equalScoreSd },
];

/**
 * The difference of the key metrics of two results (b minus a).
 * @param {object} a a result of simulate()
 * @param {object} b another result
 * @returns {{id: string, label: string, unit: string, a: number, b: number, diff: number}[]} only the metrics that both results have
 */
function compareResults(a, b) {
  const rows = [];
  for (const metric of COMPARE_METRICS) {
    const va = metric.get(a);
    const vb = metric.get(b);
    if (va === null || vb === null || va === undefined || vb === undefined) continue;
    rows.push({ id: metric.id, label: metric.label, unit: metric.unit, a: va, b: vb, diff: vb - va });
  }
  return rows;
}

/** Whether a parsed JSON file is a result of this tool (else it is taken as an engine configuration). */
const isResult = (json) => Boolean(json) && json.kind === "royale-simulation";

/**
 * Compare two files: each is a result (--json output) or an engine configuration that is simulated with the given options.
 * @param {string} fileA path
 * @param {string} fileB path
 * @param {object} [input] simulate options for the configuration files
 * @param {{workers?: number}} [settings] see simulateAsync
 * @returns {Promise<{a: string, b: string, rows: object[]}>}
 */
async function compareFiles(fileA, fileB, input = {}, settings = {}) {
  const load = async (file) => {
    const json = JSON.parse(fs.readFileSync(file, "utf8"));
    return isResult(json) ? json : simulateAsync({ ...input, config: json, preset: undefined }, settings);
  };
  const a = await load(fileA);
  const b = await load(fileB);
  return { a: fileA, b: fileB, rows: compareResults(a, b) };
}

// ------------------------------------------------------------------ command line
const HELP = `Dart Royale balancing simulator

Simulated players play complete games on the rules engine of the real game (js/royale.js). The tool only measures and suggests: it
never changes a configuration or a deck.

Usage: node tools/royale-simulator.js [options]

Options:
  --games N            games of the main block (default ${DEFAULTS.games}; 100000 and more are fine)
  --seed S             seed of all random numbers: the same seed gives identical results (default ${DEFAULTS.seed})
  --players N          2-6 players (default ${DEFAULTS.players}; the number of --lineup entries when a lineup is given)
  --preset NAME        family | classic | casino | expert (default classic)
  --config FILE.json   an engine configuration, e.g. {"preset":"custom","cards":{"number":120,"bull":2},"mode":"target","target":100}
  --mode MODE          rounds | target | survival;  --rounds N  --target N  --lives N  (override the configuration)
  --lineup LIST        profile:strategy per player, e.g. expert:balanced,casual:aggressive,beginner:conservative
                       profiles: ${Object.keys(PROFILES).join(", ")}; strategies: ${STRATEGY_NAMES.join(", ")} (ev = expected value);
                       default: the four profiles, all balanced
  --no-rotate-seats    the lineup entries keep their seats (default: they rotate through the seats, game by game)
  --no-blocks          only the main block (skip the starting-player, strategy and head-to-head blocks: much faster)
  --workers N          threads (default: the CPU cores, at most 8; 1 = one thread). The result does not depend on it.
  --out FILE.html      write the self-contained HTML report
  --json FILE.json     write the full result as JSON (usable with --compare)
  --markdown           print the summary as Markdown (default: plain text)
  --quiet              print nothing but errors (use with --out / --json)
  --compare A B        compare two files (a result from --json or an engine configuration; configurations are simulated with the
                       options above) and print the difference of the key metrics
  --help               this text
`;

const VALUE_OPTIONS = { games: "int", seed: "int", players: "int", rounds: "int", target: "int", lives: "int", workers: "int", preset: "text", mode: "text", lineup: "text", config: "text", out: "text", json: "text" };
const FLAG_OPTIONS = ["markdown", "quiet", "help", "no-rotate-seats", "no-blocks"];

/**
 * Parse the command line (--key value or --key=value).
 * @param {string[]} argv the arguments without node and the script
 * @returns {object} {values, flags, compare}; throws an Error with a readable message for wrong input
 */
function parseArgs(argv) {
  const parsed = { values: {}, flags: new Set(), compare: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument "${arg}" (see --help)`);
    const [name, inline] = arg.slice(2).split(/=(.*)/s, 2);
    const take = () => {
      if (inline !== undefined) return inline;
      if (i + 1 >= argv.length) throw new Error(`--${name} needs a value`);
      return argv[++i];
    };
    if (FLAG_OPTIONS.includes(name)) parsed.flags.add(name);
    else if (name === "compare") parsed.compare = [take(), take()];
    else if (VALUE_OPTIONS[name]) {
      const text = take();
      if (VALUE_OPTIONS[name] === "int") {
        if (!/^-?\d+$/.test(text)) throw new Error(`--${name} needs an integer, got "${text}"`);
        parsed.values[name] = Number(text);
      } else parsed.values[name] = text;
    } else throw new Error(`Unknown option --${name} (see --help)`);
  }
  return parsed;
}

/** The simulate() options from the parsed command line. */
function optionsFromArgs(parsed) {
  const { values, flags } = parsed;
  const options = { ...values, rotate: !flags.has("no-rotate-seats"), blocks: !flags.has("no-blocks") };
  delete options.out;
  delete options.json;
  delete options.workers;
  if (values.config !== undefined) options.config = JSON.parse(fs.readFileSync(values.config, "utf8"));
  return options;
}

const NOTICE = "The simulator only measures and suggests. It never changes a configuration or a deck.";

/**
 * Run the command line tool.
 * @param {string[]} argv the arguments without node and the script
 * @param {{log: function(string), error: function(string)}} [io] output functions (for tests)
 * @returns {Promise<number>} the exit code
 */
async function main(argv, io = { log: console.log, error: console.error }) {
  try {
    const parsed = parseArgs(argv);
    if (parsed.flags.has("help")) {
      io.log(HELP);
      return 0;
    }
    const options = optionsFromArgs(parsed);
    const settings = { workers: parsed.values.workers };
    const quiet = parsed.flags.has("quiet");
    const started = Date.now();
    if (parsed.compare) {
      const comparison = await compareFiles(parsed.compare[0], parsed.compare[1], options, settings);
      if (parsed.values.json) fs.writeFileSync(parsed.values.json, JSON.stringify(comparison, null, 2));
      if (!quiet) io.log(report.formatComparison(comparison, { markdown: parsed.flags.has("markdown") }));
      return 0;
    }
    const result = await simulateAsync(options, settings);
    const seconds = (Date.now() - started) / 1000;
    if (parsed.values.json) fs.writeFileSync(parsed.values.json, JSON.stringify(result, null, 2));
    if (parsed.values.out) fs.writeFileSync(parsed.values.out, report.renderHtml(result));
    if (!quiet) {
      io.log(report.formatSummary(result, { markdown: parsed.flags.has("markdown") }));
      io.log(`\n${NOTICE}`);
      io.log(`Simulated in ${seconds.toFixed(1)} s (seed ${result.options.seed}).`);
      if (parsed.values.out) io.log(`HTML report: ${parsed.values.out}`);
      if (parsed.values.json) io.log(`JSON result: ${parsed.values.json}`);
    }
    return 0;
  } catch (error) {
    io.error(`Error: ${error.message}`);
    return 2;
  }
}

module.exports = {
  simulate, simulateAsync, runBlock, planBlocks, resolveOptions, buildConfig, deckTable, compareResults, compareFiles, COMPARE_METRICS, parseArgs, optionsFromArgs, main, HELP,
  PROFILES, PROFILE_NAMES: bots.PROFILE_NAMES, STRATEGIES: bots.STRATEGIES, STRATEGY_NAMES, parseLineup, defaultLineup, makeBot, playGame, makeRng, deriveSeed,
  buildRecommendations, renderHtml: report.renderHtml, formatSummary: report.formatSummary, formatComparison: report.formatComparison,
  bots, metrics,
};

if (require.main === module) main(process.argv.slice(2)).then((code) => (process.exitCode = code));
