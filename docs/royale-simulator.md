# Dart Royale balancing simulator

`tools/royale-simulator.js` plays thousands of complete Dart Royale games with simulated players and reports what the deck and the
settings do: how long a game takes, how often players bust, which cards are strong or weak, whether skill or luck decides, whether the
starting player has an advantage. It uses **only the rules engine of the real game** (`js/royale.js`: `newGame`, `dart`, `bank`, `next`,
`choose`, `gamble`, `retrieved`, `actions`, `playerReport`), so the numbers are those of the real game. The tool **only measures and
suggests**: it never changes a configuration or the default deck; every change is made by hand.

It needs Node.js (the version in `.nvmrc`) and no npm packages.

## Running it

```bash
node tools/royale-simulator.js --help
node tools/royale-simulator.js                                   # 10000 games, 4 players, classic preset, 10 rounds
node tools/royale-simulator.js --games 100000 --seed 2026 --out report.html --json result.json
node tools/royale-simulator.js --preset casino --mode target --target 100 --games 50000 --markdown
node tools/royale-simulator.js --lineup expert:balanced,casual:aggressive,beginner:conservative --games 20000
node tools/royale-simulator.js --config my-deck.json --out my-deck.html --quiet
node tools/royale-simulator.js --compare classic.json my-deck.json --games 20000   # difference of the key figures
```

| Option | Meaning |
| --- | --- |
| `--games N` | Games of the main block (default 10000). Run time varies with the selected deck, minigame frequency and available cores. |
| `--seed S` | Seed of all random numbers (default 1). The same seed gives identical results. |
| `--players N` | 2-6 players (default 4). With `--lineup` the number of entries; a longer or shorter lineup is cut or repeated. |
| `--preset NAME` | `family`, `classic`, `casino` or `expert` (the presets of the game). |
| `--config FILE.json` | An engine configuration, e.g. `{"preset":"custom","cards":{"number":120,"bull":2,"prison":6},"mode":"target","target":100}`. Missing fields take the defaults of `Royale.normalizeConfig`. |
| `--mode`, `--rounds`, `--target`, `--lives` | `rounds`, `target` or `survival` and their values; they override the configuration file. |
| `--lineup LIST` | `profile:strategy` per player, e.g. `expert:balanced,casual:aggressive,beginner:conservative`. The strategy defaults to `balanced`. Default: the four profiles, all balanced (repeated for 5 or 6 players). |
| `--no-rotate-seats` | The lineup entries keep their seats. By default entry *e* sits on seat *(e - game) mod players*, so every entry plays every seat equally often. |
| `--no-blocks` | Only the main block: no starting-player, strategy and head-to-head blocks (about 1.6 times faster, but no seat advantage, strategy table, head-to-head and skill-versus-luck figures). |
| `--workers N` | Threads (default: the CPU cores, at most 8). The result does not depend on it. |
| `--out FILE.html` | The self-contained HTML report. |
| `--json FILE.json` | The complete result as JSON (input of `--compare`). |
| `--markdown` | Print the summary as Markdown (default: plain text). |
| `--quiet` | Print nothing but errors. |
| `--compare A B` | Compare two files. Each is a result (`--json`) or an engine configuration; configurations are simulated with the other options (`--games`, `--seed`, ...). Prints the key figures of both and the difference (second minus first). |

The module can be used from code as well: `const { simulate, simulateAsync, PROFILES, STRATEGIES, compareResults, renderHtml } = require("./tools/royale-simulator.js")`.
`simulate(options)` runs on one thread and returns the result object; `simulateAsync(options, {workers})` returns the same result
using worker threads.

The minigame report shows actual plays per Royale game, skipped cards by reason, draws, average and maximum throws, first-participant win rates, and points awarded or transferred. Win rates by bot skill are included alongside the overall risk-strategy comparisons. The bots choose segments from visible rule prompts, use the displayed sequence in Memory Master, and guess when the game hides its target. These are modeled throwing opportunities, so the duration column counts darts instead of elapsed time.

Guaranteed opening targets are drawn separately from the Continue deck. The simulator still includes them in overall card counts; its card-effect calculations follow only draws made after Continue.

Load the simulator's JSON into **Minigame settings → Simulation results** to view the per-game table in the dashboard.

