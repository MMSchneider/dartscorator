# Duel minigames A

Rules handlers in `js/minigames/duelsA.js` for nine Dart Royale / Minigame Arcade duels (two players each). The framework, the handler
interface and the shared conventions are described in the header of `js/minigames/core.js`. Tug of War and Power Pull live in
`js/minigames/tug.js` (see its header comment).

| ID | Key | Name | Difficulty | Typical duration | Weight |
|---|---|---|---|---|---|
| 01 | `ladder` | The Ladder | 1 | 60 s | 10 |
| 03 | `highNoon` | High Noon | 1 | 40 s | 13 |
| 04 | `copycat` | Copycat | 2 | 70 s | 8 |
| 05 | `blackjack` | Blackjack | 2 | 90 s | 9 |
| 07 | `bombSquad` | Bomb Squad | 1 | 60 s | 10 |
| 08 | `lastStand` | Last Stand | 1 | 90 s | 10 |
| 09 | `higherOrLower` | Higher or Lower | 2 | 70 s | 9 |
| 10 | `oddVsEven` | Odd vs. Even | 2 | 100 s | 8 |
| 11 | `auction` | The Auction | 2 | 70 s | 7 |

## Common behaviour

- **Participants**: exactly two slots (0 and 1). Handlers never use a clock: every game is limited by a configurable number of darts
  (`maxThrows`, `maxRounds`, `maxDarts`, `darts`), never by time. When the limit is reached a deterministic fallback decides (listed per game).
- **Hits**: "hitting a number" means a dart on that number in any ring (single, double or triple). The bulls and misses never hit a
  number 1-20. A miss is `n = 0`.
- **Assist** (individual difficulty, `m.assist[slot]`: -1 harder, 0 normal, +1 easier): where it fits, +1 helps the player; -1 only
  has an effect where it is stated. Games that do not mention an assist ignore it.
- **Forfeit / cancel**: a player who leaves forfeits (the opponent wins, framework default). A game that is still running after 400
  darts is cancelled as a draw by the framework; none of these games can come close to that with the default parameters.
- **Equal-attempt (fair) rule**: where the rules give the players equal numbers of darts it is stated per game. `m.fair` is the global
  "equal throwing opportunities" switch of the minigame configuration (default on); The Ladder has its own parameter `fair`.
- **Input compatibility**: all nine games work with the keypad, DartPad, camera and remote play. Dart input is a normal dart
  (number keys, bull, miss, x2 / x3). Decisions use buttons only while no dart is expected: the key `M` (the 0 key) is the stopping
  option (Bank, Pass) and `R` (OK) the positive one (Throw again). Bids use the number keys 1-9. A button on `M` is never enabled
  while a dart is expected, because the 0 key is the miss dart.
- **Determinism**: random numbers come from the state counter, so undo / redo and saved games replay exactly.

## 01 The Ladder

Hit 1, then 2, then 3, ... up to the top number. The first miss loses.

- **Fair mode** (`fair`, default on): both players throw at the same number; the player who starts a number alternates. Both hit:
  the next number. One hit and one miss: the hitter wins (the first thrower's miss does not end the pair, the opponent still
  throws). Both miss: the same number is thrown again.
- **Classic mode** (`fair` off): the players alternate and every dart goes to the next number of one shared ladder; the first miss
  loses at once, the player who hits the top number wins.
- **Top reached in fair mode** (both hit the top number): the player with the larger sum of the multipliers of all hits wins, else a draw.
- **Limit**: after `maxThrows` darts per player more hits win, then the larger multiplier sum, else a draw.
- **Assist +1**: the two neighbours of the number on the board count as hits.
- **Parameters**: `fair` (default on), `top` highest number 3-20 (default 20), `maxThrows` darts per player 6-60 (default 30).

## 03 High Noon

Both players throw one dart at the same random number. Triple beats double, double beats single, single beats a miss (or any
other number). A tie is thrown again at a new number; the player who starts alternates each round.

- **Equal attempts**: both always throw once per round.
- **Limit**: after `maxRounds` rounds, a tie is decided by the higher sum of the traditional dart scores of all darts thrown (any
  segment), else a draw.
- **Assist +1**: a neighbour of the number counts as a single.
- **Parameters**: `maxRounds` 1-10 (default 5).

## 04 Copycat

The setter throws a dart; the copier has to hit the same segment (number and ring; the outer and inner bull differ). The roles
reverse after every copy attempt. A missed setter dart is thrown again; after three misses the game draws the target itself
(random number and ring, announced on the screen).

- **Fair mode** (`m.fair`, default): both players copy once per pair. If exactly one of them failed, the other wins after the pair;
  if both succeeded or both failed the next pair is played.
- **Fast mode**: the first failed copy loses at once.
- **Limit**: after `maxRounds` pairs (2 x `maxRounds` copy attempts) more successful copies win, then the higher total score of the
  copying darts, else a draw.
