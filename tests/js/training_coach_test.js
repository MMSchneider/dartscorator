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

/** Exercise actual practice speech, cancellation and queue priority with a simulated local synthesizer. */
"use strict";
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const engine = require("../../js/trainingStarter.js");
const flush = () => new Promise(resolve=>setImmediate(resolve));

/** Deliver even cancelled requests to exercise stale response checks independently of browser aborts. */
async function verify() {
  let now = 100000, fail = false, blocked = false;
  const requests = [], played = [], stopped = [], status = [];
  const sound = {volume:50, training_tts_voice:"de_DE-thorsten-high",x01_sound:{muted_events:[]}};
  const game = {speechType:"AI",speechLanguage:"Deutsch"};
  const file = "php/audio/announceScoreAI.php?clip="+"a".repeat(32);
  const window = {TrainingStarter:engine};
  const context = vm.createContext({
    window, AbortController, URLSearchParams, Date:{now:()=>now}, setTimeout, clearTimeout,
    document:{addEventListener() {}},
    Audio:class extends EventTarget {
      async play() {
        if (blocked) throw new DOMException("blocked","NotAllowedError");
        played.push([this.src,this.volume]);
        this.ended = false;
      }
      pause() { stopped.push(this.src); }
      removeAttribute() {}
      load() {}
    },
    fetch:async (url,options) => {
      if (fail) throw new Error("offline");
      if (!options.method) return {ok:true,json:()=>url.includes("sounds.php") ? sound : game};
      assert.equal(options.body.get("action"),"training");
      return new Promise(resolve=>requests.push({text:options.body.get("text"),signal:options.signal,
        deliver:()=>resolve({ok:true,json:()=>({file})})}));
    },
  });
  for (const name of ["audio","displayAudio","trainingCoach"])
    vm.runInContext(fs.readFileSync(path.join(__dirname,"../../js/"+name+".js"),"utf8"),context);
  const coach = window.TrainingCoach.create(value=>status.push(value));
  const audio = window.DartScoratorDisplayAudio;
  const update = async (target,drill="double") => {
    coach.update({drill},{target,rounds:[],checkout:drill==="pressure"},0);
    await flush();
  };
  await update("D16");
  assert.equal(requests[0].text,"Doppel 16.");
  await update("D8");
  assert.equal(requests.length,1);
  assert.ok(requests[0].signal.aborted);
  requests[0].deliver();
  await flush();
  assert.equal(played.length,0);

  now += 3000;
  await update("D4");
  requests.at(-1).deliver();
  await flush();
  assert.deepEqual(played,[[file,0.25]]);
  await update("D4");
  assert.equal(played.length,1);
  audio.play({type:"sound",text:"audio/checkout.wav"});
  assert.deepEqual(stopped,[file]);
  assert.equal(played.at(-1)[0],"audio/checkout.wav");
  coach.reset();
  await update("D4");
  assert.equal(requests.length,2);
  assert.equal(played.length,2);
  audio.stop();
  coach.reset();
  await update("D4");
  assert.equal(played.length,3);
  assert.equal(requests.length,2);
  coach.reset();

  sound.training_tts_voice = "af_heart";
  sound.score_tts_voice = "de_DE-thorsten-high";
  await update("D4");
  assert.equal(requests.at(-1).text,"Double 4.");
  coach.cancel();
  requests.at(-1).deliver();
  await flush();
  assert.equal(played.length,3);
  coach.reset();
  await update(61,"pressure");
  assert.equal(requests.at(-1).text,"61 remaining.");
  now += 12001;
  requests.at(-1).deliver();
  await flush();
  assert.equal(played.length,3);
  const count = requests.length;
  sound.training_tts_voice = "off";
  coach.reset();
  await update("D16");
  assert.equal(status.at(-1),true);
  sound.training_tts_voice = "af_heart";
  game.speechType = "off";
  sound.volume = 0;
  coach.reset();
  await update("D16");
  sound.volume = 50;
  sound.x01_sound.muted_events.push("checkout");
  coach.reset();
  await update(32,"pressure");
  assert.equal(requests.at(-1).text,"32 remaining.");
  fail = true;
  coach.reset();
  await update("T20","triple");
  assert.equal(requests.length,count+1);
  fail = false;
  blocked = true;
  coach.reset();
  await update("T20","triple");
  assert.equal(requests.at(-1).text,"Treble 20.");
  requests.at(-1).deliver();
  await flush();
  assert.equal(status.at(-1),true);
  blocked = false;
  audio.unlock();
  assert.equal(played.length,3);
  coach.reset();
  coach.update({drill:"pressure"},{target:62,rounds:[],checkout:true},0,"Alice");
  await flush();
  assert.equal(requests.at(-1).text,"Alice. 62 remaining.");
  const old = requests.at(-1);
  coach.reset();
  coach.update({drill:"pressure"},{target:62,rounds:[],checkout:true},0,"Bob");
  await flush();
  assert.ok(old.signal.aborted);
  assert.equal(requests.at(-1).text,"Bob. 62 remaining.");
  coach.reset();
  old.deliver();
  requests.at(-1).deliver();
  await flush();
  assert.equal(played.length,3);

  // A CPU-generated clip can take longer than four seconds on the board host.
  coach.reset();
  await update("D12");
  now += 6000;
  requests.at(-1).deliver();
  await flush();
  assert.equal(played.length,4);
  assert.equal(status.at(-1),false);
  coach.reset();
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
