# Codex implementation prompt — DartScorator Training & Coach

Work in the current DartScorator repository. Implement a production-ready Training experience in the existing application. Treat this document as an executable brief. Inspect the code, make the changes, run the tests and review the rendered interface. A proposal or mock-up alone is insufficient.

By default, complete phases 1–9 in order. If I specify a phase or range, implement only that scope, including necessary prerequisites. Keep each phase independently usable and tested. If resuming, inspect the current implementation and pick up from the first unmet acceptance criterion. Phase 10 is deferred.

## Product outcome

A returning player opens the existing start page, selects **Training** alongside **Play**, sees one useful recommendation based on past throws, and starts practice with one more tap. A brand-new player can start immediately, too. During practice the player only enters actual throws using the familiar controls. The app supplies the exercise, keeps score, advances automatically and explains the result.

### Constraints that apply throughout

- No camera, Vision service, coordinates, simulated impact locations, new hardware, cloud account, API key, external AI or network dependency for coaching.
- No prompts for intended targets, misses beyond the existing miss input, confidence, mood, fatigue, preferred doubles, technique, or other annotations. No onboarding questionnaire. No change to ordinary match entry.
- Use only existing throws and existing game context for match analysis. Preserve the existing throw schema and historical data. Never write guesses back to throws. Use the existing game/session mechanism for practice if safe. If essential, add minimal, isolated, automatically generated training session metadata for resume, drill configuration and history. No extra per-dart fields. If the repository cannot safely persist a feature within these limits, provide the useful subset and report the limitation.
- Preserve all current scoring rules, privileges, guest handling, navigation, heatmaps, statistics, audio, remote play and keypad protocols. Do not require a firmware change. Keep practice out of competitive statistics, rankings, records and match history by default. Verify this at the query level.
- Follow project instructions, stack, schema, migration conventions, localisation and design system as found. Do not migrate databases, rewrite the application or introduce an unrelated framework. Respect existing user changes. Use isolated test data. No production data changes or deployment.

## Phase 1 — Understand the data and implement reliable analytics

Trace the actual start page and tab system, player identity and permissions, game modes, heatmap query, throw encoding, visit order, corrections, bust handling, game completion, scoring input paths, keypad integration, TTS and relevant tests. Briefly document the data available and any limits, then proceed.

Create a shared analytics module with deterministic calculations and a thin integration layer. Reuse the canonical scoring and replay logic. Use the same effective throw history as the live game after undo, redo, replacement, cancellation and reconnection. Never count duplicate events. Handle incomplete visits, misses, abandoned games, early checkouts and different rule sets explicitly. Never infer a segment from an ambiguous points total such as 18. Never infer physical positions from a heatmap's display coordinates.

Implement where supported by real data.

| Measure | Required interpretation |
|---|---|
| Scoring | Existing official three-dart average and first-nine convention. Keep separate from practice scores. |
| Consistency | Median, spread and share of low visits, using complete comparable scoring visits. Start with standard X01 visits beginning above 170 after any required opening. Explain exclusions. |
| Dart position | Compare darts 1, 2 and 3 within the same eligible complete visits. Include misses. |
| Distribution | Observed segment, multiplier and miss frequencies. Preserve the physical board order and reuse the existing heatmap. |
| Finishing | For each eligible visit beginning on a finish, count whether the player won that leg in that visit. Group by starting score and rule set. A bust or failed visit counts as a failure. Never count an unfinished live visit as a failure. |
| Match context | Where reconstructable, compare opening and later legs, deciding legs, or opponent-on-a-finish situations. Describe observed differences only. |
| Trends | Compare equal, non-overlapping periods or equal counts of comparable games. Show sample sizes and percentage-point changes for rates. |

Keep X01, Cricket and other modes separate. Use the correct rules for each supported mode. Never apply X01 finishing logic to other games. Hide unsupported metrics or explain unavailable evidence. A missing denominator means unavailable, never 0%. Enforce access on the server or equivalent trusted data boundary. Scope queries to the permitted player and period. Avoid rescanning all history on every dart. Invalidate affected results after edits. Test with a large synthetic history.

