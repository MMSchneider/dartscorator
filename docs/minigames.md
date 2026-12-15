# Dart Royale minigames and Minigame Arcade

## Play

In **Dart Royale**, a Duel card starts a weighted two-player minigame. The player on turn chooses an opponent when manual selection is enabled. An Event card starts a group or cooperative minigame with the eligible players. Read the rules and stake, press **Ready**, then enter each dart as a segment. Press **Continue** on the result. After a win or draw, the player who drew the card returns to the Bank or Continue decision. After a loss, they lose the unbanked pot and the next eligible player in turn order starts.

Choose **Minigame Arcade** under **Game type** for a single minigame or a random tournament. Select at least two players. In a tournament, pick a round count and optionally restrict the pool. Duels cycle through pairs with alternating starters. Group games rotate their opening player. The most banked points wins a tournament, with shared first place at equal points.

The [game specification](darts-royal/dart-royal-minigames.md) lists all 36 cards. The [first duel group](minigames/duels-a.md), [second duel group](minigames/duels-b.md), [remaining duels and early group games](minigames/duels-c.md), and [later group games](minigames/multi.md) explain handler rules, limits and tie-breaks.

## Configure

Open **Minigame settings** from either game type on the dashboard. The dialog edits a draft until **Use these settings** is pressed.

- Set the Duel and Event draw frequency, cooldown in turns, cap per round, repeat protection, opponent selection, reward amounts, equal attempts, and optional auto-ready delay. Adjust the difficulty of selected players where the individual game supports it.
- Select a minigame to enable it, edit its weight, pick a reward and adjust rule parameters. A weight of zero removes it from weighted draws. An enabled game can still be selected directly in Arcade. Test play uses the same gameplay UI and rules, with separate in-memory players.
- **Restore defaults** resets the draft. Changing the frequency in a custom deck redistributes the configured total within the allowed card quantities. **Cards and limits** shows the actual quantities and percentages, including manual edits.
- The default Classic deck has 120 throwing cards, 34 positive, 14 negative, 6 Freeze, 10 existing interactive, 12 Duel and 4 Event. Available shares for new decks are 0%, 4%, 8%, 12%, and 20%. Duel and Event quantities are apportioned 3 to 1.

Standard, High Stakes and Jackpot award banked points. Steal draws from the loser's bank, respecting a Lock and the available balance. Double or Nothing doubles the interrupted player's pot on a win and applies the usual bust penalty in Survival on a loss. A Shield Duel shield carries forward until used on a missed challenge. Survival stakes settle life changes as part of the minigame result. Cooperative shares are based on contributions. Gold Rush banks treasure as each dart collects it, and those points survive a draw or cancellation. Bounty Hunter shares a capped deduction from the leader among successful hunters.

## Input and recovery

- Minigames open in a fullscreen scoring dialog with the keypad available inside it. The TV displays the minigame across its play area. The scorer, browser keypad and DartPad share segment numbers, multiplier, bull and miss.
- **OK** advances the current step, numbered keys pick an opponent or a bid, and **0** acts as Bank or Pass when the screen asks for a decision. A dedicated Bank key on older DartPads still works for the Royale pot. **Undo** and **Redo** replay the same saved state. DartPad wire key `L` redoes directly, while OK can redo when the current step has no confirmation.
- The [phone keypad](/keypad.html) and [TV display](/display.html) follow the same live scorer. A disconnected keypad can reconnect and continue. If a participant leaves, the scorer can mark that player as left. A duel awards the other player the win. Group handlers remove the player or end the game according to their rules. The scorer can cancel an active minigame if play cannot continue.
- Resume restores the minigame, participants, random state, actions and settled rewards. Checkpoints keep up to 30 surrounding snapshots for Undo and Redo and trim the timeline when necessary to fit the server's checkpoint limit. Minigame darts leave the Royale streak and reward level intact.
- Automatic recognition and calibrated camera input for the expansion are deferred. Sniper uses inner bull, outer bull and miss with manual inputs. Networked player matchmaking is outside the app's shared-scorer model.

## Architecture and verification

`js/minigames/core.js` defines the seeded rules registry. Individual handler files register the 36 games. `js/royale.js` hosts their lifecycle, card selection, Arcade pairings and reward transactions. `js/minigameView.js` renders the same descriptors in practice, live scoring and display contexts. The inputs and final state of completed minigames are archived with the game in `royale_minigame_records`. The usual per-player record stores participation, wins, losses, draws, scoring darts, rewards and achievements.

```sh
node tools/royale-simulator.js --games 100000 --seed 36 --json royale-minigames.json --out royale-minigames.html
```

In **Minigame settings**, open the JSON under **Simulation results** to view frequencies, draws, throw counts and rewards. The [simulator guide](royale-simulator.md) covers the reports and bot model.

Rules, art, gameplay descriptors, Royale integration and persistence have browser-independent tests under `tests/js/` and `tests/node-core/`. After building the app, run `python tests/regression/minigames.py` with Playwright and Chromium installed. It exercises the dashboard, TV display and phone keypad against an isolated native Node server and SQLite file.