- **Beginner mode** (`beginner`): only the number has to match (a single copies a triple); the target is shown with "any" ring.
- **Assist +1**: that player only needs the number when copying.
- **Parameters**: `beginner` (default off), `maxRounds` copy attempts per player 1-10 (default 4).

## 05 Blackjack

The darts alternate; every dart adds its traditional score to the total of its thrower. After every dart except the last one the
thrower decides: **Bank** (0 key) or **Throw again** (OK key). The decision is a buttons-only step, the next dart follows when it is
the player's turn again. A player who banked or used all darts is done; the other one carries on alone.

- **Bust**: a total above the goal (21) loses at once (the opponent's total is always at or below the goal).
- **End**: when both are done the higher total wins; equal totals are decided by fewer darts, then a draw.
- **Limit**: `maxDarts` darts per player (default 3), the last dart needs no decision.
- **Assist +1**: one busting dart is ignored once (second chance, the dart still counts as thrown). -1 is ignored.
- **Parameters**: `goal` 15-50 (default 21), `maxDarts` 2-5 (default 3).

## 07 Bomb Squad

The holder of the bomb (drawn randomly at the start) throws at a random number. A hit passes the bomb to the opponent; a miss lowers
the countdown by one and the holder throws again. A new random number is drawn for every dart. When the countdown reaches zero the
holder loses.

- **Equal attempts**: not applicable (a hot potato game: the holder throws until he passes the bomb).
- **Limit**: after `maxThrows` darts in total (both players together) the bomb explodes at the current holder.
- **Assist +1**: a neighbour of the number on the board passes the bomb as well.
- **Parameters**: `fuse` countdown 2-12 (default 6), `maxThrows` 10-100 (default 30).

## 08 Last Stand

Both start with the same number of lives. Both throw at the same random number per pair; the player who starts the pair alternates.
Hitting the number costs nothing, any other dart costs one life. With `triplesHeal` a triple of the number restores one life (never
above the start lives of that player). Whoever has no life left loses.

- **Fair mode** (`m.fair`, default): the pair is played to the end. If both lose the last life in the same pair, more hits win,
  else a draw. **Fast mode**: the loss counts at once.
- **Limit**: after `maxThrows` darts per player (checked after a complete pair) more lives win, then more hits, else a draw.
- **Assist**: +1 gives that player one life more, -1 one life less (never below 1). Neighbours do not count as hits.
- **Parameters**: `lives` 1-9 (default 3), `triplesHeal` (default on), `maxThrows` 6-60 (default 24).

## 09 Higher or Lower

The game shows a traditional dart score and the active player has to score higher or lower with one dart. "Higher" needs a strictly
higher score, "lower" a strictly lower score that still scores (a miss does not count as lower, otherwise it would always be a free
pass). A fulfilled challenge makes the thrown score the new score and passes the turn on; the first player who fails loses.

- **No impossible challenges**: the start score is drawn among the dart scores that can be beaten in both directions, and every
  direction is only asked while at least 6 different segments fulfil it with one dart (60 can only be followed by "lower", 1 only
  by "higher"; one dart, so every scoring segment from 1 to 60 is in reach). Equal scores are not accepted, unless the assist applies.
- **Limit**: the players alternate and the first failure ends the game, so both have met the same number of challenges when
  `maxThrows` darts per player are used up: that is a draw.
- **Assist +1**: an equal score is accepted as well.
- **Parameters**: `maxThrows` 4-60 (default 20).

## 10 Odd vs. Even

One player gets the odd numbers, the other the even numbers of 1-20 (drawn randomly). Every own number that is hit is taken off the
board. Whoever has taken all 10 own numbers first wins. The first **invalid hit** loses: a number of the opponent, or an own
number that is already taken. A **miss and the bulls are not hits**: nothing happens, the dart only counts towards the limit.

- **Fair mode** (`m.fair`, default): the pair is played to the end (the player who starts the pair alternates), so both have thrown
  equally often. If both take their last number in the same pair the game is a draw. **Fast mode**: the first player who has
  all numbers wins at once.
- **Limit**: after `maxThrows` darts per player (checked after a complete pair) more taken numbers win, else a draw.
- **Assist +1**: one invalid hit is forgiven once per game (it counts as a miss).
- **Parameters**: `maxThrows` 10-60 (default 30).

## 11 The Auction

A random number is shown. The players bid how many hits on that number they can make with `darts` darts. A random player opens and
must bid; then the players alternate, each one raising (a higher bid) or passing. The highest possible bid ends the bidding at
once. The highest bidder then throws: with enough hits he wins; as soon as the bid cannot be reached any more he loses (the
opponent wins). A hit is a dart on the number in any ring. Bids are the number keys 1-9 (choices), Pass is the 0 key (not offered
to the opener).

- **Ties / limit**: there is no tie. The bidder's `darts` are the dart limit; the bid is either kept or missed.
- **Assist +1**: the bidder needs one hit fewer than he bid (at least one), a bigger bid tolerance.
- **Parameters**: `darts` darts for the bidder 2-9 (default 3).
