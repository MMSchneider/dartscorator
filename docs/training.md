# Training

## Implementation checklist

- [x] Phase 1. Read-only match analytics, replay and denominator tests.
- [x] Phase 2. Start-page tab, starter activity, insights and responsive checks.
- [x] Phase 3. Evidence thresholds, ranked findings and drill recommendations.
- [x] Phase 4. Personalised multi-block sessions and duration controls.
- [x] Phase 5. Complete the exercise library and live scoring.
- [x] Phase 6. Progress history and adaptive difficulty.
- [x] Phase 7. Personalised checkouts.
- [x] Phase 8. Optional spoken coaching.
- [x] Phase 9. Optional estimated patterns and final quality review.

## Start and resume

Choose **Training** between Match and Tournament, or open `/index.html#training`. Check the displayed player or choose Guest. **Start training** opens the suggested 10-minute plan. A paused draft takes precedence. **Exercises** groups 20 exercises by accuracy, scoring and finishing. Each entry shows its budget and rules before play. The **Three targets** starter works without any history. Throw three darts each at 20, 19 and 18. Enter the actual field, selecting 2× or 3× first when needed. Any multiplier on the requested number earns one hit. A miss consumes one dart. Use 25 for outer bull and 2× then 25 for inner bull.

Open **Hardware keypads** at the top of Training to select one or more devices before or during a session. Solo and Dual Training share the main game’s selection in this browser. In Dual Training, all selected keypads enter darts for the highlighted player. With automatic scoring enabled in Solo Training, use **Undo** to correct a throw or **0** for a missed detection.

Use **Keypad** beside the speaker to hide the touch keys and enlarge the practice area. The browser remembers the choice. Phone and hardware input still work. The highlighted sector shows the requested target. The last visit stays below the live darts until the next visit finishes, even when the exercise changes. Undo and redo rebuild both displays.

Pause or leave the tab to resume later. Undo and redo cross visits, rounds and blocks. Entering a replacement discards future throws. At the summary, Undo reopens the last dart, while Repeat or Back to Training confirms the result. The keypad decoder accepts Q for undo and R for redo or confirmation at the summary. Pause to restart or abandon a session. Both actions require confirmation and discard the draft without updating practice results. Restart retains the frozen goal and targets.

The browser stores the draft, redo history, practice summaries, level settings, last confirmed plan with its round results and most recent standalone result per drill and applicable out rule under `dartscorator.starter.v1.` by player ID. Guest results use tab storage. Blocked storage limits recovery to the current page. Once loaded, practice can continue during a connection loss. Confirmed solo sessions with measured throws also save their landing points to SQLite for directory players. Unsynced measurements retry on reconnect or player selection. Guest measurements stay in the tab. Schema 15 adds the practice_throws table and nullable coordinates for matches. Back up the database before upgrading and restore that backup if rolling back.

Open **Training → Insights** to see measured solo darts for the selected period independently of the X01 filter. Choose an exercise target to see hit rate and mean distance from the group centre. For doubles, triples and bull, the view also shows average distance and signed horizontal and vertical offsets from the target centre. Number-only drills accept any multiplier. Checkout suggestions are never treated as declared targets.

## Dual Training

Open **Training → Dual Training** and choose two different players. You can use two guest slots. Both players practise on one board, with separate progress and no winner or ranking.

- **Individual training** starts with a recommendation for each player based on their own available history. Each can choose a different duration, random plan or single exercise.
- **Same training** gives both players the exact session shown for player one, including targets, difficulty and any shuffled exercise order. Switching back before starting restores player two’s choices.

Each player can set checkout hints and spoken coaching independently. The highlighted player throws first and uses the shared keypad. Turns switch after each visit, including an early checkout or bust. On smaller screens the waiting player’s panel shrinks to make room for the current task. Undo follows the last dart across turn changes.

If one player finishes first, the other can keep throwing and expand their panel. Choose **Save results** when both finish. To stop earlier, pause and choose **End session** to save completed work and discard the unfinished session. If neither has finished, **Abandon session** discards both. Pausing keeps the paired draft separate from solo drafts. A paired draft with a guest lasts only in the current tab. With two saved players it stays in this browser.

## Personal plans

Choose 5, 10, 20, 30 or 60 minutes, or enter 1–180 whole minutes under **Custom**. Times are estimates. The planner budgets one three-visit round per two minutes, rounding down with a minimum of one round. Play ends after the final visit regardless of entry speed. A checkout or bust can end a visit early.