## Simulated players

A bot has a **skill profile** and a **risk strategy**.

### Profiles (accuracy per dart)

| Profile | `target` (a number, the bull) | `double` (any double) | `triple` (any triple) |
| --- | ---: | ---: | ---: |
| beginner | 35% | 10% | 5% |
| casual | 60% | 25% | 12% |
| advanced | 80% | 45% | 25% |
| expert | 90% | 60% | 40% |

### The dart model

For every dart the bot first decides *hit or miss* with the probability of the challenge (its own seeded random numbers), then
enters a dart that matches the decision through `Royale.dart`:

| Challenge | Probability of a hit per dart | The dart |
| --- | --- | --- |
| Number, Bull, Double Hit / Triple Hit (every dart), Gamble, Duel | `target` | the number (the bull: 25) |
| Wildcard (any scoring segment) | `min(0.98, target + (1 - target) * 0.7)` | a random number 1-20 |
| Any double | `double` | a random number as a double |
| Any triple | `triple` | a random number as a triple |
| Exact segment (High Risk) | `double` (or `triple`) `* 0.6` | the segment |

* A hit on a number or a wildcard is a **double** with probability `0.4 * double` and a **triple** with probability `0.4 * triple`,
  otherwise a single. The inner bull (x2) has probability `0.3 * double`. The reward of Double / Triple Hit and Gamble does not depend on the segment.
* A miss is a dart beside the board in half of the cases, else a wrong number (or the right number in the wrong ring for High Risk).
* A multi-hit challenge needs every dart to hit. The number of attempts of the preset (Family: 3), Shield and Second Chance are played by the engine.
* The darts of a duel use the `target` accuracy of the thrower. The bot answers every phase through `Royale.actions`: it calls
  `Royale.retrieved` whenever `state.retrieve` is set, throws in `THROW` / `DUEL`, decides in `DECISION`, chooses an opponent in
  `CHOOSE_OPPONENT` and answers `GAMBLE_OFFER`.
* The accuracy does not depend on the number or on the position on the board.

### Strategies (bank or continue in the decision phase)

| Strategy | Banks when |
| --- | --- |
| `conservative` | pot >= 5 |
| `balanced` | pot >= 12 |
| `aggressive` | pot >= 25 |
| `reckless` | pot >= 60 |
| `ev` (expected value) | the expected pot after one more card is not more than the pot |

All strategies **continue when `state.mustContinue`** (Forced Play) and **bank when the game is decided**: the pot is more than 0 and
banked + pot reaches the target score (target mode), or the pot has reached the pot limit.

**Expected value strategy.** A one-step look-ahead on the *current remaining deck*: for every card type, probability = copies left /
cards left, value = the pot after the card (a lost pot counts as 0).

* Throwing cards: the chance to complete the challenge comes from the accuracies, the attempts of the player and a Second Chance in
  hand (`1 - (1 - p)^(attempts + second chance)`; for multi-hit `p^need`, with a Second Chance `p^need * (1 + need * (1 - p))`). A success gives
  `pot + next reward * expected multiplier` (`Royale.nextRewards`); a failure gives 0, or the unchanged pot when the player holds a Shield.
* Bonus (the average of the bonus cards left), Jackpot, x2, x3, Tax, Half It, Thief: their exact effect. Prison: 0.
* Forced Play: like the average throwing card. Freeze, Insurance, Shield, Second Chance, Lock: the pot stays (their protection is not
  counted).
* Steal 5 / 10, Robin Hood: `+ min(limit, points of the richest opponent)`. Duel and Revenge: the same times `t * (1 - t)` with `t` = the target
  accuracy (the opponent is assumed to be as good). Gift transfers up to 10 points out of the pot when an eligible opponent is present.

Approximations: only one card ahead, locks are ignored, the number of the target does not matter, in survival mode a lost life is not valued.

**Choices.** A steal or duel goes against the opponent with the most banked points. A Gamble is accepted when the pot is >= 8 and the strategy is not
`conservative`; the `ev` strategy accepts when `success * 2 * pot (+ shield) > pot`.

## What is simulated: the blocks

