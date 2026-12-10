# DartScorator – Dart Royale Minigame Expansion

Extend the existing Dart Royale game with a modular minigame framework, Duel Cards, Multiplayer Event Cards and 36 individual minigames.

The objective is to make Dart Royale feel like a combination of darts, casino-style risk-taking and Mario Party, with surprising events, entertaining animations and social competition. All rewards are virtual game points.

Analyse the existing repository and Dart Royale implementation before making changes. Reuse existing architecture, UI components, game state management, persistence, audio, TTS, automatic dart recognition and ESP32 DartPad integration.

## 1. Minigame framework

Introduce two generic card types:

- DUEL: Launches a weighted random minigame against one opponent.
- EVENT: Launches a weighted random multiplayer minigame.

When a card is drawn:

1. Suspend the main Dart Royale game, preserving its complete state.
2. Select an enabled and eligible minigame using configurable probability weights.
3. Allow the current player to select an opponent if applicable.
4. Display the minigame card, instructions, participants and rewards.
5. Play the minigame using manual input, DartPad or automatic dart recognition.
6. Determine the winner and apply rewards exactly once.
7. Display an animated result.
8. When the result is confirmed, the player who drew the card returns to the Bank or Continue decision after a win or draw. If they lost, their unbanked pot is forfeited and the next eligible player in turn order starts.

Minigame throws must not accidentally affect the main game's throwing streak or reward progression.

Implement a reusable minigame registry and independent rules handlers. Do not hardcode all minigames into the Dart Royale engine.

Each minigame definition must support:

- Unique ID, name and translated description.
- Category: Duel, Multiplayer or Cooperative.
- Enabled/disabled status.
- Probability weight.
- Minimum and maximum player count.
- Difficulty and estimated duration.
- Maximum throws and rounds.
- Configurable game-specific parameters.
- Configurable rewards.
- Manual input, DartPad and camera compatibility.
- Remote gameplay compatibility.
- Card artwork, animations and audio references.

## 2. Duel minigames

Implement the following 26 player-versus-player minigames. The drawing player selects an eligible opponent unless automatic opponent selection is configured.

| ID | Name | Rules |
|---|---|---|
| 01 | The Ladder | Players alternate hitting sequential numbers starting at 1. First miss loses. Optional fair mode: both players complete the same number before advancing. |
| 02 | Sniper | One dart at the bull per player. Inner bull beats outer bull, which beats a miss. Use actual distance from the centre when calibrated camera coordinates are available. |
| 03 | High Noon | Both players throw at the same random target. Triple beats double, single and miss. Repeat on ties. |
| 04 | Copycat | One player sets a target by throwing a dart. The opponent must reproduce the exact segment. Roles reverse after success. Beginner mode matches only the number. |
| 05 | Blackjack | Players alternate throwing towards exactly 21 using traditional dart scores. Maximum three darts each. Players may bank their result. Exceeding 21 causes a bust. |
| 06 | Tug of War | Precision variant. Alternate throwing at the same randomly selected target per paired round. Single moves the rope 1 position, double 2, triple 3. Miss moves it 1 towards the opponent. Winning distance defaults to 5 positions. |
| 07 | Bomb Squad | Hit a random target to pass a virtual bomb to the opponent. A miss reduces its countdown and keeps the bomb with the current player. Whoever holds it when the countdown reaches zero loses. |
| 08 | Last Stand | Both players start with three lives. Alternate throwing at random targets. A miss costs one life. Optional triple restores one life. |
| 09 | Higher or Lower | The system generates a feasible starting score and randomly requests a higher or lower traditional dart score. First player unable to fulfil the challenge loses. Avoid impossible challenges. |
| 10 | Odd vs. Even | Players are assigned odd or even numbers. Successfully hit numbers are removed from their available targets. First invalid hit loses. |
| 11 | The Auction | Players bid on how many hits they can achieve on a random target with three darts. Highest bidder must fulfil the bid or lose. |
| 12 | Killer Target | Each player receives three random numbers. Hit the opponent's numbers to eliminate them. First player to eliminate all opponent targets wins. |
| 13 | Memory Master | Display a sequence of three numbers for five seconds. Players must reproduce the sequence with three darts. Most correct positions wins. |
| 14 | Around the Clock | Both players must complete three consecutive numbers in physical clockwise dartboard order, beginning at the same randomly selected number. |
| 15 | Double Trouble | Players alternate throwing one dart. First player hitting any double wins, subject to equal-attempt rules. |
| 16 | Triple Threat | Same as Double Trouble, but only triples count. |
| 17 | Three of a Kind | Each player has three darts to hit the same number three times. Most matching hits wins. Segment multipliers break ties. |
| 18 | Colour Battle | Assign red or green double/triple segments to each player. First player achieving two valid hits wins. Respect the configured dartboard colour mapping. |
| 19 | The Wall | Each player has five bricks. Hitting a displayed target destroys opponent bricks: single 1, double 2, triple 3. First to destroy the opponent's wall wins. |
| 20 | Take It or Leave It | Players receive randomly generated challenges and can accept or pass them to the opponent. Each player can pass twice before being forced to throw. Failed challenge loses. |
| 21 | Blind Target | Both players throw before the system reveals a randomly selected target. Closest hit in circular dartboard number order wins. |
| 22 | Beat My Score | Players alternate throwing one dart and must exceed the preceding traditional dart score. First failure loses. A score of 60 wins immediately. |
| 23 | Treasure Hunt | Hide three treasure numbers on the board. Players alternate searching. First player discovering a treasure wins. Reveal previously searched numbers. |
| 24 | Checkout Duel | Both players receive the same achievable checkout between 21 and 60. First valid double-out wins. Apply traditional checkout and bust rules. |
| 25 | Bullseye Poker | Three darts per player. Ranking: three matching numbers, three consecutive numbers, pair, then highest traditional total. Define deterministic tie-breaking rules. |
| 36 | Power Pull | Score-based Tug of War. Every scoring segment moves the rope by its traditional dart score. Winning distance defaults to 150 points in either direction. A miss scores zero movement. |

