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

/** Verify recorded, AI and hybrid announcements against the shared score voice helpers. */
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const queued = [];
const liveEvents = [];
const synthesisRequests = [];
const context = vm.createContext({
  window: { location: {}, DartScoratorResult: { hide() {} } },
  document: { addEventListener() {}, getElementById() { return null; } },
  console: { log() {}, warn() {} },
  blinkButton() {},
  blinkingOff() {},
  updatePlayerCards2() {},
  pushLiveState() {},
  addLiveEvent: (...args) => liveEvents.push(args),
  AbortController,
  AbortSignal,
  URLSearchParams,
  setTimeout,
  clearTimeout,
  queued,
  synthesisRequests,
});

vm.runInContext(readFileSync(path.join(root, "js/GameData.js"), "utf8"), context);
vm.runInContext(readFileSync(path.join(root, "js/finishes.js"), "utf8"), context);
vm.runInContext("window.DartFinishes = DartFinishes", context);
vm.runInContext(readFileSync(path.join(root, "js/audio.js"), "utf8"), context);
vm.runInContext(readFileSync(path.join(root, "js/game.js"), "utf8"), context);
vm.runInContext(`
  gameData = { speechType: "WAV" };
  soundSettings = { caller: { id: "classic", scores: [0, 20, 60, 501] }, events: [] };
  queueAudioFile = (resolve) => queued.push(resolve(soundSettings));
  gameData.speechLanguage = "English";
  announce(60);
  gameData.speechLanguage = "Deutsch";
  announce(60);
  gameData.speechLanguage = "Italiano";
  announce(20);
  announce(0);
  announce("0");
  soundSettings.caller = { id: "dart", scores: [0, 20, 60] };
  announce(60);
  announce(0);
  announce(501);
`, context);

assert.deepEqual(queued, [
  "audio/packs/classic/scores/60.wav",
  "audio/packs/classic/scores/60.wav",
  "audio/packs/classic/scores/20.wav",
  "audio/packs/classic/scores/0.wav",
  "audio/packs/classic/scores/0.wav",
  "audio/packs/dart/scores/60.wav",
  "audio/packs/dart/scores/0.wav",
  "audio/packs/classic/scores/501.wav",
]);
for (const recording of queued) {
  assert.ok(existsSync(path.join(root, recording)), `Missing recording: ${recording}`);
}

queued.length = 0;
vm.runInContext(`
  soundSettings.caller.after_name_scores = [0, 60];
  announce(60, { playerId: 7 });
  soundSettings.announce_player_names = true;
  announce(60, { playerId: 7 });
  announce(0, { playerId: 7 });
  announce(20, { playerId: 7 });
  announce(501, { playerId: 7 });
  announce(60);
  soundSettings.caller = { id: "classic", scores: [60] };
  announce(60, { playerId: 7 });
`, context);
assert.deepEqual(JSON.parse(JSON.stringify(queued)), [
  "audio/packs/dart/scores/60.wav",
  {
    name: "php/player_name_audio.php?id=7&wav=1",
    followUp: "audio/packs/dart/extras/after_name/60.wav",
    fallback: "audio/packs/dart/scores/60.wav",
  },
  {
    name: "php/player_name_audio.php?id=7&wav=1",
    followUp: "audio/packs/dart/extras/after_name/0.wav",
    fallback: "audio/packs/dart/scores/0.wav",
  },
  "audio/packs/dart/scores/20.wav",
  "audio/packs/classic/scores/501.wav",
  "audio/packs/dart/scores/60.wav",
  "audio/packs/classic/scores/60.wav",
]);