- At 10 minutes the plan has five rounds. One warm-up leads into two rounds on the main focus, one on the second focus and a scoring challenge. The first balanced plan uses Three targets, Switch Master, No Bust and Nine Darts. After confirmation the planner favours less recently played exercises, including a different warm-up and closing challenge.
- **Random training** previews a new mix for the selected duration. Press it again to reshuffle or choose **Restore recommendation**. The previous headline drill is excluded, and each block uses a different exercise. The two 30-dart standalone exercises remain in Exercises. **Start training** begins the displayed plan. A paused draft hides the shuffle control.
- A five-minute plan combines focus and challenge after the warm-up. For one round, a single drill combines all three purposes. Longer sessions add focus rounds. Each round resets the drill, including the initial score of 32 for Checkout Ladder.
- Open **Rules and swaps** to read the exact tasks and replace individual blocks. Swaps keep the block budget and out rule. Changing duration or choosing **Restore recommendation** rebuilds the preview from the current filters.
- Starting freezes version 1 of the ordered blocks, repeat counts and out rules. The player enters actual fields only. [The planner](../js/trainingPlan.js) replays the effective throw prefix through the same rules as single drills. A changed history or period cannot change a draft. Unsupported plan versions are rejected.
- **Repeat** starts the identical plan. **Repeat last plan** also works after returning home. The summary compares round results only when the previous confirmed plan matches in full. Different units remain separate.

## Exercise library

[Training rules](../js/trainingStarter.js) reconstruct targets and scores from actual throws. A round normally has three visits. Around the Clock and Scoring Sprint are standalone exercises because they need a 30-dart budget. The other exercises can also replace a plan block. Each starts a new round with the same frozen settings. The original Three targets starter remains available.

| Exercise | Target and finish condition |
| --- | --- |
| Weak Spot | Three darts per number, any multiplier. Start on 20, 19, 18 without prior attempts. |
| Double Trouble | Three darts each at D16, D8 and D4. Count exact hits only. |
| Triple Master | Three darts each at T20, T19 and T18. Count exact hits only. |
| Neighbour Trouble | Three darts each at 20, 19 and 18. Score +1 for the number, −1 for either immediate neighbour on the board, otherwise zero. |
| Around the Clock | Advance from 1 through 20 immediately on any multiplier. Stop on the last hit or after 30 darts. |
| Adaptive Doubles | Three darts per exact double. Start with D16, D8 and D4, then use confirmed practice attempts. |
| Switch Master | Aim at 20, 19 and 18 in order on every visit. Any multiplier counts. |
| Bull Challenge | Outer bull scores one, inner bull two, all other throws zero. |
| First Blood | Only the first dart of each visit scores. Enter all nine throws. |
| Minimum Score | Count visits reaching the displayed floor and the longest streak. New players start at 40. See Progress for level changes. |
| Beat Yourself | Compare three visits with the mean visit score across earlier confirmed Beat Yourself rounds. |
| Consistency King | Longest run of visits reaching the displayed floor, initially 40. |
| Scoring Sprint | Total points over 30 darts. |
| Personal Best | Beat the highest confirmed nine-dart total from this exercise. |
| Nine Darts | Total points over nine darts. |
| Sudden Death | Meet 30, 40 and 50 on consecutive visits. Stop at the first failure or after three visits. |
| Checkout Ladder | Start on 32. Add two after success, subtract two after failure. One visit per finish. |
| Pressure Cooker | Finish 61 within three visits. The simulated opponent advances once per completed visit. A bust restores the visit start. No opponent throws are generated. |
| Checkout Rescue | One visit each from 61, 79 and 99 by default. A personalised session can use recurring match scores under the original out rule. |
| No Bust | One visit each from 32, 40 and 50. Track checkouts and bust-free visits separately. |

Weak Spot uses confirmed Three targets and Weak Spot attempts. Adaptive Doubles uses Double Trouble and Adaptive Doubles attempts. For each, the two lowest hit rates with at least three darts are prioritised, then the least sampled remaining fields fill the rotation. Ties use a fixed order. Misses count in the denominator. The browser stores aggregated attempts and hits for each requested number or double alongside the session summaries. Match fields never supply inferred attempts. A missing comparison creates a baseline. No server migration or additional per-dart fields are needed.

## Progress and difficulty

