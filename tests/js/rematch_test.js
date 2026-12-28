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

/** Verify provisional X01 wins, explicit confirmation and rematch payloads. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

/** No destination means no write. Double confirmation and retry preserve one immutable result. */
async function checkRematch() {
  const submitted = [];
  let confirm;
  const context = vm.createContext({
    window: {
      location: {},
      DartScoratorFinish: {
        send(payload) {
          submitted.push(payload);
          return new Promise(resolve => { confirm = resolve; });
        },
      },
    },
    console: { log() {} },
    welcomeKeyserver() {}, announceGameStart() {},
    clearLastDisplayedCards() {}, updatePlayerCards() {}, showStatus() {}, playEventSound() {},
  });
  for (const file of ["GameData", "playerStats"]) {
    vm.runInContext(fs.readFileSync(require.resolve("../../js/" + file + ".js"), "utf8"), context);
  }
  const game = context.gameData = new context.window.GameData();
  context.DartScoratorResult = context.window.DartScoratorResult = {
    build() { return {type:"game"}; }, render() {}, setSave() {}, selection() {}, hide() {},
  };
  game.resetMultiplier = () => {};
  game.createSnapshot = () => {};
  game.players = [{ id: 1, name: "Alpha" }, { id: 2, name: "Bravo" }];
  game.gameInit(501);
  game.gameId = "first";
  game.currentPlayer = game.players[0];
  Object.assign(game.currentPlayer.playerStats, {
    currentTotalGamePoints: 1002, currentGameThrows: 74, currentNumberOfLegsWon: 2,
    currentNumberOfSetsWon: 1, currentSuccessfulCheckouts: 2, currentNumberOf60plus: 5,
  });
  game.handleGameWin();
  game.chooseFinish("3");
  await game.confirmFinish();
  assert.equal(submitted.length,0);
  assert.equal(game.gameFinished,false);
  game.chooseFinish("2");
  game.chooseFinish("1");
  assert.equal(submitted.length,0);
  const saving = game.confirmFinish();
  game.chooseFinish("2");
  game.undo();
  await game.confirmFinish();
  assert.equal(submitted.length,1);
  assert.equal(game.gameId,"first");
  confirm(false);
  await saving;
  assert.equal(game.gameFinished,true);
  assert.equal(game.finishChoice,"1");
  const retry = game.confirmFinish();
  assert.equal(submitted.length,2);
  assert.deepEqual(submitted[0],submitted[1]);
  confirm(true);
  await retry;
  assert.notEqual(game.gameId, "first");
  assert.equal(game.currentPlayerIndex, 1);
  assert.equal(game.players[0].playerStats.allTimeTotalGamePoints, 1002);
  for (const player of game.players) {
    assert.equal(player.numberOfGamesWon, 0);
    for (const [key, value] of Object.entries(player.playerStats)) {
      if (!key.startsWith("current")) continue;
      if (key === "currentGamePlayedAgainst") assert.equal(value.length, 1);
      else assert.equal(Array.isArray(value) ? value.length : value, 0, key);
    }
  }
  game.currentPlayer.score -= 20;
  assert.equal(game.gameFinished, false);
  assert.equal(game.currentPlayer.score, 481);
  assert.equal(submitted[0].players[0].playerStats.currentTotalGamePoints, 1002);
  game.currentPlayer.numberOfGamesWon = 1;
  const second = context.buildFinishPayload();
  assert.equal(second.gameInfo.gameId, game.gameId);
  assert.equal(second.gameInfo.winnerId, 2);
  assert.equal(submitted[0].gameInfo.winnerId, 1);
}

checkRematch().catch(error => { console.error(error); process.exitCode = 1; });

/** Match the exact three fields in any order, including bullseyes and rejected lookalikes. */
function checkSignatures() {
  const GameData = require("../../js/GameData.js");
  for (const [darts, expected] of [
    [[1, 5, 20], "classic"], [[5, "D10", 1], null], [[20, "T20", "D20"], "shanghai"],
    [["D25", "D16", "D25"], "champagne"], [["D25", "T20", "T20"], "big_fish"],
    [["T20", "T20"], null], [[20, 1, 5, 0], null],
  ]) assert.equal(GameData.prototype.signatureVisit.call({ throwListText: darts }), expected);
}
checkSignatures();

/** Replacing an undone dart must reuse its ordinal. Wins see only their own leg, set or game. */
function checkDartHistory() {
  const context = vm.createContext({ window: { location: {} }, console: { log() {} },
    clearLastDisplayedCards() {}, updatePlayerCards() {}, blinkingOff() {}, DartScoratorResult: { hide() {} } });
  for (const file of ["GameData", "dartHeatmap"]) {
    vm.runInContext(fs.readFileSync("js/" + file + ".js", "utf8"), context);
  }
  const game = context.gameData = new context.window.GameData();
  game.players = [{ id: 1, name: "Alpha" }, { id: 2, name: "Bravo" }];
  game.gameInit(501);
  game.recordDart(0, 20, 3);
  const snapshot = JSON.stringify(game.getCurrentState());
  game.recordDart(1, 3, 1);
  game.restoreState(snapshot);
  game.recordDart(1, 0, 3);
  assert.deepEqual(Array.from(game.players[1].playerStats.dartLog[0]), [2, 1, 1, 1, 0, 1]);
  game.currentSet++;
  game.recordDart(0, 20, 2);
  game.currentLeg++;
  game.recordDart(0, 20, 3);
  const bins = type => context.window.DartHeatmap.counts(game.players[0], game, type, 0);
  assert.equal(bins("leg").length, 1);
  assert.equal(bins("set").length, 2);
  assert.equal(bins("game").find(b => b.multiplier === 3).hits, 2);
  game.resetGame();
  assert.equal(bins("game").length, 0);
}
checkDartHistory();

/** Live board scope survives a new game without becoming part of the scoring state. */
function checkLiveHeatmapPreference() {
  let stored = "unsupported";
  let redraws = 0;
  const select = { blur() {} };
  const context = vm.createContext({
    document: { getElementById: () => select },
    localStorage: {
      getItem: () => stored,
      setItem(key, value) {
        assert.equal(key, "x01Heatmap");
        stored = value;
      },
    },
    updatePlayerCards() { redraws++; },
  });
  vm.runInContext(fs.readFileSync("js/playerCards.js", "utf8"), context);
  context.setupLiveHeatmap();
  assert.equal(select.value, "off");
  for (const scope of ["leg", "set", "game", "off"]) {
    select.value = scope;
    select.onchange();
    select.value = "";
    context.setupLiveHeatmap();
    assert.equal(select.value, scope);
  }
  assert.equal(redraws, 4);
}
checkLiveHeatmapPreference();
