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
// Input: darts come in like in every other game (number key, with x2 / x3 before it; also from the camera). The decisions are the
// keypad keys P (bank) and R (continue / darts out of the board); an opponent is chosen with the number of the player.
(function () {
  "use strict";

  const R = window.Royale;
  const MULTIPLIER = { 1: "S", 2: "D", 3: "T" };
  // the phases in which a dart is expected
  const THROWING = ["THROW", "DUEL"];
  // what a refused action says (the engine reason)
  const REFUSALS = {
    "retrieve-darts": "Take your darts out of the board first - press OK",
    "must-continue": "Forced play: you have to continue",
  };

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
      game.gameType = "royale";
      game.royaleConfig = R.normalizeConfig(game.royaleConfig);
      game.emailSummary = false;
      return game;
    }

    get isRoyale() {
      return true;
    }

    // ------------------------------------------------------------ start
    gameInit() {
      this.royaleConfig = R.normalizeConfig(this.royaleConfig);
      this.checkinRule = "-";
      this.checkoutRule = `Royale ${this.presetLabel()}`;
      this.currentLeg = 1;
      this.currentSet = 1;
      this.currentRound = 1;
      // the base calculates the start score with parseInt(gameType): 0 here; no snapshot before the players are complete
      this.gameType = "0";
      this._initializing = true;
      super.gameInit();
      this._initializing = false;
      this.gameType = "royale";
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
      if (r.phase === R.PHASE.CHOOSE) {
        this.choosePlayer(n - 1);
        return;
      }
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

    // The key R of the keypad (OK): the darts are out, or continue; false = nothing to do (the key then means redo)
    handleOkKey() {
      const r = this.royale;
      if (!r || this.gameFinished || this.pendingWin) return false;
      if (r.retrieve) this.dartsRetrieved();
      else if (r.phase === R.PHASE.DECISION) this.continueTurn();
      else if (r.phase === R.PHASE.GAMBLE) this.answerGamble(true);
      else return false;
      return true;
    }

    // The key P of the keypad: bank (or decline the gamble)
    handleBankKey() {
      const r = this.royale;
      if (!r || this.gameFinished || this.pendingWin) return false;
      if (r.phase === R.PHASE.DECISION) this.bank();
      else if (r.phase === R.PHASE.GAMBLE) this.answerGamble(false);
      else return false;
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
          GAMBLE_OFFER: "Gamble or not? Press OK to gamble, P to decline",
          CHOOSE_OPPONENT: "Choose an opponent first: press the number of the player",
        };
        this.refuse(REFUSALS[result.reason] || byPhase[r.phase] || "Not possible now");
        return;
      }
      this.syncCurrent();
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
      }
      // the target of the card that was turned over, once everything else is said
      if (newCard && THROWING.includes(r.phase) && r.challenge && !r.over) {
        sound.play(sound.phrase({ type: "target", player: r.current }, ctx), ctx.name(r.current));
      }
      this.blinkKeypad();
    }

    /** The first card of the game is announced when the game starts (js/game.js, js/bullOff.js). */
    announceTurn() {
      const r = this.royale;
      if (!r || r.over || !r.challenge) return;
      const ctx = { name: (i) => r.players[i].name, challenge: r.challenge, humor: this.royaleConfig.humor };
      window.RoyaleSound.play(window.RoyaleSound.phrase({ type: "target", player: r.current }, ctx), ctx.name(r.current));
    }

    // The keys of the hardware keypad that make sense now blink: P (bank) and R (continue / darts out), or the numbers of the players
    blinkKeypad() {
      const r = this.royale;
      if (!r || !this.keyserverConnected || typeof blinkButton !== "function") return;
      const keys = [];
      if (r.over || this.pendingWin) keys.push(28);
      else if (r.retrieve) keys.push(28);
      else if (r.phase === R.PHASE.DECISION) keys.push(...(r.mustContinue ? [28] : [26, 28]));
      else if (r.phase === R.PHASE.GAMBLE) keys.push(26, 28);
      else if (r.phase === R.PHASE.CHOOSE) keys.push(...r.pending.options.map((index) => index + 1));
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
      this.royale = JSON.parse(snapshot).royale;
      this.syncRetrieve();
      super.restoreState(snapshot);
      this.syncCurrent();
      this._ledSignature = "";
    }

    syncWinnerModal() {
      window.DartScoratorResult.hide();
    }

    // ------------------------------------------------------------ views
    renderRoyale() {
      if (window.RoyaleView && this.royale) window.RoyaleView.render(this);
    }

    /** The state for the screen, the displays and the phone keypad: everything the board draws (no deck, no seed). */
    liveRoyale() {
      const r = this.royale;
      if (!r) return null;
      const cfg = r.config;
      return {
        phase: r.phase,
        round: r.round,
        over: r.over,
        winners: r.winners.slice(),
        mode: cfg.mode,
        limit: cfg.mode === "rounds" ? cfg.rounds : cfg.mode === "target" ? cfg.target : cfg.lives,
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
        rewards: R.nextRewards(r),
        canBank: R.actions(r).canBank,
        canContinue: R.actions(r).canContinue,
        players: r.players.map((p) => ({ name: p.name, banked: p.banked, lives: p.lives, shield: p.shield, secondChance: p.secondChance, lock: p.lock })),
        events: r.events.slice(-14),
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
      state.game.type = "Dart Royale";
      state.game.kind = "royale";
      state.game.checkin = `Royale ${this.presetLabel()}`;
      state.game.checkout = "";
      state.royale = this.liveRoyale();
      // the OK key of the phone keypad: darts out of the board, continue or the gamble
      if (!this.gameFinished && !this.pendingWin) {
        if (r.retrieve) state.controls.ok = { action: "retrieved", label: "Darts out", enabled: true };
        else if (r.phase === R.PHASE.DECISION) state.controls.ok = { action: "continue", label: "Continue", enabled: true };
        else if (r.phase === R.PHASE.GAMBLE) state.controls.ok = { action: "gamble", label: "Gamble", enabled: true };
      }
      return state;
    }

    // The display of the hardware keypad: the target, the pot and the banked points of the player on turn
    keyserverPayload() {
      const r = this.royale;
      if (!r) return null;
      const player = r.players[r.current];
      const ch = r.challenge;
      const target = !ch ? "" : ch.kind === "bull" ? "BULL" : ch.kind === "wildcard" ? "ANY" : ch.kind === "anyDouble" ? "D?" : ch.kind === "anyTriple" ? "T?"
        : ch.kind === "exact" ? `${ch.seg.m}${ch.seg.n}` : ch.kind === "multi" ? `${ch.target}x${ch.need}` : String(ch.target);
      const phase = r.retrieve ? "DARTS" : r.phase === R.PHASE.DECISION ? "BANK?" : r.phase === R.PHASE.CHOOSE ? "PICK" : r.phase === R.PHASE.GAMBLE ? "GAMBLE" : "";
      return {
        cmd: "displayPlayer",
        playerName: player.name,
        remainingScore: String(r.pot),
        roundSums: String(player.banked),
        box1: target,
        color1: "black",
        box2: `S${R.nextRewards(r).single}`,
        color2: "black",
        box3: phase,
        color3: "black",
      };
    }
  }

  window.RoyaleGame = RoyaleGame;
})();
