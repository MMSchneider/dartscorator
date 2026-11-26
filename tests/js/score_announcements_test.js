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
  gameData = { speechType: "WAV", wavPath: "audio/" };
  queueAudioFile = (file) => queued.push(file);
  gameData.speechLanguage = "English";
  announce(60);
  gameData.speechLanguage = "Deutsch";
  announce(60);
  gameData.speechLanguage = "Italiano";
  announce(20);
  announce(0);
  announce("0");
`, context);

assert.deepEqual(queued, [
  "audio/en/en-60.wav",
  "audio/en/en-60.wav",
  "audio/en/en-20.wav",
  "audio/events/bust/no score.wav",
  "audio/events/bust/no score.wav",
]);
for (const recording of queued) {
  assert.ok(existsSync(path.join(root, recording)), `Missing recording: ${recording}`);
}
console.log("Score announcement recordings passed");
