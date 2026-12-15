# Duel minigames B

Rules handlers in `js/minigames/duelsB.js` for nine Dart Royale / Minigame Arcade duels (two players each, categories "duel"). The
framework, the handler interface and the shared conventions are described in the header of `js/minigames/core.js`; the other duels are in
`docs/minigames/duels-a.md`. Tests: `node tests/js/minigames_duelsB_test.js` (rule tests per game plus the fuzz run).

| ID | Key | Name | Difficulty | Typical duration | Weight |
|---|---|---|---|---|---|
| 12 | `killerTarget` | Killer Target | 2 | 90 s | 8 |
| 13 | `memoryMaster` | Memory Master | 2 | 60 s | 8 |
| 14 | `aroundTheClock` | Around the Clock | 1 | 90 s | 9 |
| 15 | `doubleTrouble` | Double Trouble | 1 | 45 s | 12 |
| 16 | `tripleThreat` | Triple Threat | 2 | 60 s | 10 |
| 17 | `threeOfAKind` | Three of a Kind | 2 | 60 s | 9 |
| 18 | `colourBattle` | Colour Battle | 2 | 90 s | 9 |
| 19 | `theWall` | The Wall | 1 | 90 s | 10 |
| 20 | `takeItOrLeaveIt` | Take It or Leave It | 2 | 60 s | 9 |

## Common behaviour

- **Hits**: "hitting a number" means a dart on that number in any ring. A miss is `n = 0`. The inner bull (D25) is a double, the outer bull
  is a single; there is no triple bull.
- **Race games** (Killer Target, Around the Clock, Double Trouble, Triple Threat, Colour Battle, The Wall) share one implementation: the
  darts strictly alternate, slot 0 (the first player) begins. A *round* is one dart of each player.
  - **Equal attempts** (default, `m.fair`): a player who reaches the goal first does not win at once; the other player still throws his
    dart of the round, so both have thrown the same number of darts. If only one has reached the goal, he wins. If both have, the
    game-specific tie-break below decides (Double Trouble and Triple Threat repeat the round instead). With `m.fair` off, the first
    player to reach the goal wins immediately (the first player then has a small advantage).
  - **Throw limit**: `maxThrows` is the number of darts per player (default per game below, never a timer). When both players have used
    them up, the better *rank* of the game wins; equal ranks are a draw ("Dead heat").
  - **Draw**: a draw has no winner; the host game gives no reward.
- **Assist** (`m.assist[slot]`: -1 harder, 0 normal, +1 easier) is applied where it is natural and listed per game; the single-dart
  games Double Trouble and Triple Threat ignore it.
- **Forfeit / cancel**: a player who leaves forfeits (the opponent wins, framework default). The framework cancels any game still running
  after 400 darts as a draw; with the default parameters none of these games gets near that (at most 2 x 60 darts for the race games).
- **Input compatibility**: all nine games work with number keys (keypad), DartPad, camera and remote play. Take It or Leave It and Memory
  Master need decision buttons (see their sections); no game needs calibrated coordinates (`d.dist`).
- **Randomness**: every random choice comes from the state counter, so undo / redo and saved games replay the same targets.

## 12 Killer Target

- **Rules**: each player owns three random numbers (all six distinct). A dart on a live number of the opponent eliminates it (any
  ring); the player's own numbers and all other numbers do nothing. The first to eliminate all of the opponent's numbers wins.
- **Parameters**: `targets` numbers per player (1-5, default 3); `maxThrows` darts per player (4-60, default 15).
- **Equal attempts**: race rule above. **Tie** (both finish in the same round): the player with the higher *power* (sum of the multipliers
  of his eliminating darts) wins; equal power is a draw.
- **Throw limit**: most numbers eliminated wins, then higher power, else draw.
- **Assist**: +1 means the opponent's list is one number shorter (the helped player needs one elimination fewer); -1 one longer.
- **Screen**: the ring shows the owned numbers (hot = a live number of the opponent, done = eliminated); the numbers left of each player
  are shown as lives.

## 13 Memory Master

- **Rules**: a sequence of distinct numbers (default 3) is shown for `seconds` (default 5), then the player throws one dart at each
  number in the same order; only the number counts (any ring), a miss is wrong. Most correct positions wins.
- **Flow**: a *reveal* step (sequence widget `visible: true`, `seconds`, button **Hide** on the OK key `R`; the UI hides it by itself
  after `seconds` by firing the action `hide`) and then the *throw* step (`input.dart`). While the sequence is hidden the view contains
  `items: [null, ...]`, the real numbers stay in `m.data`. Darts during the reveal are refused. Both players see the same sequence
  directly before their own turn; who starts alternates per round.
- **Parameters**: `length` (2-6, default 3), `seconds` (2-15, default 5), `maxRounds` (1-5, default 3).
- **Equal attempts**: both players throw exactly `length` darts per round.
- **Tie**: a new sequence is drawn and the other player starts the next round. A tie after `maxRounds` rounds is a draw.
- **Assist**: +1 adds two seconds to that player's reveal, -1 removes two (at least two seconds).

## 14 Around the Clock