const play = vm.runInContext("playRecordedAnnouncement", context);
(async () => {
  const pair = queued[1];
  for (const [nameResult, expected] of [
    ["ok", [pair.name, pair.followUp]],
    ["error", [pair.name, pair.fallback]],
    ["blocked", [pair.name]],
  ]) {
    const calls = [];
    await play(pair, async file => {
      calls.push(file);
      return file === pair.name ? nameResult : "ok";
    });
    assert.deepEqual(calls, expected);
  }

  // Score two visits through the 501 game, then play the queued recordings
  // after the turn has already returned to the first player.
  queued.length = 0;
  vm.runInContext(`
    gameData = new GameData();
    gameData.players = [{ id: "1", name: "First" }, { id: 7, name: "Second" }];
    gameData.updateKeyserverDisplay = () => {};
    gameData.calculateCheckout = () => {};
    gameData.updateMultiplierButtons = () => {};
    gameData.gameInit();
    soundSettings = {
      caller: { id: "club-caller", scores: [60], after_name_scores: [60] },
      events: [],
      announce_player_names: true,
      output: "auto",
    };
    const recordings = [];
    queueAudioFile = resolve => {
      if (resolve(soundSettings)) recordings.push(resolve);
    };
    for (let dart = 0; dart < 6; dart++) gameData.handleThrow(20);
    refreshSoundSettings = async () => {};
    fetch = async () => ({ ok: true });
    playOnServer = async file => {
      queued.push(["device", file]);
      return file.includes("?id=1&") ? { error: "Error playing audio" } : {};
    };
    playInBrowser = async file => {
      queued.push(["browser", file]);
      return "ok";
    };
  `, context);
  const firstName = "php/player_name_audio.php?id=1&wav=1";
  const secondName = "php/player_name_audio.php?id=7&wav=1";
  const followUp = "audio/packs/club-caller/extras/after_name/60.wav";
  const standalone = "audio/packs/club-caller/scores/60.wav";
  await vm.runInContext("playQueuedFile(recordings[0]).then(() => playQueuedFile(recordings[1]))", context);
  assert.deepEqual(JSON.parse(JSON.stringify(queued)), [
    ["device", firstName],
    ["browser", firstName],
    ["browser", followUp],
    ["browser", secondName],
    ["browser", followUp],
  ]);

  queued.length = 0;
  await vm.runInContext(`
    soundSettings.output = "browser";
    fetch = async () => { throw new Error("HEAD probe failed"); };
    playInBrowser = async file => {
      queued.push(file);
      return file.includes("?id=7&") ? "error" : "ok";
    };
    playQueuedFile(recordings[0]).then(() => playQueuedFile(recordings[1])).then(() => {
      soundSettings.caller.after_name_scores = [];
      return playQueuedFile(recordings[0]);
    });
  `, context);
  assert.deepEqual(queued, [firstName, followUp, secondName, standalone, standalone]);

  queued.length = 0;
  liveEvents.length = 0;
  vm.runInContext(`
    soundSettings.caller.checkout_scores = [40];
    soundSettings.events = [
      { id: "game_start", selected: "default", playback: { path: "start.wav" } },
      { id: "practice_start", selected: "default", playback: { path: "practice.wav" } },
      { id: "x01_next_player", selected: "default", playback: { path: "next.wav" } },
      { id: "checkout", selected: "default" },
      { id: "x01_no_score", selected: "library:miss.wav", playback: { path: "miss.wav" } },
    ];
    queueAudioFile = resolve => queued.push(resolve(soundSettings));
    announceGameStart();
    gameData.players[1].score = 40;
    gameData.currentMultiplier = 3;
    for (let dart = 0; dart < 3; dart++) gameData.handleThrow(0);
    const checkout = soundSettings.events.find(event => event.id === "checkout");
    checkout.selected = "pack:you_require.wav";
    checkout.playback = { id: checkout.selected, path: "you_require.wav" };
    announceCheckout(40);
    checkout.selected = "library:checkout.wav";
    checkout.playback = { id: checkout.selected, path: "checkout.wav" };
    announceCheckout(40);
    checkout.selected = "";
    checkout.playback = null;
    announceCheckout(40);
    gameData.players = [gameData.players[0]];
    gameData.currentPlayerIndex = 0;
    announceGameStart();
  `, context);
  assert.deepEqual(JSON.parse(JSON.stringify(queued)), [
    "start.wav", "miss.wav", "next.wav",
    "audio/packs/club-caller/extras/checkout/you_require_40.wav",
    { intro: "you_require.wav", followUp: "audio/packs/classic/scores/40.wav", fallback: "audio/packs/classic/scores/40.wav" },
    "checkout.wav", null, "practice.wav",
  ]);
  assert.deepEqual(liveEvents.map(([type, , name]) => [type, name]), [
    ["game_start", "First"], ["message", undefined], ["x01_next_player", "Second"], ["practice_start", "First"],
  ]);
  assert.equal(liveEvents[1][1], "First: No score");
  assert.equal(vm.runInContext("gameData.players[0].score", context), 441);
  assert.equal(vm.runInContext("gameData.previousThrows[0].throwListText.join(',')", context), "0,0,0");
  assert.equal(vm.runInContext("gameData.throwStats[0][0].join(',')", context), "3,0,0");

  const perfectLeg = vm.runInContext(`
    gameData = new GameData();
    gameData.players = [{ id: 1, name: "First" }];
    gameData.checkoutRule = "Double";
    gameData.updateKeyserverDisplay = () => {};
    gameData.updateMultiplierButtons = () => {};
    gameData.gameInit();
    const perfect = () => gameData.nineDarterOn(gameData.players[0]);
    const badgeStates = [perfect()];
    gameData.currentMultiplier = 3;
    gameData.handleThrow(17);
    badgeStates.push(perfect()); // T17 can open a nine-darter
    gameData.handleThrow(20);
    badgeStates.push(perfect()); // A single 20 makes it impossible
    gameData.undo();
    badgeStates.push(perfect());
    gameData.undo();
    for (let dart = 0; dart < 6; dart++) {
      gameData.currentMultiplier = 3;
      gameData.handleThrow(20);
      badgeStates.push(perfect()); // Including both visits before checkout range
    }
    const sixDarts = gameData.snapshots[gameData.currentSnapshotIndex];
    gameData.currentMultiplier = 3;
    gameData.handleThrow(20);
    badgeStates.push(perfect()); // 81 with two darts left
    gameData.currentMultiplier = 3;
    gameData.handleThrow(19);
    badgeStates.push(perfect()); // D12 with one dart left
    gameData.handleThrow(0);
    badgeStates.push(perfect()); // Missed the final double
    gameData.restoreState(sixDarts);
    badgeStates.push(perfect());
    gameData.players[0].score = 159; // Bogey number
    badgeStates.push(perfect());
    gameData.players[0].score = 141;
    gameData.checkinRule = "Double";
    badgeStates.push(perfect());
    gameData.checkinRule = "Straight";
    gameData.checkoutRule = "Straight";
    badgeStates.push(perfect());
    badgeStates.join(",");
  `, context);
  assert.equal(perfectLeg, [
    false, true, false, true,
    true, true, true, true, true, true,
    true, true, false, true, false, false, false,
  ].join(","));

  // 301 (6 darts) and 701 (12 darts) have a perfect leg as well; the badge is only for straight-in, double-out
  const otherStarts = vm.runInContext(`
    const results = {};
    for (const [type, darts] of [["301", 6], ["701", 12], ["501", 9]]) {
      gameData = new GameData();
      gameData.gameType = type;
      gameData.players = [{ id: 1, name: "First" }];
      gameData.checkoutRule = "Double";
      gameData.updateKeyserverDisplay = () => {};
      gameData.updateMultiplierButtons = () => {};
      gameData.gameInit();
      const player = gameData.players[0];
      const states = [gameData.perfectLegDarts(), gameData.perfectLegOn(player)];
      gameData.currentMultiplier = 3;
      gameData.handleThrow(20);
      states.push(gameData.perfectLegOn(player)); // T20 keeps the minimum possible
      gameData.handleThrow(1);
      states.push(gameData.perfectLegOn(player)); // a single 1 does not
      results[type] = states.join(",");
    }
    gameData = new GameData();
    gameData.gameType = "301";
    gameData.checkoutRule = "Straight";
    gameData.players = [{ id: 1, name: "First" }];
    gameData.updateKeyserverDisplay = () => {};
    gameData.updateMultiplierButtons = () => {};
    gameData.gameInit();
    gameData.currentMultiplier = 3;
    gameData.handleThrow(20);
    results.straightOut = gameData.perfectLegOn(gameData.players[0]);
    JSON.stringify(results);
  `, context);
  assert.deepEqual(JSON.parse(otherStarts), {
    301: "6,false,true,false", 701: "12,false,true,false", 501: "9,false,true,false", straightOut: false,
  });
  for (const script of ["cricket.js", "targetMatch.js", "cricketGame.js"]) {
    if (script === "cricketGame.js") vm.runInContext("const TargetMatch = window.TargetMatch", context);
    vm.runInContext(readFileSync(path.join(root, "js", script), "utf8"), context);
  }
  liveEvents.length = 0;
  vm.runInContext(`
    gameData = new window.CricketGame();
    gameData.players = [{ id: 1, name: "First" }, { id: 7, name: "Second" }];
    gameData.updateMultiplierButtons = () => {};
    showStatus = () => {};
    gameData.gameInit();
    gameData.handleThrow(25);
    gameData.currentMultiplier = 2;
    gameData.handleThrow(25);
    for (let dart = 0; dart < 4; dart++) gameData.handleThrow(0);
  `, context);
  assert.deepEqual(liveEvents.map(([type, , name]) => [type, name]), [
    ["cricket_bull", "First"], ["cricket_bullseye", "First"], ["cricket_open", "First"],
    ["cricket_turn_end", "Second"], ["cricket_no_score", "Second"], ["cricket_turn_end", "First"],
  ]);

  queued.length = 0;
  const clip = "php/audio/announceScoreAI.php?clip=0123456789abcdef0123456789abcdef";
  context.clip = clip;
  await vm.runInContext(`
    (async () => {
      gameData.speechType = "AI";
      gameData.speechLanguage = "Deutsch";
      const aiQueue = [];
      queueAudioFile = resolve => aiQueue.push(resolve);
      fetch = async (url, request) => {
        synthesisRequests.push([url, request.body.toString()]);
        return { ok: true, json: async () => ({ file: clip }) };
      };
      announce(60);
      queued.push(await aiQueue[0](soundSettings));
      // Autoplay can retry the same announcement without generating it twice.
      queued.push(await aiQueue[0](soundSettings));
      fetch = async () => ({ ok: false, json: async () => ({ error: "Engine unavailable" }) });
      announce(60);
      queued.push(await aiQueue[1](soundSettings));
    })()
  `, context);
  assert.deepEqual(queued, [clip, clip, "audio/packs/club-caller/scores/60.wav"]);
  assert.deepEqual(JSON.parse(JSON.stringify(synthesisRequests)), [
    ["./php/audio/announceScoreAI.php", "text=60+Punkte.&language=Deutsch"],
  ]);

  queued.length = 0;
  vm.runInContext(`
    gameData = { speechType: "off" };
    soundSettings = {
      caller: { id: "club-caller", scores: [60], after_name_scores: [60] },
      events: [{ id: "game_start", selected: "library:start.wav", playback: { path: "start.wav" } }],
      announce_player_names: true,
      x01_sound: { score_mode: "WAV", player_names: false, muted_events: ["x01_no_score", "checkout", "game_start"] },
    };
    queueAudioFile = resolve => queued.push(resolve(soundSettings));
    announce(60, { playerId: 7 });
    announce(0, { eventId: "x01_no_score" });
    announceCheckout(40);
    playEventSound("game_start");
    soundSettings.x01_sound.score_mode = "AI";
    announce(0, { eventId: "x01_no_score" });
    soundSettings.x01_sound.score_mode = "off";
    gameData.speechType = "WAV";
    announce(60);
    gameData.isCricket = true;
    playEventSound("game_start");
    announce(60);
  `, context);
  assert.deepEqual(queued, [
    "audio/packs/club-caller/scores/60.wav", null, null, null, null, null,
    "start.wav", "audio/packs/club-caller/scores/60.wav",
  ]);

  queued.length = 0;
  vm.runInContext(`
    announceDart(20, 3);
    soundSettings.x01_sound.announce_darts = true;
    announceDart(20, 3); // Cricket remains unchanged.
    gameData.isCricket = false;
    announceDart(20, 3);
    announceDart(0, 1);
    announceDart(12, 2);
    soundSettings.x01_sound.score_mode = "WAV";
    announce(0); // Keep the separate zero-point visit call.
  `, context);
  assert.deepEqual(queued, [
    "audio/packs/club-caller/scores/60.wav", "audio/packs/classic/extras/x01/miss.wav", "audio/packs/classic/scores/24.wav",
    "audio/packs/classic/scores/0.wav",
  ]);

  queued.length = 0;
  vm.runInContext(`
    soundSettings.events = [
      { id: "x01_dart_impact", selected: "default", playback: { path: "impact.wav" } },
      { id: "x01_board_clear", selected: "library:bell.wav", playback: { path: "bell.wav" } },
    ];
    soundSettings.x01_sound.announce_darts = false;
    playBoardCue("x01_dart_impact");
    announceDart(20, 3);
    soundSettings.x01_sound.announce_darts = true;
    playBoardCue("x01_dart_impact");
    announceDart(20, 3);
    playBoardCue("x01_board_clear");
    soundSettings.x01_sound.muted_events.push("x01_board_clear", "x01_dart_impact");
    playBoardCue("x01_board_clear");
    playBoardCue("x01_dart_impact");
  `, context);
  assert.deepEqual(queued, ["impact.wav", "impact.wav", "audio/packs/club-caller/scores/60.wav", "bell.wav"]);

  const requestsBeforeHybrid = synthesisRequests.length;
  await vm.runInContext(`
    (async () => {
      gameData = { speechType: "AI", speechLanguage: "English", currentPlayer: { id: 7, name: "Mike" } };
      soundSettings = { caller: { id: "classic", scores: [60] }, events: [] };
      const speechQueue = [];
      queueAudioFile = resolve => speechQueue.push(resolve);
      fetch = async (url, request) => {
        if (request.method === "HEAD") return { ok: false };
        synthesisRequests.push(request.body.get("text"));
        return { ok: true, json: async () => ({ file: clip }) };
      };
      playEventSound("x01_next_player", "Mike");
      announce(60, { playerId: 7, playerName: "Mike" });
      announceCheckout(40);
      for (const resolve of speechQueue.splice(0)) await resolve(soundSettings);

      gameData.speechType = "Hybrid";
      soundSettings.events = [{ id: "bust", selected: "library:custom.wav", playback: { path: "custom.wav" } }];
      playEventSound("x01_next_player", "Mike");
      announce(60, { playerId: 7, playerName: "Mike" });
      playEventSound("bust", "Mike");
      for (const resolve of speechQueue) queued.push(await resolve(soundSettings));
    })()
  `, context);
  assert.deepEqual(synthesisRequests.slice(requestsBeforeHybrid), [
    "Mike is the next player.", "Mike scores 60.", "Mike needs 40 to finish.", "Mike.",
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(queued.slice(-3))), [
    { intro: clip, followUp: "audio/library/nextPlayer.wav", fallback: "audio/library/nextPlayer.wav" },
    { intro: clip, followUp: "audio/packs/classic/scores/60.wav", fallback: "audio/packs/classic/scores/60.wav" },
    "custom.wav",
  ]);
  console.log("Score announcement recordings passed");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
