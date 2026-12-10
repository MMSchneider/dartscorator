# Group minigames (multi.js)

The group minigames of Dart Royale, implemented in `js/minigames/multi.js` on the framework of `js/minigames/core.js`
(see the header of that file for state, view widgets, input and the result). Tests: `node tests/js/minigames_multi_test.js`.

| Id | Key | Name | Category | Players |
| --- | --- | --- | --- | --- |
| 29 | `kingOfTheHill` | King of the Hill | multi | 2-8 |
| 30 | `bountyHunter` | Bounty Hunter | multi | 3-8 |
| 31 | `weakestLink` | The Weakest Link | multi | 3-8 |
| 32 | `teamBattle` | Team Battle | coop | 4-8 |
| 33 | `bossBattle` | Boss Battle | coop | 2-8 |
| 34 | `minefield` | Minefield | multi | 2-8 |
| 35 | `theVault` | The Vault | multi | 2-8 |

All games take darts only (`input.dart`), no buttons: the 0 key is always the miss dart. All work with the keypad, DartPad, camera and
remote players. One participant throws at a time (`m.active`), the order is the slot order.

## Common behaviour

- **Equal attempts**: games with a race (Team Battle, Minefield, Boss Battle limit) honour `m.fair` (config `fair`, default on). With
  `fair` off the first decision ends the game at once. Games where every participant throws exactly once (King of the Hill, Bounty
  Hunter, Weakest Link rounds) are always fair; The Vault is a pure race (see there).
- **Forfeit**: the handler `forfeit(m, slot)` removes a participant and **returns `true` when the game goes on** and `false` when it is
  over or cannot go on. `core.js` `forfeit()` currently cancels a game whose handler did not finish it, so a host that wants the game to
  continue calls `Minigames.get(m.key).forfeit(m, slot)` and only falls back to `Minigames.forfeit()` (cancel) when it returns `false`.
  Proposed core change: do not cancel when the handler returned `true`.
- **Assist** (`m.assist[slot]`, -1 harder / 0 / +1 easier) is applied per game as documented below.
- **Throw limit**: every game ends by itself; the limits are parameters (never timers) with a deterministic decision. The hard
  limit of core (400 darts) is never reached.

## 29 King of the Hill

*Rules.* The first participant (slot 0) is the king. One random number is the hill for the whole game. The king throws at it first,
then every challenger throws once, in slot order. A challenger replaces the king with a **better hit**: a hit of the number beats a
miss of it, a higher ring (triple > double > single, then the score) beats a lower one. After the last challenger the king wins.

- *Tie*: a tie keeps the king (the earliest thrower with the best result). Darts that miss the number all rank equally (as a miss).
- *Equal attempts*: everybody throws the same number of darts; there is no limit besides that.
- *Parameter*: `darts` (1-3, default 1): darts per player, the best dart counts.
- *Assist*: +1 gives one extra dart, -1 takes one (never below one dart; no effect with `darts` = 1).
- *Forfeit*: the leaver and his result are removed; the king is recomputed from the remaining results. One participant left: he wins.
- *Result*: `winners` = [king]; `scores` = the score of each remaining player's best dart at the number; `extra` = `{king, target}`.

## 30 Bounty Hunter

*Rules.* The leader (the participant with the most banked points of `m.context.banked[slot]`; a tie: the lowest slot; slot 0 when the host
gives no points) is the bounty target and does not throw. Every other participant (a hunter) throws at his **own random number**; a hit
claims a share of the bounty.

- *Bounty*: `min(maxBounty, leader's banked points)`; `maxBounty` when the banked points are unknown (the host caps again).
- *Split*: among the successful hunters in throw order, equally; the remainder goes one point each to the earliest hunters. Hunters
  whose share is 0 get no transfer.
- *Parameters*: `maxBounty` (1-50, default 5), `darts` (1-3, default 1, darts per hunter; a hit ends the turn), `minMultiplier`
  (1-3, default 1: any hit / at least a double / a triple).
- *Equal attempts*: every hunter throws his darts; nobody is skipped.
- *Assist*: +1 one extra dart for that hunter, -1 one dart less (never below one).
- *Forfeit*: a leaving hunter is dropped together with any hit he had. The leaving leader makes the game impossible (`forfeit` returns
  `false`, the default cancels it). No hunter left: nobody claimed the bounty.
- *Result*: `winners` = the successful hunters; nobody hit: a **draw without winners** and `extra.leaderHolds = true`.
  `extra` = `{leader, bounty, transfers: [{from: leader, to, amount}], leaderHolds, hunters}`; `scores`: 1 per hit (hunters), minus the
  transferred points for the leader.

## 31 The Weakest Link

*Rules.* Every remaining player throws a visit of three darts. The lowest total is eliminated. Repeat until one player is left.

- *Elimination order of a round*: the lowest total (with the assist bonus); on a tie the lower last dart, then the lower second dart,
  then the lower first dart; then the **earliest slot** is eliminated.
- *Limit*: `maxRounds` (2-30, default 10; seven rounds are enough for eight players). If more than one player remains after the last
  round, the highest total over all rounds wins; a tie for the top is a draw.
