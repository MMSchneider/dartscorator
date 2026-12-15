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

// The gameplay view of the Dart Royale minigames and the Minigame Arcade (styles: css/minigames.css).
//
// It draws the VIEW DESCRIPTOR returned by Minigames.view(m) (js/minigames/core.js) into a container: the introduction (card, rules,
// stake, Ready), the play stage (participants, prompt, the widgets of the descriptor, the decision buttons) and the animated result.
//
// Two layers:
//  1. html.*  - PURE functions that turn a descriptor into an HTML string (also used by the Node tests). No DOM, no timers.
//  2. render / mount / clear - a thin DOM layer: it morphs the new markup into the existing DOM (nodes stay, so CSS transitions animate
//     the changes), compares the descriptor with the previous one to start effects (a heart breaks, the boss flashes, treasure flies to
//     the collector, confetti), drives the auto-ready and the memory countdown and forwards clicks to ctx.onAction.
//
// THE CONTEXT (ctx), every field is optional:
//   t(key, values) -> string     translation; the fallback fills the {placeholders} of the English key
//   color(slot) -> css colour    colour of a participant; default: var(--player-0..5) of the host page
//   stake: {lines: [text]}       reward / penalty lines shown before the game starts
//   outcome: {lines: [text]}     what was won, shown in the result
//   transferBadge(slot) -> HTML  optional host-rendered badge next to the participant's name in the result
//   onAction(id, payload)        buttons: "ready", "continue", and the id / payload of view.input.buttons;
//                                view.input.choices call onAction(choice.action, choice.payload); the sequence calls "hide".
//                                Without onAction the buttons are drawn as static key hints (live display).
//   compact: bool                small layout (live display, phone keypad status)
//   autoReady: seconds           the introduction calls onAction("ready") by itself after n seconds (0 = never)
//   autoTimers: bool             false pauses automated actions while the scorer has an undone timeline to replay
//   reducedMotion: bool          no effects (default: the media query prefers-reduced-motion)
//   me: slot                     the local participant (remote play): the result says "You win" / "You lose"
// A text is a plain string or {key, values} (Minigames T()); values may be texts themselves. Names are always escaped.
(function (root) {
  "use strict";

  /** The widget types of the catalogue of js/minigames/core.js. */
  const WIDGET_TYPES = ["target", "rope", "numbers", "bomb", "bricks", "sequence", "boss", "vault", "meter", "ladder", "darts", "teams", "list", "banner"];
  /** The numbers around a dartboard, clockwise from the top. */
  const BOARD = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const PALETTE = ["#69cdff", "#ff8ca7", "#bb9aff", "#ffb372", "#72dfac", "#f0db7b"];
  const NUMBER_STATES = ["normal", "hot", "done", "found", "forbidden", "trap", "treasure", "hidden", "mine"];
  /** Seconds after an action during which further clicks are ignored (a double tap must not hit the next stage's button). */
  const CLICK_LOCK_MS = 350;

  // ------------------------------------------------------------------ small helpers
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  /** HTML-escape any value (null and undefined become an empty string). */
  const esc = (value) => String(value === null || value === undefined ? "" : value).replace(/[&<>"']/g, (c) => ESC[c]);
  /** A finite number or the fallback. */
  const num = (value, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  const int = (value, fallback = 0) => Math.trunc(num(value, fallback));
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const fix = (value) => Number(value).toFixed(2);
  const isObject = (value) => value !== null && typeof value === "object";

  /** English fallback translation: fills the {placeholders} of the key (values may be text objects). */
  function fallbackT(key, values) {
    return String(key).replace(/\{(\w+)\}/g, (match, name) => {
      const value = values && values[name];
      if (value === undefined || value === null) return match;
      return isObject(value) && value.key !== undefined ? fallbackT(value.key, value.values) : String(value);
    });
  }

  /** Resolve the text objects inside the values of a text so that ctx.t only receives strings and numbers. */
  function resolveValues(values, ctx) {
    if (!isObject(values)) return {};
    const out = {};
    for (const [name, value] of Object.entries(values)) out[name] = isObject(value) && value.key !== undefined ? text(value, ctx) : value;
    return out;
  }

  /** A text ({key, values} or a plain string, number) as a string, translated through ctx.t. Never throws, never returns HTML-safe text. */
  function text(value, ctx) {
    if (value === null || value === undefined || value === false) return "";
    if (typeof value === "number") return String(value);
    const translate = ctx && typeof ctx.t === "function" ? ctx.t : fallbackT;
    try {
      if (typeof value === "string") return String(translate(value));
      if (isObject(value) && value.key !== undefined) return String(translate(String(value.key), resolveValues(value.values, ctx)));
    } catch (error) {
      return typeof value === "string" ? value : fallbackT(value.key, value.values);
    }
    return "";
  }

  /** A translated user interface string (the English literal is the key). */
  const U = (ctx, key, values) => text({ key, values }, ctx);

  /** The css colour of a slot as a safe value for a style attribute. */
  function colorOf(ctx, slot) {
    const index = ((int(slot) % 6) + 6) % 6;
    let color = null;
    try {
      color = ctx && typeof ctx.color === "function" ? ctx.color(slot) : null;
    } catch (error) {
      color = null;
    }
    return String(color || `var(--player-${index}, ${PALETTE[index]})`).replace(/[^#\w(),.%\s-]/g, "");
  }
  const colorStyle = (ctx, slot) => `--c:${esc(colorOf(ctx, slot))}`;

  /** The display name of a slot. */
  function nameOf(view, slot, ctx) {
    const name = view && Array.isArray(view.names) ? view.names[slot] : null;
    return name ? String(name) : U(ctx, "Player {n}", { n: int(slot) + 1 });
  }
  const initial = (name) => (Array.from(String(name).trim())[0] || "?").toUpperCase();

  /** The face on a button for a hardware key: the 0 / miss key "M" shows 0, the OK key "R" shows OK. */
  const keyHint = (key) => (key === null || key === undefined || key === "" ? "" : { M: "0", R: "OK" }[String(key)] || String(key));

  /** A participant badge: the coloured circle with the initial. */
  const avatar = (view, slot, ctx) => `<span class="mg-avatar" style="${colorStyle(ctx, slot)}" aria-hidden="true">${esc(initial(nameOf(view, slot, ctx)))}</span>`;

  // ------------------------------------------------------------------ icons shared by the minigame views and Royale cards, 24 × 24
  const ICONS = {
    heart: '<path fill="currentColor" d="M12 21.4C5.800 17 2.800 13.300 2.800 9.600A4.700 4.700 0 0 1 7.500 4.800c1.900 0 3.600 1 4.500 2.600.9-1.600 2.600-2.600 4.500-2.600a4.700 4.700 0 0 1 4.700 4.800c0 3.700-3 7.400-9.200 11.800z"/>',
    crown: '<path fill="currentColor" d="M2.500 19.500 1.500 7l5.600 4.700L12 4l4.900 7.700L22.500 7l-1 12.500zM4 21h16v1.800H4z"/>',
    skull: '<path fill="currentColor" fill-rule="evenodd" d="M12 2C7 2 3.800 5.500 3.800 10c0 2.600 1.200 4.300 3.200 5.300V20h2.300v-2.200h1.800V20h1.800v-2.200h1.800V20H17v-4.700c2-1 3.200-2.700 3.200-5.300C20.200 5.500 17 2 12 2zM8.400 9a2.100 2.100 0 1 0 0 4.200A2.100 2.100 0 0 0 8.400 9zm7.200 0a2.100 2.100 0 1 0 0 4.200 2.100 2.100 0 0 0 0-4.200z"/>',
    check: '<path fill="none" stroke="currentColor" stroke-width="3.400" stroke-linecap="round" stroke-linejoin="round" d="M4.500 12.800l4.800 4.800L19.500 7"/>',
    cross: '<path fill="none" stroke="currentColor" stroke-width="3.400" stroke-linecap="round" d="M5.500 5.500l13 13M18.500 5.500l-13 13"/>',
    bomb: '<circle cx="10.500" cy="14" r="7.500" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" d="M15 7.500l2.500-2.500"/><path fill="currentColor" d="M19.500 2.500l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
    gem: '<path fill="currentColor" d="M6.500 3h11L22 9l-10 12L2 9z"/><path fill="none" stroke="#0b1a12" stroke-opacity=".45" stroke-width="1.300" stroke-linejoin="round" d="M2 9h20M9 3l-2 6 5 12 5-12-2-6"/>',
    coin: '<circle cx="12" cy="12" r="9.500" fill="currentColor"/><circle cx="12" cy="12" r="6.500" fill="none" stroke="#0b1a12" stroke-opacity=".45" stroke-width="1.600"/><path fill="#0b1a12" fill-opacity=".55" d="M12 7.500l1.400 3 3.100.4-2.300 2.200.6 3.200-2.800-1.600-2.800 1.600.6-3.200-2.300-2.200 3.100-.4z"/>',
    mine: '<circle cx="12" cy="12" r="5.600" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" d="M12 2.200v3M12 18.800v3M2.200 12h3M18.800 12h3M5 5l2.100 2.100M16.900 16.900L19 19M19 5l-2.100 2.100M7.100 16.900L5 19"/>',
    forbid: '<circle cx="12" cy="12" r="8.500" fill="none" stroke="currentColor" stroke-width="3"/><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" d="M6 18L18 6"/>',
    question: '<path fill="none" stroke="currentColor" stroke-width="3.200" stroke-linecap="round" stroke-linejoin="round" d="M8 8.800A4.200 4.200 0 0 1 12 6c2.400 0 4.200 1.600 4.200 3.700 0 2.800-3.400 3.100-4.100 5.700"/><circle cx="12" cy="19.300" r="1.900" fill="currentColor"/>',
    lock: '<rect x="4.500" y="10.500" width="15" height="11" rx="2.200" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="2.600" d="M8 10.500V7.800a4 4 0 0 1 8 0v2.700"/>',
    unlock: '<rect x="4.500" y="10.500" width="15" height="11" rx="2.200" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" d="M8 10.500V7.800a4 4 0 0 1 7.600-1.800"/>',
    star: '<path fill="currentColor" d="M12 2.500l2.900 6.100 6.600.8-4.900 4.600 1.300 6.600L12 17.300l-5.900 3.300 1.300-6.600L2.500 9.400l6.600-.8z"/>',
    bolt: '<path fill="currentColor" d="M13.500 1.800L4.500 13.500h6l-1.200 8.700 9.200-12h-6z"/>',
    flag: '<path fill="none" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" d="M5.500 21.500v-19"/><path fill="currentColor" d="M6.500 3h12.500l-3.200 4.200L19 11.500H6.500z"/>',
    alert: '<path fill="currentColor" d="M12 2.800l10 17.700H2z"/><path fill="none" stroke="#0b1a12" stroke-width="2.200" stroke-linecap="round" d="M12 9.500v5"/><circle cx="12" cy="17.600" r="1.300" fill="#0b1a12"/>',
    brick: '<rect x="2" y="6" width="20" height="12" rx="1.800" fill="currentColor"/><path fill="none" stroke="#0b1a12" stroke-opacity=".4" stroke-width="1.400" d="M2 12h20M9 6v6M16 12v6"/>',
    dart: '<path fill="currentColor" d="M3 3l6 2 7.600 7.600-4 4L5 9zM13.700 15.800l5.800 5.800 1.700-1.700-5.800-5.800z"/>',
    swords: '<path fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round" d="M4 4l9 9M20 4l-9 9M3 15l4 4M6.500 14l3.500 3.500M21 15l-4 4M17.500 14L14 17.500M9 19l-2 2M15 19l2 2"/>',
    group: '<circle cx="12" cy="7.500" r="3.400" fill="currentColor"/><path fill="currentColor" d="M5.500 20.500c0-4.200 2.700-7 6.500-7s6.500 2.800 6.500 7z"/><circle cx="4.800" cy="9.500" r="2.400" fill="currentColor" fill-opacity=".7"/><circle cx="19.200" cy="9.500" r="2.400" fill="currentColor" fill-opacity=".7"/>',
    team: '<circle cx="7" cy="7.500" r="3" fill="currentColor"/><circle cx="17" cy="7.500" r="3" fill="currentColor"/><path fill="currentColor" d="M1.500 20c0-3.800 2.400-6 5.500-6s5.500 2.200 5.500 6zM11.500 20c0-3.800 2.400-6 5.500-6s5.500 2.200 5.500 6z"/>',
    handshake: '<path fill="none" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round" d="M2 9.500l5-3 4 2.500 4-2.500 5 3M2 9.500l7 8 2 1.500 2-1 1.500-.5 1.500-1.500 6-6.500M10 14.500l2.500 2.200M12.500 11.500l3.500 3"/>',
    target: '<g fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/></g><circle cx="12" cy="12" r="2" fill="currentColor"/>',
    shield: '<path fill="currentColor" fill-rule="evenodd" d="M12 2c2.8 2 5.2 2.8 8.5 3.2v6.2c0 4.7-3.1 8.1-8.5 10.6-5.4-2.5-8.5-5.9-8.5-10.6V5.2C6.8 4.8 9.2 4 12 2zm3.8 6.4-5.1 5.1-2.4-2.4L6.9 12.5l3.8 3.8 6.5-6.5z"/>',
    retry: '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M8 4H3v5m.5-1.5a8.6 8.6 0 1 1 .2 9.3"/>',
    snowflake: '<path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 3.5l3 3 3-3m-6 17 3-3 3 3M3.5 10.4l4.1-1.1-1.1-4.1m11 13.6-1.1-4.1 4.1-1.1M6.5 18.8l1.1-4.1-4.1-1.1m17-3.2-4.1-1.1 1.1-4.1"/>',
    bars: '<rect x="3" y="3" width="18" height="18" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7.5 4v16m4.5-16v16m4.5-16v16M4 13h16" fill="none" stroke="currentColor" stroke-width="2"/>',
    receipt: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M5 3l2 1.5L9.5 3 12 4.5 14.5 3 17 4.5 19 3v18l-2-1.5-2.5 1.5-2.5-1.5-2.5 1.5L7 19.5 5 21zM8 8h8m-8 4h8m-8 4h4"/>',
    mask: '<path fill="currentColor" fill-rule="evenodd" d="M2 7.7c3.6.1 5.6-1.3 10-1.3s6.4 1.4 10 1.3v3.7c0 3-2.3 5.4-5.4 5.4-2.5 0-3.2-1.6-4.6-1.6s-2.1 1.6-4.6 1.6C4.3 16.8 2 14.4 2 11.4zM5 10.5c1.7-.5 3.6-.4 5.2 1.2-1.2 1.4-4.6 1.5-5.2-1.2zm14 0c-.6 2.7-4 2.6-5.2 1.2 1.6-1.6 3.5-1.7 5.2-1.2z"/>',
    arrow: '<path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M3 12h17m-7-7 7 7-7 7"/>',
    gift: '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M3 8h18v4H3zm2 4v9h14v-9M12 8v13m0-13C9.2 8 6 8 6 5.4A2.4 2.4 0 0 1 8.4 3C10.7 3 12 8 12 8zm0 0s1.3-5 3.6-5A2.4 2.4 0 0 1 18 5.4C18 8 14.8 8 12 8z"/>',
    dice: '<rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><g fill="currentColor"><circle cx="8" cy="8" r="1.3"/><circle cx="16" cy="8" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="8" cy="16" r="1.3"/><circle cx="16" cy="16" r="1.3"/></g>',
  };
  /** An inline SVG icon; unknown names give an empty string. */
  const icon = (name, cls = "") => (ICONS[name] ? `<svg class="mg-ic ${esc(cls)}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>` : "");
  /** An icon nested into another SVG (the dartboard ring) at the centre cx, cy with the edge length s. */
  const nestedIcon = (name, cx, cy, s) => (ICONS[name] ? `<svg class="mg-seg-ic" x="${fix(cx - s / 2)}" y="${fix(cy - s / 2)}" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>` : "");

  /** The text to show for a dart {n, m, text?}: Miss, 17, D16, T20, Bull, Bull 50. */
  function dartText(dart, ctx) {
    if (dart && dart.text) return text(dart.text, ctx);
    const n = int(dart && dart.n);
    if (!n) return U(ctx, "Miss");
    if (n === 25) return dart.m === "D" ? U(ctx, "Bull 50") : U(ctx, "Bull 25");
    return `${dart.m === "D" ? "D" : dart.m === "T" ? "T" : ""}${n}`;
  }
  const numberText = (n, ctx) => (int(n) === 25 ? U(ctx, "Bull") : String(int(n)));

  // ------------------------------------------------------------------ widgets
  /** target: the big "Hit 17!" bubble with the ring type of the field. */
  function wTarget(w, ctx) {
    const n = int(w.n);
    const label = text(w.label, ctx) || (n ? U(ctx, "Hit {n}!", { n: numberText(n, ctx) }) : "");
    const ring = { S: U(ctx, "Single"), D: U(ctx, "Double"), T: U(ctx, "Triple") }[w.m] || "";
    const tone = w.tone === "cool" ? "cool" : "hot";
    return `<div class="mg-bubble is-${tone}" data-n="${esc(n || "")}"><span class="mg-bubble-text">${esc(label)}</span></div>${ring ? `<div class="mg-target-meta"><span class="mg-pill">${esc(ring)}</span></div>` : ""}`;
  }

  /** rope: the tug of war bar: coloured winning zones, the knot, the distance each side still has to pull and the last move. */
  function wRope(w, ctx, view) {
    const max = Math.max(1, num(w.max, 5));
    const pos = clamp(num(w.pos), -max, max);
    const left = int(w.left, 0);
    const right = int(w.right, 1);
    const lead = pos < 0 ? "left" : pos > 0 ? "right" : "none";
    const step = max <= 24 ? 1 : Math.ceil(max / 12);
    let ticks = "";
    for (let t = -max; t <= max; t += step) ticks += `<i class="mg-tick${t === 0 ? " is-mid" : ""}" style="left:${fix(50 + (t / max) * 50)}%"></i>`;
    const side = (slot, name, to, cls) => `<div class="mg-rope-side is-${cls}" style="${colorStyle(ctx, slot)}">${avatar(view, slot, ctx)}<span class="mg-rope-name">${esc(name)}</span><span class="mg-rope-to">${esc(U(ctx, "{n} to go", { n: to }))}</span></div>`;
    const last = w.last && w.last.text ? `<div class="mg-rope-last" style="${colorStyle(ctx, w.last.slot)}">${esc(text(w.last.text, ctx))}</div>` : "";
    const target = w.target ? `<span class="mg-pill">${esc(U(ctx, "Target {n}", { n: numberText(w.target, ctx) }))}</span>` : "";
    return `<div class="mg-rope is-lead-${lead}">
      ${side(left, nameOf(view, left, ctx), Math.round((max + pos) * 10) / 10, "left")}
      <div class="mg-rope-track" role="img" aria-label="${esc(U(ctx, "{a} against {b}", { a: nameOf(view, left, ctx), b: nameOf(view, right, ctx) }))}">
        <div class="mg-rope-rail">
          <div class="mg-rope-zone is-left" style="${colorStyle(ctx, left)}">${icon("flag")}</div>
          <div class="mg-rope-zone is-right" style="${colorStyle(ctx, right)}">${icon("flag")}</div>
          <div class="mg-rope-line"></div>
          <div class="mg-rope-fill is-left" style="${colorStyle(ctx, left)};width:${fix((Math.max(0, -pos) / max) * 50)}%"></div>
          <div class="mg-rope-fill is-right" style="${colorStyle(ctx, right)};width:${fix((Math.max(0, pos) / max) * 50)}%"></div>
          <div class="mg-rope-ticks">${ticks}</div>
          <div class="mg-rope-knot" style="left:${fix(50 + (pos / max) * 50)}%;${colorStyle(ctx, pos < 0 ? left : pos > 0 ? right : -1)}"><span class="mg-knot"></span></div>
        </div>
      </div>
      ${side(right, nameOf(view, right, ctx), Math.round((max - pos) * 10) / 10, "right")}
      <div class="mg-rope-info">${last}${target}</div>
    </div>`;
  }

  /** The path of a ring segment of the dartboard (wedge i, board order, between the radii r0 and r1). */
  function wedgePath(i, r0, r1) {
    const point = (r, deg) => {
      const a = ((deg - 90) * Math.PI) / 180;
      return `${fix(r * Math.cos(a))} ${fix(r * Math.sin(a))}`;
    };
    const a0 = i * 18 - 9;
    const a1 = i * 18 + 9;
    return `M${point(r1, a0)}A${r1} ${r1} 0 0 1 ${point(r1, a1)}L${point(r0, a1)}A${r0} ${r0} 0 0 0 ${point(r0, a0)}Z`;
  }
  const STATE_ICON = { done: "check", found: "star", forbidden: "forbid", trap: "skull", treasure: "gem", mine: "mine" };

  /** The centre text of the ring in up to three short lines. */
  function ringCenter(str) {
    const lines = [];
    let line = "";
    for (const word of String(str).split(/\s+/).filter(Boolean)) {
      if (line && (line + " " + word).length > 9) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
    const shown = lines.slice(0, 3);
    const size = shown.length > 2 ? 8 : shown.length > 1 ? 10 : 12;
    const first = -((shown.length - 1) * size * 1.1) / 2;
    if (!shown.length) return "";
    return `<text class="mg-ring-center" text-anchor="middle" dominant-baseline="central" font-size="${size}">${shown.map((l, i) => `<tspan x="0" y="${fix(first + i * size * 1.1)}">${esc(l)}</tspan>`).join("")}</text>`;
  }

  /** numbers: the dartboard ring (all 20 numbers in board order, states colour-coded) or the compact row of chips. */
  function wNumbers(w, ctx, view) {
    const items = Array.isArray(w.items) ? w.items.filter(isObject) : [];
    const byNumber = new Map();
    for (const item of items) byNumber.set(int(item.n), item);
    const stateOf = (item) => (item && NUMBER_STATES.includes(item.state) ? item.state : "normal");
    const stateName = (state) => ({ normal: "", hot: U(ctx, "Target"), done: U(ctx, "Done"), found: U(ctx, "Found"), forbidden: U(ctx, "Forbidden"), trap: U(ctx, "Trap"), treasure: U(ctx, "Treasure"), hidden: U(ctx, "Hidden"), mine: U(ctx, "Mine") }[state]);
    const owner = (item) => (item && item.owner !== undefined && item.owner !== null ? ` has-owner" style="${colorStyle(ctx, item.owner)}` : "");

    if (w.mode === "row") {
      const chips = items.map((item) => {
        const state = stateOf(item);
        const shown = state === "hidden" ? "?" : numberText(item.n, ctx);
        const label = item.label ? `<small>${esc(text(item.label, ctx))}</small>` : "";
        const aria = `${state === "hidden" ? "?" : numberText(item.n, ctx)}${stateName(state) ? `, ${stateName(state)}` : ""}`;
        return `<li class="mg-chip st-${state}${owner(item)}" data-k="n${esc(int(item.n))}" data-n="${esc(int(item.n))}" aria-label="${esc(aria)}"><b>${esc(shown)}</b>${label}${STATE_ICON[state] ? icon(STATE_ICON[state], "mg-chip-ic") : ""}</li>`;
      });
      const center = w.center ? `<p class="mg-row-center">${esc(text(w.center, ctx))}</p>` : "";
      return `${center}<ul class="mg-chips">${chips.join("")}</ul>`;
    }

    let segments = "";
    BOARD.forEach((n, i) => {
      const item = byNumber.get(n);
      const state = stateOf(item);
      const mid = i * 18;
      const polar = (r) => {
        const a = ((mid - 90) * Math.PI) / 180;
        return [r * Math.cos(a), r * Math.sin(a)];
      };
      const label = item && item.label ? text(item.label, ctx) : "";
      const glyph = STATE_ICON[state];
      const shown = state === "hidden" ? "?" : String(n);
      let inner;
      if (glyph || label) {
        const [ix, iy] = polar(58);
        const [tx, ty] = polar(77);
        inner = (label ? `<text class="mg-seg-label" x="${fix(ix)}" y="${fix(iy)}" text-anchor="middle" dominant-baseline="central" font-size="10">${esc(label)}</text>` : nestedIcon(glyph, ix, iy, 17))
          + `<text class="mg-seg-num" x="${fix(tx)}" y="${fix(ty)}" text-anchor="middle" dominant-baseline="central" font-size="14">${esc(shown)}</text>`;
      } else {
        const [tx, ty] = polar(67);
        inner = `<text class="mg-seg-num" x="${fix(tx)}" y="${fix(ty)}" text-anchor="middle" dominant-baseline="central" font-size="19">${esc(shown)}</text>`;
      }
      const aria = `${shown}${stateName(state) ? `, ${stateName(state)}` : ""}`;
      segments += `<g class="mg-seg st-${state}${item ? "" : " is-plain"}${owner(item)}" data-k="n${n}" data-n="${n}" aria-label="${esc(aria)}"><path class="mg-seg-bg" d="${wedgePath(i, 40, 95)}"/>${inner}</g>`;
    });
    const bull = byNumber.get(25);
    const bullState = stateOf(bull);
    const center = w.center ? ringCenter(text(w.center, ctx)) : bull ? `<text class="mg-seg-num" text-anchor="middle" dominant-baseline="central" font-size="${bullState === "hidden" ? 18 : 14}">${esc(bullState === "hidden" ? "?" : "25")}</text>` : "";
    return `<svg class="mg-ring" viewBox="-100 -100 200 200" role="img" aria-label="${esc(U(ctx, "Dartboard"))}">
      <circle class="mg-ring-rim" r="99"/>${segments}
      <g class="mg-seg mg-seg-bull st-${bullState}${bull ? "" : " is-plain"}${owner(bull)}" data-k="n25" data-n="25"><circle class="mg-seg-bg" r="34"/>${center}</g>
    </svg>`;
  }

  /** bomb: the bomb with fuse and countdown above the participants; it hops to the holder. */
  function wBomb(w, ctx, view) {
    const seats = Math.max(2, view && Array.isArray(view.names) ? view.names.length : 2, int(w.holder) + 1);
    const holder = clamp(int(w.holder), 0, seats - 1);
    const count = Math.max(0, int(w.count));
    const max = Math.max(count, int(w.max, count), 1);
    let seat = "";
    for (let i = 0; i < seats; i++) seat += `<div class="mg-seat${i === holder ? " is-holder" : ""}" style="${colorStyle(ctx, i)}">${avatar(view, i, ctx)}<span class="mg-seat-name">${esc(nameOf(view, i, ctx))}</span></div>`;
    let fuse = "";
    for (let i = 0; i < Math.min(max, 12); i++) fuse += `<i class="mg-fuse-dot${i < count ? " is-lit" : ""}"></i>`;
    const fuseText = w.fuse ? text(w.fuse, ctx) : "";
    return `<div class="mg-bomb-stage${count <= 1 ? " is-critical" : ""}" style="--seats:${seats}">
      <div class="mg-bomb-lane"><div class="mg-bomb" style="left:${fix(((holder + 0.5) / seats) * 100)}%;${colorStyle(ctx, holder)}"><div class="mg-bomb-hop">
        <svg class="mg-bomb-svg" viewBox="0 0 100 112" aria-hidden="true">
          <path class="mg-bomb-fuse" d="M58 22c4-9 12-8 16-14" fill="none" stroke-width="4" stroke-linecap="round"/>
          <path class="mg-bomb-spark" d="M74 2l2.500 5.500 5.500 2.500-5.500 2.500L74 18l-2.500-5.500L66 10l5.500-2.500z"/>
          <rect class="mg-bomb-cap" x="40" y="18" width="24" height="12" rx="3"/>
          <circle class="mg-bomb-body" cx="50" cy="66" r="40"/>
          <ellipse class="mg-bomb-shine" cx="34" cy="48" rx="10" ry="6" transform="rotate(-35 34 48)"/>
          <text class="mg-bomb-count" x="50" y="68" text-anchor="middle" dominant-baseline="central" font-size="40">${esc(count)}</text>
        </svg></div></div></div>
      <div class="mg-seats">${seat}</div>
      <div class="mg-fuse" aria-label="${esc(U(ctx, "Countdown {n}", { n: count }))}">${fuse}</div>
      ${fuseText ? `<p class="mg-fuse-text">${esc(fuseText)}</p>` : ""}
    </div>`;
  }

  /** bricks: a wall of bricks per slot; a destroyed brick crumbles away (the top bricks fall first). */
  function wBricks(w, ctx, view) {
    const walls = Array.isArray(w.walls) ? w.walls.filter(isObject) : [];
    return `<div class="mg-walls">${walls.map((wall) => {
      const max = clamp(int(wall.max, int(wall.bricks)), 1, 40);
      const left = clamp(int(wall.bricks), 0, max);
      const perRow = max > 12 ? 5 : 3;
      let rows = "";
      const rowCount = Math.ceil(max / perRow);
      for (let r = rowCount - 1; r >= 0; r--) {
        let cells = "";
        for (let c = 0; c < perRow; c++) {
          const index = r * perRow + c;
          if (index < max) cells += `<i class="mg-brick${index < left ? "" : " is-gone"}" data-i="${index}" style="--rot:${((index * 37) % 21) - 10}deg;--dx:${((index * 53) % 17) - 8}px"></i>`;
        }
        rows += `<div class="mg-brick-row${r % 2 ? " is-shift" : ""}">${cells}</div>`;
      }
      return `<div class="mg-wall" data-k="wall${esc(int(wall.slot))}" style="${colorStyle(ctx, wall.slot)}" role="img" aria-label="${esc(U(ctx, "{name}: {n} bricks", { name: nameOf(view, int(wall.slot), ctx), n: left }))}">
        <div class="mg-wall-head">${avatar(view, int(wall.slot), ctx)}<span class="mg-wall-name">${esc(nameOf(view, int(wall.slot), ctx))}</span><b class="mg-wall-count">${left}</b></div>
        <div class="mg-wall-body">${rows}</div></div>`;
    }).join("")}</div>`;
  }

  /** sequence: number tiles shown for `seconds` seconds (countdown ring), then hidden as "?"; the numbers entered so far. */
  function wSequence(w, ctx) {
    const items = Array.isArray(w.items) ? w.items : [];
    const visible = w.visible === true;
    const seconds = Math.max(0, num(w.seconds));
    const left = ctx && ctx.timers && ctx.timers.seq !== undefined ? ctx.timers.seq : Math.ceil(seconds);
    const tiles = items.map((value, i) => {
      const shown = visible && value !== null && value !== undefined;
      return `<li class="mg-tile${shown ? " is-open" : ""}" data-k="t${i}"><span class="mg-tile-back" aria-hidden="true">?</span><b class="mg-tile-face">${shown ? esc(numberText(value, ctx)) : ""}</b><i class="mg-tile-no">${i + 1}</i><span class="mg-sr">${esc(shown ? numberText(value, ctx) : U(ctx, "Hidden"))}</span></li>`;
    });
    const entered = Array.isArray(w.entered) ? w.entered : [];
    const slots = Math.max(items.length, entered.length);
    let enteredHtml = "";
    for (let i = 0; i < slots; i++) enteredHtml += entered[i] !== undefined && entered[i] !== null ? `<li class="mg-tile is-entry is-open" data-k="e${i}"><b class="mg-tile-face">${esc(numberText(entered[i], ctx))}</b></li>` : `<li class="mg-tile is-entry is-empty" data-k="e${i}"><i class="mg-tile-no">${i + 1}</i></li>`;
    const ring = visible && seconds > 0
      ? `<div class="mg-countdown" data-timer="seq" style="--dur:${fix(seconds)}s" role="timer" aria-label="${esc(U(ctx, "Memorise the numbers"))}"><svg viewBox="0 0 44 44" aria-hidden="true"><circle class="mg-ring-bg" cx="22" cy="22" r="19"/><circle class="mg-ring-run" cx="22" cy="22" r="19" pathLength="100"/></svg><b>${esc(Math.max(0, int(left)))}</b></div>`
      : "";
    return `<div class="mg-seq${visible ? " is-visible" : ""}"><div class="mg-seq-row"><ul class="mg-tiles">${tiles.join("")}</ul>${ring}</div>${entered.length || items.length ? `<p class="mg-cap">${esc(U(ctx, "Your numbers"))}</p><ul class="mg-tiles">${enteredHtml}</ul>` : ""}</div>`;
  }

  /** boss: the monster with its health bar; the bar drains slowly behind the real value (a "damage trail"). */
  function wBoss(w, ctx) {
    const max = Math.max(1, num(w.max, 20));
    const hp = clamp(num(w.hp, max), 0, max);
    const dead = hp <= 0;
    const name = w.name ? text(w.name, ctx) : U(ctx, "Boss");
    return `<div class="mg-boss${dead ? " is-dead" : ""}">
      <svg class="mg-boss-svg" viewBox="0 0 160 150" role="img" aria-label="${esc(name)}">
        <ellipse class="mg-boss-shadow" cx="80" cy="141" rx="48" ry="7"/>
        <g class="mg-boss-body">
          <path class="mg-boss-horn" d="M44 48L30 8l34 26zM116 48l14-40-34 26z"/>
          <path class="mg-boss-arm" d="M34 92C16 92 8 108 14 122c6-6 12-8 20-6zM126 92c18 0 26 16 20 30-6-6-12-8-20-6z"/>
          <path class="mg-boss-skin" d="M28 118C16 70 38 28 80 28s64 42 52 90c-8 24-96 24-104 0z"/>
          <path class="mg-boss-belly" d="M50 122c4-18 56-18 60 0-8 10-52 10-60 0z"/>
          <g class="mg-boss-eyes"><ellipse class="mg-eye" cx="60" cy="76" rx="14" ry="16"/><ellipse class="mg-eye" cx="100" cy="76" rx="14" ry="16"/><circle class="mg-pupil" cx="63" cy="80" r="6"/><circle class="mg-pupil" cx="97" cy="80" r="6"/><path class="mg-brow" d="M44 58l30 10M116 58l-30 10"/></g>
          <g class="mg-boss-dead-eyes"><path class="mg-brow" d="M50 66l20 20M70 66L50 86M90 66l20 20M110 66L90 86"/></g>
          <path class="mg-boss-mouth" d="M52 102c16 12 40 12 56 0-6 18-50 18-56 0z"/>
          <path class="mg-boss-teeth" d="M60 106l4 8 4-6 4 8 4-6 4 8 4-6 4 8 4-6 4 6z"/>
        </g>
      </svg>
      <div class="mg-boss-info"><span class="mg-boss-name">${esc(name)}</span>
        <div class="mg-hp" role="progressbar" aria-valuemin="0" aria-valuemax="${esc(max)}" aria-valuenow="${esc(hp)}" aria-label="${esc(U(ctx, "Health"))}"><i class="mg-hp-trail" style="width:${fix((hp / max) * 100)}%"></i><i class="mg-hp-fill" style="width:${fix((hp / max) * 100)}%"></i><b class="mg-hp-text">${esc(Math.round(hp))} / ${esc(Math.round(max))}</b></div>
      </div>
    </div>`;
  }

  /** vault: reveal digits as supplied by the game and use the number of opened locks to animate the lamps and door. */
  function wVault(w, ctx, view) {
    const digits = Array.isArray(w.digits) ? w.digits : [];
    // Older descriptors used visible digits to signal progress. The result can now reveal locked digits too.
    const revealed = digits.filter((d) => d !== null && d !== undefined).length;
    const opened = clamp(int(w.opened, revealed), 0, digits.length);
    const index = clamp(int(w.index, opened), 0, Math.max(digits.length, 1));
    const open = digits.length > 0 && opened === digits.length;
    const lamps = digits.map((digit, i) => {
      const current = i === index && view?.stage !== "done";
      return `<li class="mg-lamp${i < opened ? " is-open" : current ? " is-current" : ""}" data-k="d${i}"><span class="mg-lamp-led"></span><b>${digit != null ? esc(numberText(digit, ctx)) : icon("lock")}</b></li>`;
    }).join("");
    let ticks = "";
    for (let i = 0; i < 20; i++) ticks += `<path d="M0 -45V${i % 5 === 0 ? -37 : -41}" transform="rotate(${i * 18})"/>`;
    return `<div class="mg-vault${open ? " is-open" : ""}" style="--rot:${index * 117 + opened * 23}deg">
      <div class="mg-safe"><div class="mg-safe-inside">${icon("coin")}${icon("gem")}${icon("coin")}</div>
        <div class="mg-safe-door"><svg class="mg-dial" viewBox="-50 -50 100 100" aria-hidden="true"><circle class="mg-dial-face" r="47"/><g class="mg-dial-rot"><circle class="mg-dial-knob" r="30"/><g class="mg-dial-ticks">${ticks}</g><path class="mg-dial-pointer" d="M0 -30L6 -8 0 -12-6 -8z"/></g><path class="mg-dial-mark" d="M-5 -52h10l-5 9z"/></svg>
          <span class="mg-safe-handle"></span></div></div>
      <ul class="mg-lamps" aria-label="${esc(U(ctx, "Combination"))}">${lamps}</ul>
    </div>`;
  }

  /** meter: a gauge with the goal marker; beyond the goal is the bust zone, an over-the-goal value turns the bar red. */
  function wMeter(w, ctx, view) {
    const value = num(w.value);
    const goal = num(w.goal);
    const scale = goal > 0 ? Math.max(goal * 1.3, value * 1.05, goal + 1) : Math.max(value * 1.2, 10);
    const over = w.over === true;
    const label = w.label ? text(w.label, ctx) : w.slot !== undefined && w.slot !== null ? nameOf(view, int(w.slot), ctx) : "";
    const style = w.slot !== undefined && w.slot !== null ? colorStyle(ctx, w.slot) : "";
    return `<div class="mg-meter${over ? " is-over" : ""}" style="${style}">
      <div class="mg-meter-head"><span class="mg-meter-label">${esc(label)}</span><b class="mg-meter-value">${esc(Math.round(value * 10) / 10)}${goal > 0 ? `<small> / ${esc(goal)}</small>` : ""}</b></div>
      <div class="mg-gauge" role="meter" aria-valuenow="${esc(value)}" aria-valuemin="0" aria-valuemax="${esc(goal || scale)}"><i class="mg-gauge-fill" style="width:${fix(clamp((value / scale) * 100, 0, 100))}%"></i>
        ${goal > 0 ? `<i class="mg-gauge-bust" style="left:${fix((goal / scale) * 100)}%"></i><i class="mg-gauge-goal" style="left:${fix((goal / scale) * 100)}%"><b>${esc(goal)}</b></i>` : ""}</div>
      ${over ? `<p class="mg-meter-over">${icon("bomb")}<span>${esc(U(ctx, "Bust!"))}</span></p>` : ""}
    </div>`;
  }

  /** ladder: steps up to max; the steps already climbed are green, the current one is lit. */
  function wLadder(w, ctx) {
    const max = clamp(int(w.max, 10), 1, 40);
    const step = clamp(int(w.step), 0, max);
    let steps = "";
    for (let i = 1; i <= max; i++) steps += `<li class="mg-step${i < step ? " is-done" : i === step ? " is-now" : ""}" data-k="s${i}" style="--h:${fix(24 + (76 * i) / max)}%"><b>${i}</b></li>`;
    const label = w.label ? `<p class="mg-cap">${esc(text(w.label, ctx))}</p>` : "";
    return `<div class="mg-ladder" role="img" aria-label="${esc(U(ctx, "Step {n} of {max}", { n: step, max }))}">${label}<ol class="mg-steps" style="--max:${max}">${steps}<li class="mg-token${step ? "" : " is-start"}" aria-hidden="true" style="left:${fix(step ? ((step - 0.5) / max) * 100 : 0)}%;bottom:${fix(step ? 24 + (76 * step) / max : 0)}%">${icon("star")}</li></ol></div>`;
  }

  /** darts: one row per slot with the darts of the current round as chips (green = good, red = bad). */
  function wDarts(w, ctx, view) {
    const rows = Array.isArray(w.rows) ? w.rows.filter(isObject) : [];
    return `<div class="mg-dartrows">${rows.map((row) => {
      const darts = Array.isArray(row.darts) ? row.darts : [];
      const chips = darts.map((dart, i) => `<li class="mg-dart tone-${["good", "bad"].includes(dart && dart.tone) ? dart.tone : "plain"}${dart && !int(dart.n) && !dart.text ? " is-miss" : ""}" data-k="d${i}">${esc(dartText(dart, ctx))}</li>`).join("");
      return `<div class="mg-dartrow" data-k="r${esc(int(row.slot))}" style="${colorStyle(ctx, row.slot)}">${avatar(view, int(row.slot), ctx)}<span class="mg-dartrow-name">${esc(nameOf(view, int(row.slot), ctx))}</span><ul class="mg-darts">${chips || `<li class="mg-dart is-empty" data-k="none">—</li>`}</ul></div>`;
    }).join("")}</div>`;
  }

  /** teams: one panel per team with its members and a progress bar of `goal` pips. */
  function wTeams(w, ctx, view) {
    const teams = Array.isArray(w.teams) ? w.teams.filter(isObject) : [];
    const best = Math.max(0, ...teams.map((t) => num(t.progress)));
    return `<div class="mg-teams">${teams.map((team, ti) => {
      const goal = clamp(int(team.goal, 5), 1, 30);
      const progress = clamp(int(team.progress), 0, goal);
      let pips = "";
      for (let i = 0; i < goal; i++) pips += `<i class="mg-pip${i < progress ? " is-on" : ""}"></i>`;
      const members = (Array.isArray(team.slots) ? team.slots : []).map((slot) => `<span class="mg-member" style="${colorStyle(ctx, slot)}">${avatar(view, int(slot), ctx)}<span>${esc(nameOf(view, int(slot), ctx))}</span></span>`).join("");
      return `<div class="mg-team${progress > 0 && progress === best ? " is-lead" : ""}${progress >= goal ? " is-complete" : ""}" data-k="team${ti}"><div class="mg-team-head"><b class="mg-team-name">${esc(text(team.name, ctx) || U(ctx, "Team {n}", { n: ti + 1 }))}</b><b class="mg-team-count">${progress}/${goal}</b></div><div class="mg-members">${members}</div><div class="mg-pips" role="progressbar" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${progress}">${pips}</div></div>`;
    }).join("")}</div>`;
  }

  /** list: anything else as a two column table. */
  function wList(w, ctx, view) {
    const rows = Array.isArray(w.rows) ? w.rows.filter(isObject) : [];
    const title = w.title ? `<caption>${esc(text(w.title, ctx))}</caption>` : "";
    const body = rows.map((row, i) => {
      const dot = row.slot !== undefined && row.slot !== null ? `<i class="mg-dot" style="${colorStyle(ctx, row.slot)}"></i>` : "";
      const tone = ["good", "bad", "warn"].includes(row.tone) ? ` tone-${row.tone}` : "";
      return `<tr class="mg-tr${tone}" data-k="r${i}"><th scope="row">${dot}${esc(text(row.label, ctx))}</th><td>${esc(text(row.value, ctx))}</td></tr>`;
    }).join("");
    return `<table class="mg-table">${title}<tbody>${body}</tbody></table>`;
  }

  /** banner: a toast-like strip with a short message. */
  function wBanner(w, ctx) {
    const tone = ["good", "bad", "warn"].includes(w.tone) ? w.tone : "info";
    const glyph = { good: "check", bad: "cross", warn: "alert", info: "star" }[tone];
    return `<div class="mg-banner is-${tone}" role="status">${icon(glyph)}<span>${esc(text(w.text, ctx))}</span></div>`;
  }

  const WIDGETS = { target: wTarget, rope: wRope, numbers: wNumbers, bomb: wBomb, bricks: wBricks, sequence: wSequence, boss: wBoss, vault: wVault, meter: wMeter, ladder: wLadder, darts: wDarts, teams: wTeams, list: wList, banner: wBanner };

  /**
   * One widget as an HTML string; an unknown or broken widget gives an empty string and never throws.
   * w: a widget of the descriptor, ctx: see the header, view: the whole descriptor (optional, gives the names of the slots).
   */
  function widget(w, ctx, view, index = 0) {
    if (!isObject(w)) return "";
    const render = WIDGETS[w.type];
    if (!render) return "";
    try {
      const inner = render(w, ctx || {}, view || null);
      return inner ? `<section class="mg-w mg-w-${w.type}" data-k="w${index}-${w.type}">${inner}</section>` : "";
    } catch (error) {
      return "";
    }
  }

  // ------------------------------------------------------------------ stages
  /** A button for a hardware key hint; static (not clickable) when the host does not handle actions (live display). */
  function button(ctx, { act, payload, label, key, enabled = true, cls = "" }) {
    const hint = keyHint(key);
    const inner = `<span class="mg-btn-label">${esc(label)}</span>${hint ? `<kbd class="mg-key">${esc(hint)}</kbd>` : ""}`;
    const keyClass = key ? ` is-key-${esc(String(key).toUpperCase())}` : "";
    if (!ctx || typeof ctx.onAction !== "function") return `<div class="mg-btn is-static${keyClass}${enabled ? "" : " is-disabled"} ${cls}">${inner}</div>`;
    const data = payload === undefined ? "" : ` data-payload="${esc(JSON.stringify(payload))}"`;
    return `<button type="button" class="mg-btn${keyClass} ${cls}" data-act="${esc(act)}"${data}${enabled ? "" : ' disabled aria-disabled="true"'}>${inner}</button>`;
  }

  /** The participants strip: avatar, name, score, hearts, bricks, tag and the out state, the active slot highlighted. */
  function strip(view, ctx) {
    const count = Math.max(int(view.n), Array.isArray(view.names) ? view.names.length : 0, Array.isArray(view.slots) ? view.slots.length : 0);
    let out = "";
    for (let i = 0; i < count; i++) {
      const s = (Array.isArray(view.slots) && view.slots[i]) || {};
      const active = view.active === i;
      const isOut = s.out === true;
      let stat = "";
      if (s.lives !== undefined && s.lives !== null) {
        const max = clamp(int(s.maxLives, int(s.lives)), int(s.lives), 12);
        let hearts = "";
        for (let h = 0; h < max; h++) hearts += `<span class="mg-heart ${h < s.lives ? "is-full" : "is-lost"}" data-i="${h}">${icon("heart")}</span>`;
        stat += `<span class="mg-hearts" role="img" aria-label="${esc(U(ctx, "{n} lives", { n: int(s.lives) }))}">${hearts}</span>`;
      }
      if (s.bricks !== undefined && s.bricks !== null) stat += `<span class="mg-sbricks" role="img" aria-label="${esc(U(ctx, "{n} bricks", { n: int(s.bricks) }))}">${icon("brick")}<b>${int(s.bricks)}</b></span>`;
      if (s.score !== undefined && s.score !== null) stat += `<b class="mg-sscore">${esc(typeof s.score === "number" ? Math.round(s.score * 10) / 10 : text(s.score, ctx))}</b>`;
      out += `<div class="mg-slot${active ? " is-active" : ""}${isOut ? " is-out" : ""}" data-k="slot${i}" data-slot="${i}" style="${colorStyle(ctx, i)}"${active ? ' aria-current="true"' : ""}>
        <span class="mg-slot-top">${avatar(view, i, ctx)}<span class="mg-sname">${esc(nameOf(view, i, ctx))}</span></span>
        <span class="mg-sstat">${stat}</span>
        ${isOut ? `<span class="mg-tag is-out">${icon("skull")}${esc(U(ctx, "Out"))}</span>` : s.tag ? `<span class="mg-tag">${esc(text(s.tag, ctx))}</span>` : ""}
        ${s.text ? `<span class="mg-stext">${esc(text(s.text, ctx))}</span>` : ""}
      </div>`;
    }
    return `<div class="mg-strip" style="--n:${Math.max(1, count)}">${out}</div>`;
  }

  /** The card artwork: js/minigameCards.js when it exists, else a simple CSS card. */
  function cardArt(view, ctx) {
    const cards = root.MinigameCards;
    if (cards && typeof cards.svg === "function") {
      try {
        const svg = cards.svg(view.art || view.key, { title: text(view.name, ctx), text: text(view.summary, ctx), number: view.id });
        if (svg) return `<div class="mg-card-art">${svg}</div>`;
      } catch (error) {
        // the CSS card below
      }
    }
    const glyph = view.category === "multi" ? "group" : view.category === "coop" ? "team" : "swords";
    return `<div class="mg-card cat-${esc(view.category || "duel")}" role="img" aria-label="${esc(text(view.name, ctx))}"><i class="mg-card-no">${esc(view.id)}</i>${icon(glyph, "mg-card-ic")}<b class="mg-card-name">${esc(text(view.name, ctx))}</b></div>`;
  }

  /** The minigame registry (browser: window.Minigames, Node: the required module) to read the labels of the parameters. */
  function registry() {
    if (root.Minigames) return root.Minigames;
    try {
      return typeof module !== "undefined" && module.exports && typeof require === "function" ? require("./minigames/core.js") : null;
    } catch (error) {
      return null;
    }
  }

  /** The parameter chips of the introduction: a label (from the handler's parameter specification) and the value. */
  function paramChips(view, ctx) {
    const def = (registry() && registry().get && registry().get(view.id)) || null;
    const specs = (def && def.params) || {};
    const chips = [];
    for (const [name, value] of Object.entries(view.params || {})) {
      const label = specs[name] && specs[name].label ? text(specs[name].label, ctx) : name.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
      if (value === false) continue;
      const shown = value === true ? "" : `<b>${esc(typeof value === "string" ? text(value, ctx) : value)}</b>`;
      chips.push(`<li class="mg-param" data-k="p-${esc(name)}">${value === true ? icon("check") : ""}<span>${esc(label)}</span>${shown}</li>`);
    }
    return chips.slice(0, 8).join("");
  }

  /** The introduction: the card, the rules, the parameters, the stake, the participants and the big Ready button. */
  function htmlIntro(view, ctx) {
    const category = { duel: U(ctx, "Head-to-Head"), multi: U(ctx, "Group Challenge"), coop: U(ctx, "Cooperative") }[view.category] || "";
    const rules = (view.rules || []).map((rule, i) => `<li data-k="r${i}">${esc(text(rule, ctx))}</li>`).join("");
    const stake = ctx.stake && Array.isArray(ctx.stake.lines) && ctx.stake.lines.length ? `<section class="mg-box mg-stake"><h3>${icon("coin")}${esc(U(ctx, "Stake"))}</h3><ul>${ctx.stake.lines.map((l, i) => `<li data-k="s${i}">${esc(text(l, ctx))}</li>`).join("")}</ul></section>` : "";
    const names = Array.isArray(view.names) ? view.names : [];
    const sep = view.category === "duel" && names.length === 2;
    const parts = names.map((name, i) => `${i && sep ? `<span class="mg-vs">${esc(U(ctx, "vs"))}</span>` : ""}<li class="mg-part" data-k="p${i}" style="${colorStyle(ctx, i)}">${avatar(view, i, ctx)}<span>${esc(name)}</span></li>`).join("");
    const params = paramChips(view, ctx);
    const left = ctx.timers && ctx.timers.ready !== undefined ? ctx.timers.ready : int(ctx.autoReady);
    // the number sits in a <b> that the countdown updates in place: the translated sentence is split at a placeholder
    const auto = int(ctx.autoReady) > 0 && ctx.autoTimers !== false ? `<p class="mg-auto" data-timer="ready" style="--dur:${int(ctx.autoReady)}s"><span>${esc(U(ctx, "Starting in {n} s", { n: "\u0000" })).replace("\u0000", `<b>${esc(Math.max(0, left))}</b>`)}</span><i class="mg-auto-bar"></i></p>` : "";
    const stars = clamp(int(view.difficulty, 1), 1, 3);
    return `<div class="mg-intro">
      <div class="mg-intro-card">${cardArt(view, ctx)}</div>
      <div class="mg-intro-info">
        <header class="mg-intro-head"><span class="mg-cat cat-${esc(view.category || "duel")}">${icon(view.category === "multi" ? "group" : view.category === "coop" ? "team" : "swords")}${esc(category)}</span>
          <span class="mg-level" role="img" aria-label="${esc(U(ctx, "Difficulty {n} of 3", { n: stars }))}">${[1, 2, 3].map((i) => `<i class="${i <= stars ? "is-on" : ""}">${icon("star")}</i>`).join("")}</span>
          <h2 class="mg-title">${esc(text(view.name, ctx))}</h2>${view.summary ? `<p class="mg-summary">${esc(text(view.summary, ctx))}</p>` : ""}</header>
        ${rules ? `<section class="mg-box mg-rules"><h3>${esc(U(ctx, "Rules"))}</h3><ol>${rules}</ol></section>` : ""}
        ${params ? `<ul class="mg-params" aria-label="${esc(U(ctx, "Settings"))}">${params}</ul>` : ""}
        ${stake}
        ${parts ? `<ul class="mg-parts" aria-label="${esc(U(ctx, "Players"))}">${parts}</ul>` : ""}
        <footer class="mg-intro-foot">${button(ctx, { act: "ready", label: U(ctx, "Ready"), key: "R", cls: "is-primary is-big" })}${auto}</footer>
      </div>
    </div>`;
  }

  /** The play stage: participants, prompt and hint, the widgets and the decision buttons / number choices. */
  function htmlPlay(view, ctx) {
    const input = view.input || {};
    const choices = (input.choices || []).map((c) => button(ctx, { act: c.action, payload: c.payload, label: text(c.label, ctx), key: c.key, enabled: c.enabled !== false, cls: "mg-choice" })).join("");
    const buttons = (input.buttons || []).map((b) => button(ctx, { act: b.id, payload: b.payload, label: text(b.label, ctx) || String(b.id), key: b.key, enabled: b.enabled !== false, cls: b.primary ? "is-primary" : "" })).join("");
    const widgets = (view.widgets || []).map((w, i) => widget(w, ctx, view, i)).join("");
    const dartHint = input.dart ? `<p class="mg-darthint">${icon("dart")}<span>${esc(U(ctx, "Enter the dart"))}</span></p>` : "";
    return `<div class="mg-play">
      ${strip(view, ctx)}
      <div class="mg-promptbox">${view.prompt ? `<h2 class="mg-prompt" aria-live="polite">${esc(text(view.prompt, ctx))}</h2>` : ""}${view.hint ? `<p class="mg-hint">${esc(text(view.hint, ctx))}</p>` : ""}${dartHint}</div>
      <div class="mg-widgets">${widgets}</div>
      ${choices || buttons ? `<div class="mg-actions">${choices ? `<div class="mg-choices">${choices}</div>` : ""}${buttons ? `<div class="mg-buttons">${buttons}</div>` : ""}</div>` : ""}
    </div>`;
  }

  /** The result: winners with crowns, losers, the draw state, the note, the outcome lines and the Continue button. */
  function htmlDone(view, ctx) {
    const result = view.result || { winners: [], losers: [], draw: true };
    const winners = result.winners || [];
    const losers = result.losers || [];
    const me = ctx.me;
    const mine = me !== undefined && me !== null;
    let head;
    if (result.cancelled) head = U(ctx, "Cancelled");
    else if (result.draw) head = U(ctx, "Draw");
    else if (mine && winners.includes(me)) head = U(ctx, "You win");
    else if (mine && losers.includes(me)) head = U(ctx, "You lose");
    else head = winners.length > 1 ? U(ctx, "Winners") : U(ctx, "Winner");
    const chips = (slot) => {
      const score = result.scores && result.scores[slot];
      const contribution = result.contributions && result.contributions[slot];
      return `${Number.isFinite(score) && score >= 0 ? `<span class="mg-pill" title="${esc(U(ctx, "Score"))}">${icon("star")}${esc(Math.round(score * 10) / 10)}</span>` : ""}${Number.isFinite(contribution) && contribution > 0 ? `<span class="mg-pill" title="${esc(U(ctx, "Contribution"))}">${icon("bolt")}${esc(Math.round(contribution * 10) / 10)}</span>` : ""}`;
    };
    const card = (slot, win) => `<li class="mg-res${win ? " is-winner" : " is-loser"}" data-k="res${slot}" style="${colorStyle(ctx, slot)}">${win ? `<span class="mg-crown">${icon("crown")}</span>` : ""}${avatar(view, slot, ctx)}<span class="mg-res-person"><b class="mg-res-name">${esc(nameOf(view, slot, ctx))}</b>${ctx.transferBadge?.(slot) || ""}</span>${chips(slot)}</li>`;
    const all = Array.from({ length: Math.max(int(view.n), (view.names || []).length) }, (_, i) => i);
    const draws = result.draw ? all.map((slot) => card(slot, false).replace("is-loser", "is-draw")) : [];
    const outcome = ctx.outcome && Array.isArray(ctx.outcome.lines) && ctx.outcome.lines.length ? `<section class="mg-box mg-outcome"><h3>${icon("coin")}${esc(U(ctx, "Outcome"))}</h3><ul>${ctx.outcome.lines.map((l, i) => `<li data-k="o${i}">${esc(text(l, ctx))}</li>`).join("")}</ul></section>` : "";
    const final = !ctx.compact && (view.widgets || []).length ? `<div class="mg-final mg-widgets">${view.widgets.map((w, i) => widget(w, ctx, view, i)).join("")}</div>` : "";
    return `<div class="mg-done${result.draw ? " is-draw" : ""}${result.cancelled ? " is-cancelled" : ""}">
      <div class="mg-done-content">
        <div class="mg-done-main">
          <div class="mg-verdict"><span class="mg-verdict-ic">${icon(result.draw ? "handshake" : "crown")}</span><h2 class="mg-verdict-text" aria-live="polite">${esc(head)}</h2><p class="mg-verdict-game">${esc(text(view.name, ctx))}</p></div>
          <ul class="mg-results">${result.draw ? draws.join("") : winners.map((s) => card(s, true)).join("") + losers.map((s) => card(s, false)).join("")}</ul>
          ${result.note ? `<p class="mg-note">${esc(text(result.note, ctx))}</p>` : ""}
          ${outcome}
        </div>
        ${final}
      </div>
      <div class="mg-done-foot">${button(ctx, { act: "continue", label: U(ctx, "Continue"), key: "R", cls: "is-primary is-big" })}</div>
    </div>`;
  }

  /** The markup of the whole view for its stage (intro, play, done). */
  function stage(view, ctx) {
    if (!isObject(view)) return "";
    const c = ctx || {};
    try {
      return view.stage === "intro" ? htmlIntro(view, c) : view.stage === "done" ? htmlDone(view, c) : htmlPlay(view, c);
    } catch (error) {
      return "";
    }
  }

  // ------------------------------------------------------------------ the DOM layer (browser only)
  /** Does the node carry the data-k key that pairs it with the node of the previous render? */
  const keyOf = (node) => (node.nodeType === 1 ? node.getAttribute("data-k") : null);

  /** Make the attributes of `old` equal to those of `fresh`; classes of running effects (mg-fx-*) survive. */
  function syncAttributes(old, fresh) {
    for (const attr of Array.from(fresh.attributes)) {
      if (attr.name === "class") {
        const keep = Array.from(old.classList).filter((c) => c.startsWith("mg-fx-"));
        const wanted = [...Array.from(fresh.classList), ...keep].join(" ");
        if (old.getAttribute("class") !== wanted) old.setAttribute("class", wanted);
      } else if (old.getAttribute(attr.name) !== attr.value) old.setAttribute(attr.name, attr.value);
    }
    for (const attr of Array.from(old.attributes)) {
      if (fresh.hasAttribute(attr.name)) continue;
      if (attr.name === "class") {
        const keep = Array.from(old.classList).filter((c) => c.startsWith("mg-fx-"));
        if (keep.length) old.setAttribute("class", keep.join(" "));
        else old.removeAttribute("class");
      } else old.removeAttribute(attr.name);
    }
  }

  /** Morph the children of `from` into those of `to` (keeps nodes, so transitions run). Nodes are paired by data-k, else by position and tag. */
  function morphChildren(from, to) {
    const olds = Array.from(from.childNodes);
    const keyed = new Map();
    for (const node of olds) {
      const key = keyOf(node);
      if (key !== null) keyed.set(key, node);
    }
    const plain = olds.filter((node) => keyOf(node) === null);
    let next = 0;
    const used = new Set();
    let index = 0;
    for (const fresh of Array.from(to.childNodes)) {
      const key = keyOf(fresh);
      let match = null;
      if (key !== null) {
        match = keyed.get(key) || null;
        if (match && used.has(match)) match = null;
      } else {
        const candidate = plain[next];
        if (candidate && candidate.nodeType === fresh.nodeType && candidate.nodeName === fresh.nodeName) {
          match = candidate;
          next++;
        }
      }
      if (match) {
        used.add(match);
        if (match.nodeType === 1) {
          syncAttributes(match, fresh);
          morphChildren(match, fresh);
        } else if (match.nodeValue !== fresh.nodeValue) match.nodeValue = fresh.nodeValue;
        if (from.childNodes[index] !== match) from.insertBefore(match, from.childNodes[index] || null);
      } else {
        const created = fresh.cloneNode(true);
        used.add(created);
        from.insertBefore(created, from.childNodes[index] || null);
      }
      index++;
    }
    for (const node of Array.from(from.childNodes)) if (!used.has(node)) from.removeChild(node);
  }

  /** Replace the content of `body` by the markup, morphing the existing nodes when `morph` is true. */
  function patch(body, markup, morph) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    if (morph && body.firstChild) morphChildren(body, template.content);
    else {
      body.textContent = "";
      body.appendChild(template.content);
    }
  }

  const states = new WeakMap();
  const prefersReduced = () => Boolean(root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches);

  /** Create (once) the structure and the click handler inside the container; returns its state. */
  function ensure(el, ctx) {
    let st = states.get(el);
    if (!st) {
      el.classList.add("mg");
      el.innerHTML = '<div class="mg-body"></div><div class="mg-fx" aria-hidden="true"><div class="mg-flash"></div></div>';
      st = { el, body: el.firstChild, fx: el.lastChild, ctx: {}, prev: null, timers: {}, ready: null, seq: null, lock: 0, timeouts: new Set(), interval: null };
      st.onClick = (event) => {
        const target = event.target && event.target.closest ? event.target.closest("[data-act]") : null;
        if (!target || !el.contains(target) || target.disabled) return;
        const now = Date.now();
        if (now < st.lock) return;
        st.lock = now + CLICK_LOCK_MS;
        let payload;
        const raw = target.getAttribute("data-payload");
        if (raw !== null) {
          try {
            payload = JSON.parse(raw);
          } catch (error) {
            payload = undefined;
          }
        }
        if (typeof st.ctx.onAction === "function") st.ctx.onAction(target.getAttribute("data-act"), payload);
      };
      el.addEventListener("click", st.onClick);
      states.set(el, st);
    }
    if (ctx) st.ctx = ctx;
    return st;
  }

  /** Run fn after ms and forget the timeout when the view is cleared. */
  function later(st, fn, ms) {
    const id = setTimeout(() => {
      st.timeouts.delete(id);
      fn();
    }, ms);
    st.timeouts.add(id);
  }

  /** Start (or restart) a short CSS animation class on an element. */
  function pulse(st, el, cls, ms = 900) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth; // restart the animation
    el.classList.add(cls);
    later(st, () => el.classList.remove(cls), ms);
  }

  /** A short text that floats up from an element ("-3", "OUT", "+5"). */
  function floater(st, anchor, label, tone) {
    if (!anchor) return;
    const host = st.el.getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    const span = document.createElement("span");
    span.className = `mg-float${tone ? ` is-${tone}` : ""}`;
    span.textContent = label;
    span.style.left = `${box.left - host.left + box.width / 2}px`;
    span.style.top = `${box.top - host.top + box.height / 3}px`;
    st.fx.appendChild(span);
    later(st, () => span.remove(), 1500);
  }

  /** Confetti for the winner(s). */
  function confetti(st) {
    const colors = [...PALETTE, "#d9b44a", "#f4d983", "#ffffff"];
    for (let i = 0; i < 44; i++) {
      const piece = document.createElement("i");
      piece.className = "mg-confetti";
      piece.style.cssText = `--x:${Math.round(Math.random() * 100)}%;--dx:${Math.round(Math.random() * 160 - 80)}px;--r:${Math.round(Math.random() * 720 - 360)}deg;--d:${(2.4 + Math.random() * 2).toFixed(2)}s;--w:${(Math.random() * 0.6).toFixed(2)}s;--bg:${colors[i % colors.length]}`;
      st.fx.appendChild(piece);
      later(st, () => piece.remove(), 5200);
    }
  }

  /** A coin that flies from the element `from` (a rectangle relative to the viewport) to the participant `slot`. */
  function fly(st, rect, slot) {
    const target = st.body.querySelector(`.mg-slot[data-slot="${int(slot)}"]`);
    if (!rect || !target || typeof Element.prototype.animate !== "function") return;
    const host = st.el.getBoundingClientRect();
    const end = target.getBoundingClientRect();
    const piece = document.createElement("span");
    piece.className = "mg-fly";
    piece.innerHTML = icon("coin");
    const x0 = rect.left - host.left + rect.width / 2;
    const y0 = rect.top - host.top + rect.height / 2;
    piece.style.left = `${x0}px`;
    piece.style.top = `${y0}px`;
    st.fx.appendChild(piece);
    const animation = piece.animate([{ transform: "translate(-50%,-50%) scale(1.6)", opacity: 1 }, { transform: `translate(calc(-50% + ${end.left - host.left + end.width / 2 - x0}px), calc(-50% + ${end.top - host.top + end.height / 2 - y0}px)) scale(0.5)`, opacity: 0.2 }], { duration: 850, easing: "cubic-bezier(0.5, 0, 0.8, 0.4)" });
    animation.onfinish = () => piece.remove();
    later(st, () => piece.remove(), 1200);
  }

  /** The rectangles of the treasure items of the previous descriptor (before the markup changes), by number. */
  function treasureRects(st, prev) {
    const rects = {};
    if (!prev) return rects;
    for (const w of prev.widgets || []) {
      if (w.type !== "numbers") continue;
      for (const item of w.items || []) {
        if (item.state !== "treasure") continue;
        const node = st.body.querySelector(`.mg-w-numbers [data-n="${int(item.n)}"]`);
        if (node) rects[int(item.n)] = node.getBoundingClientRect();
      }
    }
    return rects;
  }

  /** Compare the previous and the new descriptor and start the effects of what changed. */
  function effects(st, prev, view, rects) {
    const body = st.body;
    const q = (selector) => body.querySelector(selector);
    const slots = Math.max((prev.slots || []).length, (view.slots || []).length);
    for (let i = 0; i < slots; i++) {
      const before = (prev.slots || [])[i] || {};
      const now = (view.slots || [])[i] || {};
      const slotEl = q(`.mg-slot[data-slot="${i}"]`);
      if (!slotEl) continue;
      if (now.lives < before.lives) {
        for (let h = Math.max(0, int(now.lives)); h < int(before.lives); h++) pulse(st, slotEl.querySelector(`.mg-heart[data-i="${h}"]`), "mg-fx-break", 1000);
        pulse(st, slotEl, "mg-fx-hurt", 600);
      }
      if (now.out === true && before.out !== true) {
        pulse(st, slotEl, "mg-fx-out", 1200);
        floater(st, slotEl, "✕", "bad");
      }
      if (now.bricks < before.bricks) pulse(st, slotEl, "mg-fx-hurt", 600);
      if (now.score !== before.score) pulse(st, slotEl.querySelector(".mg-sscore"), "mg-fx-pop", 600);
    }
    (view.widgets || []).forEach((w, i) => {
      const was = (prev.widgets || [])[i];
      const el = q(`[data-k="w${i}-${w.type}"]`);
      if (!was || was.type !== w.type || !el) return;
      switch (w.type) {
        case "target":
          if (was.n !== w.n || (was.label && was.label.key) !== (w.label && w.label.key)) pulse(st, el.querySelector(".mg-bubble"), "mg-fx-pop", 700);
          break;
        case "rope":
          if (JSON.stringify(was.last) !== JSON.stringify(w.last)) pulse(st, el.querySelector(".mg-rope-last"), "mg-fx-pop", 700);
          if (was.pos !== w.pos) {
            pulse(st, el.querySelector(".mg-knot"), "mg-fx-pop", 700);
            const delta = Math.round(Math.abs(num(w.pos) - num(was.pos)) * 10) / 10;
            floater(st, el.querySelector(".mg-rope-knot"), `${Math.abs(w.pos) >= Math.abs(was.pos) ? "+" : "−"}${delta}`, "gold");
          }
          break;
        case "numbers":
          for (const item of w.items || []) {
            const old = (was.items || []).find((o) => o.n === item.n);
            if (old && old.state === item.state) continue;
            const node = el.querySelector(`[data-n="${int(item.n)}"]`);
            if (item.state === "mine" || item.state === "trap") {
              pulse(st, node, "mg-fx-boom", 900);
              pulse(st, st.fx.firstChild, "mg-fx-on", 600);
            } else if (item.state === "found" || item.state === "hot") pulse(st, node, "mg-fx-pop", 800);
            else pulse(st, node, "mg-fx-pop", 600);
          }
          for (const old of was.items || []) {
            const item = (w.items || []).find((o) => o.n === old.n);
            if (old.state === "treasure" && (!item || item.state !== "treasure") && rects[int(old.n)]) fly(st, rects[int(old.n)], view.last ? view.last.slot : view.active);
          }
          break;
        case "bomb":
          if (was.holder !== w.holder) pulse(st, el.querySelector(".mg-bomb-hop"), "mg-fx-hop", 800);
          if (w.count < was.count) pulse(st, el.querySelector(".mg-bomb"), "mg-fx-shake", 600);
          break;
        case "bricks":
          (w.walls || []).forEach((wall) => {
            const old = (was.walls || []).find((o) => o.slot === wall.slot);
            if (old && wall.bricks < old.bricks) {
              const wallEl = el.querySelector(`.mg-wall[data-k="wall${int(wall.slot)}"]`);
              pulse(st, wallEl, "mg-fx-shake", 600);
              for (let b = Math.max(0, int(wall.bricks)); b < int(old.bricks); b++) pulse(st, wallEl && wallEl.querySelector(`.mg-brick[data-i="${b}"]`), "mg-fx-crumble", 1100);
            }
          });
          break;
        case "boss":
          if (w.hp < was.hp) {
            pulse(st, el.querySelector(".mg-boss-svg"), "mg-fx-hit", 700);
            floater(st, el.querySelector(".mg-boss-svg"), `−${Math.round((was.hp - w.hp) * 10) / 10}`, "bad");
          }
          break;
        case "vault":
          (w.digits || []).forEach((digit, d) => {
            if (digit !== null && digit !== undefined && (was.digits || [])[d] == null) pulse(st, el.querySelector(`.mg-lamp.is-open[data-k="d${d}"]`), "mg-fx-pop", 800);
          });
          break;
        case "meter":
          if (w.over && !was.over) pulse(st, el.querySelector(".mg-meter"), "mg-fx-shake", 700);
          break;
        case "ladder":
          if (w.step !== was.step) pulse(st, el.querySelector(".mg-token"), "mg-fx-pop", 700);
          break;
        default:
          break;
      }
    });
  }

  /** Stop and forget the countdown timers. */
  function stopTimers(st) {
    if (st.interval) clearInterval(st.interval);
    st.interval = null;
    st.ready = null;
    st.seq = null;
    st.timers = {};
  }

  /** Update the text of a countdown element without a re-render. */
  function showTimer(st, name, left) {
    st.timers[name] = left;
    const el = st.body.querySelector(`[data-timer="${name}"] b`);
    if (el && el.textContent !== String(left)) el.textContent = String(left);
  }

  /** One tick of the countdowns: the auto-ready of the introduction and the memory countdown of the sequence. */
  function tick(st) {
    const now = Date.now();
    for (const name of ["ready", "seq"]) {
      const timer = st[name];
      if (!timer) continue;
      showTimer(st, name, Math.max(0, Math.ceil((timer.until - now) / 1000)));
      if (now >= timer.until && !timer.fired) {
        timer.fired = true;
        const onAction = st.ctx.onAction;
        if (typeof onAction === "function") onAction(name === "ready" ? "ready" : "hide");
      }
    }
  }

  /** Start / stop the countdowns for the descriptor that was just drawn. */
  function syncTimers(st, view) {
    const ctx = st.ctx;
    const can = ctx.autoTimers !== false;
    const key = `${view.id}|${(view.names || []).join("|")}`;
    if (view.stage === "intro" && can && int(ctx.autoReady) > 0) {
      if (!st.ready || st.ready.key !== key) st.ready = { key, until: Date.now() + int(ctx.autoReady) * 1000, fired: false };
    } else st.ready = null;
    const seq = (view.widgets || []).find((w) => w.type === "sequence" && w.visible === true && num(w.seconds) > 0);
    if (view.stage === "play" && can && seq) {
      const seqKey = `${key}|${(seq.items || []).join(",")}`;
      if (!st.seq || st.seq.key !== seqKey) st.seq = { key: seqKey, until: Date.now() + num(seq.seconds) * 1000, fired: false };
    } else st.seq = null;
    if (!st.ready) delete st.timers.ready;
    if (!st.seq) delete st.timers.seq;
    if ((st.ready || st.seq) && !st.interval) st.interval = setInterval(() => tick(st), 200);
    if (!st.ready && !st.seq && st.interval) {
      clearInterval(st.interval);
      st.interval = null;
    }
    if (st.ready || st.seq) tick(st);
  }

  /**
   * Draw the descriptor into the container (idempotent: call it after every state change; nodes are kept and animate).
   * el: the container (it needs a definite height, e.g. flex: 1 / min-height: 0), view: Minigames.view(m), ctx: see the header.
   */
  function render(el, view, ctx) {
    if (!el || typeof document === "undefined") return;
    const st = ensure(el, ctx);
    const c = st.ctx;
    const reduced = c.reducedMotion === undefined ? prefersReduced() : Boolean(c.reducedMotion);
    el.classList.toggle("is-compact", Boolean(c.compact));
    el.classList.toggle("is-rm", reduced);
    if (!isObject(view)) {
      stopTimers(st);
      st.body.textContent = "";
      st.prev = null;
      el.removeAttribute("data-stage");
      return;
    }
    const prev = st.prev;
    const same = Boolean(prev) && prev.stage === view.stage && prev.id === view.id && JSON.stringify(prev.names) === JSON.stringify(view.names);
    const rects = same && !reduced ? treasureRects(st, prev) : {};
    syncTimers(st, view);
    patch(st.body, stage(view, { ...c, timers: st.timers, reducedMotion: reduced }), same);
    el.setAttribute("data-stage", view.stage);
    if (same && !reduced) effects(st, prev, view, rects);
    else if (!same && !reduced && view.stage === "done" && view.result && !view.result.draw && (view.result.winners || []).length) confetti(st);
    st.prev = JSON.parse(JSON.stringify(view));
  }

  /**
   * Prepare the container once and return a small controller {render(view, ctx?), clear()}; calling it is optional, render() does the same.
   */
  function mount(el, ctx) {
    if (!el || typeof document === "undefined") return null;
    ensure(el, ctx);
    return { render: (view, next) => render(el, view, next || states.get(el).ctx), clear: () => clear(el) };
  }

  /** Remove the view, its timers and listeners from the container. */
  function clear(el) {
    const st = el && states.get(el);
    if (!st) return;
    stopTimers(st);
    st.timeouts.forEach((id) => clearTimeout(id));
    st.timeouts.clear();
    el.removeEventListener("click", st.onClick);
    el.classList.remove("mg", "is-compact", "is-rm");
    el.removeAttribute("data-stage");
    el.textContent = "";
    states.delete(el);
  }

  const api = {
    render, mount, clear,
    widgetTypes: WIDGET_TYPES.slice(),
    html: { widget, stage, intro: htmlIntro, play: htmlPlay, done: htmlDone, strip, text, esc, keyHint, icon },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MinigameView = api;
})(typeof window !== "undefined" ? window : globalThis);
