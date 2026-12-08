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

/**
 * Vision test throws on the hardware keypad.
 *
 * While a test turn runs, the keypad flashes the key of every dart that still needs a look and shows the three darts
 * on its display. A press on a flashing key selects that dart; the next dart typed (optional Double or Triple, then the
 * field) replaces it. A key without a dart adds one. The keys are those of the Dartkeypad firmware
 * (Arduino ESP32/dartKeyboard..cpp): 1-9, 0 = 10, A-J = 11-20, K = bull, M = miss, N = double, O = triple, and for the
 * test turn L = check the board again, P = next dart / add a dart, Q = undo, R = all correct.
 *
 * The state machine is separate from the page: `create()` gets the turn (`getTurn`), the actions to run (`actions`)
 * and a way to talk to the bridge, so it can be tested without a browser.
 */
window.VisionKeypad = (() => {
  "use strict";

  const SECTOR_KEYS = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 0: 10, A: 11, B: 12, C: 13, D: 14, E: 15, F: 16, G: 17, H: 18, I: 19, J: 20 };
  const LED = { bull: 21, recheck: 22, miss: 23, double: 24, triple: 25, next: 26, undo: 27, ok: 28 };
  const COLORS = { fine: [0, 200, 60], doubtful: [255, 40, 40], selected: [255, 255, 255], modifier: [255, 140, 0], add: [0, 160, 255] };
  const MAX_DARTS = 3;
  const MESSAGE_MS = 2500;

  /** Sector of a field code ("T20" -> 20), 25 for the bull and outer bull, 0 for a miss. */
  function sectorOf(code) {
    if (code === "Bull" || code === "Outer Bull") return 25;
    if (code === "Miss") return 0;
    return Number(String(code).slice(1)) || 0;
  }
  /** The field a key and a pending multiplier (1, 2 or 3) stand for, or null when the key is not a field. */
  function codeFor(key, multiplier = 1) {
    if (key in SECTOR_KEYS) return `${["", "S", "D", "T"][multiplier] || "S"}${SECTOR_KEYS[key]}`;
    if (key === "K") return multiplier === 2 ? "Bull" : "Outer Bull";
    if (key === "M") return "Miss";
    return null;
  }
  /** LED numbers that light up for a field: the field key and the Double or Triple key. */
  function ledsFor(code) {
    const sector = sectorOf(code);
    const field = sector === 25 ? LED.bull : sector === 0 ? LED.miss : sector;
    const multiplier = code[0] === "D" ? LED.double : code[0] === "T" ? LED.triple : code === "Bull" ? LED.double : null;
    return multiplier ? [field, multiplier] : [field];
  }
  /** Short text for the keypad display. */
  function boxText(code) {
    if (!code) return "";
    if (code === "Bull") return "BULL";
    if (code === "Outer Bull") return "25";
    if (code === "Miss") return "MISS";
    return code[0] === "S" ? code.slice(1) : code;
  }

  /**
   * @param {object} options
   * @param {() => {running: boolean, turnId: string, darts: Array<{id: string, code: string, score: number, manual: boolean, decision: string, doubtful: boolean}>}} options.getTurn
   * @param {{add: Function, correct: Function, remove: Function, confirmAll: Function, recheck: Function}} options.actions
   *   Each action returns a promise; `recheck` resolves to true when a dart was found.
   * @param {(payload: object) => void} options.send Sends a JSON command to the keypad (through the bridge).
   * @param {(text: string, kind?: string) => void} [options.notify] Tells the user something in the page.
   */
  function create({ getTurn, actions, send, notify = () => {} }) {
    let selected = null; // a dart id, "+" for a new dart, or null
    let multiplier = 1;
    let message = null; // temporary display header
    let messageTimer = null;
    let lastSignature = "";
    let chain = Promise.resolve();

    const turn = () => getTurn() || { running: false, turnId: "", darts: [] };
    const cleanSelection = (darts) => {
      if (selected && selected !== "+" && !darts.some((dart) => dart.id === selected)) selected = null;
      if (selected === "+" && darts.length >= MAX_DARTS) selected = null;
    };

    /** Show `text` in the display header for a moment, then go back to the state. */
    function say(text) {
      message = text;
      clearTimeout(messageTimer);
      messageTimer = setTimeout(() => { message = null; render(true); }, MESSAGE_MS);
      render(true);
    }

    /** The commands that put the keypad into the state described by the turn, the selection and the multiplier. */
    function commands() {
      const { running, darts } = turn();
      if (!running) return [{ cmd: "blinkingOff" }, { cmd: "home" }];
      cleanSelection(darts);
      const result = [{ cmd: "blinkingOff" }];
      const blink = (led, [r, g, b], speed) => result.push({ cmd: "blink", ledNumber: String(led), speed: String(speed), r: String(r), g: String(g), b: String(b), active: "true" });
      darts.forEach((dart) => {
        if (dart.decision !== "pending" || dart.manual) return;
        ledsFor(dart.code).forEach((led) => blink(led, dart.doubtful ? COLORS.doubtful : COLORS.fine, 600));
      });
      const chosen = darts.find((dart) => dart.id === selected);
      if (chosen) ledsFor(chosen.code).forEach((led) => blink(led, COLORS.selected, 150));
      if (selected === "+") blink(LED.next, COLORS.add, 150);
      if (multiplier > 1) blink(multiplier === 2 ? LED.double : LED.triple, COLORS.modifier, 250);
      const header = message || (chosen ? `FIX DART ${darts.indexOf(chosen) + 1}` : selected === "+" ? "ADD DART"
        : multiplier === 2 ? "DOUBLE" : multiplier === 3 ? "TRIPLE" : "VISION TEST");
      const box = (index) => ({ [`box${index + 1}`]: boxText(darts[index]?.code), [`color${index + 1}`]:
        darts[index]?.id === selected ? "yellow" : darts[index]?.doubtful ? "red" : darts[index]?.decision === "pending" && !darts[index]?.manual ? "green" : "black" });
      const total = darts.reduce((sum, dart) => sum + dart.score, 0);
      result.push({ cmd: "displayPlayer", playerName: header, remainingScore: String(total), roundSums: String(total), ...box(0), ...box(1), ...box(2) });
      return result;
    }

    /** Send the keypad state, unless nothing changed since the last time (or `force`). */
    function render(force = false) {
      const list = commands();
      const signature = JSON.stringify(list);
      if (!force && signature === lastSignature) return;
      lastSignature = signature;
      list.forEach((payload) => send(payload));
    }

    async function enter(code) {
      const { darts } = turn();
      const slot = selected;
      selected = null;
      multiplier = 1;
      if (slot && slot !== "+") await actions.correct(slot, code);
      else if (darts.length < MAX_DARTS) await actions.add(code);
      else say("FULL");
    }

    async function handle(key) {
      const { running, darts } = turn();
      if (!running) return false;
      cleanSelection(darts);
      if (key === "N" || key === "O") {
        const wanted = key === "N" ? 2 : 3;
        multiplier = multiplier === wanted ? 1 : wanted;
      } else if (key === "P") {
        const slots = [...darts.map((dart) => dart.id), ...(darts.length < MAX_DARTS ? ["+"] : [])];
        selected = slots[slots.indexOf(selected) + 1] ?? null;
      } else if (key === "Q") {
        if (selected && selected !== "+") { const id = selected; selected = null; await actions.remove(id); }
        else if (selected === "+") selected = null;
        else if (multiplier > 1) multiplier = 1;
        else if (darts.length) await actions.remove(darts[darts.length - 1].id);
      } else if (key === "R") {
        if (selected) selected = null;
        else await actions.confirmAll();
      } else if (key === "L") {
        say("CHECKING");
        const found = await actions.recheck();
        say(found ? "DART FOUND" : "NO NEW DART");
        return true;
      } else {
        const code = codeFor(key, multiplier);
        if (!code) return false;
        if (selected) await enter(code);
        else {
          const sector = sectorOf(code);
          const same = darts.filter((dart) => sectorOf(dart.code) === sector);
          if (multiplier === 1 && same.length) selected = same[0].id; else await enter(code);
        }
      }
      render();
      return true;
    }

    return {
      /** Handle one key character from the keypad. Presses are processed one after the other. */
      press(key) {
        const result = chain.then(() => handle(String(key).trim().toUpperCase().slice(0, 1))).catch((error) => {
          notify(error?.message || "The keypad entry failed", "error");
          selected = null;
          multiplier = 1;
          render(true);
          return false;
        });
        chain = result.then(() => undefined);
        return result;
      },
      /** Bring the keypad in line with the turn, for example after the cameras found another dart. */
      render,
      /** Forget the selection and show the home screen of the keypad. */
      reset() { selected = null; multiplier = 1; clearTimeout(messageTimer); message = null; lastSignature = ""; send({ cmd: "blinkingOff" }); send({ cmd: "home" }); },
      get selected() { return selected; },
      get multiplier() { return multiplier; },
    };
  }

  /**
   * Keep a connection to the keypad bridge and report whether a keypad is attached.
   * @param {{url: string, onKey: (key: string) => void, onState: (state: string) => void, socketFactory?: Function}} options
   *   `onState` receives "connecting", "bridge-missing", "no-device" or "ready".
   */
  function connect({ url, onKey, onState, socketFactory = (address) => new WebSocket(address) }) {
    let socket = null, timer = null, closed = false;
    function open() {
      onState("connecting");
      socket = socketFactory(url);
      socket.addEventListener("message", (event) => {
        let data;
        try { data = JSON.parse(event.data); } catch (_) { return; }
        if (data.type === "keypad-status") onState(data.connected ? "ready" : "no-device");
        else if (data.type === "keypress" || (data.data !== undefined && !data.type)) onKey(String(data.data));
      });
      socket.addEventListener("error", () => onState("bridge-missing"));
      socket.addEventListener("close", () => {
        onState("bridge-missing");
        if (!closed) timer = setTimeout(open, 5000);
      });
    }
    open();
    return {
      send(payload) { if (socket && socket.readyState === 1) socket.send(JSON.stringify(payload)); },
      close() { closed = true; clearTimeout(timer); socket?.close(); },
    };
  }

  return { create, connect, helpers: { sectorOf, codeFor, ledsFor, boxText } };
})();
