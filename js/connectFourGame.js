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

// Connect Four Darts in the game page (game.html): a GameData whose darts go to the rules of js/connectFour.js.
// Everything around the rules is the normal game: the keypads (js/keyserverConnect.js: hardware keypad and phone keypad send the
// same keys), undo / redo with snapshots, saving of the running game (js/activeGame.js), the result view of a leg / set / game
// (js/resultView.js), the live state for the displays (js/liveState.js) and finishing the game on the server (js/playerStats.js).
//
// What is different:
//   - the number keys are darts in the mode THROW_ENTRY and field numbers in the mode FIELD_SELECTION (the second key of a dart that
//     fits several free fields). A field selection is no dart, Undo cancels it, Double / Triple are not accepted while choosing.
//   - the state of the matrix is `connect` (see ConnectFour.newLeg); it is part of every snapshot and of the saved game.
//   - a leg that is drawn (no line of four is possible any more, or all fields are taken) is replayed with a new matrix and the other player starting; nobody gets the leg.
(function () {
  "use strict";

  const C = window.ConnectFour;
  const MULTIPLIER = { 1: "S", 2: "D", 3: "T" };

  class ConnectFourGame extends GameData {
    constructor() {
      super();
      this.gameType = "connect4";
      this.checkinRule = "-";
      this.checkoutRule = "-";
      this.connectConfig = C.normalizeConfig();
      this.connect = null;
      this.emailSummary = false; // the statistics mail is about darts scores
    }

    // The settings are loaded into a normal GameData first (js/loadData.js); the game takes them over
    static from(base) {
      const game = new ConnectFourGame();
      Object.assign(game, base);
      game.gameType = "connect4";
      game.connectConfig = C.normalizeConfig(game.connectConfig);
      return game;
    }

    get isConnectFour() {
      return true;
    }

    // ------------------------------------------------------------ start
    gameInit() {
      this.connectConfig = C.normalizeConfig(this.connectConfig);
      this.checkinRule = this.checkoutRule = "-";
      this.emailSummary = false;
      this.connect = C.newLeg(this.connectConfig, Math.max(1, this.players.length), 0);
      this.currentLeg = 1;
      this.currentSet = 1;
      this.currentRound = 1;
      // the base calculates the start score with parseInt(gameType): 0 here; no snapshot before the players are complete
      this.gameType = "0";
      this._initializing = true;
      super.gameInit();
      this._initializing = false;
      this.gameType = "connect4";
      this.gameStartDateTime = new Date().toISOString();
      this.players.forEach((player) => this.resetPlayerCounters(player, true));
      this.syncCurrent();
      this.createSnapshot();
    }

    resetPlayerCounters(player, wholeGame) {
      player.score = 0;
      player.throws = 0;
      player.c4SetClaims = 0;
      if (wholeGame) {
        player.c4Claims = 0;
        player.gameThrows = 0;
        player.setThrows = 0;
      }
    }

    // the player on turn is the one of the matrix
    syncCurrent() {
      if (!this.connect || this.players.length === 0) return;
      this.currentPlayerIndex = this.connect.current;
      this.currentPlayer = this.players[this.currentPlayerIndex];
      this.currentRound = this.currentRound || 1;
    }

    createSnapshot() {
      if (this._initializing) return;
      super.createSnapshot();
    }

    finishesFor() {
      return [];
    }

    // ------------------------------------------------------------ keys
    // Double / Triple belong to the dart, not to a field number
    setMultiplier(multiplier) {
      if (this.connect && this.connect.mode === C.MODE.SELECT) {
        this.refuse("Choose a field first - press its number (Undo cancels)");
        return;
      }
      super.setMultiplier(multiplier);
    }

    updateMultiplierButtons() {
      const doubleBtn = document.querySelector("#doubleButton");
      const tripleBtn = document.querySelector("#tripleButton");
      if (doubleBtn) doubleBtn.classList.toggle("active", this.currentMultiplier === 2);
      if (tripleBtn) tripleBtn.classList.toggle("active", this.currentMultiplier === 3);
    }

    refuse(text) {
      showStatus(text);
      if (window.ConnectFourView) window.ConnectFourView.shake();
    }

    // value = the number key of the keypad (0-25). The same key is a dart or, while a field is chosen, the number of the field.
    handleThrow(value) {
      if (this.interceptThrow(value)) return;
      this.undoActive = false;
      if (this.pendingWin || this.gameFinished || !this.connect) return; // the result of a leg / set / game is on screen until OK
      const leg = this.connect;
      const players = this.players.length;
      // A choice can resolve an earlier dart. Never record the selection key as a throw.
      const dart = leg.pending || { n: Number(value), m: MULTIPLIER[this.currentMultiplier] || "S" };
      const alreadyClaimed = leg.pending?.claimed?.length ?? 0;
      let result;
      if (leg.mode === C.MODE.SELECT) {
        result = C.selectField(leg, this.connectConfig, players, Number(value), leg.pending.seq);
        if (!result.ok) {
          this.refuse(`Choose a field: press ${C.selectionKeys(leg).join(", ")} (Undo cancels)`);
          return;
        }
      } else {
        if (value === 25 && this.currentMultiplier === 3) {
          this.refuse("Triple 25 is not allowed!");
          this.resetMultiplier();
          return;
        }
        result = C.throwDart(leg, this.connectConfig, players, Number(value), MULTIPLIER[this.currentMultiplier] || "S");
        if (!result.ok) return;
      }
      if (result.type !== "select") this.recordDart(result.player, dart.n, { S: 1, D: 2, T: 3 }[dart.m]);
      window.DartScoratorCommentary?.markDart(this);
      this.resetMultiplier();
      if (result.complete) clearGameAudio();
      const claimed = result.count ?? leg.pending?.claimed?.length ?? 0;
      if (claimed > alreadyClaimed) playEventSound("connect_four_claim", this.players[result.player].name);
      this.afterEvent(result);
    }

    afterEvent(result) {
      if (result.type === "select") {
        // not a dart yet: the game is saved as it is (a reload or another device continues the selection), no undo step
        if (window.DartScoratorActiveGame) window.DartScoratorActiveGame.save(this);
        updatePlayerCards();
        return;
      }
      const player = this.players[result.player];
      player.throws = (player.throws || 0) + 1;
      player.legThrows = (player.legThrows || 0) + 1;
      player.setThrows = (player.setThrows || 0) + 1;
      player.gameThrows = (player.gameThrows || 0) + 1;
      player.playerStats.currentGameThrows += 1;
      if (result.type === "claimed") {
        player.c4Claims = (player.c4Claims || 0) + result.count;
        player.c4SetClaims = (player.c4SetClaims || 0) + result.count;
      }
      this.syncCurrent();
      if (result.complete) {
        this.finishLeg(result.complete);
        return;
      }
      if (this.currentPlayerIndex !== result.player) {
        window.DartScoratorCommentary?.record(this, "turn_completed", { player: result.player });
        window.DartScoratorCommentary?.record(this, "turn_started");
        playEventSound("connect_four_next_player", this.currentPlayer.name);
      }
      this.createSnapshot();
      updatePlayerCards();
    }

    // Undo cancels a field selection (no dart is used up); otherwise it goes one step back like in every game
    undo() {
      if (this.gameFinished) {
        showStatus("The game is over and saved - start a new game");
        return;
      }
      if (this.connect && this.connect.mode === C.MODE.SELECT) {
        C.cancelSelection(this.connect);
        this.resetMultiplier();
        if (window.DartScoratorActiveGame) window.DartScoratorActiveGame.save(this);
        updatePlayerCards();
        return;
      }
      super.undo();
    }

    // ------------------------------------------------------------ leg, set, game
    legsToWin() {
      return C.winsNeeded(this.gameFormat, this.numLegs);
    }

    checkSetWin() {
      return this.currentPlayer.numberOfLegsWon >= this.legsToWin();
    }

    checkGameWin() {
      return this.currentPlayer.numberOfSetsWon >= C.winsNeeded(this.gameFormat, this.numSets);
    }

    finishLeg(kind) {
      const leg = this.connect;
      if (kind === "draw") {
        this.pendingWin = "draw";
        this.pendingWinnerIndex = null;
        this.pendingResult = window.DartScoratorResult.build(this, "draw");
        window.DartScoratorResult.render(this.pendingResult);
        showStatus("The leg is a draw - it is played again");
        this.createSnapshot();
        updatePlayerCards();
        return;
      }
      this.currentPlayerIndex = leg.winner;
      this.currentPlayer = this.players[leg.winner];
      const winner = this.currentPlayer;
      winner.numberOfLegsWon++;
      winner.playerStats.currentNumberOfLegsWon++;
      window.DartScoratorCommentary?.record(this, "leg_won");
      this.players.forEach((player) => {
        player.playerStats.currentNumberOfLegsPlayed++;
        if (player !== winner) player.playerStats.currentNumberOfLegsLost++;
      });
      this.pendingWin = "leg";
      this.pendingWinnerIndex = leg.winner;
      if (this.checkSetWin()) {
        this.handleSetWin();
        return;
      }
      this.pendingResult = window.DartScoratorResult.build(this, "leg");
      window.DartScoratorResult.render(this.pendingResult);
      showStatus(`${winner.name} won the leg!`);
      playEventSound("leg_win", winner.name, { replace: false });
      this.createSnapshot();
      updatePlayerCards();
    }

    handleSetWin() {
      const winner = this.currentPlayer;
      this.pendingWin = "set";
      this.pendingWinnerIndex = this.currentPlayerIndex;
      winner.numberOfSetsWon++;
      winner.playerStats.currentNumberOfSetsWon++;
      window.DartScoratorCommentary?.record(this, "set_won");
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
      playEventSound("set_win", winner.name, { replace: false });
      this.currentSet++;
      this.currentLeg = 1;
      this.players.forEach((player) => {
        player.numberOfLegsWon = 0;
        player.setThrows = 0;
        player.c4SetClaims = 0;
      });
      this.createSnapshot();
      updatePlayerCards();
    }

    async handleGameWin() {
      const winner = this.currentPlayer;
      this.pendingWin = "game";
      this.pendingWinnerIndex = this.currentPlayerIndex;
      this.gameFinished = true;
      const message = `Game Over! ${winner.name} wins!`;
      this.statusMessage = message;
      showStatus(message);
      playEventSound("game_win", winner.name, { replace: false });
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

    // OK of a won leg or of a drawn leg (a drawn leg is played again: same leg number, new matrix, the other player starts)
    startNextLeg() {
      const replay = this.pendingWin === "draw";
      this.beginLeg();
      if (!replay) this.currentLeg++;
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
      const previous = this.currentPlayerIndex;
      const starter = C.nextStarter(this.connect.starter, this.players.length);
      this.connect = C.newLeg(this.connectConfig, this.players.length, starter);
      this.players.forEach((player) => {
        player.legThrows = 0;
        player.throws = 0;
        player.startedLeg = false;
      });
      this.players[starter].startedLeg = true;
      this.currentRound = 1;
      this.resetMultiplier();
      this.syncCurrent();
      if (starter !== previous) playEventSound("connect_four_next_player", this.currentPlayer.name);
    }

    restartLegForFirstPlayer() {
      this.connect.starter = 0;
      this.connect.current = 0;
      this.syncCurrent();
    }

    resetGame() {
      super.resetGame();
      this.connect = C.newLeg(this.connectConfig, Math.max(1, this.players.length), this.gameStarter);
      this.players.forEach((player) => this.resetPlayerCounters(player, true));
      this.syncCurrent();
    }

    // ------------------------------------------------------------ state: snapshots, saved game, resume
    getCurrentState() {
      return Object.assign(super.getCurrentState(), { connect: this.connect });
    }

    restoreState(snapshot) {
      this.connect = JSON.parse(snapshot).connect;
      super.restoreState(snapshot);
      this.syncCurrent();
    }

    syncWinnerModal() {
      const showing = ["leg", "set", "draw"].includes(this.pendingWin) && this.pendingResult;
      if (showing) window.DartScoratorResult.render(this.pendingResult);
      else window.DartScoratorResult.hide();
    }

    // ------------------------------------------------------------ views
    renderConnect() {
      if (window.ConnectFourView && this.connect) window.ConnectFourView.render(this);
    }

    // The state for the displays and the phone keypad (js/liveState.js): the matrix and what the keypad has to do next
    decorateLiveState(state) {
      const leg = this.connect;
      if (!leg) return state;
      const visitOf = (index) => {
        if (leg.current === index) return leg.visit;
        return leg.lastVisit && leg.lastVisit.player === index ? leg.lastVisit.darts : [];
      };
      state.players.forEach((entry, index) => {
        const darts = visitOf(index);
        entry.score = leg.owners.filter((owner) => owner === index).length;
        entry.throws = [0, 1, 2].map((i) => ({ text: darts[i] ? darts[i].text : "", busted: false }));
        entry.round_sum = 0;
        entry.finish = "";
      });
      state.game.type = `Connect Four ${leg.rows}×${leg.columns}`;
      state.game.kind = "connect4";
      state.game.checkin = "";
      state.game.checkout = "";
      state.connect = {
        rows: leg.rows,
        columns: leg.columns,
        labels: leg.cells.map((cell) => C.fieldLabel(cell, this.connectConfig)),
        owners: leg.owners,
        mode: leg.mode,
        current: leg.current,
        dart: leg.dart,
        starter: leg.starter,
        winner: leg.winner,
        draw: leg.draw,
        winLine: leg.winLine,
        pending: leg.pending ? { text: leg.pending.text, candidates: leg.pending.candidates, numbers: C.selectionKeys(leg) } : null,
        prompt: this.promptText(),
      };
      return state;
    }

    promptText() {
      const leg = this.connect;
      if (!leg) return "";
      if (leg.mode === C.MODE.SELECT && leg.pending) return `SELECT FIELD — ${leg.pending.text}`;
      if (leg.mode === C.MODE.COMPLETE) return leg.draw ? "LEG DRAWN" : "LEG COMPLETE";
      return "ENTER DART";
    }

    // The same information for the display of the hardware keypad (js/keyserverConnect.js displayGameDataOnKeyserver)
    keyserverPayload() {
      const leg = this.connect;
      const player = this.players[leg.current];
      if (!player) return null;
      const darts = leg.visit;
      const owned = leg.owners.filter((owner) => owner === leg.current).length;
      const selecting = leg.mode === C.MODE.SELECT && leg.pending;
      return {
        cmd: "displayPlayer",
        playerName: player.name,
        remainingScore: selecting ? `PICK ${C.selectionKeys(leg).join(",")}` : String(owned),
        roundSums: "0",
        box1: selecting ? leg.pending.text : darts[0] ? darts[0].text : "",
        color1: "black",
        box2: darts[1] ? darts[1].text : "",
        color2: "black",
        box3: darts[2] ? darts[2].text : "",
        color3: "black",
      };
    }
  }

  window.ConnectFourGame = ConnectFourGame;
})();
