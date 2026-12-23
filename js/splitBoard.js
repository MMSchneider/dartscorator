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

// Two independent scoring pages share a tournament screen and a browser audio mixer.
(() => {
  "use strict";
  const root = document.getElementById("b-root");
  const esc = window.TournamentView.esc;
  let page = 0, selected = null, opening = false;
  const pageSize = 8;

  /** Render the shell once. CSS ordering preserves browsing contexts and keypad ownership. */
  function mount({ tournament }) {
    const pair = new URLSearchParams(location.search).get("split").split(",").map(Number);
    if (pair.length !== 2 || pair[0] === pair[1] ||
        pair.some(n => !Number.isInteger(n) || n < 1 || n > tournament.boards)) return false;
    if (window.splitMixer) return true;
    const mixers = window.splitMixer = new Map();
    window.DartScoratorUIScale.enterSplitView();
    document.body.classList.add("split-host");
    document.getElementById("b-heading").textContent = tournament.name;
    document.querySelector(".app-nav").insertAdjacentHTML("afterbegin", `
      <button class="btn btn-outline-primary" id="swap">⇄ Switch sides</button>
      <button class="btn btn-outline-primary" id="mix">Audio</button>`);
    root.innerHTML = pair.map(n => `<section class="lane">
      <h2>Board ${n}</h2><iframe data-split-board="${n}" title="Board ${n}" allow="autoplay"></iframe></section>`).join("") +
      `<dialog class="mix-panel"><h2>Board audio</h2>
      <p>Shared stereo uses your usual output. Split speakers use browser audio. Commentary needs a configured voice.</p>
      ${pair.map(n => `<fieldset><legend>Board ${n}</legend>
        <label><input type="checkbox" name="sound" checked> Sound</label>
        <label><input type="checkbox" name="commentary"> Commentary</label>
        <label>Volume <input type="range" min="0" max="100" value="100"><output>100%</output></label>
      </fieldset>`).join("")}
      <label><input type="checkbox" id="pan"> Route each board to its side’s speaker</label>
      <form method="dialog"><button class="btn btn-primary">Done</button></form></dialog>`;
    const dialog = root.querySelector("dialog");
    const pan = dialog.querySelector("#pan");
    let context, reversed = false;
    // Create the graph on a user gesture. Shared stereo also works without Web Audio.
    document.getElementById("mix").onclick = () => {
      if (window.AudioContext && !context) context = new AudioContext();
      context?.resume();
      pan.disabled = !context?.createStereoPanner;
      dialog.showModal();
    };
    document.getElementById("swap").onclick = () => {
      reversed = !reversed;
      root.classList.toggle("reversed", reversed);
      mixers.forEach(m => m.update());
    };
    pan.onchange = async () => {
      if (pan.checked) await context.resume();
      mixers.forEach(m => m.update());
    };
    root.querySelectorAll("iframe").forEach((frame, i) => {
      const field = dialog.querySelectorAll("fieldset")[i];
      const slider = field.querySelector("[type=range]");
      const clips = new Set();
      const mix = {
        sound: true, commentary: false,
        /** Percentage of the configured output level, also sent to the host speaker. */
        get level() { return slider.valueAsNumber; },
        /** Separate speakers require a browser audio graph. */
        get directional() { return pan.checked; },
        /** Track live clips so changing gain or swapping sides also affects an ongoing call. */
        route(audio) {
          const clip = { audio, volume: audio.volume };
          clips.add(clip);
          mix.update();
          return () => {
            clips.delete(clip);
            clip.source?.disconnect();
            clip.panner?.disconnect();
          };
        },
        /** Pan follows the physical half while gain follows the board. */
        update() {
          for (const clip of clips) {
            clip.audio.volume = clip.volume * (mix.level / 100) ** 2;
            if (pan.checked && !clip.source && context?.state === "running") {
              clip.source = context.createMediaElementSource(clip.audio);
              clip.panner = context.createStereoPanner();
              clip.source.connect(clip.panner).connect(context.destination);
            }
            if (clip.panner) clip.panner.pan.value = pan.checked ? ((i === 0) !== reversed ? -1 : 1) : 0;
          }
        },
      };
      mixers.set(pair[i], mix);
      slider.oninput = () => {
        field.querySelector("output").value = slider.value + "%";
        mix.update();
      };
      field.querySelectorAll("[name]").forEach(input => {
        input.onchange = () => {
          mix[input.name] = input.checked;
          const scorer = frame.contentWindow;
          if (input.name === "sound" && !input.checked) scorer.clearGameAudio?.(true, true);
          if (input.name === "commentary") scorer.refreshBoardCommentary?.();
        };
      });
      frame.src = `board.html?t=${tournament.id}&board=${pair[i]}&lane=1`;
    });
    return true;
  }

  /** Reconcile a preview by match ID, never by its changing position in the draw. */
  function queue(data, board, renderKeypad, renderDevices) {
    const { tournament, matches, players } = data;
    if (!document.body.classList.contains("split-queue")) {
      document.body.classList.add("split-queue");
      root.innerHTML = `<div class="queue-head"><h2>Next matches</h2>
        <button class="btn btn-outline-primary">Keypads</button></div>
        <div id="pairings"></div>
        <dialog class="mix-panel"><div class="keypad-scroll">
          <h2>Board ${board} · Keypads</h2>
          <label class="form-check form-switch d-flex align-items-center ms-0 ps-0">
            <input class="form-check-input m-0" type="checkbox" role="switch" id="screen-keypad">
            <span>Show on-screen keypad during matches</span>
          </label>
          <select id="wlanKeypad" aria-label="WLAN keypad" hidden></select>
          <button class="btn btn-outline-primary" id="hardwareKeypadButton" disabled><span>Hardware keypad offline</span></button>
          <div id="b-keypads"></div><div id="b-devices"></div></div>
          <form method="dialog"><button class="btn btn-primary">Done</button></form></dialog>`;
      const screenKeypad = root.querySelector("#screen-keypad");
      screenKeypad.checked = window.DartScoratorChannel.screenKeypad;
      screenKeypad.onchange = () => { window.DartScoratorChannel.screenKeypad = screenKeypad.checked; };
      root.querySelector("button").onclick = () => root.querySelector("dialog").showModal();
      // Reuse the scorer's bridge configuration and channel. No score is published in the queue.
      window.gameData = new GameData();
      listenToKeyserver();
      listenToRemoteKeys();
      window.addEventListener("pagehide", () => stopListeningToKeyserver());
      window.addEventListener("pageshow", event => {
        if (event.persisted) {
          opening = false;
          listenToKeyserver();
        }
      });
    }
    renderDevices();
    renderKeypad();
    const running = matches.filter(m => m.board === board && m.status === "running");
    const active = running.filter(m => m.claim_active);
    const ready = matches.filter(m => m.status === "ready" && (!m.board || m.board === board));
    const available = tournament.status !== "running" ? [] : active.length ? active : [...running, ...ready];
    const names = new Map(players.map(p => [p.id, esc(p.name)]));
    const pairing = m => `<span>${names.get(m.p1_id)}</span><small>vs</small><span>${names.get(m.p2_id)}</span>`;
    const box = document.getElementById("pairings");
    const pages = Math.ceil(available.length / pageSize);
    page = Math.max(0, Math.min(page, pages - 1));
    const preview = available.find(m => m.id === selected);
    if (!preview) selected = null;
    else page = Math.floor(available.indexOf(preview) / pageSize);
    const list = available.slice(page * pageSize, (page + 1) * pageSize);
    const html = preview ? `<div class="preview"><p>${preview.status === "running" ? "Resume" : "Start"} on board ${board}?</p>
      <div class="pair">${pairing(preview)}</div>
      <button data-key="Q">Undo · Back</button><button data-key="R">OK · Play</button>
      <p>Or press ${list.indexOf(preview) + 1} again to play</p></div>` :
      list.map((m,i) => `<button class="pair" data-key="${i+1}"><b>${i+1}</b>${pairing(m)}</button>`).join("") +
      (pages > 1 ? `<button data-key="19">19 · Previous</button> ${page+1} / ${pages} <button data-key="20">20 · Next</button>` : "") ||
      `<p>${tournament.status === "running" ? "Waiting for the next pairing…" : tournament.status === "setup" ? "Waiting for the start…" : "Tournament over"}</p>`;
    if (box.innerHTML !== html) box.innerHTML = html;
    // Keep the preview tied to the original match, even if a different board takes an earlier row.
    window.boardMenuKey = key => {
      if (opening || root.querySelector("dialog").open) return;
      if (key === "Q") selected = null;
      else if (preview) {
        if (key !== "R" && key !== list.indexOf(preview) + 1) return;
        opening = true;
        location.replace(`game.html?t=${tournament.id}&m=${preview.id}&board=${board}&lane=1`);
        return;
      } else if (key === 19 || key === 20) page += key === 19 ? -1 : 1;
      else selected = list[key-1]?.id ?? null;
      queue(data, board, renderKeypad, renderDevices);
    };
    box.onclick = event => {
      const key = event.target.closest("button")?.dataset.key;
      if (key) window.boardMenuKey(Number(key) || key);
    };
  }
  window.SplitBoard = { mount, queue };
})();