| Block | Players | Games | Purpose |
| --- | --- | --- | --- |
| main | the lineup | `--games` | all figures of the report |
| equal | `advanced:balanced` x the players, fixed seats | 25% of `--games` | starting-player advantage without any skill difference |
| strategies | `advanced` with each of the 5 strategies, seats rotating | 25% | win probability by strategy at equal skill |
| head-to-head | `expert` vs `beginner`, `advanced` vs `casual`, `expert` vs `advanced` (all balanced, 2 players) | 5% each | skill versus luck |

An extra block has at least 200 games (never more than the main block). Seat 1 starts the first round of every game; the engine rotates the starter
of the following rounds (setting `rotation`).

## Metrics

All figures come from the events that the engine returns for every action and from `Royale.playerReport`.

* **Points per turn**: points taken out of the pot (bank, freeze, insurance) divided by the turns. **Points per game**: the banked points at the end
  (steals, gifts and thieves included).
* **Game duration**: turns, rounds and darts (all thrown darts, duels included) per game and per player.
* **Bust rate**: busts (a miss or the Prison) per turn. **Bank rate**: turns that end with BANK. **Freeze rate**: turns that end with a Freeze. The three add up to 1.
  The **risk index** is the share of CONTINUE decisions.
* **Win probability** by lineup entry, skill and strategy: wins divided by the games the entry played; a shared win counts fractionally.
  By seat: wins of the seat divided by the games.
* **Starting-player advantage**: the win rate of seat 1 in the *equal* block minus `1 / players`, with the standard error `sqrt(p (1 - p) / n)`
  (at 95%: twice that). The main block shows the seat win rates as well: with rotation every seat sees every skill, without rotation a seat is a skill.
* **Special card effectiveness**, per card type, over all cards drawn by CONTINUE (the first number card of a turn is not counted):
  * *drawn / game* and *share of draws*: all draws including the first cards;
  * *immediate*: the change of the value of the turn (pot + points already banked in the turn) when the card is resolved
    (a Bonus +5.5, a Prison minus the pot);
  * *turn result*: the points banked in the turn minus the value of the turn before the card was drawn (the card and everything the player does after it);
  * *effect*: the turn result minus the average turn result of all cards drawn by CONTINUE: how much better or worse than an average card;
  * *bust on card*: the share of draws on which the card itself ended the turn with a bust (a Prison, a missed challenge);
    *bust after*: the share of draws after which the turn ended with a bust (on the card or later).
* **Pot distribution**: histograms (classes 0, 1-2, 3-5, 6-9, 10-14, 15-19, 20-29, 30-49, 50-99, 100+) of the pot when the player banks (BANK and Freeze) and
  of the pot that is lost at a bust (0 = a miss on the first card).
* **Longest streak**: the longest series of completed throwing challenges of a player in a turn (engine statistic); maximum and average per player.
* **Tie / sudden death**: the share of the games that went into a sudden death, the extra rounds and the games with a shared win (shared tiebreak or
  the limit of 10 extra rounds).
* **Skill versus luck**: (1) the share of the win variance explained by the lineup entry (skill + strategy), by the profile and by the strategy: eta
  squared of the (fractional) win indicator, `(between - (k - 1) * total / n) / total` (the correction removes the noise that even equal groups show), 0 = pure
  luck, 1 = the group decides every game; (2) the head-to-head win rates (expert against beginner and so on); (3) the standard deviation and the coefficient of
  variation of the final score of identical players (the *equal* block) - the spread that is pure luck.

## The HTML report (`--out`)

One file with inline CSS and inline SVG: no scripts, no libraries, no external requests (it works offline and can be mailed). Dark green background
(`#0f2a1f`), gold accents (`#d4af37`). Sections: key figures, **recommendations**, win probability by skill / strategy / seat (main lineup and identical players),
bust / bank / freeze frequency, points per turn and per game, the two pot histograms, the special card effectiveness (sorted horizontal bars of the effect and of the
bust-after share, plus a table), skill versus luck, tables of all numbers, and the configuration used (every card with its quantity and its percentage of the deck).

## Recommendations

`tools/royale-sim/recommend.js` applies fixed rules with fixed thresholds (`THRESHOLDS` in that file) to the result. The text always contains the measured numbers
and names a possible change of a card quantity or of a setting. **The rules only suggest; nothing is changed** (the report and the console output say so).
"unit" is the average number of points banked per turn.

