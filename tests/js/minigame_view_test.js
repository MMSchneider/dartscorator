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

// Tests of js/minigameView.js without a browser: the pure markup functions (MinigameView.html.*) for every widget type, the text and
// escaping helpers, the stages and every registered minigame at the intro, play and done stage.
// Run: node tests/js/minigame_view_test.js
const assert = require("node:assert/strict");
const Minigames = require("../../js/minigames/index.js");
const MinigameView = require("../../js/minigameView.js");

const { html } = MinigameView;
const T = Minigames.T;
let checks = 0;
let failures = 0;

/** Run one named check; a failure is reported and counted, the run goes on. */
function check(name, fn) {
  checks++;
  try {
    fn();
  } catch (error) {
    failures++;
    console.error(`FAIL ${name}: ${error.message}`);
  }
}

const names = ["Anna", "Ben", "Carla", "Dieter"];
/** A minimal descriptor like Minigames.view() returns it. */
const makeView = (extra = {}) => ({
  id: 99, key: "x", name: "Sample", category: "duel", art: "x", stage: "play", n: 2, names: names.slice(0, 2), players: [0, 1], summary: "A sample.",
  rules: ["Rule one", T("Hit {n}!", { n: 5 })], difficulty: 2, params: { winDistance: 5, fast: true, off: false }, prompt: T("{name} throws", { name: "Anna" }), hint: "A hint",
  active: 0, slots: [{ score: 3 }, { score: 1, lives: 2, maxLives: 3 }], widgets: [], input: { dart: true, choices: [], buttons: [] }, result: null, last: null, ...extra,
});

/** One sample widget per type of the catalogue. */
const SAMPLES = {
  target: { type: "target", label: T("Hit {n}!", { n: 17 }), n: 17, m: "D", tone: "hot" },
  rope: { type: "rope", pos: -2, max: 5, left: 0, right: 1, target: 17, last: { slot: 0, move: 2, text: T("{name}: {move}", { name: "Anna", move: "+2" }) } },
  numbers: { type: "numbers", mode: "ring", center: T("Hunt"), items: [20, 1, 5, 25].map((n, i) => ({ n, state: ["hot", "found", "trap", "treasure"][i], owner: i === 1 ? 1 : undefined })) },
  "numbers-row": { type: "numbers", mode: "row", items: [{ n: 3, state: "forbidden" }, { n: 7, state: "mine", label: T("+{n}", { n: 5 }) }, { n: 9, state: "hidden" }] },
  bomb: { type: "bomb", holder: 1, count: 3, max: 5, fuse: T("{n} left", { n: 3 }) },
  bricks: { type: "bricks", walls: [{ slot: 0, bricks: 3, max: 5 }, { slot: 1, bricks: 5, max: 5 }] },
  sequence: { type: "sequence", items: [18, 11, 16], visible: true, entered: [18], seconds: 5 },
  boss: { type: "boss", hp: 12, max: 20, last: { slot: 0, damage: 3 }, name: T("The Dartmaster") },
  vault: { type: "vault", digits: [14, null, null], index: 1 },
  meter: { type: "meter", value: 24, goal: 21, over: true, slot: 1, label: T("Blackjack") },
  ladder: { type: "ladder", step: 3, max: 8, label: T("Next") },
  darts: { type: "darts", rows: [{ slot: 0, darts: [{ n: 20, m: "T", tone: "good" }, { n: 0, m: "S", tone: "bad" }, { n: 25, m: "D" }] }, { slot: 1, darts: [] }] },
  teams: { type: "teams", teams: [{ name: T("Red"), slots: [0], progress: 2, goal: 5 }, { name: "Blue", slots: [1], progress: 5, goal: 5 }] },
  list: { type: "list", title: T("Table"), rows: [{ label: T("Anna"), value: 12, slot: 0, tone: "good" }, { label: "Bonus", value: T("+{n} points", { n: 5 }) }] },
  banner: { type: "banner", text: T("Bullseye!"), tone: "good" },
};

// ------------------------------------------------------------------ the catalogue
check("the catalogue is complete", () => {
  assert.deepEqual([...MinigameView.widgetTypes].sort(), ["banner", "bomb", "boss", "bricks", "darts", "ladder", "list", "meter", "numbers", "rope", "sequence", "target", "teams", "vault"]);
});