- *Assist*: +10 / -10 points on the total of the visit **for the comparison only** (the shown and returned totals are the real ones).
- *Forfeit*: the leaver is out at once and his visit of the round is discarded; one player left: he wins.
- *Result*: `winners` = [last player]; `scores` = total points of all rounds; `extra.out` = elimination order.

## 32 Team Battle (coop)

*Rules.* The participants are split into **two teams** by the state's random generator: the shuffled order is dealt alternately; with
an odd number the extra player joins the team with fewer banked points (`m.context.banked`; team 1 without that information). Both teams
complete the **same** list of random, different numbers in order; a hit of the team's current number by any member (any ring) counts
and unlocks the next number. The teams throw alternately (team 1 first), the members of a team take turns in slot order.

- *Winning*: the first team that completed all numbers. With equal attempts a round (one dart per team) is completed first. If both
  teams finish in the same round, the team with more ring points on its hits (single 1, double 2, triple 3) wins; equal: a draw.
- *Limit*: `maxThrows` darts per team (10-100, default 40): then the team with more completed numbers wins, then more ring points,
  else a draw.
- *Parameters*: `targets` (3-10, default 5), `maxThrows` (default 40).
- *Assist*: +1: a hit of a board neighbour of the number also counts for that member. -1 is ignored (the team rhythm must not change).
- *Forfeit*: the member is removed from his team; a team without members loses.
- *Result*: `winners` = the winning team's remaining members; `scores` = completed numbers of the team of each slot;
  `extra` = `{winnerTeam: 0|1|-1, teams: [{slots, progress, hits, darts}]}` (the original team members).

## 33 Boss Battle (coop)

*Rules.* All participants fight one boss with `bossHp` health. They throw one dart each in turn; every **dart** gets a new random number.
A hit of the shown number deals damage by the ring: single 1, double 2, triple 3 (capped by the remaining health).

- *Limit*: `maxThrows` darts in total (6-300, default 60). With equal attempts the running round is played to the end.
- *Parameters*: `bossHp` (5-100, default 20), `maxThrows`.
- *Assist*: damage of a hit is ring + assist, at least 0 (+1: a single does 2; -1: a single does nothing).
- *Forfeit*: the leaver stops fighting and gets no reward; the others go on. Nobody left: cancelled.
- *Result*: boss defeated: `winners` = everybody still in the game, `contributions` = damage per slot (the host shares the reward by it),
  `extra.bossDefeated = true`. Otherwise `winners = []`, `losers` = everybody and `draw = true` (core treats no winners as a draw):
  **the host must check `extra.bossDefeated`** and treats it as a loss for everybody, not as an even game. `extra` = `{bossDefeated, hp, maxHp, throws}`.

## 34 Minefield

*Rules.* `mines` board numbers (1-20) are forbidden and shown on the ring. Hitting a forbidden number or missing the board (the 0 key,
a throw off the board) eliminates the player. Every **safe** throw (anything else, the bull always) makes another random number forbidden,
at most 18 at a time. The last survivor wins.

- *Order and equal attempts*: the survivors throw in slot order, one dart each per round. With equal attempts the round is
  played to the end: if everybody who still throws in the round falls, the player with the most points from safe throws wins, equal: a draw.
- *Limit*: `maxRounds` (3-50, default 15): the survivors are then ranked by the points of their safe throws (all have the same number
  of safe throws); a tie for the top is a draw.
- *Parameters*: `mines` (3-10, default 5), `maxRounds`.
- *Assist*: +1 gives a second life (the first mistake only costs the life and adds no mine), -1 is ignored.
- *Forfeit*: the leaver is eliminated; one player left: he wins.
- *Result*: `winners` = [survivor]; `scores` = points of safe throws; `extra` = `{safeThrows, out (elimination order), rounds}`.

## 35 The Vault

*Rules.* The vault has a hidden combination of `digits` different random board numbers. The players throw alternately (one dart,
slot order). A dart at the number of the **current** lock opens it (any ring); then the next lock is current. Whoever opens the last lock
wins (the jackpot is the host's reward).

- *Hints* (`hints`, default on): after a missed dart the screen says hot (the thrown number is at most 2 places away from the lock on
  the board), warm (3-5) or cold. A miss (0) or the bull gives no / a cold hint. The combination itself is never in the view before it is
  opened (`vault` widget: `null` for closed locks); it is shown when the game is over.
- *Limit*: `maxThrows` darts in total (10-300, default 90): the player with the most opened locks wins; a tie, or nothing opened, is a draw.
- *Parameters*: `digits` (2-5, default 3), `maxThrows`, `hints`.
- *Equal attempts*: not applicable, it is a race; the fixed order is the same for everybody.
- *Assist*: +1: a board neighbour of the number also opens the lock for that player. -1 is ignored.
- *Forfeit*: the leaver is dropped, the order goes on; one player left: he wins.
- *Result*: `winners` = [the player who opened the last lock]; `scores` = opened locks per slot; `extra` = `{code, unlocked, openedBy}`
  (`openedBy` only with a winner).
