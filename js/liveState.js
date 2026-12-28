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
// The live-state API carries the current turn and any pending X01 result to connected displays.
let lastLiveEventId = 0;
let livePublicationSequence = 0;
const liveEventSource = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
/** Recent cues with their enqueue time and optional lifetime, both in milliseconds. */
const liveEvents = [];
let livePushTimer = null;

/** Queue a display cue and remember its age and optional expiry using the scorer's monotonic clock. */
function addLiveEvent(type, text, playerName, extra) {
  if (type === "audio_reset" || type === "commentary_stop") {
    // A display that missed an update should receive the replacement cues only.
    for (let i = liveEvents.length - 1; i >= 0; i--) {
      const eventType = liveEvents[i].event.type;
      if (["commentary_sound", "commentary_stop"].includes(eventType) ||
          (type === "audio_reset" && ["sound", "audio_reset"].includes(eventType))) liveEvents.splice(i, 1);
    }
  }
  const wallTime = Date.now();
  // Keep the numeric ID format for older receivers while keeping IDs unique within this page.
  lastLiveEventId = Math.max(wallTime * 100, lastLiveEventId + 1);
  const event = { id: lastLiveEventId, type, text: text || "", player: playerName || "", ...extra };
  const lifetime = Number.isFinite(event.expiresAt) ? event.expiresAt - wallTime : null;
  liveEvents.push({ event, queuedAt: performance.now(), lifetime });
  if (liveEvents.length > 20) liveEvents.shift();
  pushLiveState();
}

/** Serialize cue ages and remaining lifetimes in milliseconds at publication time. */
function displayEvents() {
  const now = performance.now();
  return liveEvents.map(({ event, queuedAt, lifetime }) => {
    const age = Math.round(now - queuedAt);
    const cue = { ...event, age_ms: age };
    if (lifetime !== null) cue.expires_in_ms = lifetime - age;
    return cue;
  });
}

