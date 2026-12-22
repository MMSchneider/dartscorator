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

// Verify score and commentary playback, cancellation and ordering across independent boards.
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

async function gameCommentaryPriority() {
  const game = fixture("game.js");
  game.run('refreshSoundSettings = async () => {}; soundSettings = { output: "browser", display_sound: true };');
  game.run('queueAudioFile(() => "score.wav");');
  await flush();
  const remark = "commentary-api/audio/" + "a".repeat(64) + ".wav";
  const startRemark = () => game.run('window.playGameCommentary(' + JSON.stringify(remark) + ', { volume: 50, remote: "both" }, Date.now() + 5000, () => true)');
  assert.equal(await startRemark(), "busy");
  game.played[0].audio.finish();
  await flush();
  game.advance(500);
  const result = startRemark();
  await flush();
  assert.equal(game.played[1].audio.volume, 0.25);
  assert.deepEqual(game.track(), ["score.wav", remark]);
  game.run('queueAudioFile(() => "new-score.wav");');
  assert.equal(await result, "cancelled");
  await flush();
  assert.deepEqual(game.paused, [remark]);
  assert.deepEqual(game.track(), ["score.wav", remark, "new-score.wav"]);
  assert.deepEqual(game.liveEvents.map(([type]) => type), ["sound", "commentary_sound", "commentary_stop", "sound"]);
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

function displayCommentaryPriority() {
  const display = fixture("displayAudio.js");
  const audio = display.run("window.DartScoratorDisplayAudio");
  const remark = "commentary-api/audio/" + "f".repeat(64) + ".wav";
  const original = { id: display.now() * 100, type: "sound", text: "audio/score.wav" };
  const comment = { id: original.id + 1, type: "commentary_sound", text: remark, expiresAt: display.now() + 5000 };
  audio.play(original, "other-board");
  audio.play(comment, "current-board");
  assert.deepEqual(display.track(), ["audio/score.wav"]);
  display.played[0].audio.finish();
  assert.deepEqual(display.track(), ["audio/score.wav", remark]);
  audio.stopCommentary("other-board");
  assert.deepEqual(display.paused, []);
  audio.play({ ...original, text: "audio/next-turn.wav" }, "other-board");
  assert.deepEqual(display.paused, [remark]);
  audio.play(comment, "current-board");
  audio.stopCommentary("current-board");
  display.played[2].audio.finish();
  assert.deepEqual(display.track(), ["audio/score.wav", remark, "audio/next-turn.wav"]);
}

/** Check handoff, replay, and the relative playback budget with independent scorer and display clocks. */
function displayCueOrdering() {
  const reader = fixture("liveDisplayEvents.js").run("window.DartScoratorLiveEvents.create()");
  const initial = { event_source: "first", updated_at: 1700000000, events: [{ id: 170000000000000 }] };
  assert.equal(reader(initial, initial.updated_at).events.length, 0);
  const lowerId = 169999994000000;
  const newCue = { id: lowerId, type: "sound", text: "audio/new-scorer.wav", age_ms: 10 };
  const changed = { ...initial, event_source: "replacement", events: [newCue, newCue] };
  const handoff = reader(changed, initial.updated_at + 1);
  assert.equal(handoff.sourceChanged, true);
  assert.equal(handoff.events.length, 1);
  assert.equal(handoff.events[0].age_ms, 1010);
  assert.equal(reader(changed, initial.updated_at + 1).events.length, 0);
  assert.equal(reader({ ...changed, events: [{ ...newCue, id: lowerId - 1 }] }).events.length, 0);
  assert.equal(reader(initial, initial.updated_at + 1).events.length, 0);

  const otherBoard = fixture("liveDisplayEvents.js").run("window.DartScoratorLiveEvents.create()");
  otherBoard({ ...changed, events: [] });
  assert.equal(otherBoard(changed).events.length, 1);
  const legacy = fixture("liveDisplayEvents.js").run("window.DartScoratorLiveEvents.create()");
  const legacyCue = { id: 170000000000001 };
  legacy({ game_id: "one", events: [legacyCue] });
  assert.equal(legacy({ game_id: "two", events: [legacyCue] }).events.length, 0);

  const display = fixture("displayAudio.js");
  const audio = display.run("window.DartScoratorDisplayAudio");
  audio.play(handoff.events[0], "1");
  assert.deepEqual(display.track(), ["audio/new-scorer.wav"]);
  display.played[0].audio.finish();
  const expired = reader({ ...changed, events: [{ ...newCue, id: lowerId + 1 }] }, initial.updated_at + 10);
  audio.play(expired.events[0], "1");
  assert.equal(display.track().length, 1);
  const { events: [remark] } = reader({ ...changed, events: [{
    id: lowerId + 2, type: "commentary_sound", text: "commentary-api/audio/" + "a".repeat(64) + ".wav",
    age_ms: 10, expiresAt: display.now() - 60000, expires_in_ms: 1200,
  }] }, initial.updated_at + 1);
  assert.equal(remark.expires_in_ms, 200);
  audio.play(remark, "1");
  assert.equal(display.track().length, 2);
}

/** A muted board can still play commentary and cannot silence the other scorer. */
async function splitAudio() {
  const muted = fixture("game.js");
  const audible = fixture("game.js");
  for (const board of [muted, audible]) {
    board.run(`refreshSoundSettings = async () => {};
      soundSettings = { output: "browser" };
      window.boardMix = { level: 100, sound: true, commentary: false, route() {} };`);
  }
  muted.run("window.boardMix.sound = false; window.boardMix.commentary = true;");
  const remark = 'window.playGameCommentary("voice.wav", { volume: 60 }, Date.now() + 5000, () => true)';
  assert.equal(await audible.run(remark), "skip");
  const playback = muted.run(remark);
  await flush();
  for (const board of [muted, audible]) board.run('queueAudioFile(() => "score.wav");');
  await flush();
  assert.deepEqual(muted.track(), ["voice.wav"]);
  assert.deepEqual(muted.paused, []);
  assert.deepEqual(audible.track(), ["score.wav"]);
  muted.played[0].audio.finish();
  await playback;
}

gameAudio().then(gameCommentaryPriority).then(splitAudio).then(() => {
  displayAudio();
  displayCommentaryPriority();
  displayCueOrdering();
  console.log("Audio interruption, queue expiry, independent boards, and scorer clock skew passed");
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