Open **Training → Progress** or **View progress**. Choose an exercise and challenge to see the last session’s average, best round, recent comparisons and target counts. The first confirmed round sets a baseline. **Repeat this challenge** uses the saved rules and targets, even when the next suggested level differs. **Repeat last plan** replays the full sequence.

- [Practice history](../js/trainingProgress.js) records a session only when you confirm its summary. Pausing, undo and refresh leave the draft editable. A confirmed restart or abandonment adds a separate dated entry with the task and dart count. No partial score contributes to a record, rate or difficulty step.
- A comparison requires the same rule version, exercise, dart limit, ordered targets, score threshold, benchmark and applicable out rule. Each matching three-visit round is comparable whether played alone or inside a plan. The record is the highest single-round result. Consistency King uses the longest streak. A plan with repeated rounds supplies one session sample per challenge.
- Trends compare the latest two equal, non-overlapping groups of up to three matching sessions each. Scores are weighted by rounds. Rates pool successes and attempts and report the change in percentage points. Number hits accept any multiplier, exact drills require the displayed double or triple, and both bulls count as hits in Bull Challenge. Misses remain in the denominator. Checkout rates group visits by starting remainder, including busts. They never imply attempts at a particular double.
- **Minimum Score** and **Consistency King** default to 40. An automatic plan can seed a new level from the median scoring visit rounded to the nearest five, with a minimum of five. Confirming the result saves that level. Existing levels and Nine Darts estimates take precedence. Meeting the current floor in at least two thirds of visits in each of three successive matching sessions raises it by five. One third or less in each of three lowers it by five. Mixed evidence resets the streak. Floors stay between 5 and 180. Replaying a different level cannot move the current one. Changes apply only to new sessions.
- Until the first Minimum Score session, three Nine Darts sessions averaging at least five points above or below the current floor can move it one step. Earlier profiles retain their existing Nine Darts starting estimate. Older undated results are never assigned invented dates or counted as new sessions.

The [Progress view](../js/trainingProgressView.js) shows the eight most recent completed and abandoned entries separately. Comparisons and round records use the latest 100 completed sessions. Up to 100 abandoned entries are retained separately. The existing personal benchmark aggregates survive this window. Storage remains local to the same browser and player, or the guest tab. No database migration or rollback is required.

## Checkout guidance

During a finishing exercise, choose **Standard route**, **Personalised route** or **Hints off** beside the remaining score. The selection stays with this browser profile or guest tab. Standard is the default. S25 means outer bull and Bull means inner bull. A miss consumes one dart. A bust, undo, redo or resume recalculates the suggestion from the current visit. The yellow suggestion never counts as an attempt at a specific field.

Personalisation compares exact doubles requested together in confirmed Double Trouble and Adaptive Doubles rounds from the retained version 1 history. Both doubles need at least 12 attempts across at least three sessions. An alternative needs an advantage of at least 15 percentage points. These thresholds live in `js/trainingCheckout.js`. The two fractions are drill hits over attempts including misses. They do not predict route success. Number drills, abandoned rounds, match throws and checkout conversions supply no exact-double evidence.

The shared checkout engine validates the route under the active rule and dart budget. A change keeps the same number of darts, the same opening prefix and the same type of setup dart. When a single instead of the planned triple would still leave a finish, the alternative must preserve that possibility. Direct finishes, bull setups, straight finishes and insufficient evidence keep the standard route. Match settings only select the out rule and offer no route preference. Match play is unchanged. No schema migration is required. Earlier clients ignore the optional `practice.guidance` field.

Run `node tests/js/training_checkout_test.js` for evidence limits, alternative outcomes and route validity. The browser regression also checks the selector, guest isolation, correction, refresh and bust recovery.

## Spoken coaching

Enable **Spoken coaching** on the Training home screen or use the speaker button next to Pause. The preference starts off and is saved as `practice.spoken` per player in this browser, or in this tab for Guest. Turning it off immediately stops practice audio. A muted amber speaker means the voice is unavailable. The screen and scoring controls remain usable throughout.

Choose a local Piper or Kokoro voice under **Settings → Training**. Automatic uses Piper in the interface language. Off disables coaching across devices. The match caller, score voice and X01 event mutes are independent. Shared master volume and board mute still apply. Playback is confined to this browser. It never requests funny commentary or broadcasts practice to a match display or device speaker service.