**Done when** existing data produces reproducible results, with tested denominators, no additional player entry and no changes to historical throws.

## Phase 2 — Give Training its own start-page tab

Add **Training** as a visible, first-level sibling of **Play** in the existing start-page navigation, preferably immediately after it. Use the label **Training** in both English and German. Keep the existing default tab, order of other tabs, navigation behaviour and player selection intact. Do not bury Training in Play, Statistics, a settings menu or a separate app. Keep it directly discoverable on narrow screens. Support existing back, refresh and tab restoration conventions.

### Screen design

Design for someone standing at the oche as well as someone reviewing results on a phone. Match the application's typography, theme, spacing, iconography and button styles. Reuse components and tokens. Give each screen one obvious primary action. Avoid a wall of equally weighted statistic cards, decorative gauges and nested navigation.

- **Training home** shows the active player, a prominent personalised session, estimated duration, a plain-language reason and **Start training**. If a session is unfinished, prioritise **Resume training**. Use the current player or existing player picker when genuinely necessary. Never silently combine players.
- **Desktop** puts the recommended session and its short exercise sequence in the main column, with a compact recent-progress panel beside it. Below, show the next two priorities and a route to the exercise library. Make the first action visible without scrolling.
- **Mobile** puts the recommendation and start action first. Stack secondary content, collapse details and keep actions clear of system safe areas. Provide direct access to Exercises, Progress and Insights within Training. Avoid horizontal page scrolling.
- **Insights** leads with one finding, the supporting numbers and a relevant practice action. Offer period and applicable game filters, readable chart labels, sample sizes and a short “How this is calculated” explanation. Provide an accessible text equivalent for charts and the board. Keep the existing heatmap available.
- **Live practice** gives the current target or remaining score visual priority, followed by progress, three familiar throw boxes and the existing scoring controls. Keep the target and active input visible together. Separate the requested target from the recorded result. Provide immediate feedback without moving controls, stealing focus or requiring acknowledgement.
- **Summary** shows the actual outcome, a comparable earlier result when available, one next step, **Repeat** and **Back to Training**. Avoid confetti, excessive motion and unsupported claims.

Provide polished loading, empty, sparse-data, error, offline/reconnection and finished states. No fabricated stats, dead controls, placeholder panels or locked camera features. Support English and German using the existing localisation approach, plus other supported locales according to repository conventions. Use keyboard navigation, visible focus, semantic tabs, meaningful names, readable contrast, reduced motion and touch controls at least 44 CSS pixels where practical. Do not rely on colour alone.

When implementing phase 2 alone, show real insights and a usable starter activity using available scoring functionality. Expose further actions only once functional. The full flow is mandatory on completion of phase 5.

**Done when** a player can find Training immediately on desktop and mobile, and the page offers something useful with zero, sparse or extensive history.

## Phase 3 — Detect useful patterns and explain them

Implement deterministic, configurable rules. Each finding must identify the player, eligible game context, period, metric, numerator/denominator where relevant, comparison, strength of evidence and linked drill. Rank by size of observed gap, sample support and practical usefulness. Deduplicate related findings. Show at most three priorities. Never diagnose fatigue, pressure, poor concentration or technique from scores alone.

Start with these configurable product defaults. Treat them as safeguards against small samples, not proof of significance.

- For a scoring pattern require at least 30 comparable complete visits across at least three games. For a specific checkout start require at least 20 completed opportunities across at least three games. Apply thresholds to both sides of comparisons. Require meaningful gaps, initially 5 points per visit or 10 percentage points for rates. Test exact boundaries.
- With sparse history, offer a balanced starter session with a clear explanation. Never label an unobserved skill a weakness. With no material gap, offer maintenance or a personal challenge.
- Map frequent low visits to Minimum Score, low opening scores to Nine Darts, a weaker first dart to First Blood, frequent busts to No Bust, and weak visit conversion from 32 to Checkout Ladder starting at 32. Use confirmed practice results for target-specific advice.

Example copy for a test fixture only, “You finished 9 of 47 visits starting on 32, compared with 16 of 45 in the previous period. Practise finishing from 32.” Never rewrite that as “You missed D16 38 times.”

