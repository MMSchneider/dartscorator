# DartScorator – New Game Mode: Dart Royale

Implement a new game called **Dart Royale** within the existing DartScorator application. It combines darts, virtual playing cards, risk-taking, strategy and luck. The game uses virtual points only, without real-money gambling.

First analyse the existing architecture, game implementations, database, UI components, audio system, automatic dart recognition and ESP32 DartPad communication. Reuse existing functionality wherever possible without breaking other game modes.

## 1. Core game mechanics

- Support 2–6 players, configurable if the existing architecture allows more.
- Each player has permanently banked points and a temporary pot.
- The first card of each turn is always a random number card.
- The player must hit the displayed number with one dart by default.
- The actual dartboard number does not determine the reward.
- The reward increases with every successfully completed throwing challenge:
  - First challenge: Single 1, Double 2, Triple 3.
  - Second challenge: Single 2, Double 4, Triple 6.
  - Third challenge: Single 3, Double 6, Triple 9.
  - Continue this progression.
- After each successful challenge or non-terminal special card, the player decides:
  - **BANK:** Secure the remaining pot and move to the next player. An empty pot leaves **CONTINUE** as the only option.
  - **CONTINUE:** Draw another random card.
- Missing a required target causes a BUST, losing the entire unbanked pot and ending the turn, unless protected.
- Special cards do not increase the throwing reward level.
- There is no three-dart turn limit. Prompt the player to retrieve their darts after every three physical throws.

## 2. Card deck

Implement a shuffled 200-card virtual deck with the following default distribution. All quantities must be configurable.

| Card | Quantity | Action |
|---|---:|---|
| Numbers 1–20 | 120 | Six cards per number |
| Bull | 2 | Outer bull ×1, inner bull ×2 |
| Double Hit | 5 | Hit a random number with two separate darts; reward ×2 |
| Triple Hit | 1 | Hit a random number with three separate darts; reward ×3 |
| Double Challenge | 3 | Hit any double |
| Triple Challenge | 1 | Hit any triple |
| Wildcard | 4 | Hit any scoring segment |
| Bonus +1 to +10 | 10 | One card per bonus value |
| Multiplier ×2 | 7 | Double current pot |
| Multiplier ×3 | 2 | Triple current pot |
| Shield | 5 | Protect against the next failed challenge |
| Second Chance | 5 | Allow one replacement dart after a miss |
| Jackpot | 1 | Add 15 points to pot |
| Insurance | 4 | Bank up to 5 pot points and continue |
| Freeze | 6 | Bank entire pot and end turn |
| Prison | 4 | Lose entire pot and end turn |
| Tax | 3 | Lose up to 3 pot points |
| Heavy Tax | 2 | Lose up to 6 pot points |
| Thief | 2 | Lose up to 5 pot points |
| Forced Play | 2 | Complete another throwing challenge before banking |
| High Risk | 1 | Hit a specific double or triple before banking |
| Steal 5 | 3 | Transfer up to 5 opponent banked points into own pot |
| Steal 10 | 1 | Transfer up to 10 opponent banked points into own pot |
| Duel | 2 | Challenge an opponent; steal 5 points if challenger hits and opponent misses |
| Robin Hood | 1 | Steal up to 5 points from leading opponent |
| Lock | 1 | Protect banked points against the next stealing attack |
| Gift | 1 | Immediately transfer up to 10 pot points to the eligible opponent with the lowest banked score. Ties go to the nearest opponent in turn order. |
| Revenge | 1 | Challenge an opponent who previously stole points |
| **Total** | **200** | |

Additionally support an optional Gamble card: accept a throwing challenge to double the pot or lose it entirely.

Use a shared shuffled deck and discard pile. Reshuffle the discard pile when necessary. Prevent negative scores and define consistent integer rounding, protection stacking, card interactions and fallback behaviour when no eligible opponent exists.

For multiple-hit challenges, apply the specified challenge multiplier without additional segment multipliers.

## 3. Game settings

Provide the following presets:

| Setting | Family | Classic | Casino | Expert |
|---|---:|---:|---:|---:|
| Attempts per normal target | 3 | 1 | 1 | 1 |
| Throwing cards | 75% | 68% | 55% | 80% |
| Positive cards | 18% | 17% | 23% | 10% |
| Negative cards | 2% | 7% | 10% | 7% |
| Interactive cards | 0% | 5% | 10% | 2% |
| Freeze cards | 5% | 3% | 2% | 1% |

Disable advanced throwing challenges and stealing in Family mode.

Support:

- Fixed rounds: 5, 10, 15 or 20.
- Target score: 50, 100, 150 or 200 points.
- Survival mode with configurable lives.
- Custom deck editor with card quantities and probabilities.
- Individual player handicaps and attempts.
- Configurable reward progression and pot limit.
- Enable/disable individual special cards.
- Configurable starting-player rotation.
- Default: Classic mode, 10 rounds.