for (const [name, widget] of Object.entries(SAMPLES)) {
  check(`widget ${name} renders markup`, () => {
    const out = html.widget(widget, {}, makeView());
    assert.ok(out.length > 40, "empty markup");
    assert.match(out, new RegExp(`mg-w-${widget.type}`));
    assert.doesNotMatch(out, /undefined|NaN|\[object/);
  });
}

check("widgets tolerate empty and broken data", () => {
  for (const type of MinigameView.widgetTypes) {
    for (const bad of [{ type }, { type, items: null, rows: "x", walls: 5, teams: {}, digits: 3, hp: "a", pos: "b" }]) {
      const out = html.widget(bad, {}, makeView());
      assert.equal(typeof out, "string");
      assert.doesNotMatch(out, /NaN|undefined|\[object/);
    }
  }
});

check("unknown widget types and non-objects render nothing and do not throw", () => {
  for (const w of [{ type: "nope" }, {}, null, undefined, 7, "x", []]) assert.equal(html.widget(w, {}, makeView()), "");
  assert.ok(html.stage(makeView({ widgets: [{ type: "nope" }, null, { type: "banner", text: "Ok" }] }), {}).includes("Ok"));
});

check("the dartboard ring shows all 20 numbers in board order", () => {
  const out = html.widget(SAMPLES.numbers, {}, makeView());
  const order = [...out.matchAll(/<g class="mg-seg [^>]*data-k="n(\d+)"/g)].map((m) => Number(m[1])).filter((n) => n !== 25);
  assert.deepEqual(order, Minigames.BOARD);
  for (const state of ["hot", "found", "trap", "treasure"]) assert.match(out, new RegExp(`st-${state}`));
});

check("hidden numbers show a question mark, never the number", () => {
  const out = html.widget({ type: "numbers", mode: "row", items: [{ n: 13, state: "hidden" }] }, {}, makeView());
  assert.doesNotMatch(out, />13</);
  assert.match(out, />\?</);
});

check("the sequence hides its values when it is not visible", () => {
  const hidden = html.widget({ ...SAMPLES.sequence, visible: false, entered: [5] }, {}, makeView());
  assert.doesNotMatch(hidden, /18|11|16/);
  const open = html.widget(SAMPLES.sequence, {}, makeView());
  assert.match(open, />18</);
  assert.match(open, /mg-countdown/);
  assert.doesNotMatch(hidden, /mg-countdown/);
});

check("the rope puts the knot where the position says", () => {
  const out = html.widget({ type: "rope", pos: -2.5, max: 5, left: 0, right: 1 }, {}, makeView());
  assert.match(out, /mg-rope-knot" style="left:25\.00%/);
  assert.match(out, /2\.5 to go/);
});

check("the boss bar follows the health", () => {
  assert.match(html.widget(SAMPLES.boss, {}, makeView()), /mg-hp-fill" style="width:60\.00%/);
  assert.match(html.widget({ type: "boss", hp: 0, max: 20 }, {}, makeView()), /is-dead/);
});

check("the vault opens when every lock is opened", () => {
  assert.doesNotMatch(html.widget(SAMPLES.vault, {}, makeView()), /mg-vault is-open/);
  assert.match(html.widget({ type: "vault", digits: [1, 2, 3], index: 3 }, {}, makeView()), /mg-vault is-open/);
  const closed = html.widget({ type: "vault", digits: [1, 2, 3], index: 1, opened: 1 }, {}, makeView({ stage: "done" }));
  assert.doesNotMatch(closed, /mg-vault is-open|mg-lamp is-current/);
  assert.equal((closed.match(/mg-lamp is-open/g) || []).length, 1);
  assert.match(closed, /<b>3<\/b>/);
});

check("the meter marks the bust", () => {
  assert.match(html.widget(SAMPLES.meter, {}, makeView()), /mg-meter is-over/);
  assert.doesNotMatch(html.widget({ ...SAMPLES.meter, over: false, value: 10 }, {}, makeView()), /is-over/);
});

check("bricks that are destroyed are marked as gone", () => {
  const out = html.widget(SAMPLES.bricks, {}, makeView());
  assert.equal((out.match(/mg-brick is-gone/g) || []).length, 2);
});

// ------------------------------------------------------------------ text, translation, escaping
check("text() handles keys with values, plain strings, numbers and nesting", () => {
  const ctx = { t: (key, values = {}) => `<${key.replace(/\{(\w+)\}/g, (m, n) => values[n])}>` };
  assert.equal(html.text(T("Hit {n}!", { n: 17 }), ctx), "<Hit 17!>");
  assert.equal(html.text("Ready", ctx), "<Ready>");
  assert.equal(html.text(5, ctx), "5");
  assert.equal(html.text(null, ctx), "");
  assert.equal(html.text(T("{who} wins", { who: T("Team {n}", { n: 2 }) }), ctx), "<<Team 2> wins>");
  assert.equal(html.text(T("Hit {n}!", { n: 3 })), "Hit 3!");
  assert.equal(html.text({ key: "Boom {x}" }), "Boom {x}");
  assert.equal(html.text({ foo: 1 }), "");
});

check("a throwing translator falls back to English", () => {
  assert.equal(html.text(T("Hit {n}!", { n: 4 }), { t() { throw new Error("x"); } }), "Hit 4!");
});

check("player names are escaped everywhere", () => {
  const evil = `<script>alert(1)</script>`;
  const view = makeView({
    names: [evil, `"><img src=x onerror=alert(1)>`], prompt: T("{name} throws", { name: evil }),
    widgets: [SAMPLES.rope, SAMPLES.bomb, SAMPLES.bricks, SAMPLES.darts, SAMPLES.teams, SAMPLES.list, { type: "banner", text: evil }],
    slots: [{ score: 1, tag: evil, text: evil }, { score: 2 }], result: { winners: [0], losers: [1], draw: false, scores: null, note: evil },
  });
  for (const stage of ["intro", "play", "done"]) {
    const out = html.stage({ ...view, stage }, { stake: { lines: [evil] }, outcome: { lines: [evil] } });
    assert.doesNotMatch(out, /<script|<img/i, stage);
    assert.match(out, /&lt;script&gt;/, stage);
  }
});

check("colours come from ctx.color and the host palette, and cannot break out of the style attribute", () => {
  const out = html.stage(makeView(), { color: (slot) => (slot === 0 ? "#ff0000" : 'red;"><script>') });
  assert.match(out, /--c:#ff0000/);
  assert.doesNotMatch(out, /<script/);
  assert.match(html.stage(makeView(), {}), /--c:var\(--player-0, #69cdff\)/);
});

// ------------------------------------------------------------------ stages
check("key hints: M shows 0, R shows OK", () => {
  assert.equal(html.keyHint("M"), "0");
  assert.equal(html.keyHint("R"), "OK");
  assert.equal(html.keyHint(3), "3");
  assert.equal(html.keyHint(undefined), "");
});

check("the play stage shows the buttons with their key hints and disabled states", () => {
  const view = makeView({ input: { dart: true, choices: [{ key: 1, label: T("Single"), action: "pick", payload: { n: 1 } }], buttons: [{ id: "bank", label: T("Bank"), key: "M", enabled: false }, { id: "go", label: "Go on", key: "R", enabled: true, primary: true }] } });
  const out = html.stage(view, { onAction() {} });
  assert.match(out, /data-act="bank"[^>]*disabled/);
  assert.match(out, /data-act="go"(?![^>]*disabled)/);
  assert.match(out, /<kbd class="mg-key">0<\/kbd>/);
  assert.match(out, /<kbd class="mg-key">OK<\/kbd>/);
  assert.match(out, /<kbd class="mg-key">1<\/kbd>/);
  assert.match(out, /data-act="pick" data-payload="\{&quot;n&quot;:1\}"/);
  assert.match(out, /Enter the dart/);
  assert.match(out, /mg-slot is-active/);
});

check("without onAction the buttons are static hints", () => {
  const out = html.stage(makeView({ input: { dart: false, choices: [], buttons: [{ id: "go", label: "Go", key: "R", enabled: true }] } }), {});
  assert.doesNotMatch(out, /<button/);
  assert.match(out, /is-static/);
});

check("the dart hint only shows while a dart is expected", () => {
  assert.doesNotMatch(html.stage(makeView({ input: { dart: false, choices: [], buttons: [] } }), {}), /Enter the dart/);
});

check("the intro shows card, name, rules, params, stake, participants and Ready", () => {
  const out = html.stage(makeView({ stage: "intro", active: null }), { stake: { lines: [T("Winner gets {n} points", { n: 5 })] }, onAction() {}, autoReady: 7 });
  for (const part of ["mg-intro-card", "Sample", "Rule one", "Hit 5!", "Win Distance|Winning distance", "Winner gets 5 points", "Stake", "Rules", "Anna", "Ben", 'data-act="ready"', "Ready", ">OK<", "Starting in", "mg-vs"]) assert.match(out, new RegExp(part), part);
  assert.doesNotMatch(out, /Off/);
});

check("the autoReady countdown is only drawn when it is set", () => {
  assert.doesNotMatch(html.stage(makeView({ stage: "intro" }), { onAction() {} }), /mg-auto/);
});

check("the introduction uses the card artwork when it is available", () => {
  globalThis.MinigameCards = { svg: (key, o) => `<svg data-card="${key}" data-no="${o.number}"></svg>` };
  try {
    assert.match(html.stage(makeView({ stage: "intro" }), {}), /<svg data-card="x" data-no="99">/);
  } finally {
    delete globalThis.MinigameCards;
  }
  globalThis.MinigameCards = { svg() { throw new Error("broken"); } };
  try {
    assert.match(html.stage(makeView({ stage: "intro" }), {}), /mg-card cat-duel/);
  } finally {
    delete globalThis.MinigameCards;
  }
});

check("the result: winner with crown, losers, outcome, Continue", () => {
  const view = makeView({ stage: "done", active: null, result: { winners: [1], losers: [0], draw: false, scores: { 0: 1, 1: 5 }, contributions: null, note: T("The rope decides"), extra: null, cancelled: false } });
  const out = html.stage(view, { outcome: { lines: ["Ben wins 5 points"] }, onAction() {} });
  assert.match(out, /mg-res is-winner[^>]*>.*?mg-crown.*?Ben/s);
  assert.match(out, /mg-res is-loser/);
  assert.match(out, /Winner/);
  assert.match(out, /The rope decides/);
  assert.match(out, /Ben wins 5 points/);
  assert.match(out, /data-act="continue"/);
  assert.doesNotMatch(out, /Draw/);
});

check("the result: draw, cancelled and 'You win' / 'You lose'", () => {
  const base = { winners: [], losers: [], draw: true, scores: null, contributions: null, note: null, extra: null, cancelled: false };
  assert.match(html.stage(makeView({ stage: "done", result: base }), {}), /is-draw[\s\S]*Draw/);
  assert.match(html.stage(makeView({ stage: "done", result: { ...base, cancelled: true } }), {}), /Cancelled/);
  const won = { ...base, draw: false, winners: [0], losers: [1] };
  assert.match(html.stage(makeView({ stage: "done", result: won }), { me: 0 }), /You win/);
  assert.match(html.stage(makeView({ stage: "done", result: won }), { me: 1 }), /You lose/);
  assert.match(html.stage(makeView({ stage: "done", result: { ...won, winners: [0, 1], losers: [] } }), {}), /Winners/);
});

check("a translating context is used for the user interface strings", () => {
  const de = { Ready: "Bereit", Continue: "Weiter" };
  const ctx = { t: (key, values) => (de[key] || key).replace(/\{(\w+)\}/g, (m, n) => (values && values[n] !== undefined ? values[n] : m)) };
  assert.match(html.stage(makeView({ stage: "intro" }), ctx), /Bereit/);
  assert.match(html.stage(makeView({ stage: "done", result: { winners: [0], losers: [1], draw: false } }), ctx), /Weiter/);
});

check("compact mode is a class concern: the markup is the same, and the final widgets are dropped from the result", () => {
  const view = makeView({ stage: "done", widgets: [SAMPLES.banner], result: { winners: [0], losers: [1], draw: false } });
  assert.match(html.stage(view, {}), /mg-final/);
  assert.doesNotMatch(html.stage(view, { compact: true }), /mg-final/);
});

check("stage() never throws on broken descriptors", () => {
  for (const bad of [null, undefined, {}, { stage: "play" }, { stage: "done" }, { stage: "intro" }, { stage: "play", slots: "x", widgets: "y", input: null, names: 5 }]) {
    assert.equal(typeof html.stage(bad, {}), "string");
  }
});

// ------------------------------------------------------------------ every registered handler
const defs = Minigames.list();
check("at least the tug of war handler is registered", () => assert.ok(defs.length >= 2));

for (const def of defs) {
  const counts = [...new Set([def.minPlayers, Math.min(def.maxPlayers, def.minPlayers + 1), Math.min(def.maxPlayers, 4)])];
  for (const n of counts) {
    check(`#${def.id} ${def.key} with ${n} players: intro, play and done render`, () => {
      const players = Array.from({ length: n }, (_, i) => i);
      const m = Minigames.create(def.id, { players, names: players.map((i) => (i === 0 ? "<b>Mallory</b>" : names[i % names.length])), seed: 1234 + def.id });
      const ctx = { stake: { lines: ["Stake"] }, outcome: { lines: ["Reward"] }, onAction() {}, autoReady: 5 };
      const draw = () => {
        const out = html.stage(Minigames.view(m), ctx);
        assert.ok(out.length > 200, "empty markup");
        assert.doesNotMatch(out, /undefined|NaN|\[object|<b>Mallory/);
        return out;
      };
      assert.match(draw(), /mg-intro/);
      assert.ok(Minigames.ready(m).ok);
      assert.match(draw(), /mg-play/);
      let seed = def.id * 7 + n;
      const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      for (let i = 0; i < 120 && !m.done; i++) {
        const view = Minigames.view(m);
        if (view.input.dart) Minigames.dart(m, { n: rand() < 0.15 ? 0 : 1 + Math.floor(rand() * 20), m: ["S", "S", "D", "T"][Math.floor(rand() * 4)] });
        else if (view.input.choices.length) Minigames.action(m, view.input.choices[0].action, view.input.choices[0].payload);
        else {
          const button = view.input.buttons.find((b) => b.enabled !== false);
          if (!button) break;
          Minigames.action(m, button.id);
        }
        draw();
      }
      if (!m.done) Minigames.finish(m, { winners: [0], note: T("Test") });
      assert.match(draw(), /mg-done/);
      assert.match(html.stage(Minigames.view(m), { compact: true }), /mg-done/);
    });
  }
}

console.log(`minigame view: ${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