The [coach](../js/trainingCoach.js) calls the current number, double, triple, bull, visit goal or remaining score. Scoring drills can call the preceding visit total. It never infers an intended target from actual throws. Each cue has up to 12 seconds for generation and playback on slower CPUs. A change of target or player cancels the previous cue immediately. Changes faster than one cue per 2.5 seconds are dropped. Settings refresh on demand after five seconds. The page reuses up to 64 generated clip URLs for ten minutes, keyed by phrase, voice and language.

The [shared local speech helpers](../js/audio.js) use the existing Node score endpoint. The [playback queue](../js/displayAudio.js) drops coaching when busy and lets ordinary calls interrupt it. A changed target, correction, pause, hidden page, player change or completion cancels pending and playing cues. Synthesis errors and blocked autoplay never delay entry or trigger a late retry. Run `node tests/js/training_coach_test.js` for simulated cancellation, caching, mute and priority checks. No schema or migration changes are required.

## Reading Insights

Select a saved player, period and game type. The opening observation counts actual hits on the three starter numbers among all recorded X01 darts. It cannot measure accuracy without a known target. When a pattern qualifies, Insights leads with its measured comparison. The field count remains available separately.

- Official average is three times total credited points divided by charged darts. Replay uses complete straight-in 301, 501 and 701 logs with Straight or Double Out and matching dart totals. A bust costs three darts and scores zero.
- First nine averages the first three completed non-winning turns per eligible leg. Median, range, share under 40, opening versus later legs and dart-position means use complete three-dart visits starting above 170. Misses count.
- A reachable checkout start counts once per visit under its out rule. Only winning that visit counts as success. Trends compare the latest two equal groups of up to ten games with scoring visits per game type and out rule. Changes in low-visit share are in percentage points.

## Numbers and neighbours

Open **Training → Insights → Numbers and neighbours**. Choose any board number to see counts for it and the two physical neighbours, in clockwise order. For 20 the sequence is 5, 20, 1. This uses the same board order as Neighbour Trouble. Singles, doubles and triples count once each. The bar scale includes all recorded darts in the selected history, even other numbers, both bulls and misses. The number selector only changes the view.

**Estimated targets · third dart** appears separately when there is enough pre-throw context. It starts collapsed. In complete replayable scoring visits, the first two darts must both land on 19 or both on 20, with at least one triple and no double. Before dart three the remainder must exceed 230 for double out or 240 for straight out. Even a 60 would leave more than the maximum next-visit finish. This makes another scoring dart plausible, while a switch to another number remains possible.

[Training analytics](../src/games/training.ts) requires at least 30 qualifying visits across three games for each possible number, starting game type and out rule, using the scoring thresholds below. The third dart contributes only to the observed counts. Every eligible visit contributes one third dart to the bar scale, including misses and bulls. All other intentions remain unknown. When evidence is insufficient only the distribution appears. These estimates are never saved or used for practice hit rates, recommendations, checkout guidance or competitive statistics. No migration or rollback is needed.

## How priorities work

The reader groups replayable games by player, selected period, starting score and automatic out rule. Each side needs at least **three contributing games** and **30 scoring visits** or **20 reachable checkout visits**. Gaps must reach **five points** or **ten percentage points** in the adverse direction. Defaults are in `trainingThresholds` in [training-findings.ts](../src/games/training-findings.ts). The response supplies the thresholds used by Insights. A larger sample meets twice both minimum counts. These labels describe volume only.

| Finding | Comparison | Three-visit practice |
| --- | --- | --- |
| Minimum Score | Share of scoring visits below 40, recent versus previous | Count visits reaching the personal floor and the longest streak. |
| Nine Darts | Mean points in scoring visits 1–3 of each leg versus subsequent scoring visits | Maximise total points over nine darts. |
| First Blood | First dart versus the mean of darts two and three within each scoring visit | Enter all nine darts. Only the first in each visit scores. |
| No Bust | Bust rate among reachable checkout starts, recent versus previous | Start on 32, 40 and 50. Track finishes and bust-free visits separately. |
| Checkout Ladder | Conversion from 32, recent versus previous | Start on 32. Add two after success and subtract two after failure. |

Each rate uses the last two equal groups of up to ten games contributing to that metric, pooling counts within each group. A short finish or bust ends that practice visit immediately. Both finishing drills retain the source out rule. A failed checkout gives no evidence about the intended double. Priorities use no estimated targets.

