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

// Match lifecycle shared by games that advance through targets instead of counting down an X01 score.
(function () {
  "use strict";

  const winsNeeded = (format, count) => (format === "Best of" ? Math.ceil(Number(count) / 2) : Number(count));

  class TargetMatch extends GameData {
    finishesFor() {
      return [];
    }

    legsToWin() {
      return winsNeeded(this.gameFormat, this.numLegs);
    }

    checkSetWin() {
      return this.currentPlayer.numberOfLegsWon >= this.legsToWin();
    }

    checkGameWin() {
      return this.currentPlayer.numberOfSetsWon >= winsNeeded(this.gameFormat, this.numSets);
    }

    finishLeg(winnerIndex) {
      this.currentPlayerIndex = winnerIndex;
      this.currentPlayer = this.players[winnerIndex];
      const winner = this.currentPlayer;
      winner.numberOfLegsWon++;
      winner.playerStats.currentNumberOfLegsWon++;
      this.players.forEach((player) => {
        player.playerStats.currentNumberOfLegsPlayed++;
        if (player !== winner) player.playerStats.currentNumberOfLegsLost++;
      });
      window.DartScoratorCommentary?.record(this, "leg_won");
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
      playEventSound("set_win", winner.name);
      this.currentSet++;
      this.currentLeg = 1;
      this.players.forEach((player) => {
        player.numberOfLegsWon = 0;
        player.setThrows = 0;
        this.resetSetCounters(player);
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
      this.writeGameStats?.();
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
      const starter = (this.legStarter + 1) % this.players.length;
      this.prepareLeg(starter);
      this.players.forEach((player) => {
        player.legThrows = 0;
        player.throws = 0;
        player.startedLeg = false;
      });
      this.players[starter].startedLeg = true;
      this.syncCurrent();
      this.resetMultiplier();
    }
  }

  window.TargetMatch = TargetMatch;
})();