Ensure equal numbers of turns in fixed-round and target-score games. Support ties and define tiebreaker rules.

## 4. UI and visual design

Use the attached numbered screenshots as design references, not as rigid pixel-perfect requirements.

**Screenshot 01 – Card Design**

Create professional, responsive playing cards with distinct colours, icons, values and short descriptions. Include card-flip animations and a consistent card-back design.

**Screenshot 02 – Game Interface**

Create an attractive casino-inspired interface using dark green, gold and high-contrast elements.

Display:

- All players and banked scores.
- Active player.
- Large current pot.
- Large current playing card.
- Required target and remaining attempts.
- Next single, double and triple rewards.
- Active protection cards.
- Current round and challenge streak.
- Large BANK and CONTINUE buttons.
- Recent game events.
- Opponent selection when required.
- Remaining deck size.

Include animations for banking, busting, multipliers, stealing, prison, freeze and jackpot. Keep the interface readable on televisions, tablets and desktop computers.

**Screenshot 03 – Game Flow**

Implement a deterministic game state machine covering card drawing, throwing, special card execution, opponent interaction, decision-making, banking, busting and player transitions.

Prevent duplicate input, invalid transitions and race conditions.

**Screenshot 04 – DartPad Interface**

Integrate the existing ESP32 DartPad:

- Display target, pot, banked score and reward.
- Support normal numeric input with single/double/triple modifiers.
- Provide dedicated BANK and CONTINUE buttons during decision states.
- Disable irrelevant buttons depending on game state.
- Support opponent selection.
- Support Undo/Redo and dart retrieval notifications.
- Synchronize keypad and application state.

## 5. Automatic dart recognition

Integrate the existing camera-based dart recognition system. Support both automatic recognition and manual input.

Automatically validate detected segments against the current challenge. Prevent duplicate dart detection and pause recognition during card animations, decision states and dart retrieval.

Provide manual correction and Undo/Redo.

## 6. Audio and TTS

Reuse DartScorator's existing audio and configurable multilingual TTS architecture.

Include announcements for:

- Targets and player names.
- Successful challenges and rewards.
- Bank or continue decisions.
- Multipliers, bonus cards and jackpot.
- Freeze, prison, bust and shields.
- Stealing, duels and other interactions.
- Banking, round completion and game winner.

Use asynchronous generation, caching and queued playback. TTS must never block gameplay. Support English and German, configurable voices, optional humorous commentary and individual sound settings.

## 7. Persistence and statistics

Integrate the game into the existing persistence and statistics architecture.

Record:

- Target accuracy and successful challenges.
- Highest pot and highest banked amount.
- Longest successful streak.
- Points lost, stolen and gained through cards.
- Special card usage.
- Bust frequency.
- Risk index: percentage of decisions to continue.
- Banking efficiency.
- Wins and losses.

Include achievements such as The Gambler, The Banker, The Thief, Jailbird, Ice Cold and The Lucky One.

Support game recovery, complete event history and deterministic Undo/Redo, including random card draws, deck state and effects on opponents. Undoing and replaying a card must never generate a different random result.

## 8. Game balancing simulator

Create a developer/admin simulation tool using the same game engine as the real game.

Support at least 100,000 simulated games with reproducible random seeds and configurable player profiles:

- Beginner: 35% target accuracy.
- Casual: 60%.
- Advanced: 80%.
- Expert: 90%.

Include separate double/triple accuracy and risk strategies: conservative, balanced, expected-value-based, aggressive and reckless.

Provide charts and statistics for:

- Average points per turn and game.
- Average game duration.
- Bust and banking frequency.
- Winning probability by skill and strategy.
- Special card effectiveness.
- Pot distribution.
- Skill versus luck.
- Starting-player advantage.

Allow editing card distributions and rerunning simulations. Use the results to recommend improvements to the default deck, but do not silently change the configuration.

## 9. Implementation requirements

- Use the existing DartScorator architecture and technology stack.
- Keep the game engine independent of the UI.
- Use the same rules engine for real games and simulations.
- Integrate with existing player selection, dashboard, game settings and statistics.
- Provide responsive UI, internationalisation and in-app help.
- Support existing local and remote game capabilities where applicable.
- Add database migrations where necessary.
- Add comprehensive automated tests for game rules, card interactions, scoring, state transitions and Undo/Redo.
- Preserve backward compatibility with existing games and devices.
- Document the game rules, architecture, card configuration, communication protocol and simulator.

Begin by analysing the repository and creating an implementation plan. Then implement the complete functionality in logical phases. Do not stop after creating a prototype or mock-up. Test each phase and document any remaining limitations.

The finished game should feel like a polished, entertaining casino-style darts game, while remaining easy to understand and play.