- **Rules**: a random start number is drawn; the sequence is that number and the following numbers in physical *clockwise* board order
  (`Minigames.boardStep`, e.g. 20, 1, 18). Both players alternate darts and advance when they hit their next number (any ring). The
  first to complete all numbers wins.
- **Parameters**: `length` numbers in a row (2-8, default 3); `maxThrows` (4-60, default 20).
- **Equal attempts**: race rule. **Tie** (both complete in the same round): higher power (multipliers of the hits) wins, else a draw.
- **Throw limit**: the player with fewer numbers left wins, then higher power, else draw.
- **Assist**: +1 means one number fewer to complete, -1 one more (the helped player uses a shorter prefix of the same sequence).

## 15 Double Trouble and 16 Triple Threat

- **Rules**: the players alternate single darts. The first to hit any double (Double Trouble; the inner bull counts) or any triple
  (Triple Threat) wins.
- **Equal attempts**: a round is one dart each. If the first player of a round hits, the second still throws; if only one hit in the
  round, he wins. If **both** hit, the round is repeated (the hits are cleared).
- **Parameters**: `maxThrows` darts per player (2-60; default 12 for Double Trouble, 20 for Triple Threat).
- **Throw limit**: the player with the best single dart (traditional score) wins; equal best darts are a draw. The same comparison
  decides when both hit in the very last round.
- **Assist**: ignored (a single dart has no natural adjustment).

## 17 Three of a Kind

- **Rules**: each player throws a visit of `darts` darts (default 3). The largest group of matching numbers wins. Doubles and triples
  break a tie by the sum of the multipliers of the matched darts. The higher visit total is the last tie-break. With `free` off,
  both players aim at the same shown random number.
- **Parameters**: `darts` per player (2-5, default 3), `free` (default on), `maxRounds` (1-5, default 3).
- **Equal attempts**: both players throw the same number of darts in a round (the starter alternates per round).
- **Tie**: a complete tie (hits, multipliers and total) starts a new round with a new number; after `maxRounds` rounds it is a draw.
- **Assist**: +1 gives that player one more dart in his visit, -1 one fewer (the only deliberate inequality).

## 18 Colour Battle

- **Rules**: one player is red, the other green, drawn at random from the game state (see the tag of the player). A hit is a double or
  triple whose ring colour is the player's colour; the mapping is the board mapping of `core.js` (`Minigames.colourOf`: red doubles and
  triples on 20, 18, 13, 10, 2, 3, 7, 8, 14, 12; green on the other numbers; inner bull red, outer bull green). Singles and the other
  colour do nothing. The first to reach the needed number of hits wins.
- **Parameters**: `hits` needed (1-6, default 2), `maxThrows` (4-60, default 24), `reverseColours` (swap the two double and triple ring colours).
- **Equal attempts**: race rule. **Tie**: more power (multipliers of the hits), else a draw.
- **Throw limit**: more hits (relative to the hits needed) wins, then more power, else draw.
- **Assist**: +1 means one hit fewer needed, -1 one more.
- **Screen**: the ring marks the numbers of the active player's colour as hot; the bull is labelled with the part of the bull that counts.

## 19 The Wall

- **Rules**: each player has five bricks. A number is shown for every round (a pair of darts: both players throw at the same number).
  A hit on it breaks bricks of the *opponent's* wall: a single 1, a double 2, a triple 3. The first to break the opponent's whole wall wins.
- **Parameters**: `bricks` per wall (2-12, default 5), `maxThrows` (4-60, default 24).
- **Equal attempts**: race rule. **Tie** (both walls fall in the same round): more damage dealt (uncapped sum of the multipliers of the
  hits) wins, else a draw.
- **Throw limit**: the player whose wall is sturdier relative to the other (own bricks minus opponent bricks) wins, then more damage, else draw.
- **Assist**: +1 adds one brick to that player's wall, -1 removes one (at least one).

## 20 Take It or Leave It

- **Rules**: a random challenge is dealt to a player (random start player), who may **Pass** it to the opponent or **Accept** it and
  throw one dart. A fulfilled challenge hands the next (harder) challenge to the opponent; a failed challenge loses the game at once.
  Each player may pass `passes` times in the whole game; without passes left he must accept. Passing keeps the same challenge.
- **Keys**: the decision step is buttons only: **Pass** on the 0 key (`M`, disabled when no passes are left) and **Accept** on the OK key
  (`R`); `input.dart` is false. After Accept the dart is expected and there are no buttons, so the 0 key is the miss dart only then.
- **Challenges**: "hit n" (any ring), "score at least 20 / 30 / 45", "hit any double", "hit any triple", "hit double n", "hit triple n"
  (the inner bull is a double). With `escalate` (default) the level rises every two challenges (levels: easy numbers and 20+, then 30+
  and doubles, then the double of a number or any triple, then the triple of a number or 45+); without it the level stays at the second one.
- **Parameters**: `passes` (0-5, default 2), `maxChallenges` (2-40, default 10), `escalate` (default on).
- **Limit**: after `maxChallenges` fulfilled challenges the player with more fulfilled challenges wins; equal counts are a draw.
- **Equal attempts**: not applicable (the first failure loses; the challenges alternate).
- **Assist**: +1 one more pass, -1 one pass fewer.
