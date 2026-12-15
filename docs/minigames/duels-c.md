# Duel and multiplayer minigames C

Rules handlers in `js/minigames/duelsC.js` for six Dart Royale / Minigame Arcade duels (two players) and three multiplayer games
(everybody against everybody, 2-8 players). The framework, the handler interface and the shared conventions are described in the
header of `js/minigames/core.js`. Tests: `node tests/js/minigames_duelsC_test.js`.

| ID | Key | Name | Category | Players | Difficulty | Typical duration | Weight |
|---|---|---|---|---|---|---|---|
| 02 | `sniper` | Sniper | duel | 2 | 1 | 30 s | 12 |
| 21 | `blindTarget` | Blind Target | duel | 2 | 1 | 45 s | 10 |
| 22 | `beatMyScore` | Beat My Score | duel | 2 | 1 | 45 s | 12 |
| 23 | `treasureHunt` | Treasure Hunt | duel | 2 | 1 | 60 s | 10 |
| 24 | `checkoutDuel` | Checkout Duel | duel | 2 | 3 | 120 s | 6 |
| 25 | `bullseyePoker` | Bullseye Poker | duel | 2 | 2 | 60 s | 8 |
| 26 | `battleRoyale` | Battle Royale | multi | 2-8 | 2 | 90 s | 12 |
| 27 | `goldRush` | Gold Rush | multi | 2-8 | 1 | 90 s | 10 |
| 28 | `trapDoor` | Trap Door | multi | 2-8 | 2 | 120 s | 8 |

## Common behaviour

- **No clocks**: every game is limited by a configurable number of darts, visits or rounds (see the parameters), never by time. When the
  limit is reached a deterministic fallback decides (listed per game). The framework additionally cancels any game (a draw, nobody
  gets a reward) after 400 darts; with the default parameters none of these games gets near that.
- **Randomness** (starting player, target, treasures, traps) only comes from the random counter in the game state, so undo / redo and
  saved games replay exactly the same draws. Hidden things (treasures, traps, the Blind Target number before the reveal) are never
  part of `view()`; they appear only when the game is over.
- **Hits**: "hitting a number" is a dart on that number in any ring unless a game says otherwise. The bulls and misses are never a
  number 1-20. A miss is `n = 0`.
- **Draws**: a draw has no winners. Where several players share the top of a multiplayer game the result is a draw and the tied slots are
  in `result.extra.tied`.
- **Assist** (`m.assist[slot]`: -1 harder, 0 normal, +1 easier): described per game; a game that does not mention it ignores it.
- **Decision buttons**: none of these games uses buttons, every input is a dart (`input.dart = true`), so the 0 key is always the miss dart.
- **Forfeit** of a participant: duels use the framework default (the opponent wins). Multiplayer games implement `forfeit(m, slot)`: the
  leaving player is eliminated at once (he can no longer win) and the game goes on without him; when only one player remains he wins.
  See "Known limitation" at the end.
- **Input compatibility**: all nine games work with the number keypad, the DartPad, the camera and remote play (`input.*` all true).
  Only Sniper can use more than the segment: see below.

## 02 Sniper

- **Rules**: each player throws one dart at the bull (slot 0, then slot 1). Inner bull beats outer bull beats everything else ("a miss").
  If both darts carry a calibrated camera distance (`d.dist` in mm; a miss has none) the real distance decides instead: the smaller
  one wins and a miss is worse than any distance. If only one dart (or none) has a distance, the segments decide, so the result never
  depends on a half-calibrated camera.
- **Camera / input**: `input.camera` is true because the game works with every input. Precise distances are only used with calibrated
  camera coordinates (`d.dist`); keypad, DartPad and an uncalibrated camera deliver segments only. `result.extra.precise` tells which
  comparison was used.
- **Tie**: the round is thrown again, up to `maxRounds` rounds; a tie in the last round is a draw.
- **Equal attempts**: always one dart each per round.
- **Parameters**: `maxRounds` (rounds until a draw, 1-10, default 3).
- **Assist**: ignored (a handicap on a single dart at the bull would not be meaningful).

## 21 Blind Target