## Phase 4 — Generate a personal session

Offer 5, 10, 20, 30 and 60 minute presets plus a custom duration. Default to 10 minutes with no mandatory configuration. Provide an immediately playable plan with a short warm-up, one or two relevant focus blocks and a closing challenge, combining blocks for short sessions. Keep drill choices appropriate for the time available. Give each block a purpose, exact rules and a dart or visit budget. Label durations as estimates. Finish the current visit cleanly. Never penalise slow entry.

Let the player start the recommendation, choose a single exercise, swap a block or repeat a plan. Keep these controls optional. Freeze the active plan so live statistics cannot change its rules. Use deterministic progression or a saved seed and versioned rules so a replay reproduces every requested target from the session definition and effective throws.

## Phase 5 — Implement the exercise library and live scoring

Build a shared, testable exercise engine. Reuse the current web and keypad scoring path. The app supplies each task before the dart. Players enter only what they actually hit. Use the existing Single, Double, Triple, outer bull, bull, miss, Undo, Redo and OK behaviour wherever applicable. Respect the current submit rhythm, including early finishes. No extra target confirmation, per-dart questionnaire, additional keypad key or firmware change. If a device submits only complete visits, show the full sequence in advance and advance adaptive targets at visit boundaries.

Implement all 20 exercises below as reusable rule variants. Make the rules and finish condition visible before play. Use bounded attempts, with sensible configurable defaults.

| Exercise | Scoring and objective |
|---|---|
| Weak Spot | Request underperforming targets from comparable prior drills. Use a balanced rotation without history. Any multiplier counts for a requested number. |
| Double Trouble | Cycle through requested doubles. Count exact double hits over a fixed dart budget. |
| Triple Master | Request T20, T19, T18 or selected triples. Count exact hits. |
| First Blood | Score only the first dart of each three-dart visit. Record all three as entered. |
| Minimum Score | Count visits reaching a personal score threshold and track the longest streak. |
| Beat Yourself | Compare a fixed number of visits with the player's prior comparable average, frozen at start. Offer a baseline round when unknown. |
| Checkout Ladder | Start on a specified finish. Allow one visit per round, increase after a finish and step down after failure. Stay within valid, reachable finishes. |
| Pressure Cooker | Finish a short X01 score before a visible simulated opponent reaches its visit limit. Never create opponent throws in real history. |
| Neighbour Trouble | Request a number. Score a hit positively, its actual immediate neighbours negatively and other results zero. Show the rule. |
| Consistency King | Reward consecutive visits within a displayed scoring band or above a floor. Show the best streak. |
| Around the Clock | Advance from 1 to 20 on a hit of any multiplier, ending on completion or the dart limit. |
| Adaptive Doubles | Prioritise doubles with lower observed practice hit rates while retaining variety. Freeze choices within each visit. |
| Scoring Sprint | Maximise total points in 30 darts. |
| Checkout Rescue | Practise a sequence of awkward, reachable finishes using the real checkout rules. |
| Personal Best | Attempt to beat a prior record under the same exercise rules and budget. Establish a first record if needed. |
| Nine Darts | Score as many points as possible in nine darts. |
| Switch Master | Cycle through 20, 19 and 18, one requested number per dart. |
| Bull Challenge | Award one point for outer bull and two for inner bull. |
| No Bust | Resolve short checkout tasks. Count completed finishes and bust-free attempts separately. |
| Sudden Death | Increase the visit threshold after success. End on failure or the visit cap. |

For every exercise support start, pause, resume, correction, completion, restart and safe exit. Recompute target, score, streak, progress and completion after undo/redo, including at a block boundary or winning dart. Prevent double submission on reconnect. Keep practice independent from live competitive games. Clearly distinguish abandoning a session from completing it.

**Done when** a new player and a returning player can each start, play, correct, resume and finish a session through the existing input workflow. Cover every exercise with rule tests.

## Phase 6 — Progress and adaptive difficulty

Track comparable sessions by exercise, rule version, target definition and difficulty. Derive requested-target hit rates from the deterministic drill sequence, including misses in the denominator. Keep number hits, exact multiplier hits and checkout conversions distinct. Show trends, records, recent sessions and one actionable recommendation. Separate completed and abandoned sessions. Avoid “improvement” claims when the challenge changed.