/** Build the scoreboard and cues; publish tournament player IDs so the bracket can map scores after a bull-off. */
function buildLiveState(active = true) {
  const matchMode = window.DartScoratorMatchMode;
  const players = (gameData.players || []).map((player, index) => {
    const card = player.playerCard[player.playerCard.length - 1];
    const score = card ? card.score : player.score;
    const finishes = gameData.finishesFor(player, score);
    return {
      ...(matchMode?.active ? { id: player.id } : {}),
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
      nine_darter_on: gameData.perfectLegOn(player), // kept for the displays: any perfect leg, not only the nine-darter
      perfect_leg_darts: gameData.perfectLegOn(player) ? gameData.perfectLegDarts() : 0,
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
  const tournament =
    matchMode && matchMode.active && matchMode.data
      ? { id: matchMode.data.tournament.id, name: matchMode.data.tournament.name, round_name: matchMode.data.round_name, board: window.DartScoratorMatch.board }
      : null;

  // A winner can be shown before the scorer commits the result. Share the same choice
  // with the phone controls and the interactive X01 camera overlay.
  const review = gameData.pendingWin === "game" ? {
    choice: gameData.finishChoice, tournament: !!matchMode?.active,
    saving: !!gameData.savingFinish, retry: gameData.gameFinished && !gameData.savingFinish,
  } : null;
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
    // Preserve the winner and statistics before the scorer advances the starter or resets a set.
    ...(/^\d+$/.test(gameData.gameType) && gameData.pendingWin && gameData.pendingResult
      ? { result: { ...gameData.pendingResult, ...review } } : {}),
    finish_review: review,
    finished: !!review || !!gameData.gameFinished,
    bull_off: window.DartScoratorBullOff ? window.DartScoratorBullOff.liveState(gameData) : null, // the open bull-off of the game, or null
    multiplier: gameData.currentMultiplier || 1,
    winner: (review || gameData.gameFinished) && gameData.currentPlayer ? gameData.currentPlayer.name : "",
    controls: {
      ok: (() => {
        const result = gameData.pendingWin;
        const tournamentMatch = Boolean(matchMode && matchMode.active);
        if (result === "leg") return { action: "next_leg", label: "Next leg", enabled: true };
        if (result === "set") return { action: "next_set", label: "Next set", enabled: true };
        if (result === "draw") return { action: "play_again", label: "Play again", enabled: true };
        if (result === "game") {
          const menu = gameData.finishChoice === "2";
          return {
            action: tournamentMatch ? "back_to_board" : menu ? "main_menu" : "new_game",
            label: gameData.gameFinished ? "Retry" : tournamentMatch ? "Back to board" : menu ? "Main menu" : "New game",
            enabled: !gameData.savingFinish && (tournamentMatch || !!gameData.finishChoice),
          };
        }
        if (!gameData.gameFinished && gameData.currentSnapshotIndex < gameData.snapshots.length - 1) {
          return { action: "redo", label: "Redo", enabled: true };
        }
        return { action: "none", label: "OK", enabled: false };
      })(),
    },
    players,
    event_source: liveEventSource,
    events: displayEvents(),
  };
  // Connect Four adds the matrix and the mode of the keypad (js/connectFourGame.js)
  return typeof gameData.decorateLiveState === "function" ? gameData.decorateLiveState(state) : state;
}

/** Keep a replaced tournament scorer's timers and page-exit beacon from sending fresh snapshots. */
function canPublishLiveState() {
  const match = window.DartScoratorMatchMode;
  return !window.DartScoratorGameEnded && (!match?.active || (match.data && !match.blocked))
    && typeof gameData !== "undefined" && gameData && gameData.players;
}

/** Number both fetches and exit beacons in the same order within the scorer's current claim. */
function liveStateEndpoint() {
  const channel = DartScoratorChannel.param("?");
  const scorer = window.DartScoratorMatch ? `&scorer=${encodeURIComponent(window.DartScoratorDevice.id)}` : "";
  const claim = window.DartScoratorMatchMode?.data?.display_claim;
  const sequence = ++livePublicationSequence;
  if (DartScoratorChannel.isMain && !window.DartScoratorMatch) {
    return "live-state?scorer=" + encodeURIComponent(liveEventSource) + "&sequence=" + sequence;
  }
  const order = claim ? `&display_claim=${encodeURIComponent(claim)}&sequence=${sequence}` : "";
  return "live-state" + channel + scorer + order;
}

/** Send the latest scoreboard after a delay and retry a transient publication failure once. */
function scheduleLivePush(delayMs, retry) {
  livePushTimer = setTimeout(async () => {
    livePushTimer = null;
    if (!canPublishLiveState()) return;
    const endpoint = liveStateEndpoint();
    const sequence = livePublicationSequence;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await window.DartScoratorApi.request(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildLiveState()),
        signal: controller.signal,
      });
      if (response.status === 409 && DartScoratorChannel.isMain) {
        const error = await response.json();
        if (error.status === "replaced") window.dispatchEvent(new CustomEvent("activegame-conflict", { detail: error }));
      }
      // An old claim or superseded sequence cannot be repaired by submitting it again.
      if (response.status < 500) return;
    } catch {
      // A connection error or expired deadline can leave the display on the previous score.
    } finally {
      clearTimeout(timeout);
    }
    // Let newer changes publish on their own timer. A retry builds the current state and gets its own sequence.
    if (retry && sequence === livePublicationSequence && livePushTimer === null) scheduleLivePush(1000, false);
  }, delayMs);
}

/** Debounce scoreboard updates triggered by a single change in the game. */
function pushLiveState() {
  clearTimeout(livePushTimer);
  scheduleLivePush(120, true);
}

// Keep the state fresh while nothing happens. Leaving game.html for the main
// screen must not stop an unfinished match: it remains active until resumed,
// replaced, or completed.
setInterval(pushLiveState, 30000);
window.addEventListener("pagehide", () => {
  window.stopGameCommentary?.();
  if (!canPublishLiveState()) return;
  navigator.sendBeacon(
    window.DartScoratorApi.beaconUrl(liveStateEndpoint()),
    new Blob([JSON.stringify(buildLiveState(!gameData.gameFinished))], {
      type: "application/json",
    })
  );
});