- **Rules**: both players throw `darts` blind darts (slot 0 first, then slot 1). Only then the target (a random number 1-20 from the
  game state) is drawn and revealed. The distance of a dart is the number of steps around the board ring (in dartboard order, 20-1-18-4-...,
  0-10) between its number and the target; the bull counts 10, a miss 11. A player's distance is the best of his darts.
- **Winner**: the smaller distance. **Tie**: the round is thrown again with a new hidden target, up to `maxRounds`; a tie in the last
  round is a draw.
- **Equal attempts**: both players throw the same number of darts; the target does not exist before the last dart, so the throwing
  order gives no advantage.
- **Parameters**: `darts` (per player and round, 1-3, default 1), `maxRounds` (1-10, default 3).
- **Assist**: +1 reduces the player's distance by one step, -1 adds one step (clamped to 0-11).

## 22 Beat My Score

- **Rules**: the players alternate single darts. The very first dart of the game only sets the bar and cannot fail (even a miss
  is accepted and sets the bar 0). Every later dart must score strictly more (traditional dart score) than the dart before; the first
  player who does not, loses. A dart scoring at least `winScore` (60 = T20) wins at once, also as the first dart.
- **Starting player**: drawn from the state (the first dart cannot lose, so the draw keeps the slot order from mattering).
- **Throw limit**: `maxThrows` darts per player. When both have thrown them, the higher total of the scoring darts wins; equal totals are a draw.
  (Without assist the second player's total is always higher, so the draw can only happen with an assist.)
- **Equal attempts**: the limit is checked after both players threw the same number of darts.
- **Parameters**: `winScore` (30-60, default 60), `maxThrows` (1-30, default 12).
- **Assist**: the dart is compared with 5 points added (+1) or subtracted (-1); the bar stays the real score and the instant win always uses
  the real score.

## 23 Treasure Hunt

- **Rules**: `treasures` (default 3) different numbers 1-20 hide treasures. The players alternate (starting player drawn from the state).
  A dart on a number 1-20 *searches* it: the number is marked with the searcher's colour. The first dart on a treasure number wins.
  A number that is already searched, a miss and the bull search nothing (the dart is wasted). Treasures are only shown after the game.
- **Throw limit**: `maxThrows` darts per player. Then the player whose searched numbers came closest to a treasure on the board ring
  (smallest step distance from any of his searched numbers to any treasure) wins; equal or nothing searched is a draw. When all
  numbers except the treasures are searched, the treasures are the only unmarked numbers left.
- **Equal attempts**: the limit is checked when both players have thrown `maxThrows` darts; the first treasure otherwise wins at once (the
  random starting player is the fairness measure).
- **Parameters**: `treasures` (1-6, default 3), `maxThrows` (1-30, default 8).
- **Assist**: +1 also finds a treasure with a dart on a direct board neighbour of the treasure; -1 is ignored.

## 24 Checkout Duel

- **Rules**: one checkout is drawn from the state among the scores `minCheckout`-`maxCheckout` (default 21-60) that can be finished with
  three darts (`M.canCheckout`). Both players start with it. Visits alternate (slot 0, then slot 1), three darts each.
  Traditional double-out: the remaining score drops by every dart; reaching exactly 0 with a double (inner bull included) wins the leg.
  A dart that would leave 0 without a double, 1 or less than 0 is a **bust**: the remaining score returns to the value at the start of
  that visit and the visit ends at once.
- **Fair mode** (`m.fair`, default on): when the player who starts a round finishes, the other one still gets his visit. If both finish in
  that round, the player who needed fewer darts in the finishing visit wins; equal darts are a draw. Without fair mode (fast) the
  first finish wins at once.
- **Visit limit**: `maxVisits` per player. Then the lower remaining score wins, equal scores are a draw.
- **Parameters**: `minCheckout` (2-170, default 21), `maxCheckout` (2-170, default 60; the two are swapped if reversed),
  `maxVisits` (1-20, default 6).
- **Assist**: the number of darts per visit: +1 four darts, -1 two darts. The finishing visit comparison counts the real darts used.

## 25 Bullseye Poker

- **Rules**: each player throws three darts (slot 0, then slot 1). The hands rank: **three of a kind** (the same number 1-20 or 25 three
  times, any ring) > **straight** (three consecutive numbers 1-20 such as 5-6-7, in any order, the bull is not part of a straight) >
  **pair** (two darts on the same number, the bull may form a pair) > **high card** (the highest traditional total). A miss is not a number.
- **Tie-breaking** within a rank (compared in this order): three of a kind: the number; straight: the highest number; pair: the pair's
  number, then the score of the third dart; high card: the total, then the highest single dart score. Equal hands are thrown again,
  up to `maxRounds`; equal hands in the last round are a draw.
- **Equal attempts**: always three darts each.
- **Parameters**: `maxRounds` (1-10, default 3).
- **Assist**: ignored (the hand rank cannot be adjusted fairly).

## 26 Battle Royale

- **Rules**: all living players throw one dart at the same target number shown on the screen (slot order). Players whose dart did not hit are
  eliminated **after** the round, so everybody throws equally often. A new target (different from the previous one) is drawn each round.
  If everybody misses, nobody is eliminated and the round is replayed (with a new target); if everybody hits, the next round follows.
  The last living player wins.
- **Round limit**: `maxRounds` rounds in total, replays included. When it is reached, the living players are compared by hits (always level
  by the rules), then by the total of their dart scores; a remaining tie is a draw (`extra.tied`). `result.scores` = hits per slot.
- **Parameters**: `maxRounds` (2-40, default 15), `minMultiplier` (1 = any ring, 2 = double or triple, 3 = triple, default 1).
- **Assist**: +1 also accepts a direct board neighbour of the target (with the required ring); -1 is ignored.
- **Forfeit**: the leaving player is eliminated and skipped; if he was the last thrower of the round the round closes. One survivor wins.

## 27 Gold Rush

- **Rules**: five different board numbers hide visible treasures of the values 1, 2, 3, 4 and 5. Each player throws `maxThrows` darts (default 3),
  alternating single darts in slot order. A dart on a treasure number takes that treasure only: its value is banked at once and
  the treasure disappears (a later dart on that number gets nothing). The game ends when everybody threw all darts or all
  treasures are taken.
- **Winner**: the highest bank (`result.scores`, also `extra.collected`). If the top is shared the result is a draw (`extra.tied`);
  if nothing was collected it is a draw as well.
- **Equal attempts**: every player gets exactly `maxThrows` darts (the slot order alternates, the early end only happens when nothing is left to win).
- **Parameters**: `maxThrows` (1-10, default 3), `multiply` (a double / triple multiplies the value, default off).
- **Assist**: +1 also takes the best-valued open treasure on a direct board neighbour of the hit number (an exact hit wins first); -1 is ignored.
- **Forfeit**: the leaving player is eliminated (he cannot win; what he banked stays out of the game). One player left wins.

## 28 Trap Door

- **Rules**: `traps` (default 1) hidden trap numbers 1-20. Everybody throws once per round (slot order). A dart on a trap number eliminates the
  thrower after the round (the bull and a miss are always safe). New traps are drawn after every elimination and every candidate number
  is open again. If *everybody* hit a trap, nobody is eliminated (the round is void) and the traps are redrawn.
- **Clues and escalation** (limit the duration): after a safe round (nobody hit) the game adds another trap (up to `maxTraps`, always among
  the numbers that are still candidates) and rules out about a third of the safe candidate numbers (at least two safe candidates stay).
  The view marks the ruled-out numbers as safe; the traps are among the rest and show their numbers only after the game.
- **Winner**: the last living player. **Round limit**: `maxRounds` rounds; then the living player with the highest total of the scores of his
  safe darts wins, equal totals are a draw (`extra.tied`). `result.scores` = safe totals.
- **Players**: 2 to 8 (with two players the first elimination ends the game).
- **Parameters**: `traps` (1-3, default 1), `maxTraps` (1-8, default 4), `maxRounds` (2-40, default 12).
- **Assist**: ignored (hidden traps cannot be softened for one player without revealing them).
- **Forfeit**: the leaving player is eliminated and skipped; if he was the last thrower the round closes. One survivor wins.

The scorer's **Mark as left** action passes the participant to the rules handler. The remaining group continues when the handler can remove that participant. A previously recorded departure has no further effect.
