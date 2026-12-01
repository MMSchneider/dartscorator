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

// Publishes the state of the running game for the beamer display (display.html).
// The state is posted to php/live_state.php after every change; display pages read it from there.
let liveEventCounter = 0;
const liveEvents = [];
let livePushTimer = null;

// Notable moments (180, bust, leg won, ...) and status messages, shown as animations on the display
function addLiveEvent(type, text, playerName, extra) {
  if (type === "audio_reset" || type === "commentary_stop") {
    // A display that missed an update should receive the replacement cues only.
    for (let i = liveEvents.length - 1; i >= 0; i--) {
      const eventType = liveEvents[i].type;
      if (["commentary_sound", "commentary_stop"].includes(eventType) ||
          (type === "audio_reset" && ["sound", "audio_reset"].includes(eventType))) liveEvents.splice(i, 1);
    }
  }
  liveEvents.push(
    Object.assign(
      {
        id: Date.now() * 100 + (liveEventCounter++ % 100),
        type,
        text: text || "",
        player: playerName || "",
      },
      extra
    )
  );
  if (liveEvents.length > 20) liveEvents.shift();
  pushLiveState();
}

function buildLiveState(active = true) {
  const players = (gameData.players || []).map((player, index) => {
    const card = player.playerCard[player.playerCard.length - 1];
    const score = card ? card.score : player.score;
    const finishes = gameData.finishesFor(player, score);
    return {
      name: player.name,
      score,
      active: gameData.currentPlayerIndex === index,
      started_leg: !!player.startedLeg,
      round_sum: card ? card.roundSum || 0 : 0,
      throws: [1, 2, 3].map((n) => ({
        text: card ? card.throws[`throw${n}Text`] ?? "" : "",
        busted: card ? !!card.throws[`throw${n}busted`] : false,
      })),
      finish: finishes && finishes.length > 0 ? finishes[0] : "",
      nine_darter_on: gameData.nineDarterOn(player),
      sets: player.numberOfSetsWon || 0,
      legs: player.numberOfLegsWon || 0,
      leg_average: player.legAverage || 0,
      set_average: player.setAverage || 0,
      game_average: player.gameAverage || 0,
      darts: player.legThrows || 0,
      checkouts: player.successfulCheckouts || 0,
      checkout_opportunities: player.checkoutOpportunities || 0,
      checkout_quote: player.checkoutQuote || 0,
      highest: player.highestTotal || 0,
      n180: player.numberOf180s || 0,
      n140: player.numberOf140s || 0,
      n100: player.numberOf100plus || 0,
    };
  });

  // a match of a tournament tells the displays where it belongs (js/matchMode.js)
  const matchMode = window.DartScoratorMatchMode;
  const tournament =
    matchMode && matchMode.active && matchMode.data
      ? { id: matchMode.data.tournament.id, name: matchMode.data.tournament.name, round_name: matchMode.data.round_name, board: window.DartScoratorMatch.board }
      : null;

  const state = {
    active,
    tournament,
    game_id: gameData.gameId || "",
    game: {
      type: gameData.gameType,
      format: gameData.gameFormat,
      sets: gameData.numSets,
      legs: gameData.numLegs,
      checkin: gameData.checkinRule,
      checkout: gameData.checkoutRule,
      set: gameData.currentSet,
      leg: gameData.currentLeg,
      round: gameData.currentRound,
    },
    finished: !!gameData.gameFinished,
    multiplier: gameData.currentMultiplier || 1,
    winner: gameData.gameFinished && gameData.currentPlayer ? gameData.currentPlayer.name : "",
    controls: {
      ok: (() => {
        const result = gameData.pendingWin;
        const tournamentMatch = Boolean(matchMode && matchMode.active);
        if (result === "leg") return { action: "next_leg", label: "Next leg", enabled: true };
        if (result === "set") return { action: "next_set", label: "Next set", enabled: true };
        if (result === "draw") return { action: "play_again", label: "Play again", enabled: true };
        if (result === "game") {
          return {
            action: tournamentMatch ? "back_to_board" : "new_game",
            label: tournamentMatch ? "Back to board" : "New game",
            enabled: true,
          };
        }
        if (!gameData.gameFinished && gameData.currentSnapshotIndex < gameData.snapshots.length - 1) {
          return { action: "redo", label: "Redo", enabled: true };
        }
        return { action: "none", label: "OK", enabled: false };
      })(),
    },
    players,
    events: liveEvents,
  };
  // Connect Four adds the matrix and the mode of the keypad (js/connectFourGame.js)
  return typeof gameData.decorateLiveState === "function" ? gameData.decorateLiveState(state) : state;
}

function pushLiveState() {
  clearTimeout(livePushTimer);
  livePushTimer = setTimeout(() => {
    if (window.DartScoratorGameEnded) return; // a deleted game must not reappear on the display
    if (typeof gameData === "undefined" || !gameData || !gameData.players) return;
    try {
      window.DartScoratorApi.request("live-state" + DartScoratorChannel.param("?"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildLiveState()),
        keepalive: true,
      }).catch(() => {});
    } catch (error) {
      console.error("Could not publish the live state:", error);
    }
  }, 120);
}

// Keep the state fresh while nothing happens. Leaving game.html for the main
// screen must not stop an unfinished match: it remains active until resumed,
// replaced, or completed.
setInterval(pushLiveState, 30000);
window.addEventListener("pagehide", () => {
  window.stopGameCommentary?.();
  if (window.DartScoratorGameEnded) return;
  if (typeof gameData === "undefined" || !gameData || !gameData.players) return;
  navigator.sendBeacon(
    window.DartScoratorApi.beaconUrl("live-state" + DartScoratorChannel.param("?")),
    new Blob([JSON.stringify(buildLiveState(!gameData.gameFinished))], {
      type: "application/json",
    })
  );
});
