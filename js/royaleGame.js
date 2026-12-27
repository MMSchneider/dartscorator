/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// Dart Royale (game.html): the game on top of GameData. The rules are in js/royale.js (a pure state machine, also used by the
// simulator), the playing field in js/royaleBoard.js / js/royaleView.js, the sounds in js/royaleSound.js.
// The whole state of the engine (deck, discard pile, random counter, pot, protections of every player) is part of every snapshot:
// undo / redo, a saved game and a resumed game continue with exactly the same cards.
// Input: number keys enter darts or select an opponent. The DartPad's 0/Miss and OK keys become actions during decisions.
(function () {
  "use strict";

  const R = window.Royale;
  const MULTIPLIER = { 1: "S", 2: "D", 3: "T" };
  const HARDWARE_ACTION_REPEAT_MS = 250;
  // These card effects cue the score animation. The view measures the actual changes after caps and rounding.
  const POINT_CARD_EVENTS = new Set(["bonus", "jackpot", "multiplier", "insurance", "freeze", "prison", "gift", "steal", "gambleWon"]);
  // The DartPad has three narrow display cells. Use short labels for cards without a dart target.
  const DARTPAD_CARDS = {
    bonus: "PLUS", x2: "x2", x3: "x3", jackpot: "JACK", shield: "SHLD", secondChance: "2ND",
    insurance: "INS", tax: "TAX", halfIt: "HTAX", thief: "THIEF", forcedPlay: "FORCE", lock: "LOCK",
    gift: "GIFT", steal5: "STL5", steal10: "STL10", robinHood: "ROBIN", duel: "DUEL", revenge: "REV",
    gamble: "RISK", miniDuel: "DUEL", miniEvent: "EVENT",
  };
  // the phases in which a dart is expected
  const THROWING = ["THROW", "DUEL"];
  // what a refused action says (the engine reason)
  const REFUSALS = {
    "retrieve-darts": "Take your darts out of the board first - press OK",
    "must-continue": "Forced play: you have to continue",
    "empty-pot": "No points to bank",
  };

  /** Total points gained or lost from other players or a Thief card, by player index, during the current card. */
  function cardTransfers(r) {
    const amounts = r.players.map(() => 0);
    for (let i = r.events.length - 1; i >= 0; i--) {
      const event = r.events[i];
      // The card event marks the boundary in Royale. Arcade draws minigames directly.
      if (event.type === "card" || event.type === "miniDraw") break;
      if (event.type === "steal") {
        amounts[event.player] += event.amount;
        amounts[event.victim] -= event.amount;
      } else if (event.type === "gift") {
        amounts[event.player] -= event.amount;
        amounts[event.to] += event.amount;
      } else if (event.type === "loss" && event.cause === "thief") {
        amounts[event.player] -= event.amount;
      }
    }
    return amounts;
  }

  class RoyaleGame extends GameData {
    constructor() {
      super();
      this.gameType = "royale";
      this.checkinRule = "-";
      this.checkoutRule = "Royale";
      this.royaleConfig = R.normalizeConfig();
      this.royale = null;
      this.emailSummary = false; // the statistics mail is about darts scores
      this._ledSignature = "";
    }

    // The settings are loaded into a normal GameData first (js/loadData.js); the game takes them over
    static from(base) {
      const game = new RoyaleGame();
      Object.assign(game, base);
      const arcade = base.gameType === "arcade";
      game.royaleConfig = R.normalizeConfig({ ...(game.royaleConfig || {}), kind: arcade ? "arcade" : "royale" });
      game.gameType = arcade ? "arcade" : "royale";
      game.emailSummary = false;
      return game;
    }

    get isRoyale() {
      return true;
    }

    /** The Minigame Arcade runs on the same class and engine (config.kind "arcade"): minigames in a row, no card deck. */
    get isArcade() {
      return Boolean(this.royaleConfig && this.royaleConfig.kind === "arcade");
    }

    // ------------------------------------------------------------ start
    gameInit() {
      this.royaleConfig = R.normalizeConfig(this.royaleConfig);
      if (this.isArcade && this.royaleConfig.arcade.mode === "single") this.royaleConfig.arcade.rounds = 1;
      this.checkinRule = "-";
      this.checkoutRule = this.isArcade ? "Arcade" : `Royale ${this.presetLabel()}`;
      this.currentLeg = 1;
      this.currentSet = 1;
      this.currentRound = 1;
      // the base calculates the start score with parseInt(gameType): 0 here; no snapshot before the players are complete
      this.gameType = "0";
      this._initializing = true;
      super.gameInit();
      this._initializing = false;
      this.gameType = this.isArcade ? "arcade" : "royale";
      this.gameStartDateTime = new Date().toISOString();
      this.startRoyale(0);
      this.syncCurrent();
      this.createSnapshot();
    }

    presetLabel() {
      const preset = R.PRESETS[this.royaleConfig.preset];
      return preset ? preset.label : "Custom";
    }

    /** A new engine game for the players in their present order; starter = index of the player who opens the first round. */
    startRoyale(starter) {
      const seed = window.crypto && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 4294967296);
      this.royale = R.newGame(this.royaleConfig, this.players.map((player) => ({ id: player.id, name: player.name })), seed, starter);
      this.pendingWin = null;
      this.gameFinished = false;
      this._ledSignature = "";
      this.syncRetrieve();
    }

    /**
     * The "take your darts out of the board" step (message, key and button) is only for games with a camera: it is on while
     * Vision 1 or Vision 2 is switched on (js/visionMode.js) and skipped otherwise. Called whenever the engine state is
     * created or replaced and before every dart, so a switch in Settings applies from the next dart.
     */
    syncRetrieve() {
      if (!this.royale) return;
      const mode = window.DartScoratorVisionMode;
      R.setRetrieve(this.royale, Boolean(mode && mode.active()));
    }

    // the player on turn is the one of the engine
    syncCurrent() {
      if (!this.royale || this.players.length === 0) return;
      this.currentPlayerIndex = this.royale.current;
      this.currentPlayer = this.players[this.currentPlayerIndex];
      this.currentRound = this.royale.round;
    }

    createSnapshot() {
      if (this._initializing) return;
      super.createSnapshot();
    }

    resetGame() {
      super.resetGame();
      this.startRoyale(this.gameStarter);
      this.players.forEach((player) => {
        player.royale = null;
        Object.keys(player.playerStats).forEach((key) => {
          if (key.startsWith("current")) player.playerStats[key] = Array.isArray(player.playerStats[key]) ? [] : 0;
        });
        player.playerStats.currentGamePlayedAgainst = this.players.filter((p) => p !== player).map((p) => p.name);
      });
      this.syncCurrent();
    }

    // A bull-off has chosen the order: the engine game starts again for the new order (nothing has been played yet)
    restartLegForFirstPlayer() {
      this.startRoyale(0);
      this.syncCurrent();
    }

    // ------------------------------------------------------------ keys
    updateMultiplierButtons() {
      const doubleBtn = document.querySelector("#doubleButton");
      const tripleBtn = document.querySelector("#tripleButton");
      if (doubleBtn) doubleBtn.classList.toggle("active", this.currentMultiplier === 2);
      if (tripleBtn) tripleBtn.classList.toggle("active", this.currentMultiplier === 3);
    }

    refuse(text) {
      showStatus(text);
      if (window.RoyaleView) window.RoyaleView.shake();
    }

    finishesFor() {
      return [];
    }

    // value = the number key of the keypad (0-25): a dart, or the number of the player while an opponent has to be chosen
    handleThrow(value) {
      if (this.interceptThrow(value)) return;
      this.undoActive = false;
      const r = this.royale;
      if (!r || this.pendingWin || this.gameFinished) return;
      this.syncRetrieve();
      const n = Number(value);
      if (r.retrieve) {
        this.refuse(REFUSALS["retrieve-darts"]);
        return;
      }
      if (r.phase === R.PHASE.CHOOSE) {
        this.choosePlayer(n - 1);
        return;
      }
      // A minigame: the keys that are not darts (number choices, the 0 key as Bank / Pass) act on the minigame
      if (r.phase === R.PHASE.MINI && this.handleMiniInput(n)) return;
      // While a decision is open no dart is accepted: the 0 key (Miss) banks, or declines the gamble
      if (n === 0 && this.handleBankKey()) return;
      if (!THROWING.includes(r.phase) && r.phase !== R.PHASE.MINI) return;
      if (n === 25 && this.currentMultiplier === 3) {
        this.refuse("Triple 25 is not allowed!");
        this.resetMultiplier();
        return;
      }
      const result = R.dart(r, { n, m: n === 0 ? "S" : MULTIPLIER[this.currentMultiplier] || "S" });
      this.resetMultiplier();
      this.afterAction(result);
    }

    bank() {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.bank(this.royale));
    }

    continueTurn() {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.next(this.royale));
    }

    answerGamble(accept) {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.gamble(this.royale, accept));
    }

    choosePlayer(index) {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.choose(this.royale, index));
    }

    dartsRetrieved() {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.retrieved(this.royale));
    }

    // ------------------------------------------------------------ minigames (docs/minigames.md)
    miniView() {
      return this.royale && this.royale.mini ? R.Minigames.view(this.royale.mini.m) : null;
    }

    miniReady() {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.miniReady(this.royale));
    }

    miniContinue() {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.miniContinue(this.royale));
    }

    /** End the current minigame without a new reward. Collected Gold Rush points stay banked. */
    miniCancel() {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.miniCancel(this.royale));
    }

    /** Mark a named participant who has left while the scorer keeps the game running for the others. */
    miniForfeit(slot) {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.miniForfeit(this.royale, slot));
    }

    /** A button or a number choice of the minigame (view.input), e.g. bank, pass, bid, hide. */
    miniAction(name, payload) {
      if (!this.royale || this.pendingWin) return;
      this.afterAction(R.miniAction(this.royale, name, payload));
    }

    /** The key n (0-25) of the keypad during a minigame: true when it was used as a choice or a button, false = it is a dart. */
    handleMiniInput(n) {
      const view = this.miniView();
      if (!view) return false;
      if (view.stage === "intro") {
        this.refuse("Press OK when everybody is ready");
        return true;
      }
      if (view.stage === "done") {
        this.refuse("Press OK to go on");
        return true;
      }
      if (view.input.dart) return false;
      const choice = view.input.choices.find((c) => Number(c.key) === n);
      if (choice) {
        this.miniAction(choice.action, choice.payload);
        return true;
      }
      const button = n === 0 ? view.input.buttons.find((b) => b.key === "M" && b.enabled !== false) : null;
      if (button) {
        this.miniAction(button.id, button.payload);
        return true;
      }
      this.refuse("Not possible now");
      return true;
    }

    /** The current action displayed on every OK key. Redo is a fallback when the phase has no OK action. */
    okControl() {
      const r = this.royale;
      if (!r || this.gameFinished || this.pendingWin || this.startOrder) return null;
      if (r.retrieve) return { action: "retrieved", label: "Darts out" };
      if (r.phase === R.PHASE.DECISION) return { action: "continue", label: "Continue" };
      if (r.phase === R.PHASE.GAMBLE) return { action: "gamble", label: "Gamble" };
      if (r.phase === R.PHASE.MINI) {
        const view = this.miniView();
        if (view.stage === "intro") return { action: "ready", label: "Ready" };
        if (view.stage === "done") return { action: "miniContinue", label: "Continue" };
        const button = view.input.buttons.find((b) => b.key === "R" && b.enabled !== false);
        if (button) return { action: "minigame", label: button.label?.key || "OK", button };
      }
      return this.canRedoMinigameAction() ? { action: "redo", label: "Redo" } : null;
    }

    /** Execute the same OK action the keypad advertises. */
    handleOkKey() {
      const control = this.okControl();
      if (!control) return false;
      switch (control.action) {
        case "retrieved": this.dartsRetrieved(); break;
        case "continue": this.continueTurn(); break;
        case "gamble": this.answerGamble(true); break;
        case "ready": this.miniReady(); break;
        case "miniContinue": this.miniContinue(); break;
        case "minigame": this.miniAction(control.button.id, control.button.payload); break;
        case "redo": this.redo(); break;
      }
      return true;
    }

    /**
     * Interpret control keys before the bridge can turn them into darts. Wire "0" means 10 during throwing.
     * Suppress a repeat of the same wire key after a decision. A different key can belong to the next player.
     */
    handleKeypadDecision(key, hardware) {
      if (!this.royale || this.startOrder) return false;
      const bank = key === "M" || key === "P" || (hardware && key === "0");
      const action = key === "R" ? "ok" : bank ? "bank" : null;
      const now = performance.now();
      const last = this._lastKeypadDecision;
      if (hardware && action && last?.key === key && now - last.at < HARDWARE_ACTION_REPEAT_MS) return true;
      this._lastKeypadDecision = null;
      if (key === "L" && hardware) {
        if (this.canRedoMinigameAction()) this.redo();
        return true;
      }
      let accepted = false;
      if (action === "ok") {
        if (this.pendingWin) {
          window.DartScoratorResult.ok();
          accepted = true;
        } else accepted = this.handleOkKey();
      } else if (bank) {
        accepted = this.handleBankKey();
        if (!accepted && !this.royale.retrieve && key !== "P"
          && this.miniView()?.input.buttons.some((button) => button.key === "M" && button.enabled !== false)) {
          accepted = this.handleMiniInput(0);
        }
      }
      if (hardware && accepted) this._lastKeypadDecision = { key, at: now };
      return accepted || key === "P";
    }

    /** True when a keypad can replay the next action from the saved timeline. */
    canRedoMinigameAction() {
      return !this.gameFinished && !this.pendingWin && !this.startOrder && this.currentSnapshotIndex < this.snapshots.length - 1;
    }

    /** Rewind the scorer and discard queued announcements from the action being undone. */
    undo() {
      if (!this.gameFinished && this.currentSnapshotIndex > 0) {
        clearGameAudio();
        this._announcedMini = null;
      }
      super.undo();
    }

    /** Bank or decline in decision states. Consume the key even if the pot is empty, play is forced, or darts need retrieving. */
    handleBankKey() {
      const r = this.royale;
      if (!r || this.gameFinished || this.pendingWin) return false;
      if (![R.PHASE.DECISION, R.PHASE.GAMBLE].includes(r.phase)) return false;
      if (r.retrieve) this.refuse(REFUSALS["retrieve-darts"]);
      else if (r.phase === R.PHASE.DECISION) this.bank();
      else this.answerGamble(false);
      return true;
    }

    // ------------------------------------------------------------ after every action
    /** The result of an engine action: a refusal is shown, an action is turned into sounds and messages and saved as a snapshot. */
    afterAction(result) {
      const r = this.royale;
      if (!result.ok) {
        if (result.reason === "invalid-dart" || result.reason === "game-over") return;
        const byPhase = {
          DECISION: "Bank or continue first",
          GAMBLE_OFFER: "Gamble or not? Press OK to gamble, 0 to decline",
          CHOOSE_OPPONENT: "Choose an opponent first: press the number of the player",
          MINIGAME: "Minigame: follow the instructions on the screen",
        };
        this.refuse(REFUSALS[result.reason] || byPhase[r.phase] || "Not possible now");
        return;
      }
      // The engine identifies the actual thrower for duels and minigames.
      for (const event of result.events) {
        if (event.type === "dart") this.recordDart(event.player, event.dart.n, { S: 1, D: 2, T: 3 }[event.dart.m]);
      }
      this.syncCurrent();
      this._animatePoints = result.events.some((event) => POINT_CARD_EVENTS.has(event.type)
        || (event.type === "loss" && ["tax", "halfIt", "thief"].includes(event.cause)));
      this.handleEvents(result.events);
      if (r.over) {
        this.finishGame();
        return;
      }
      this.createSnapshot();
      updatePlayerCards();
    }

    // Messages, sounds and effects of the events of one action
    handleEvents(events) {
      const r = this.royale;
      const ctx = { name: (i) => (r.players[i] ? r.players[i].name : ""), challenge: r.challenge, humor: this.royaleConfig.humor };
      const sound = window.RoyaleSound;
      const board = window.RoyaleBoard;
      let newCard = false;
      for (const ev of events) {
        if (ev.type === "card") newCard = true;
        const line = board.eventText(ev, r.players);
        if (line && !["round", "turn", "reshuffle"].includes(ev.type)) {
          showStatus(line.key.replace(/\{(\w+)\}/g, (match, name) => (line.values[name] ?? match)), line.key, line.values);
        }
        if (board.FX[ev.type] && window.RoyaleView) window.RoyaleView.effect(ev.type, line);
        const spoken = sound.phrase(ev, ctx);
        if (spoken) sound.play(spoken, ctx.name(ev.player));
        if (ev.type === "miniResult") {
          for (const change of ev.changes.slice(r.mini?.earned?.length ?? 0)) {
            sound.play(sound.phrase({ ...change, type: "miniReward" }, ctx), ctx.name(change.player));
          }
        }
      }
      // the target of the card that was turned over, once everything else is said
      if (newCard && THROWING.includes(r.phase) && r.challenge && !r.over) {
        sound.play(sound.phrase({ type: "target", player: r.current }, ctx), ctx.name(r.current));
      }
      this.blinkKeypad();
      this.announceMinigameProgress(ctx);
    }

    /** Speak new minigame prompts and state changes without repeating unchanged targets on every render. */
    announceMinigameProgress(ctx) {
      const view = this.miniView();
      if (view?.stage !== "play") {
        this._announcedMini = null;
        return;
      }
      const sound = window.RoyaleSound;
      const player = view.players[view.active];
      const target = view.widgets.find((item) => item.type === "target");
      const bomb = view.widgets.find((item) => item.type === "bomb");
      const sequence = view.widgets.find((item) => item.type === "sequence");
      const out = view.slots.map((slot) => Boolean(slot.out));
      const signature = JSON.stringify([view.active, view.prompt?.key, target?.n, target?.m]);
      const previous = this._announcedMini;
      const say = (event) => sound.play(sound.phrase(event, ctx), ctx.name(event.player));
      out.forEach((value, slot) => {
        if (value && previous && !previous.out[slot]) say({ type: "miniEliminated", player: view.players[slot] });
      });
      if (signature !== previous?.signature && player !== undefined) say({ type: "miniTurn", player, prompt: target?.label ?? view.prompt, prefixName: Boolean(target) });
      if (bomb && previous && bomb.count !== previous.fuse) say({ type: "miniCountdown", player, label: R.Minigames.T("Fuse: {n}", { n: bomb.count }) });
      if (sequence?.visible && !previous?.sequence) say({ type: "miniCountdown", player, label: R.Minigames.T("Memorise the numbers") });
      this._announcedMini = { signature, out, fuse: bomb?.count, sequence: sequence?.visible };
    }

    /** The first card of the game is announced when the game starts (js/game.js, js/bullOff.js). */
    announceTurn() {
      const r = this.royale;
      if (!r || r.over) return;
      const ctx = { name: (i) => r.players[i]?.name ?? "", challenge: r.challenge, humor: this.royaleConfig.humor };
      if (r.mini) {
        if (r.mini.m.stage === "intro" && this.isArcade) window.RoyaleSound.play(window.RoyaleSound.phrase({ type: "mini", player: r.current, game: r.mini.key }, ctx), ctx.name(r.current));
        this.announceMinigameProgress(ctx);
        return;
      }
      if (!r.challenge) return;
      window.RoyaleSound.play(window.RoyaleSound.phrase({ type: "target", player: r.current }, ctx), ctx.name(r.current));
    }

    // The keys of the hardware keypad that make sense now blink: 0 / Miss (bank) and R (continue / darts out), or the numbers of the players
    blinkKeypad() {
      const r = this.royale;
      if (!r || !this.keyserverConnected || typeof blinkButton !== "function") return;
      const keys = [];
      if (r.over || this.pendingWin) keys.push(28);
      else if (r.retrieve) keys.push(28);
      else if (r.phase === R.PHASE.DECISION) {
        if (R.actions(r).canBank) keys.push(23);
        keys.push(28);
      }
      else if (r.phase === R.PHASE.GAMBLE) keys.push(23, 28);
      else if (r.phase === R.PHASE.CHOOSE) keys.push(...r.pending.options.map((index) => index + 1));
      else if (r.phase === R.PHASE.MINI) {
        const view = this.miniView();
        if (view.stage !== "play") keys.push(28);
        else {
          view.input.choices.forEach((c) => keys.push(Number(c.key)));
          view.input.buttons.filter((b) => b.enabled !== false).forEach((b) => keys.push(b.key === "M" ? 23 : 28));
        }
      }
      if (!keys.length && this.okControl()?.action === "redo") keys.push(28);
      const signature = `${r.eventSeq}:${keys.join(",")}`;
      if (signature === this._ledSignature) return;
      this._ledSignature = signature;
      blinkingOff();
      keys.forEach((led) => blinkButton(led, 450, 255, 255, 255, true));
    }

    // ------------------------------------------------------------ the end of the game
    // The statistics of every player for the server and the result view
    writeGameStats() {
      const r = this.royale;
      this.players.forEach((player, index) => {
        const report = R.playerReport(r, index);
        player.royale = report;
        const stats = player.playerStats;
        stats.currentTotalGamePoints = report.banked;
        stats.currentGameThrows = report.darts;
        stats.currentHighestTotal = report.highestPot;
        stats.currentGameAverage = report.turns ? Math.round((report.banked / report.turns) * 1000) / 1000 : 0;
      });
    }

    async finishGame() {
      const r = this.royale;
      const winners = r.winners.map((index) => this.players[index]);
      const winner = winners[0];
      this.currentPlayerIndex = r.winners[0];
      this.currentPlayer = winner;
      this.pendingWin = "game";
      this.pendingWinnerIndex = r.winners[0];
      this.gameFinished = true;
      this.statusMessage = `Game Over! ${winners.map((p) => p.name).join(" & ")} ${winners.length === 1 ? "wins" : "win"}!`;
      winners.forEach((player) => {
        player.numberOfGamesWon = (player.numberOfGamesWon || 0) + 1;
        player.playerStats.currentNumberOfGamesWon++;
      });
      this.players.forEach((player) => {
        player.playerStats.currentNumberOfGamesPlayed++;
        if (!winners.includes(player)) {
          player.playerStats.currentNumberOfGamesLost++;
          player.playerStats.currentGameLostAgainst.push(...winners.map((p) => p.name));
        } else {
          player.playerStats.currentGameWonAgainst = this.players.filter((p) => p !== player).map((p) => p.name);
        }
      });
      this.writeGameStats();
      this.gameEndDateTime = new Date().toISOString();
      this.gameDuration = Math.floor((new Date(this.gameEndDateTime) - new Date(this.gameStartDateTime)) / 1000);
      // the game is shown at once and sent to the server meanwhile
      this.pendingResult = window.DartScoratorResult.build(this, "game");
      window.DartScoratorResult.setSave("saving");
      window.DartScoratorResult.render(this.pendingResult);
      updatePlayerCards();
      this.createSnapshot();
      const saved = await finishGameOnServer();
      window.DartScoratorResult.setSave(saved ? "saved" : "retry");
      if (!saved) showStatus("Game not saved yet - it will be sent again automatically");
      updatePlayerCards();
    }

    // ------------------------------------------------------------ state: snapshots, saved game, resume
    getCurrentState() {
      return Object.assign(super.getCurrentState(), { royale: this.royale });
    }

    restoreState(snapshot) {
      this._animatePoints = false;
      window.RoyaleView?.resetPointChanges();
      this.royale = R.restoreMinigames(JSON.parse(snapshot).royale);
      this.syncRetrieve();
      super.restoreState(snapshot);
      this.syncCurrent();
      this._ledSignature = "";
    }

    /** Upgrade an older checkpoint or snapshot before resuming the rules and input state. */
    restoreMinigameState() {
      this.royale = R.restoreMinigames(this.royale);
      this.syncRetrieve();
      this.syncCurrent();
    }

    syncWinnerModal() {
      window.DartScoratorResult.hide();
    }

    // ------------------------------------------------------------ views
    renderRoyale() {
      const animatePoints = this._animatePoints;
      this._animatePoints = false;
      if (window.RoyaleView && this.royale) window.RoyaleView.render(this, animatePoints);
      this.blinkKeypad();
    }

    /** Public board state, including each player's signed transfer for the current card when points moved. */
    liveRoyale() {
      const r = this.royale;
      if (!r) return null;
      const cfg = r.config;
      const transfers = cardTransfers(r);
      return {
        phase: r.phase,
        round: r.round,
        over: r.over,
        winners: r.winners.slice(),
        mode: cfg.mode,
        arcade: cfg.kind === "arcade",
        limit: cfg.kind === "arcade" ? cfg.arcade.rounds : cfg.mode === "rounds" ? cfg.rounds : cfg.mode === "target" ? cfg.target : cfg.lives,
        sudden: Boolean(r.tiebreak),
        current: r.current,
        thrower: R.actions(r).thrower,
        pot: r.pot,
        level: r.level,
        streak: r.streak,
        mustContinue: r.mustContinue,
        retrieve: r.retrieve,
        deckLeft: r.deck.length,
        card: r.card,
        cardId: r.cardSeq,
        challenge: r.challenge ? { kind: r.challenge.kind, target: r.challenge.target, seg: r.challenge.seg, need: r.challenge.need, done: r.challenge.done, attemptsLeft: r.challenge.attemptsLeft } : null,
        duel: r.duel ? { challenger: r.duel.challenger, opponent: r.duel.opponent, target: r.duel.target, step: r.duel.step } : null,
        options: r.phase === R.PHASE.CHOOSE ? r.pending.options.slice() : null,
        pendingGame: r.phase === R.PHASE.CHOOSE && r.pending.game ? r.pending.game : null,
        pendingGameName: r.phase === R.PHASE.CHOOSE && r.pending.game && R.Minigames.get(r.pending.game) ? R.Minigames.get(r.pending.game).name : null,
        mini: r.phase === R.PHASE.MINI ? this.liveMini() : null,
        rewards: R.nextRewards(r),
        challengeRewards: R.challengeRewards(r),
        canBank: R.actions(r).canBank,
        canContinue: R.actions(r).canContinue,
        players: r.players.map((p, index) => ({
          name: p.name, banked: p.banked, lives: p.lives, shield: p.shield, miniShield: p.miniShield,
          secondChance: p.secondChance, lock: p.lock, transfer: transfers[index] || undefined,
        })),
        events: r.events.slice(-14),
      };
    }

    /** The running minigame for the screens: the view of the framework, the stake and what the result changed (read-only copies). */
    liveMini() {
      const r = this.royale;
      const mini = r.mini;
      const m = mini.m;
      const applied = mini.applied;
      const name = (index) => r.players[index].name;
      const lines = [];
      if (applied) {
        for (const change of applied.changes) {
          const who = name(change.player);
          if (change.kind === "points" || change.kind === "pot") lines.push({ key: change.amount >= 0 ? "{name} +{amount} points" : "{name} {amount} points", values: { name: who, amount: change.amount } });
          else if (change.kind === "shield") lines.push({ key: "{name} gets a shield", values: { name: who } });
          else if (change.kind === "life") lines.push({ key: change.amount >= 0 ? "{name} gains a life" : "{name} loses a life", values: { name: who } });
        }
        if (R.minigameLost(r)) {
          lines.push({ key: r.pot > 0 ? "{name} loses the pot ({pot}) and ends their turn" : "{name}'s turn ends", values: { name: name(r.current), pot: r.pot } });
        }
      }
      return {
        key: mini.key, kind: mini.kind, hosts: m.players.slice(), view: R.Minigames.view(m),
        stake: mini.plan.lines, outcome: applied ? { lines, winners: applied.winners, draw: applied.draw } : null,
        autoReady: r.config.minigames.autoReady,
      };
    }

    // The state for the displays and the phone keypad (js/liveState.js)
    decorateLiveState(state) {
      const r = this.royale;
      if (!r) return state;
      state.players.forEach((entry, index) => {
        const p = r.players[index];
        entry.score = p.banked;
        entry.throws = [0, 1, 2].map(() => ({ text: "", busted: false }));
        entry.round_sum = index === r.current ? r.pot : 0;
        entry.finish = "";
        entry.game_average = r.players[index].stats.turns ? p.banked / r.players[index].stats.turns : 0;
        entry.highest = r.players[index].stats.highestPot;
        entry.n180 = 0;
        entry.n140 = 0;
        entry.n100 = 0;
      });
      state.game.type = this.isArcade ? "Minigame Arcade" : "Dart Royale";
      state.game.kind = "royale";
      state.game.checkin = `Royale ${this.presetLabel()}`;
      state.game.checkout = "";
      state.royale = this.liveRoyale();
      state.controls.redo = this.canRedoMinigameAction();
      // the OK key of the phone keypad: darts out of the board, continue or the gamble
      const ok = this.okControl();
      if (ok) state.controls.ok = { action: ok.action === "miniContinue" ? "continue" : ok.action, label: ok.label, enabled: true };
      return state;
    }

    // The display of the hardware keypad: the target, the pot and the banked points of the player on turn
    keyserverPayload() {
      const r = this.royale;
      if (!r) return null;
      const mini = this.miniView();
      const player = r.players[mini?.players[mini.active] ?? r.current];
      if (mini) {
        const target = mini.widgets.find((item) => item.type === "target");
        const progress = mini.slots[mini.active];
        const action = mini.input.buttons.find((button) => button.enabled !== false);
        const destination = target?.n ? `${["D", "T"].includes(target.m) ? target.m : ""}${target.n}` : target?.m === "any" ? "ANY" : target?.m || "";
        return {
          cmd: "displayPlayer", playerName: player.name,
          remainingScore: String(progress?.lives ?? progress?.score ?? 0),
          roundSums: String(player.banked),
          box1: (mini.stage === "play" && destination) || (r.mini.kind === "duel" ? "DUEL" : "EVENT"), color1: "black",
          box2: `#${mini.id}`, color2: "black",
          box3: r.retrieve ? "DARTS" : mini.stage === "intro" ? "READY"
            : mini.stage === "done" ? "NEXT" : this.okControl()?.action === "redo" ? "REDO"
            : mini.input.dart ? "DART" : action?.label?.key?.slice(0, 5).toUpperCase() || "BID",
          color3: "black",
        };
      }
      const ch = r.challenge;
      const target = !ch ? DARTPAD_CARDS[r.card?.type] || "" : ch.kind === "bull" ? "BULL" : ch.kind === "wildcard" ? "ANY" : ch.kind === "anyDouble" ? "D?" : ch.kind === "anyTriple" ? "T?"
        : ch.kind === "exact" ? `${ch.seg.m}${ch.seg.n}` : ch.kind === "multi" ? `${ch.target}x${ch.need}` : String(ch.target);
      const phase = r.retrieve ? "DARTS" : r.over ? "OK" : r.phase === R.PHASE.DECISION ? "DRAW" : r.phase === R.PHASE.CHOOSE ? "PICK"
        : r.phase === R.PHASE.GAMBLE ? "RISK" : this.okControl()?.action === "redo" ? "REDO"
        : player.shield ? "SHLD" : player.secondChance ? "2ND" : player.lock ? "LOCK" : "";
      const gains = R.challengeRewards(r).map(({ points }) => points);
      const min = Math.min(...gains);
      const max = Math.max(...gains);
      const gain = gains.length ? `+${min}${min === max ? "" : `-${max}`}` : "";
      return {
        cmd: "displayPlayer",
        playerName: player.name,
        remainingScore: String(r.pot),
        roundSums: String(player.banked),
        box1: target,
        color1: "black",
        box2: R.actions(r).canBank ? "BANK" : !r.retrieve && r.phase === R.PHASE.GAMBLE ? "PASS"
          : gain.length > 5 ? "POT +" : gain,
        color2: "black",
        box3: phase,
        color3: "black",
      };
    }
  }

  window.RoyaleGame = RoyaleGame;
})();