### Tug of War and Power Pull shared implementation

Both variants must reuse a common animated rope/bar component with:

- Horizontal progress bar with a central starting position.
- Player avatars and coloured winning zones.
- Animated rope movement.
- Current throwing player.
- Last hit and resulting movement.
- Distance remaining to victory.
- Win animation and sound effects.

Tug of War requires a displayed random target. Power Pull accepts any valid dartboard segment and uses its traditional score, including 25 and 50 for bulls.

Both variants must support configurable winning thresholds and throw limits.

Default Power Pull mode alternates one dart per player. Also support an optional three-dart visit mode where the accumulated visit score moves the rope.

Evaluate victory after both players have received equal throwing opportunities in the default fair mode. Offer immediate victory as an optional faster mode.

## 3. Multiplayer and cooperative minigames

| ID | Name | Rules |
|---|---|---|
| 26 | Battle Royale | All players throw at the same target. Players missing are eliminated. Repeat with new targets until one survives. If everyone misses, replay the round. |
| 27 | Gold Rush | Five random visible board numbers contain treasure of different values. Players receive three darts each, alternating individual throws. Collected treasures disappear and rewards are immediately banked. |
| 28 | Trap Door | One hidden number eliminates anyone hitting it. Players alternate throwing. Generate a new trap after each elimination. Reveal clues or introduce additional traps to limit duration. |
| 29 | King of the Hill | Current player defends a target against opponents. A better hit replaces the king. After all challengers have thrown, the remaining king wins. |
| 30 | Bounty Hunter | The leading player becomes the bounty target. Opponents receive one dart each at a random target to claim a virtual bounty. Cap total bounty deductions. |
| 31 | The Weakest Link | Everyone throws three darts. Lowest traditional score is eliminated. Repeat until a winner remains. |
| 32 | Team Battle | Divide players into balanced teams. Each team cooperatively completes five random targets. First team to complete them wins. |
| 33 | Boss Battle | Everyone cooperates against a virtual boss with 20 health points. Successful targets cause damage: single 1, double 2, triple 3. Set a maximum throw count. Reward contributors if the boss is defeated. |
| 34 | Minefield | Five visible board numbers are forbidden. After each successful throw another number becomes forbidden. Hitting a forbidden number or missing eliminates the player. |
| 35 | The Vault | A virtual safe has a combination of three random board numbers. Players alternate throwing to unlock each number. Whoever unlocks the final number wins the jackpot. |

Preserve these IDs so that the implementation corresponds to the attached card design template.

## 4. Rewards and stakes

Support configurable reward types independent of minigame mechanics:

- Standard Duel: winner receives 5 points.
- High Stakes: winner receives 10 points.
- Jackpot: winner receives 15 points.
- Steal Duel: transfer up to 5 banked points from loser to winner.
- Double or Nothing: current player's pot doubles on victory or is lost on defeat.
- Shield Duel: winner receives a protection card.
- Survival Duel: winner receives an extra life, loser loses a life.
- Cooperative Reward: distribute points among eligible contributors.

Define whether rewards affect banked points or the current pot. Default minigame bonuses should be banked immediately.

Display the exact reward and potential penalty before the minigame starts.

Never allow negative scores. Respect protection cards. Define draw behaviour and ensure rewards cannot be applied twice.

## 5. Card distribution and balancing

Update the default 200-card Dart Royale deck:

| Category | Quantity | Probability |
|---|---:|---:|
| Throwing targets | 120 | 60% |
| Positive cards | 34 | 17% |
| Negative cards | 14 | 7% |
| Freeze cards | 6 | 3% |
| Existing interactive cards | 10 | 5% |
| Duel cards | 12 | 6% |
| Multiplayer Event cards | 4 | 2% |
| Total | 200 | 100% |

