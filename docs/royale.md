# Dart Royale

Dart Royale is a card-driven risk game for two or more players. The specification is [darts-royal/dart-royal.md](darts-royal/dart-royal.md); the player guide is in [playing.md](playing.md#dart-royale). This page describes how the game is built and how to extend it.

## Rules in short

- A turn draws cards. The first card of a turn is always a number card (a target). Each completed throwing challenge raises the **level** of the turn; the reward is `(base + (level - 1) × step) × segment multiplier` (single 1, double 2, triple 3). Cards that need several darts (*Double Hit*, *Triple Hit*) pay a fixed ×2 / ×3.
- After a success the player chooses **bank** (add the pot to the banked points, turn over) or **continue** (draw the next card). Banking requires points in the pot and is unavailable while *Forced Play* is active.
- A failed throwing challenge (all darts of the attempt used up) is a **bust** and the pot is lost. In *Survival*, failed challenges and *Prison* also cost a life. Minigame losses count as busts, with life changes determined by the stake.
- Specials: pot changes (*Bonus*, *Multiplier ×2/×3*, *Jackpot*), protections (*Shield* saves the pot from the next miss, *Second Chance* gives one more dart; Second Chance is used before Shield; both expire at turn end), *Insurance* (banks up to 5 pot points and goes on), *Freeze* (banks everything, turn over), penalties (*Prison*, *Tax* up to 3, *Heavy Tax* up to 6, *Thief* up to 5) and interactions (*Steal 5/10*, *Robin Hood*, *Duel*, *Revenge*, *Lock*, *Gift*). A *Lock* protects banked points until it stops one theft. With a single eligible opponent the opponent is chosen automatically.
- The optional *Gamble* card (quantity 0 in every preset) offers a throw to double the pot or lose it.
- *Gift* immediately transfers up to 10 points from the pot into the banked score of the eligible opponent with the lowest score. Ties go to the nearest opponent in turn order.
- Point transfers and *Thief* losses show the actual amounts beside the affected players' names on the scorer and live display. These badges stay until the next card is revealed.
- **Game end**: fixed rounds, first to a target score (the running round is finished) or survival (last player with lives). Tied leaders play sudden death rounds (at most ten, then the win is shared) or share the win directly.
- **Decks**: Family, Classic, Casino, Expert (200 cards; throwing / positive / negative / interactive / freeze = 75/18/2/0/5, 68/17/7/5/3, 55/23/10/10/2, 80/10/7/2/1 percent) or a custom deck. Number cards are spread over 1-20.

## Architecture

| Part | Files |
| --- | --- |
| Rules engine (pure, no DOM, UMD) | [js/royale.js](../js/royale.js) |
| Game class (`RoyaleGame extends GameData`) | [js/royaleGame.js](../js/royaleGame.js) |
| Board renderer shared by the game page, the display and the phone keypad | [js/royaleBoard.js](../js/royaleBoard.js), [css/royale.css](../css/royale.css) |
| Game page view (buttons, on-screen keypad, effects) | [js/royaleView.js](../js/royaleView.js) |
| Live display | [js/displayRoyale.js](../js/displayRoyale.js), `display.html` (`#ry-display`, `body.d-royale`) |
| Sounds and spoken phrases | [js/royaleSound.js](../js/royaleSound.js), `src/services/sound-catalog.ts` (`royale_*` events) |
| Settings page (deck, handicaps) | [js/royaleSettings.js](../js/royaleSettings.js), `index.html` (`#royale-group`), [css/royale-settings.css](../css/royale-settings.css) |
| Server settings and result storage | `src/games/settings.ts` (`cleanRoyale`), `src/database/migrations/011-dart-royale.ts`, `src/games/record-result.ts` |

### The engine

`Royale.newGame(config, players, seed, starter, deck?)` returns a plain JSON state. The state contains the deck, the discard pile and the random generator (`state.rng`, a seeded mulberry32), so the same seed and the same inputs always give the same game. Snapshots for undo and redo, the saved active game and a resumed game are copies of this state and therefore continue with exactly the same cards.

The guaranteed number target at the start of each turn is drawn separately using the configured distribution of number cards. **Continue** draws from the shuffled deck. During the minigame cooldown, Duel and Event cards stay in deck order and **Continue** reveals the next playable card. If the deck and discards contain only cards on cooldown, the game generates a number target. When an older game resumes, its remaining deck and discard pile are shuffled together once. Its current card stays in play.

Actions mutate the state in place and return `{ok, events}` or a refusal:

| Function | Meaning |
| --- | --- |
| `dart(state, {n, m})` | A dart: segment number `n` (0 = miss, 25 = bull), multiplier `m` (`S`, `D`, `T`). |
| `bank`, `next` | Decision: bank the pot / draw the next card. |
| `choose(state, index)` | The opponent of a steal, duel or revenge card. |
| `gamble(state, accept)` | Answer the gamble offer. |
| `retrieved(state)` | The darts are taken out of the board (see below). |
| `actions(state)`, `nextRewards(state)` | What is allowed now (for the buttons and the keypad) and the next rewards. |
| `playerReport`, `achievements` | Statistics and achievements of a player. |

The phases are `THROW`, `DECISION`, `CHOOSE_OPPONENT`, `GAMBLE_OFFER`, `DUEL`, `MINIGAME`, and `GAME_OVER`. The `MINIGAME` phase has its own introduction, play and result stages. The player's pot and reward progression carry into the decision after a win or draw, with any earned rewards applied. Confirming a loss forfeits the pot and advances the normal turn order. In camera-assisted Royale play, `state.retrieve` marks the dart retrieval step after every third dart. `RoyaleGame.syncRetrieve` uses the enabled Vision mode when a game is created or restored and before each dart. Automatic minigame recognition is deferred. Events in `state.events` drive on-screen messages, sounds and animations.

### Configuration

The saved `royale_config` (column of `game_settings`, normalised by `Royale.normalizeConfig` on the client and `cleanRoyale` on the server) has:

`preset`, `cards` (per card type quantity, `null` = the preset), `mode` (`rounds`, `target`, `survival`), `rounds`, `target`, `lives`, `attempts` (darts per target), `tiebreak` (`suddenDeath`, `shared`), `reward` (`{base, step}`), `potLimit` (0 = none), `handicaps` (player id → `{points, attempts}`) and `humor`. The player order continues across rounds.

The `minigames` and `arcade` settings control the expansion and standalone mode. See [Minigames and Arcade](minigames.md) for the controls, reward rules and recovery.

### Keys

The camera, the phone keypad and the Dartkeypad use the same key path as every other game: number keys, `K` (bull), `M` (miss), `N`/`O` (double/triple) and the actions below. The keys are only active while the engine accepts them (the phone keypad greys out the others).

| Key | Dart Royale |
| --- | --- |
| `0` / Miss (`M`, LED 23) | Bank or decline a gamble during a decision. A DartPad sending a literal `0` also banks in this phase. During throwing `M` scores a miss and the literal `0` remains the wire code for 10. |
| `R` (LED 28) | Ready, darts out, continue, or the current confirmation. When there is no such action, this key can redo the next action. |
| `L` | Redo directly on the DartPad. The phone and on-screen keypad have a separate **Redo** button. |
| `Q` (LED 27) | Undo. |
| `1`..`n` | The number of the player while an opponent is chosen. The LEDs of the possible players blink. |

The live state (`/api/live-state`, `window.DartScoratorLiveState`) carries a `royale` object (phase, card, pot, rewards, options, events, `retrieve`, `canBank`, `mustContinue`) which feeds the display and the phone keypad; `controls.ok` describes what `R` does.

## Results and statistics

When a game ends, the finish payload contains `royaleStats` per player. `src/games/record-result.ts` validates the counters and stores them in `royale_player_stats(game_id, player_id, banked, stats JSON)`. The game is recorded in `game_history` with the game type `royale` and is excluded from the darts averages and the career statistics. The stats JSON holds counters such as turns, darts, challenges (won), longest streak, busts, banks, continues, highest pot, points gained, lost, stolen and given, freezes, prisons, duels, cards seen and the achievements (**Gambler**, **Banker**, **Thief**, **Jailbird**, **Ice Cold**, **The Lucky One**).

## Tests

- `node tests/js/royale_test.js`: rules, presets, the retrieve flow, undo determinism and 600 randomised fuzz games.
- `node --test tests/node-core/royale.test.cjs`: settings round trip, migration and result storage.
- `node tests/js/royale_minigames_test.js` covers the minigame transitions, reward handling, persistence and Arcade.
- The balancing simulator is described in [royale-simulator.md](royale-simulator.md).

## Limitations

- Arcade supports its own random minigame tournament. The shared dashboard tournament workflow uses 301, 501 or 701, Cricket, Connect Four and Around the World.
- The Royale statistics are saved per game, but there is no report page, career statistics view or aggregated endpoint for them yet.
- Quantities in a custom deck are per card type; the number cards are always spread evenly over 1-20 and cannot be set per number.
- The Dynamic Commentary system has no Royale events; sounds and the spoken phrases of the game are used instead.