| Rule | Condition (threshold) | Suggestion |
| --- | --- | --- |
| Sample size | fewer than 2000 games | run more games |
| Bust rate of the strongest profile | < 20% (too safe) or > 50% (too punishing) | more / fewer negative or protection cards |
| Bust rate of the weakest profile | > 90% | Family preset, handicaps, protection cards |
| Strong card | positive / interactive card, effect >= 1.2 units, 1000+ draws | lower the quantity by about a quarter (or the value of a single card) |
| Weak card | positive / interactive / freeze card, effect <= -0.5 units | lower the quantity or make it more rewarding |
| Harmless negative card | negative card, effect >= -0.15 units | raise the quantity or make it more severe |
| Costly negative card (information) | negative card, effect <= -1 unit | shows the points lost per draw; lower the quantity if it is too harsh |
| Hard special challenge (information) | a throwing card other than Target busts on >= 60% of its draws | lower the quantity or allow an extra attempt |
| Starting-player advantage | the starter of the *equal* block wins >= 1 percentage point more or less than `1 / players` and at least 3 standard errors | rotating start, shared tiebreak, more rounds |
| Skill and luck | variance explained < 10% (luck), > 60% (information); expert beats beginner > 99% or < 65% | handicaps, fewer rounds, more or fewer luck cards |
| Risk | aggressive + reckless win >= 70% (over-rewarded) or <= 30% (over-punished) of the wins of the four fixed strategies at equal skill | multiplier / jackpot / prison quantities, reward step |
| Game length (target mode) | more than 20 or fewer than 4 rounds on average | the target score |
| Ties | more than 10% of the games need a sudden death | shared tiebreak, more rounds |

The list is sorted: warnings (a change is suggested), then information, then what is fine.

## Reproducibility and speed

* Every game gets its own seed from `deriveSeed(seed, block, game number)` for the engine (deck and random numbers) and a second one for the bots, a small
  mulberry32 generator in `tools/royale-sim/bots.js`. `Math.random` is never used, and the result contains no times.
* A block is cut into chunks of 1000 games that are merged in a fixed order, so the number of worker threads never changes the result
  (`simulate()` and `simulateAsync()` give identical results).
* About 100000 games with all blocks take around 40 s on a 4-core / 8-thread PC; `--no-blocks` (the main block alone) about 20 s. One thread needs about
  0.55 ms per game (54 s for 100000 games): the engine itself dominates.

## Files

| File | Content |
| --- | --- |
| `tools/royale-simulator.js` | command line, options, orchestration of the blocks, `simulate` / `simulateAsync`, comparison |
| `tools/royale-sim/bots.js` | profiles, dart model, strategies (including the expected value), lineups, `playGame` |
| `tools/royale-sim/metrics.js` | the recorder (events and player reports), accumulators, summaries, variance explained |
| `tools/royale-sim/runner.js`, `worker.js` | one chunk of games, the pool of worker threads |
| `tools/royale-sim/recommend.js` | the rules and thresholds of the recommendations |
| `tools/royale-sim/report.js` | console / Markdown summary, comparison table, HTML report with SVG charts |
| `tests/js/royale_simulator_test.js` | `node tests/js/royale_simulator_test.js` (about 15 s) |

## Known limitations

* The bots are simple: fixed accuracies that do not depend on the number or the pressure, risk strategies that look only at the pot (the `ev` strategy one card
  ahead), no psychology and no use of the scores of the opponents (except for the choice of the victim). Real players differ.
* The effect of a card is an average over many turns, not proof of a cause; a card that is drawn late (high pot) looks bigger than one that is drawn early.
  The effect of protective cards (Shield, Second Chance, Lock) is counted only when they pay off in the same turn.
* In survival mode the bots do not value lives. Handicaps of a configuration stick to the seat (the players have the ids 1 to n), not to the lineup entry.
* The `bank when decided` rule banks at the target score although the game only ends after the round, so the others may still overtake.
* The extra blocks use fixed players (`advanced`); the starting-player advantage depends on the configuration and is measured with identical players only.
* The simulator does not read or write the settings of the game; transferring a result into the default deck is a manual step.
