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

(function () {
  "use strict";

  const rules = window.AroundWorld;

  class AroundWorldGame extends TargetMatch {
    static from(base) {
      const game = Object.assign(new AroundWorldGame(), base);
      game.gameType = "around";
      game.aroundConfig = rules.normalizeConfig(game.aroundConfig);
      return game;
    }

    get isAroundWorld() {
      return true;
    }

    get legStarter() {
      return this.around.starter;
    }

    prepareLeg(starter) {
      this.around = rules.newLeg(this.aroundConfig, this.players.length, starter);
      this.players.forEach((player) => { player.score = 0; });
    }

    syncCurrent() {
      this.currentPlayerIndex = this.around.current;
      this.currentPlayer = this.players[this.currentPlayerIndex];
      this.currentRound = this.around.round;
    }

    gameInit() {
      this.checkinRule = this.aroundConfig.direction === "descending" ? "20 to 1" : "1 to 20";
      this.checkoutRule = this.aroundConfig.bull ? "Bull finish" : "Numbers only";
      this.gameStartDateTime = new Date().toISOString();
      this.prepareLeg(0);
      super.gameInit(0);
      this.syncCurrent();
    }

    handleThrow(value) {
      if (this.interceptThrow(value)) return;
      if (this.pendingWin || this.gameFinished || !this.currentPlayer) return;
      const number = Number(value);
      const multiplier = this.currentMultiplier;
      if (number === 25 && multiplier === 3) {
        showStatus("Triple Bull is unavailable");
        this.resetMultiplier();
        return;
      }
      const result = rules.throwDart(this.around, number, multiplier);
      if (!result) return;
      this.recordDart(result.player, value, this.currentMultiplier);
      window.DartScoratorCommentary?.markDart(this);
      if (this.undoActive) blinkingOff();
      this.undoActive = false;

      const player = this.players[result.player];
      player.score = this.around.progress[result.player];
      player.legThrows++;
      player.setThrows = (player.setThrows || 0) + 1;
      player.gameThrows++;
      player.playerStats.currentGameThrows++;
      if (result.hit) {
        player.totalSetPoints = (player.totalSetPoints || 0) + 1;
        player.playerStats.currentTotalGamePoints++;
      }

      this.syncCurrent();
      this.resetMultiplier();
      if (this.around.winner !== null) {
        this.finishLeg(this.around.winner);
        return;
      }
      const announceTarget = result.turnComplete || (result.hit && this.aroundConfig.announcements === "target");
      if (announceTarget && this.aroundConfig.announcements !== "off" && ["AI", "WAV", "Hybrid"].includes(this.speechType)) {
        clearGameAudio();
      }
      if (result.hit) playEventSound("around_hit", player.name);
      if (result.turnComplete) {
        window.DartScoratorCommentary?.record(this, "turn_completed", { player: result.player });
        window.DartScoratorCommentary?.record(this, "turn_started");
        playEventSound("around_turn", this.currentPlayer.name);
      }
      if (announceTarget) this.announceTurn(false);
      this.createSnapshot();
      updatePlayerCards();
    }

    announceTurn(replace = true) {
      if (this.aroundConfig.announcements === "off" || this.pendingWin || !this.currentPlayer) return;
      if (!["AI", "WAV", "Hybrid"].includes(this.speechType)) return;
      const target = rules.targetFor(this.around);
      window.announce(target, {
        playerId: this.currentPlayer.id,
        playerName: this.currentPlayer.name,
        targetLabel: rules.label(target),
        replace,
      });
    }

    beginLeg() {
      super.beginLeg();
      this.announceTurn();
    }

    resetSetCounters(player) {
      player.totalSetPoints = 0;
    }

    restartLegForFirstPlayer() {
      this.around.starter = 0;
      this.around.current = 0;
      this.syncCurrent();
    }

    resetGame() {
      super.resetGame();
      this.prepareLeg(this.gameStarter);
      this.players.forEach((player) => {
        for (const key of Object.keys(player.playerStats)) {
          if (key.startsWith("current")) player.playerStats[key] = Array.isArray(player.playerStats[key]) ? [] : 0;
        }
        player.playerStats.currentGamePlayedAgainst = this.players.filter((other) => other !== player).map((other) => other.name);
      });
      this.syncCurrent();
      this.resetMultiplier();
      this.announceTurn();
    }

    getCurrentState() {
      return { ...super.getCurrentState(), around: this.around };
    }

    restoreState(snapshot) {
      this.around = JSON.parse(snapshot).around;
      this.resetMultiplier();
      super.restoreState(snapshot);
      this.syncCurrent();
    }

    decorateLiveState(state) {
      const leg = this.around;
      if (!leg) return state;
      state.game.type = "Around the World";
      state.game.kind = "around";
      state.players.forEach((entry, index) => {
        const visit = rules.visitFor(leg, index);
        const target = rules.targetFor(leg, index);
        entry.score = leg.progress[index];
        entry.round_sum = visit.filter((dart) => dart.hit).length;
        entry.throws = [0, 1, 2].map((i) => ({ text: visit[i]?.text || "", busted: false }));
        entry.finish = target === undefined ? "" : `Aim for ${rules.label(target)}`;
        entry.targets_hit = this.players[index].playerStats.currentTotalGamePoints;
      });
      state.around = leg;
      return state;
    }

    keyserverPayload() {
      if (!this.currentPlayer) return null;
      const darts = rules.visitFor(this.around, this.currentPlayerIndex);
      const target = rules.targetFor(this.around);
      return {
        cmd: "displayPlayer",
        playerName: this.currentPlayer.name,
        remainingScore: target === undefined ? "Done" : rules.label(target),
        roundSums: String(darts.filter((dart) => dart.hit).length),
        box1: darts[0]?.text || "",
        color1: "black",
        box2: darts[1]?.text || "",
        color2: "black",
        box3: darts[2]?.text || "",
        color3: "black",
      };
    }
  }

  window.AroundWorldGame = AroundWorldGame;
})();
