const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const queued = [];
const context = vm.createContext({
  GameData: class {},
  document: { addEventListener() {} },
  console: { log() {} },
  queued,
});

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
  console.log("Score announcement recordings passed");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