Preserve existing card types when adjusting their individual quantities. Ensure all counts and displayed probabilities are calculated from the actual configured deck.

Provide selectable minigame frequency presets:

- Off: 0%.
- Occasional: 4%.
- Balanced: 8%.
- Party: 12%.
- Minigame Madness: 20%.

Automatically rebalance remaining card quantities while maintaining the configured deck size.

Use weighted random selection within the minigame categories. Adding new minigames must not increase the overall frequency of Duel or Event cards.

Include:

- Configurable cooldown between minigames.
- Maximum minigames per round if enabled.
- Protection against repeatedly selecting the same minigame.
- Opponent selection: manual, random, leader, nearest score or least recently challenged.
- Individual difficulty adjustments.
- Automatic filtering of incompatible minigames.

Implement reasonable initial weights favouring short, easy-to-understand minigames. Extend the existing game simulator to validate frequencies, fairness, rewards, duration and skill influence.

## 6. User interface and card artwork

Use attached Screenshot 05 – Minigame Card Design Template as the visual reference for all 36 minigames.

Create individual reusable SVG or equivalent scalable card assets. Do not simply crop the reference image.

Follow the existing Dart Royale casino-inspired design language:

- Dark green backgrounds.
- Gold accents.
- Distinct card colours and illustrations.
- Consistent typography and borders.
- Clearly visible card names and numbers.
- Duel, multiplayer and cooperative categories.
- Responsive desktop, tablet and TV layouts.

Every minigame must have a dedicated gameplay view or reusable visual component appropriate to its mechanics.

Examples:

- Tug of War / Power Pull: animated rope.
- Bomb Squad: animated countdown and bomb passing.
- Last Stand: player hearts.
- The Wall: destructible bricks.
- Blackjack: score display and bust animation.
- Battle Royale: player elimination effects.
- Boss Battle: animated boss and health bar.
- Gold Rush: treasure collection animations.
- The Vault: combination lock.
- Minefield: highlighted forbidden board segments.
- Memory Master: timed number sequence reveal.

Display a short rules introduction before each minigame, with a Ready button and optional automatic continuation.

## 7. DartPad and automatic recognition

Integrate all minigames with the existing ESP32 DartPad and automatic recognition system.

The keypad must show:

- Minigame name.
- Active player.
- Required target or challenge.
- Progress, remaining throws or lives.
- Relevant action buttons.
- Opponent selection.
- Ready, Confirm, Pass, Bid or Bank controls where required.
- Undo/Redo.

Disable irrelevant controls according to the current minigame state.

Use actual segment data for scoring. Use calibrated coordinates only where supported, with segment-based alternatives for precision-dependent games.

Prevent duplicate input and accidental recognition during card animations, player transitions, dart retrieval and decision states.

## 8. Audio and TTS

Integrate existing multilingual audio and TTS.

Provide minigame-specific announcements, instructions, targets, player changes, countdowns, successful hits, misses, victories and rewards.

Include optional humorous commentary and appropriate sound effects.

Use non-blocking TTS generation, audio caching, playback queues and priority handling.

## 9. Administration and standalone arcade

Add a minigame administration interface allowing:

- Enable/disable individual minigames.
- Edit probability weights.
- Adjust game-specific parameters.
- Configure rewards and difficulty.
- Preview cards.
- Test individual minigames.
- View simulation results.
- Restore defaults.

Additionally introduce a standalone Minigame Arcade accessible from the DartScorator dashboard.

Players should be able to select a minigame directly without playing Dart Royale, or participate in a configurable random minigame tournament.

Standalone and Dart Royale minigames must use the same rules handlers and gameplay components.

## 10. Persistence, fairness and testing

Persist complete minigame state, random outcomes, participants, throws, rewards and statistics.

Support deterministic Undo/Redo, including random draws, opponent selection, minigame progress and reward transactions.

Prevent changing random results through Undo/Redo.

Define tie-breaking, equal-attempt rules, maximum duration, disconnected players, cancellation and recovery behaviour for every minigame.

Use configurable throw limits rather than forcing players to throw quickly. Physical dart safety and player readiness must take priority over timers.

Record wins, losses, draws, accuracy, participation, rewards and minigame-specific achievements.

Extend the simulator to run at least 100,000 reproducible games and compare player abilities and risk strategies. Use the actual production rules engine.

Add automated tests for all 36 minigames, game transitions, scoring, rewards, fairness, persistence and device integration.

Implement in logical phases:

1. Minigame framework and shared components.
2. Initial minigames and both Tug of War variants.
3. Remaining Duel minigames.
4. Multiplayer and cooperative minigames.
5. Card artwork, animations and audio.
6. DartPad, automatic recognition and remote integration.
7. Administration, arcade, simulator and testing.

Do not stop after creating a prototype. Implement all 36 minigames, preserve existing game functionality and document configuration, game rules, architecture and any remaining limitations.