Adjust difficulty between sessions only. Use bounded, explainable steps after repeated comparable results. Avoid reacting to a single good or bad session. Allow a player to repeat the identical challenge. Provide a clear baseline with no prior history.

## Phase 7 — Personalised checkouts

Reuse the existing checkout engine. Preserve its default behaviour in normal games. Offer optional personalised guidance in Training and through existing checkout preferences where supported. Consider remaining darts, legal segments, bulls, bust rules, finishing rules and alternative outcomes. Validate every suggested route with the scoring engine.

Use sufficient directly comparable drill evidence for exact target preferences. Historical visit results may support advice about leaving a particular score. They cannot establish an exact route success probability. Fall back to the standard route when evidence is weak. Never generate D22, D24, T25 or an impossible finish. Do not invent numerical probabilities.

## Phase 8 — Optional spoken coaching

Reuse existing TTS, language, voice selection, caching, queue and mute controls. Keep coaching independent of funny commentary, opt-in and off by default. Prioritise score and checkout calls. Never block scoring for synthesis. Drop delayed messages after a target change, undo, player switch or session end. Rate-limit feedback. The full experience must work silently with TTS disabled or unavailable. If no TTS integration exists, retain on-screen feedback and document the missing hook.

## Phase 9 — Optional estimated patterns and final quality review

Use real board adjacency. For example, 5 and 1 flank 20. Show observed counts with neutral wording. Only estimate match intent when pre-throw context supports it. Keep ambiguous cases unknown. Never infer intent from the same dart being evaluated, convert raw neighbouring hits into proven misses or describe physical offsets, grouping or body mechanics. Label estimates explicitly and separate them from measured results. Keep them out of official stats, practice hit rates and default checkout recommendations. If context is inadequate, show distribution only.

### Required verification

Use the repository's existing test tooling and run relevant build, lint, unit, integration and browser checks. Add regression coverage for at least the following cases.

1. With zero throws, Training is visible on the real start page and a starter session works. With sparse data no unsupported weakness appears. With sufficient history the recommended drill and reason agree.
2. Starting on 32 under double-out, S16, S8, D4 is one successful visit from 32. It supplies no confirmed D16 attempt. A bust from 32 counts once as an unsuccessful visit. A subsequent visit from 32 is a separate opportunity. An in-progress visit is excluded.
3. In an exact D16 drill, S16, miss, D16 gives 1/3. Undo, redo, correction and refresh reproduce the correct state. In a number-16 drill S16 and D16 both count.
4. Test single and double bull, ordinary misses, incomplete visits, last-dart finish, impossible checkout, duplicate events, cross-player isolation, access restrictions, mode filters and cache invalidation.
5. Play a complete multi-block session with both the web input and the real keypad event path using a simulator or fixtures if hardware is unavailable. Test narrow screens, reconnect, pause, refresh, undo across a block and correction of the final dart. Confirm competitive records and existing match flows remain unchanged.
6. Verify all drills terminate, personal records are comparable, old TTS is discarded and history stays separate. Check performance against a large seeded history.
7. Render the actual start page, Training home, exercise list, live drill, insights and summary. Inspect screenshots at representative widths including 360×800, 844×390, 1024×600 and 1440×900. Check long German labels, keyboard navigation, focus, touch input, contrast, overflow, clipped charts and layout shifts. Fix issues and repeat. If tooling is unavailable, state exactly which checks remain unverified.

### Delivery

Keep a short phase checklist. At each milestone run targeted tests and fix regressions before continuing. Update repository documentation with navigation, exercise rules, calculation definitions, configurable thresholds, data limitations, persistence choices and any migration or rollback steps. Finish with a concise summary of implemented phases, key changed files, commands and results, screenshot locations, and limitations. Distinguish hardware tests from simulated input. Never claim a test passed unless it ran.

## Phase 10 — Deferred

Do not implement camera support, impact coordinates, physical grouping, millimetre deviations, image recognition, Vision services or related schema changes. Do not add disabled controls or roadmap placeholders for them.
