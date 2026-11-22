// Cricket (game.html): the game on top of GameData. The rules are in js/cricket.js (pure functions), the playing field in js/cricketView.js.
// Like Connect Four it has legs and sets of its own, the result view (js/resultView.js), the live state for the displays
// (js/liveState.js) and finishing the game on the server (js/playerStats.js). The keypad is the only input: a dart is entered like
// in every other game (number key, with x2 / x3 before it).
(function () {
  "use strict";

  const K = window.Cricket;
  const MULTIPLIER = { 1: "S", 2: "D", 3: "T" };

  class CricketGame extends GameData {
    constructor() {
      super();
      this.gameType = "cricket";
      this.checkinRule = "-";
      this.checkoutRule = K.VARIANTS[K.DEFAULT_CONFIG.variant].label;
      this.cricketConfig = K.normalizeConfig();
      this.cricket = null;
    }

    // The settings are loaded into a normal GameData first (js/loadData.js); the game takes them over
    static from(base) {
      const game = new CricketGame();
      Object.assign(game, base);
      game.gameType = "cricket";
      game.cricketConfig = K.normalizeConfig(game.cricketConfig);
      return game;
    }

    get isCricket() {
      return true;
    }

    get variant() {
      return K.normalizeConfig(this.cricketConfig).variant;
    }

    // ------------------------------------------------------------ start
    gameInit() {
      this.cricketConfig = K.normalizeConfig(this.cricketConfig);
      this.checkinRule = "-";
      this.checkoutRule = K.VARIANTS[this.variant].label;
      this.cricket = K.newLeg(this.cricketConfig, Math.max(1, this.players.length), 0);
      this.currentLeg = 1;
      this.currentSet = 1;
      this.currentRound = 1;
      // the base calculates the start score with parseInt(gameType): 0 here; no snapshot before the players are complete
      this.gameType = "0";
      this._initializing = true;
      super.gameInit();
      this._initializing = false;
      this.gameType = "cricket";
      this.gameStartDateTime = new Date().toISOString();
      this.players.forEach((player) => this.resetPlayerCounters(player, true));
      this.syncCurrent();
      this.createSnapshot();
    }

    resetPlayerCounters(player, wholeGame) {
      player.score = 0;
      player.throws = 0;
      player.crSetMarks = 0;
      player.crSetPoints = 0;
      if (wholeGame) {
        player.crMarks = 0;
        player.crPoints = 0;
        player.crTargetHits = {};
        player.gameThrows = 0;
        player.setThrows = 0;
      }
    }

    // the player on turn is the one of the leg
    syncCurrent() {
      if (!this.cricket || this.players.length === 0) return;
      this.currentPlayerIndex = this.cricket.current;
      this.currentPlayer = this.players[this.currentPlayerIndex];
      this.currentRound = this.cricket.round;
    }

    createSnapshot() {
      if (this._initializing) return;
      super.createSnapshot();
    }

    finishesFor() {
      return [];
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
      if (window.CricketView) window.CricketView.shake();
    }

    // value = the number key of the keypad (0-25)
    handleThrow(value) {
      this.undoActive = false;
      if (this.pendingWin || this.gameFinished || !this.cricket) return; // the result of a leg / set / game is on screen until OK
      if (Number(value) === 25 && this.currentMultiplier === 3) {
        this.refuse("Triple 25 is not allowed!");
        this.resetMultiplier();
        return;
      }
      const result = K.throwDart(this.cricket, this.cricketConfig, this.players.length, Number(value), MULTIPLIER[this.currentMultiplier] || "S");
      if (!result.ok) return;
      this.resetMultiplier();
      this.afterEvent(result);
    }

    afterEvent(result) {
      const player = this.players[result.player];
      player.throws = (player.throws || 0) + 1;
      player.legThrows = (player.legThrows || 0) + 1;
      player.setThrows = (player.setThrows || 0) + 1;
      player.gameThrows = (player.gameThrows || 0) + 1;
      player.playerStats.currentGameThrows += 1;
      player.crMarks = (player.crMarks || 0) + result.marks;
      player.crSetMarks = (player.crSetMarks || 0) + result.marks;
      if (result.type === "marks") {
        const target = result.number;
        player.crTargetHits ||= {};
        player.crTargetHits[target] = (player.crTargetHits[target] || 0) + 1;
      }
      const turnComplete = this.cricket.dart === 0 && !result.complete;
      this.syncCurrent();
      const note = this.noteOf(result, player);
      if (result.complete) {
        this.finishLeg(result.winner);
        return;
      }
      if (note) showStatus(note);
      // a number that is closed by everybody is dead; closed by the first ones it is open for scoring
      if (result.dead) playEventSound("cricket_closed");
      else if (result.closed) playEventSound("cricket_open");
      if (turnComplete) playEventSound("cricket_turn_end");
      this.createSnapshot();
      updatePlayerCards();
    }

    // What the dart did, for the status line and the displays: "Max closed 20 (+60)"
    noteOf(result, player) {
      if (result.type !== "marks") return "";
      const label = K.labelOf(result.closed || result.dead || 0);
      if (result.closed && result.dead) return `${player.name} closed ${label} - it is dead now`;
      if (result.closed) return `${player.name} closed ${label}${result.points ? ` (+${result.points})` : ""}`;
      if (result.points) return `${player.name} scores ${result.points}`;
      return "";
    }

    // ------------------------------------------------------------ leg, set, game
    legsToWin() {
      return K.winsNeeded(this.gameFormat, this.numLegs);
    }

    checkSetWin() {
      return this.currentPlayer.numberOfLegsWon >= this.legsToWin();
    }

    checkGameWin() {
      return this.currentPlayer.numberOfSetsWon >= K.winsNeeded(this.gameFormat, this.numSets);
    }

    finishLeg(winnerIndex) {
      const leg = this.cricket;
      this.players.forEach((player, index) => {
        player.crPoints = (player.crPoints || 0) + leg.points[index];
        player.crSetPoints = (player.crSetPoints || 0) + leg.points[index];
      });
      this.currentPlayerIndex = winnerIndex;
      this.currentPlayer = this.players[winnerIndex];
      const winner = this.currentPlayer;
      winner.numberOfLegsWon++;
      winner.playerStats.currentNumberOfLegsWon++;
      this.players.forEach((player) => {
        player.playerStats.currentNumberOfLegsPlayed++;
        if (player !== winner) player.playerStats.currentNumberOfLegsLost++;
      });
      this.pendingWin = "leg";
      this.pendingWinnerIndex = winnerIndex;
      if (this.checkSetWin()) {
        this.handleSetWin();
        return;
      }
      this.pendingResult = window.DartScoratorResult.build(this, "leg");
      window.DartScoratorResult.render(this.pendingResult);
      showStatus(`${winner.name} won the leg!`);
      playEventSound("leg_win", winner.name);
      this.createSnapshot();
      updatePlayerCards();
    }

    handleSetWin() {
      const winner = this.currentPlayer;
      this.pendingWin = "set";
      this.pendingWinnerIndex = this.currentPlayerIndex;
      winner.numberOfSetsWon++;
      winner.playerStats.currentNumberOfSetsWon++;
      this.players.forEach((player) => {
        player.playerStats.currentNumberOfSetsPlayed++;
        if (player !== winner) player.playerStats.currentNumberOfSetsLost++;
      });
      if (this.checkGameWin()) {
        this.handleGameWin();
        return;
      }
      // the result shows the set as it ended, then the next set is prepared (undo goes back to this result)
      this.pendingResult = window.DartScoratorResult.build(this, "set");
      window.DartScoratorResult.render(this.pendingResult);
      showStatus(`${winner.name} won the set!`);
      playEventSound("set_win", winner.name);
      this.currentSet++;
      this.currentLeg = 1;
      this.players.forEach((player) => {
        player.numberOfLegsWon = 0;
        player.setThrows = 0;
        player.crSetMarks = 0;
        player.crSetPoints = 0;
      });
      this.createSnapshot();
      updatePlayerCards();
    }

    // The statistics that the server records for this game: marks per round instead of the 3-dart average
    writeGameStats() {
      this.players.forEach((player) => {
        const stats = player.playerStats;
        const mpr = K.marksPerRound(player.crMarks || 0, player.gameThrows || 0);
        stats.currentGameAverage = mpr === null ? 0 : Math.round(mpr * 1000) / 1000;
        stats.currentTotalGamePoints = player.crPoints || 0;
      });
    }

    async handleGameWin() {
      const winner = this.currentPlayer;
      this.pendingWin = "game";
      this.pendingWinnerIndex = this.currentPlayerIndex;
      this.gameFinished = true;
      const message = `Game Over! ${winner.name} wins!`;
      this.statusMessage = message;
      showStatus(message);
      playEventSound("game_win", winner.name);
      winner.numberOfGamesWon = (winner.numberOfGamesWon || 0) + 1;
      winner.playerStats.currentNumberOfGamesWon++;
      this.players.forEach((player) => {
        player.playerStats.currentNumberOfGamesPlayed++;
        if (player !== winner) {
          player.playerStats.currentNumberOfGamesLost++;
          player.playerStats.currentGameLostAgainst.push(winner.name);
        }
      });
      winner.playerStats.currentGameWonAgainst = this.players.filter((p) => p !== winner).map((p) => p.name);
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
      if (saved && this.emailSummary) sendGameStatEmail(this.gameId);
      updatePlayerCards();
    }

    // OK of a won leg
    startNextLeg() {
      this.beginLeg();
      this.currentLeg++;
      this.createSnapshot(); // undo goes back to the result of the leg, not into the leg
      updatePlayerCards();
    }

    startNextSet() {
      this.beginLeg();
      this.currentLeg = 1;
      this.createSnapshot();
      updatePlayerCards();
    }

    beginLeg() {
      this.hideWinnerModals();
      this.pendingWin = null;
      this.pendingWinnerIndex = null;
      this.pendingResult = null;
      const starter = K.nextStarter(this.cricket.starter, this.players.length);
      this.cricket = K.newLeg(this.cricketConfig, this.players.length, starter);
      this.players.forEach((player) => {
        player.legThrows = 0;
        player.throws = 0;
        player.startedLeg = false;
      });
      this.players[starter].startedLeg = true;
      this.resetMultiplier();
      this.syncCurrent();
    }

    resetGame() {
      super.resetGame();
      this.cricket = K.newLeg(this.cricketConfig, Math.max(1, this.players.length), 0);
      this.players.forEach((player) => {
        this.resetPlayerCounters(player, true);
        // the statistics of the finished game must not leak into the next one that is recorded
        Object.keys(player.playerStats).forEach((key) => {
          if (key.startsWith("current")) player.playerStats[key] = Array.isArray(player.playerStats[key]) ? [] : 0;
        });
        player.playerStats.currentGamePlayedAgainst = this.players.filter((p) => p !== player).map((p) => p.name);
      });
      this.syncCurrent();
    }

    // ------------------------------------------------------------ state: snapshots, saved game, resume
    getCurrentState() {
      return Object.assign(super.getCurrentState(), { cricket: this.cricket });
    }

    restoreState(snapshot) {
      this.cricket = JSON.parse(snapshot).cricket;
      super.restoreState(snapshot);
      this.syncCurrent();
    }

    syncWinnerModal() {
      const showing = ["leg", "set"].includes(this.pendingWin) && this.pendingResult;
      if (showing) window.DartScoratorResult.render(this.pendingResult);
      else window.DartScoratorResult.hide();
    }

    // ------------------------------------------------------------ views
    renderCricket() {
      if (window.CricketView && this.cricket) window.CricketView.render(this);
    }

    promptText() {
      const leg = this.cricket;
      if (!leg) return "";
      return leg.mode === K.MODE.COMPLETE ? "LEG COMPLETE" : "ENTER DART";
    }

    // The state for the displays and the phone keypad (js/liveState.js): the board of the leg
    decorateLiveState(state) {
      const leg = this.cricket;
      if (!leg) return state;
      const scoring = this.variant !== "noscore";
      const visitOf = (index) => {
        if (leg.current === index) return leg.visit;
        return leg.lastVisit && leg.lastVisit.player === index ? leg.lastVisit.darts : [];
      };
      state.players.forEach((entry, index) => {
        const darts = visitOf(index);
        const player = this.players[index];
        const mpr = K.marksPerRound(player.crMarks || 0, player.gameThrows || 0);
        entry.score = scoring ? leg.points[index] : leg.marks[index].filter((m) => m >= K.MARKS_TO_CLOSE).length;
        entry.throws = [0, 1, 2].map((i) => ({ text: darts[i] ? darts[i].text : "", busted: false }));
        entry.round_sum = leg.current === index ? leg.visit.reduce((sum, d) => sum + d.marks, 0) : 0;
        entry.finish = leg.current === index ? K.openFor(leg, index).map(K.labelOf).join(",") : "";
        entry.game_average = mpr === null ? 0 : mpr;
        entry.highest = 0;
        entry.n180 = 0;
        entry.n140 = 0;
        entry.n100 = 0;
      });
      state.game.type = "Cricket";
      state.game.kind = "cricket";
      state.game.checkin = K.VARIANTS[this.variant].label;
      state.game.checkout = "";
      state.cricket = {
        variant: this.variant,
        variantLabel: K.VARIANTS[this.variant].label,
        numbers: leg.numbers,
        labels: leg.numbers.map(K.labelOf),
        marks: leg.marks,
        points: leg.points,
        scoring,
        dead: leg.numbers.map((_, index) => K.isDead(leg, index)),
        leaders: K.leaders(leg, this.cricketConfig),
        mpr: this.players.map((player) => K.marksPerRound(player.crMarks || 0, player.gameThrows || 0)),
        mode: leg.mode,
        current: leg.current,
        dart: leg.dart,
        starter: leg.starter,
        round: leg.round,
        winner: leg.winner,
        prompt: this.promptText(),
      };
      return state;
    }

    // The same information for the display of the hardware keypad (js/keyserverConnect.js displayGameDataOnKeyserver)
    keyserverPayload() {
      const leg = this.cricket;
      const player = this.players[leg.current];
      if (!player) return null;
      const darts = leg.visit;
      return {
        cmd: "displayPlayer",
        playerName: player.name,
        remainingScore: String(this.variant === "noscore" ? leg.marks[leg.current].filter((m) => m >= K.MARKS_TO_CLOSE).length : leg.points[leg.current]),
        roundSums: String(darts.reduce((sum, d) => sum + d.marks, 0)),
        box1: darts[0] ? darts[0].text : "",
        color1: "black",
        box2: darts[1] ? darts[1].text : "",
        color2: "black",
        box3: darts[2] ? darts[2].text : "",
        color3: "black",
      };
    }
  }

  window.CricketGame = CricketGame;
})();
