const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const flush = () => new Promise((resolve) => setImmediate(resolve));

function fixture(script) {
  let now = 1700000000000;
  let nextTimer = 0;
  const timers = new Map();
  const played = [];
  const paused = [];
  const liveEvents = [];

  class Audio extends EventTarget {
    constructor(src) {
      super();
      this.src = src;
    }
    async play() {
      this.ended = false;
      played.push({ src: this.src, audio: this });
    }
    pause() { paused.push(this.src); }
    finish() {
      this.ended = true;
      this.dispatchEvent(new Event("ended"));
    }
    removeAttribute() { this.src = ""; }
    load() { this.ended = false; }
  }

  const context = vm.createContext({
    Audio,
    AbortController,
    Date: { now: () => now },
    GameData: class {},
    window: {},
    document: { addEventListener() {} },
    addLiveEvent: (...args) => liveEvents.push(args),
    setTimeout: (callback, delay) => {
      timers.set(++nextTimer, { callback, at: now + delay });
      return nextTimer;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  const run = (code) => vm.runInContext(code, context);
  run(readFileSync(path.join(__dirname, "../../js", script), "utf8"));
  return {
    run, played, paused, liveEvents, now: () => now,
    track: () => played.map(({ src }) => src),
    advance(ms) {
      now += ms;
      for (const [id, { callback, at }] of timers) {
        if (at <= now) {
          timers.delete(id);
          callback();
        }
      }
    },
  };
}

async function gameAudio() {
  const game = fixture("game.js");
  game.run('refreshSoundSettings = async () => {}; soundSettings = { output: "browser", display_sound: true };');
  game.run('queueAudioFile(() => ({ intro: "name.wav", followUp: "old-score.wav", fallback: "fallback.wav" }));');
  game.run('queueAudioFile(() => "old-checkout.wav");');
  await flush();
  assert.deepEqual(game.track(), ["name.wav"]);

  game.run('clearGameAudio(); queueAudioFile(() => "new-score.wav");');
  await flush();
  assert.deepEqual(game.track(), ["name.wav", "new-score.wav"]);
  assert.deepEqual(game.paused, ["name.wav"]);
  assert.deepEqual(game.liveEvents.map(([type]) => type), ["sound", "audio_reset", "sound"]);
  game.played[0].audio.finish();

  game.run('queueAudioFile(() => "expired.wav");');
  game.advance(10001);
  game.played[1].audio.finish();
  await flush();
  game.advance(500);
  assert.deepEqual(game.track(), ["name.wav", "new-score.wav"]);

  game.run('let resolveOld; queueAudioFile(() => new Promise(resolve => { resolveOld = resolve; }));');
  await flush();
  game.run('clearGameAudio(); queueAudioFile(() => "latest.wav"); resolveOld("late-generation.wav");');
  await flush();
  assert.deepEqual(game.track(), ["name.wav", "new-score.wav", "latest.wav"]);
}

function displayAudio() {
  const display = fixture("displayAudio.js");
  const audio = display.run("window.DartScoratorDisplayAudio");
  const event = (file, age = 0) => ({ id: (display.now() - age) * 100, text: "audio/" + file + ".wav" });
  audio.play(event("stale", 10001), "1");
  audio.play({ ...event("old-score"), introAudio: "audio/intro.wav", fallbackAudio: "audio/fallback.wav" }, "1");
  audio.play(event("old-checkout"), "1");
  audio.play(event("other-board"), "2");
  audio.stop("1");
  audio.play(event("new-score"), "1");
  assert.deepEqual(display.track(), ["audio/intro.wav", "audio/other-board.wav"]);
  assert.deepEqual(display.paused, ["audio/intro.wav"]);
  display.played[1].audio.finish();
  assert.deepEqual(display.track(), ["audio/intro.wav", "audio/other-board.wav", "audio/new-score.wav"]);

  audio.play(event("expired-in-queue"), "1");
  display.advance(10001);
  display.played[2].audio.finish();
  assert.equal(display.track().length, 3);
}

gameAudio().then(() => {
  displayAudio();
  console.log("Audio interruption, queue expiry, and independent display boards passed");
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