Ranking divides each gap by its threshold, then multiplies by the square root of the smaller support ratio for visits and games, capped at 1.5. The specific 32 comparison receives a 1.1 weight and pooled busts 0.9. Other comparisons have weight 1. Only the strongest example per drill and one finishing priority survive, with at most three suggestions overall. These comparisons remain visible under Practice priorities even when the planner rotates to another exercise. Practice uses the same local draft and input path as the starter. Old drafts default to Three targets. No database changes are required.

## How the planner selects a focus

The preview explains the main focus. Open **Rules and swaps** for evidence behind individual blocks. The planner starts with the ranked comparisons above and also considers recurring patterns without requiring a decline. The latest ten contributing games per game type and out rule supply separate scoring and finishing samples. The period and game filters in Insights still apply.

- With at least 30 scoring visits, Consistency King qualifies when at least a third score below 75% of the median. Minimum Score qualifies when at least half score below 40. Low visits must occur in at least three games. Both exercises address similar goals, so a plan uses at most one as a focus.
- Checkout Rescue uses up to three frequent reachable starts with at least six visits across three games and a conversion rate at or below one third. The most frequent comes first. If fewer than three qualify, the sequence repeats. No Bust qualifies at a bust rate of 20% or more across at least 20 reachable visits and three games. Only one finishing focus is selected.
- Weak Spot and Adaptive Doubles use confirmed practice attempts on known numbers or doubles. For each field, the planner looks at the latest three sessions on that field within the last twelve completed sessions. At least nine darts and a hit rate of one third or lower qualify. An improvement of at least 15 percentage points over the previous three matching sessions gives that field a break from being the reason for a recommendation.
- The previous main exercise moves behind other candidates, then unused slots rotate through less recently played exercises. Refreshing the preview does not advance this rotation. Repeating a saved plan preserves its exact fields, difficulty and rules.

## Browser regression

The Training regression also checks independent exercises, a shared shuffled plan, undo across turns, resuming after reload, finishing separately and preserving a solo draft. Run `node tests/js/training_dual_test.js` to check visit order and corrections across exercise combinations.

With a disposable SQLite database, start the built server with `DARTSCORATOR_PUBLIC_WEB=1` and `DARTSCORATOR_DB_PATH` set. Run `python tests/regression/training.py http://127.0.0.1:3000 PATH_TO_SAME_DATABASE` with the regression Playwright dependencies. Add `--channel chrome` to use installed Chrome. Include at least one saved player to cover switching profiles and retrying an Insights request. The regression plays a multi-block plan via the web controls and a second browser context running the phone keypad. It also retries a phone press, opens and completes all 20 exercises, checks corrections, restart, abandonment, per-player progress, exact repeat and adaptive levels, and compares competitive rows before and after. Run `node tests/js/training_progress_test.js` for the history and boundary cases. For estimated patterns, seed at least 30 qualifying visits across three games with the same rules. The regression checks the displayed counts against the selected player’s API response and exercises the keyboard controls. With sufficient saved history the test also compares the displayed recommendation with the API and plays each linked drill.

## Data trace

The dashboard uses Bootstrap Match, Training and Tournament tabs in index.html. Selected players are a shared match roster, not authentication. The local installation exposes a non-guest directory via rosterRoutes. Tournament claims and PINs do not confer profile access. Training returns one directory player's results without contact details or opponent data. A local guest can practise without access to a saved profile.

GameData.handleThrow records [ordinal, set, leg, round, segment, multiplier] before handling a bust. Zero is a miss. Outer and inner bull are 25 × 1 and 25 × 2. Restore and replacement use the effective snapshot, including its log. gameFinish and resultRecorder persist only the finished result, enforce game/ordinal uniqueness and retry a game by ID. The server has official points and charged darts even for old matches without a log. A measured dart appends x and y in millimetres to the tuple. Segment counts cover all darts, while point and density views cover only measured throws. Replay cannot recover intent, manually enforced openings, manual bull-out, missing darts or the difference between the two single beds without coordinates.

The ordinary scorer uses web buttons and keyserverConnect for remote and physical keys. The start page uses homeQuickActions for phone input and USB shortcuts. Opening Training replaces the USB shortcut listener with the shared hardware picker. Leaving Training releases its subscriptions. Score speech and commentary run in the competitive game, with first-nine metrics in commentaryMetrics. Training must leave match snapshots, finish queues, audio and device ownership alone.
