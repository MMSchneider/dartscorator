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

// Card artwork of the 36 Dart Royale minigames and of the two deck cards that launch a minigame (DUEL and EVENT).
//
// Every card is a self-contained SVG string (viewBox 0 0 300 420, portrait 5:7) drawn from SVG primitives: a dark purple card
// with a gold border, a category icon top-left, a number badge top-right, the title, an illustration of the game on a dark panel,
// a short description and an optional gold ribbon (the two Tug of War variants). There are no external references and no web
// fonts, so a card can be used inline in the page, as a CSS background, in an <img>, in a canvas or as a static .svg file
// (tools/build-minigame-cards.js renders images/minigames/NN-key.svg).
//
//   MinigameCards.INFO              static table {key: {id, key, name, category, text, ribbon?}} of the 36 games (English; the
//                                   host translates name / text / labels and passes the translated strings in the options)
//   MinigameCards.keys()            the 36 keys in id order
//   MinigameCards.svg(key, options) the card of a minigame
//   MinigameCards.generic(kind, options)  the deck card face "duel" or "event" that launches a random minigame
//   MinigameCards.icon(category, options) the small category icon (legends, filters) as a stand-alone SVG
//
// The same file runs in the browser (window.MinigameCards) and in Node (module.exports). It has no dependencies and never
// touches the DOM. Colours are tuned for the dark purple / gold card language and for the dark green casino table.
(function (root) {
  "use strict";

  // ---------------------------------------------------------------------------------------------------------------------
  // DATA
  // ---------------------------------------------------------------------------------------------------------------------

  const FONT = "'Trebuchet MS', 'Segoe UI', system-ui, sans-serif";
  const NS = "http://www.w3.org/2000/svg";
  const W = 300;
  const H = 420;

  /** Default category labels (English; pass options.categoryLabel to translate). */
  const CATEGORY_LABELS = { duel: "Head-to-Head", multi: "Group Challenge", coop: "Cooperative" };

  /**
   * Static table of the 36 minigames. `id` and `key` are fixed by the spec (docs/darts-royal/dart-royal-minigames.md) and match
   * the handlers in js/minigames/*.js. `category`: duel = two players, multi = a group, coop = cooperative / teams. `text` is the
   * short English description of the card (a translation key for the host); `ribbon` is the optional bottom ribbon.
   */
  const LIST = [
    [1, "ladder", "The Ladder", "duel", "Take turns hitting 1, then 2, then 3 and so on. The first miss loses."],
    [2, "sniper", "Sniper", "duel", "One dart at the bull each. Inner bull beats outer bull, outer bull beats a miss."],
    [3, "highNoon", "High Noon", "duel", "Both throw at the same target. Triple beats double, double beats single."],
    [4, "copycat", "Copycat", "duel", "Set a target with your dart. Your opponent must hit the exact same segment."],
    [5, "blackjack", "Blackjack", "duel", "Get as close to 21 as you can with up to three darts. Go over and you bust."],
    [6, "tugOfWar", "Tug of War", "duel", "Hit the shown target to pull the rope to your side. First to the end wins.", "VARIANT A"],
    [7, "bombSquad", "Bomb Squad", "duel", "Hit the target to pass the bomb on. Whoever holds it at zero loses."],
    [8, "lastStand", "Last Stand", "duel", "Three lives each. Every miss costs one life. The last one standing wins."],
    [9, "higherOrLower", "Higher or Lower", "duel", "Score higher or lower than the shown value. The first who cannot, loses."],
    [10, "oddVsEven", "Odd vs. Even", "duel", "One of you hits odd numbers, the other even ones. The first wrong hit loses."],
    [11, "auction", "The Auction", "duel", "Bid how many hits you can score with three darts. The highest bidder must deliver."],
    [12, "killerTarget", "Killer Target", "duel", "Each player gets three numbers. Hit your opponent's numbers to knock them out."],
    [13, "memoryMaster", "Memory Master", "duel", "Memorise three numbers, then hit them in order. Most correct darts wins."],
    [14, "aroundTheClock", "Around the Clock", "duel", "Hit three numbers in clockwise board order. The first to finish wins."],
    [15, "doubleTrouble", "Double Trouble", "duel", "Throw in turns. The first to hit any double wins."],
    [16, "tripleThreat", "Triple Threat", "duel", "Throw in turns. The first to hit any triple wins."],
    [17, "threeOfAKind", "Three of a Kind", "duel", "Hit the same number with all three darts. Most matching hits wins."],
    [18, "colourBattle", "Colour Battle", "duel", "You play red, your opponent plays green. First to hit two of their colour wins."],
    [19, "theWall", "The Wall", "duel", "Smash the five bricks of your opponent: single 1, double 2, triple 3."],
    [20, "takeItOrLeaveIt", "Take It or Leave It", "duel", "Take the challenge or pass it on. You can pass twice, then you have to throw."],
    [21, "blindTarget", "Blind Target", "duel", "Throw first, see the target later. The dart closest to it on the board wins."],
    [22, "beatMyScore", "Beat My Score", "duel", "Beat the previous score with one dart. The first who fails loses. A 60 wins at once."],
    [23, "treasureHunt", "Treasure Hunt", "duel", "Search the board for hidden treasure numbers. The first to find one wins."],
    [24, "checkoutDuel", "Checkout Duel", "duel", "Same checkout for both of you. The first to finish with a double wins."],
    [25, "bullseyePoker", "Bullseye Poker", "duel", "Three darts make a poker hand: three of a kind, straight, pair, high total."],
    [26, "battleRoyale", "Battle Royale", "multi", "Everyone throws at the same target. Miss and you are out. The last one standing wins."],
    [27, "goldRush", "Gold Rush", "multi", "Five numbers hide treasure. Hit them to bank the gold before the others do."],
    [28, "trapDoor", "Trap Door", "multi", "One number is a hidden trap. Hit it and you drop out. Survive to win."],
    [29, "kingOfTheHill", "King of the Hill", "multi", "Defend your target as the king. A better hit takes over the crown."],
    [30, "bountyHunter", "Bounty Hunter", "multi", "The leader wears the bounty. Hit the target to claim a piece of it."],
    [31, "weakestLink", "The Weakest Link", "multi", "Throw three darts each. The lowest score is out. Repeat until one is left."],
    [32, "teamBattle", "Team Battle", "coop", "Work together as a team to hit five targets. The first team to finish wins."],
    [33, "bossBattle", "Boss Battle", "coop", "Team up against the boss. Every hit deals damage. Beat it before time runs out."],
    [34, "minefield", "Minefield", "multi", "Avoid the forbidden numbers. Hit a mine or miss and you are out."],
    [35, "theVault", "The Vault", "multi", "Crack the three-number code of the safe in turns. Unlock the last one to win."],
    [36, "powerPull", "Power Pull", "duel", "Every point pulls the rope. Score big and drag it 150 points to your side.", "VARIANT B"],
  ];

  const INFO = {};
  const KEYS = [];
  LIST.forEach(([id, key, name, category, text, ribbon]) => {
    INFO[key] = Object.freeze(ribbon ? { id, key, name, category, text, ribbon } : { id, key, name, category, text });
    KEYS.push(key);
  });
  Object.freeze(INFO);
  Object.freeze(KEYS);

  /**
   * Colour set per category tint, always inside the dark purple / gold language of the template:
   * bg1/bg2 card gradient, panel1/panel2 illustration panel, edge panel outline, glow soft light behind the card, acc accent for
   * the icon and the number.
   */
  const TONES = {
    duel: { bg1: "#33185f", bg2: "#12082b", panel1: "#1e0f42", panel2: "#0b0520", edge: "#9b6bff", glow: "#8b5cff", acc: "#d9c4ff" },
    multi: { bg1: "#173a6e", bg2: "#0a1537", panel1: "#0f2350", panel2: "#060e2a", edge: "#4fd1e0", glow: "#3a8dff", acc: "#aeeaf2" },
    coop: { bg1: "#1b4d32", bg2: "#0a2217", panel1: "#10342a", panel2: "#06170f", edge: "#e8c35a", glow: "#4fd27a", acc: "#e2f3b8" },
  };

  const GOLD = "#f3c969";
  const GOLD_L = "#fff1b8";
  const VIOLET = "#8b5cff";
  const VIOLET_L = "#c7a8ff";
  const RED = "#ef4458";
  const CREAM = "#f6ecd2";
  const INK = "#12082a";
  const GREEN = "#46d27a";
  const TEAL = "#3fd6d0";
  const OUTLINE = `stroke="${INK}" stroke-width="4" paint-order="stroke" stroke-linejoin="round"`;

  /** Dartboard number order, clockwise from the top. */
  const BOARD_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

  // ---------------------------------------------------------------------------------------------------------------------
  // SVG PRIMITIVES (all return strings)
  // ---------------------------------------------------------------------------------------------------------------------

  /** Rounds to two decimals so coordinates stay short and deterministic. */
  const n = (v) => String(Math.round(v * 100) / 100);

  /** Escapes text for XML content and attribute values and drops characters XML cannot carry. */
  const esc = (s) =>
    String(s)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
      .replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  /** Stroke attributes (round caps and joins, no fill) / fill and stroke attributes for the element helpers below. */
  const S = (stroke, width, extra) =>
    `fill="none" stroke="${stroke}" stroke-width="${n(width)}" stroke-linecap="round" stroke-linejoin="round"${extra ? " " + extra : ""}`;
  const FS = (fill, stroke, width) => `fill="${fill}" stroke="${stroke}" stroke-width="${n(width)}" stroke-linejoin="round"`;
  /** Element helpers: rect(x, y, w, h, rx, attrs), circ(cx, cy, r, attrs), ell, path(d, attrs), line, polygon(points, attrs), grp(transform, inner). */
  const rect = (x, y, w, h, rx, st) =>
    `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(rx)}" ${st}/>`;
  const circ = (x, y, r, st) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" ${st}/>`;
  const ell = (x, y, rx, ry, st) => `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" ${st}/>`;
  const path = (d, st) => `<path d="${d}" ${st}/>`;
  const polygon = (pts, st) => `<polygon points="${pts}" ${st}/>`;
  const line = (x1, y1, x2, y2, st) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" ${st}/>`;
  const grp = (transform, inner, extra) => `<g transform="${transform}"${extra ? " " + extra : ""}>${inner}</g>`;
  /** Text centred on (x, y) both ways; digits and capitals sit visually centred without dominant-baseline support. */
  const text = (x, y, str, size, fill, extra) =>
    `<text x="${n(x)}" y="${n(y + size * 0.35)}" text-anchor="middle" font-size="${n(size)}" font-weight="800" fill="${fill}"${
      extra ? " " + extra : ""
    }>${esc(str)}</text>`;

  /** Four-pointed sparkle of radius r. */
  const spark = (x, y, r, fill, opacity) =>
    `<path transform="translate(${n(x)} ${n(y)})" d="M0 ${n(-r)} L${n(r * 0.22)} ${n(-r * 0.22)} L${n(r)} 0 L${n(r * 0.22)} ${n(r * 0.22)} L0 ${n(r)} L${n(
      -r * 0.22
    )} ${n(r * 0.22)} L${n(-r)} 0 L${n(-r * 0.22)} ${n(-r * 0.22)}Z" fill="${fill}"${opacity ? ` opacity="${opacity}"` : ""}/>`;

  /** Five-pointed star of outer radius r. */
  function star(x, y, r, fill, extra) {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const a = (-90 + i * 36) * (Math.PI / 180);
      const rr = i % 2 ? r * 0.42 : r;
      pts.push(`${n(x + rr * Math.cos(a))} ${n(y + rr * Math.sin(a))}`);
    }
    return `<path d="M${pts.join("L")}Z" fill="${fill}"${extra ? " " + extra : ""}/>`;
  }

  /** Point at `deg` degrees clockwise from the top at distance r around (cx, cy). */
  function polar(cx, cy, r, deg) {
    const a = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }

  /** Ring sector between radii r1 < r2 and the angles a1 < a2 (degrees clockwise from the top), as a path. */
  function wedge(cx, cy, r1, r2, a1, a2) {
    const p1 = polar(cx, cy, r2, a1);
    const p2 = polar(cx, cy, r2, a2);
    const p3 = polar(cx, cy, r1, a2);
    const p4 = polar(cx, cy, r1, a1);
    const big = a2 - a1 > 180 ? 1 : 0;
    return `M${n(p1[0])} ${n(p1[1])}A${n(r2)} ${n(r2)} 0 ${big} 1 ${n(p2[0])} ${n(p2[1])}L${n(p3[0])} ${n(p3[1])}A${n(r1)} ${n(r1)} 0 ${big} 0 ${n(p4[0])} ${n(
      p4[1]
    )}Z`;
  }

  /** Soft radial glow behind an illustration. kind: V violet, G gold, R red, T teal, L green (gradients of the card defs). */
  const glow = (c, kind, x, y, r) => circ(x, y, r, `fill="${c.u("glow" + kind)}"`);

  /**
   * Stylised dartboard of radius r (the dark surround reaches 1.14 r). Four rings (double, outer single, triple, inner single)
   * are merged into one path per colour, so a board costs only about ten elements. `labels` prints the numbers on the surround,
   * `rot` turns the board by degrees.
   */
  function board(cx, cy, r, o) {
    o = o || {};
    const rot = o.rot || 0;
    const rings = [
      [0.86, 1, true],
      [0.58, 0.86, false],
      [0.46, 0.58, true],
      [0.2, 0.46, false],
    ];
    const d = { dark: "", cream: "", red: "", green: "" };
    rings.forEach(([a, b, coloured]) => {
      for (let i = 0; i < 20; i++) {
        const even = i % 2 === 0;
        const key = coloured ? (even ? "red" : "green") : even ? "dark" : "cream";
        d[key] += wedge(cx, cy, r * a, r * b, rot + i * 18 - 9, rot + i * 18 + 9);
      }
    });
    let s = circ(cx, cy, r * 1.14, `fill="#120b24" stroke="#c9a24a" stroke-width="${n(Math.max(1, r * 0.03))}"`);
    s += path(d.dark, `fill="#2a2540"`) + path(d.cream, `fill="#e3d7b5"`) + path(d.red, `fill="#d63a4c"`) + path(d.green, `fill="#2f9e60"`);
    s += circ(cx, cy, r * 0.2, `fill="#2f9e60"`) + circ(cx, cy, r * 0.09, `fill="#d63a4c"`);
    if (o.labels) {
      for (let i = 0; i < 20; i++) {
        const p = polar(cx, cy, r * 1.07, rot + i * 18);
        s += `<text x="${n(p[0])}" y="${n(p[1] + r * 0.05)}" text-anchor="middle" font-size="${n(r * 0.13)}" font-weight="700" fill="#f6ecd2" transform="rotate(${n(
          rot + i * 18
        )} ${n(p[0])} ${n(p[1])})">${BOARD_ORDER[i]}</text>`;
      }
    }
    return s;
  }

  /** Concentric bullseye (dark, cream, red, cream, green, red) of radius r. */
  function bullseye(cx, cy, r) {
    const rings = [[1, "#2a2540"], [0.84, "#e3d7b5"], [0.68, "#d63a4c"], [0.52, "#e3d7b5"], [0.36, "#2f9e60"], [0.17, "#d63a4c"]];
    return rings.map(([k, col]) => circ(cx, cy, r * k, `fill="${col}"`)).join("") + circ(cx, cy, r, S("#c9a24a", 1.5));
  }

  /**
   * A dart whose TIP is at (x, y); the body extends from the tip in the direction `rot` (degrees, 0 = to the right, 90 = down).
   * s scales it (1 = 56 units long), col is the flight colour.
   */
  function dart(x, y, rot, s, col) {
    return grp(
      `translate(${n(x)} ${n(y)}) rotate(${n(rot)}) scale(${n(s)})`,
      `<path d="M0 0L9 -2.4V2.4Z" fill="#e6ecf7"/>` +
        rect(9, -3.4, 20, 6.8, 2.5, FS("#aeb8cc", "#6b7590", 0.8)) +
        line(14, -3, 14, 3, S("#6b7590", 0.8)) +
        line(19, -3, 19, 3, S("#6b7590", 0.8)) +
        line(24, -3, 24, 3, S("#6b7590", 0.8)) +
        rect(29, -1.7, 10, 3.4, 1, `fill="#3a3550"`) +
        `<path d="M37 0L50 -10H57L52 0L57 10H50Z" fill="${col}" stroke="${INK}" stroke-width=".8" stroke-linejoin="round"/>`
    );
  }

  /** Person icon (head and shoulders), about 26 units tall at s = 1, centred on (x, y). */
  const person = (x, y, s, fill, extra) =>
    `<g transform="translate(${n(x)} ${n(y)}) scale(${n(s)})" fill="${fill}"${extra ? " " + extra : ""}><circle cx="0" cy="-8" r="6.5"/><path d="M-11 12C-11 2 -6 -1 0 -1C6 -1 11 2 11 12Z"/></g>`;

  const HEART = "M0 9C-16 -2 -12 -14 -5 -14C-2 -14 0 -11 0 -9C0 -11 2 -14 5 -14C12 -14 16 -2 0 9Z";
  /** Heart, about 28 x 23 units at s = 1, centred on (x, y). */
  const heart = (x, y, s, fill, extra) =>
    `<path transform="translate(${n(x)} ${n(y)}) scale(${n(s)})" d="${HEART}" fill="${fill}"${extra ? " " + extra : ""}/>`;

  const SUITS = {
    heart: HEART,
    diamond: "M0 -12L9 0L0 12L-9 0Z",
    spade: "M0 -12C-18 2 -12 12 -3 8C-3 12 -5 14 -7 14H7C5 14 3 12 3 8C12 12 18 2 0 -12Z",
    club: "M0 -13C-6 -13 -8 -6 -4 -3C-11 -6 -16 4 -8 8C-5 9 -2 8 -1 6C-1 10 -3 13 -5 14H5C3 13 1 10 1 6C2 8 5 9 8 8C16 4 11 -6 4 -3C8 -6 6 -13 0 -13Z",
  };
  const suit = (kind, x, y, s, fill) =>
    `<path transform="translate(${n(x)} ${n(y)}) scale(${n(s)})" d="${SUITS[kind]}" fill="${fill}"/>`;

  /** Playing card centred on (x, y), turned by rot degrees, with a rank label, a corner suit and a big suit in the middle. */
  function card(x, y, rot, label, kind, col, w, h) {
    w = w || 46;
    h = h || 64;
    return grp(
      `translate(${n(x)} ${n(y)}) rotate(${n(rot)})`,
      rect(-w / 2, -h / 2, w, h, 6, FS("#faf3dc", "#b99a52", 1.5)) +
        text(-w / 2 + 11, -h / 2 + 12, label, label.length > 1 ? 12 : 14, col) +
        suit(kind, -w / 2 + 11, -h / 2 + 26, 0.5, col) +
        suit(kind, 3, 8, 1.5, col)
    );
  }

  /** Crown of width about 52, base line at y = 17 (local), pivot (0, 0). */
  function crown(c, x, y, s) {
    return grp(
      `translate(${n(x)} ${n(y)}) scale(${n(s)})`,
      path("M-22 10L-27 -14L-11 -2L0 -22L11 -2L27 -14L22 10Z", FS(c.u("goldV"), "#8a5d12", 1.6)) +
        rect(-23, 10, 46, 8, 2, FS(c.u("goldV"), "#8a5d12", 1.6)) +
        circ(-27, -15, 3, `fill="${CREAM}"`) +
        circ(0, -23, 3.5, `fill="${CREAM}"`) +
        circ(27, -15, 3, `fill="${CREAM}"`) +
        circ(-10, 14, 2.2, `fill="${RED}"`) +
        circ(0, 14, 2.2, `fill="${GREEN}"`) +
        circ(10, 14, 2.2, `fill="#5b8cff"`)
    );
  }

  /** Crossed swords centred on the origin; s = 1 is about 120 units across. */
  function swords(s, blade, guard, edge) {
    const one =
      path("M0 -48L5 -40V8H-5V-40Z", `fill="${blade}"${edge ? ` stroke="${edge}" stroke-width="1.2" stroke-linejoin="round"` : ""}`) +
      line(0, -38, 0, 2, S(edge || guard, 1.2, 'opacity=".55"')) +
      rect(-12, 8, 24, 5, 2.5, `fill="${guard}"`) +
      rect(-3, 13, 6, 15, 2, `fill="${guard}"`) +
      circ(0, 31, 4, `fill="${guard}"`);
    return grp(
      `scale(${n(s)})`,
      grp("rotate(-45) translate(0 9)", one) + grp("rotate(45) translate(0 9)", one)
    );
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // CARD GEOMETRY AND TEXT FITTING
  // ---------------------------------------------------------------------------------------------------------------------

  /** Estimated advance width of `s` at font size `size` for the card font stack (bold when `bold`). Deliberately generous. */
  function textWidth(s, size, bold) {
    let w = 0;
    for (const ch of String(s)) {
      if (ch === " ") w += 0.3;
      else if ("iIl|.,:;'!`jtf()[]".indexOf(ch) >= 0) w += 0.31;
      else if ("mwMW@%".indexOf(ch) >= 0) w += 0.86;
      else if (ch >= "A" && ch <= "Z") w += 0.67;
      else if (ch >= "0" && ch <= "9") w += 0.58;
      else w += 0.54;
    }
    return w * size * (bold ? 1.06 : 1);
  }

  /** Greedy word wrap by estimated width; returns the lines (a single over-long word stays on its own line). */
  function wrap(str, size, maxW, bold) {
    const words = String(str).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = "";
    words.forEach((word) => {
      const next = cur ? cur + " " + word : word;
      if (!cur || textWidth(next, size, bold) <= maxW) cur = next;
      else {
        lines.push(cur);
        cur = word;
      }
    });
    if (cur) lines.push(cur);
    return lines;
  }

  /**
   * Fits the title into maxW: one line at the largest size from maxSize down to minSize, else two lines (balanced, largest size
   * that fits), else the smallest size with the widest lines squeezed via textLength. Returns {size, lines}.
   */
  function fitTitle(title, maxW, maxSize, minSize, maxLines) {
    const t = String(title).replace(/\s+/g, " ").trim();
    let single = minSize;
    for (let size = maxSize; size >= minSize; size--) {
      if (textWidth(t, size, true) <= maxW) {
        single = size;
        break;
      }
    }
    const fitsSingle = textWidth(t, single, true) <= maxW;
    // A long title is better on two lines at a larger size than on one line in small type.
    if (fitsSingle && (single >= 19 || maxLines < 2)) return { size: single, lines: [t] };
    const words = t.split(" ");
    if (maxLines > 1 && words.length > 1) {
      for (let size = Math.min(maxSize, 22); size >= minSize; size--) {
        if (fitsSingle && size <= single) break;
        let best = null;
        for (let i = 1; i < words.length; i++) {
          const a = words.slice(0, i).join(" ");
          const b = words.slice(i).join(" ");
          const widest = Math.max(textWidth(a, size, true), textWidth(b, size, true));
          if (widest <= maxW && (!best || widest < best.widest)) best = { widest, lines: [a, b] };
        }
        if (best) return { size, lines: best.lines };
      }
      if (fitsSingle) return { size: single, lines: [t] };
      let best = null;
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(" ");
        const b = words.slice(i).join(" ");
        const widest = Math.max(textWidth(a, minSize, true), textWidth(b, minSize, true));
        if (!best || widest < best.widest) best = { widest, lines: [a, b] };
      }
      return { size: minSize, lines: best.lines };
    }
    return { size: single, lines: [t] };
  }

  /** `<text>` lines of a block centred horizontally on cx and vertically in the band [top, top + height]. */
  function textBlock(lines, cx, top, height, size, lh, maxW, bold, fill, extra) {
    const block = lines.length * lh;
    const y0 = top + (height - block) / 2;
    return lines
      .map((ln, i) => {
        const squeeze = textWidth(ln, size, bold) > maxW ? ` textLength="${n(maxW)}" lengthAdjust="spacingAndGlyphs"` : "";
        return `<text x="${n(cx)}" y="${n(y0 + (i + 0.5) * lh + size * 0.35)}" text-anchor="middle" font-size="${n(size)}" font-weight="${
          bold ? 800 : 500
        }" fill="${fill}"${squeeze}${extra ? " " + extra : ""}>${esc(ln)}</text>`;
      })
      .join("");
  }

  /** Fits a description into maxW x maxH: the largest size from 15 down to 10.5 whose wrapped lines fit; ellipsis if still too long. */
  function fitText(str, maxW, maxH) {
    const t = String(str).replace(/\s+/g, " ").trim();
    let size = 17;
    for (; size >= 10.5; size -= 0.5) {
      const lines = wrap(t, size, maxW, false);
      if (lines.length * size * 1.26 <= maxH) return { size, lines };
    }
    size = 10.5;
    const fit = Math.max(1, Math.floor(maxH / (size * 1.26)));
    const lines = wrap(t, size, maxW, false);
    const cut = lines.slice(0, fit);
    let last = cut[cut.length - 1] || "";
    while (last.length > 1 && textWidth(last + "…", size, false) > maxW) last = last.slice(0, -1);
    cut[cut.length - 1] = last.replace(/[\s,.;:]+$/, "") + "…";
    return { size, lines: cut };
  }

  /** Normalises the id prefix to characters that are valid in an XML id and in url(#...). */
  const safePrefix = (prefix, fallback) => String(prefix || fallback).replace(/[^A-Za-z0-9_-]/g, "") || "mgc";

  /** Returns `v` when it is a non-empty string, else the fallback. */
  const str = (v, fallback) => (typeof v === "string" && v.trim() ? v : fallback);

  // ---------------------------------------------------------------------------------------------------------------------
  // CARD SHELL (defs, background, border, icon, number badge, title, text, ribbon)
  // ---------------------------------------------------------------------------------------------------------------------

  /** Creates the drawing context of one card: unique id prefix `p`, tone `t`, helpers to reference and add gradients. */
  function makeContext(prefix, tone) {
    const defs = [];
    return {
      p: prefix,
      t: tone,
      defs,
      id: (name) => prefix + name,
      u: (name) => `url(#${prefix}${name})`,
      def: (xml) => defs.push(xml),
    };
  }

  /** Gradients and glows every card (and many illustrations) uses; all ids carry the card's prefix. */
  function commonDefs(c) {
    const p = c.p;
    const t = c.t;
    const lg = (id, stops, x2, y2) =>
      `<linearGradient id="${p}${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">` +
      stops.map(([o, col]) => `<stop offset="${o}" stop-color="${col}"/>`).join("") +
      `</linearGradient>`;
    const rg = (id, col, a) =>
      `<radialGradient id="${p}${id}"><stop offset="0" stop-color="${col}" stop-opacity="${a}"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient>`;
    return (
      lg("bg", [[0, t.bg1], [1, t.bg2]], 0, 1) +
      lg("panel", [[0, t.panel1], [1, t.panel2]], 0, 1) +
      lg("gold", [[0, GOLD_L], [0.35, "#f0c35a"], [0.7, "#b8862b"], [1, "#f6d77a"]], 1, 1) +
      lg("goldV", [[0, "#fff3c2"], [0.5, "#f0c35a"], [1, "#b8862b"]], 0, 1) +
      lg("ttl", [[0, "#fff8dc"], [1, "#f2c867"]], 0, 1) +
      lg("steel", [[0, "#f4f7fc"], [0.5, "#aeb8cc"], [1, "#6f7a92"]], 0, 1) +
      lg("wood", [[0, "#c68443"], [1, "#7a4a1f"]], 0, 1) +
      lg("violet", [[0, "#b79bff"], [1, "#5b30c8"]], 0, 1) +
      lg("red", [[0, "#ff7384"], [1, "#b3172d"]], 0, 1) +
      lg("green", [[0, "#74eca2"], [1, "#1f9a55"]], 0, 1) +
      lg("teal", [[0, "#74f2ec"], [1, "#1a9a9a"]], 0, 1) +
      lg("parch", [[0, "#f7e9c2"], [1, "#d6bb7e"]], 0, 1) +
      rg("glowV", "#8b5cff", 0.55) +
      rg("glowG", "#ffd24d", 0.5) +
      rg("glowR", "#ff4d63", 0.5) +
      rg("glowT", "#2fe0d8", 0.45) +
      rg("glowL", "#4be38a", 0.45) +
      rg("shine", t.glow, 0.5)
    );
  }

  /**
   * Background, double gold border and the selected mark of a card. Returns {under, over, dim}: `under` is drawn below the content,
   * `over` above it (the border), `dim` is the veil of a disabled card (drawn last, over everything including the ribbon).
   */
  function shell(c, o) {
    let under =
      rect(4, 4, 292, 412, 20, `fill="${c.u("bg")}"`) +
      circ(60, 30, 90, `fill="${c.u("shine")}" opacity=".55"`) +
      circ(250, 392, 110, `fill="${c.u("shine")}" opacity=".35"`) +
      spark(262, 112, 5, GOLD_L, 0.7) +
      spark(40, 400, 4, GOLD_L, 0.5);
    let over = rect(4, 4, 292, 412, 20, `fill="none" stroke="${c.u("gold")}" stroke-width="5"`) +
      rect(11, 11, 278, 398, 14, `fill="none" stroke="${GOLD}" stroke-width="1.2" opacity=".55"`);
    let dim = "";
    if (o.selected) {
      under = rect(1, 1, 298, 418, 23, `fill="none" stroke="${GOLD_L}" stroke-width="3" opacity=".9"`) + under;
      over +=
        rect(4, 4, 292, 412, 20, `fill="none" stroke="${GOLD_L}" stroke-width="2.5" opacity=".95"`) +
        circ(270, 392, 15, FS(c.u("gold"), INK, 2)) +
        path("M262 392L268 398L279 386", S(INK, 3.5));
    }
    if (o.disabled) dim = rect(4, 4, 292, 412, 20, `fill="#0a0616" opacity=".58"`);
    return { under, over, dim };
  }

  /** Category icon centred on the origin, about 26 units: crossed swords (duel), group (multi), shield with heart (coop). */
  function categoryIcon(category) {
    if (category === "multi") {
      return person(0, 3, 1, "#f4e6b8") + person(-12, 8, 0.7, "#cdbf8f") + person(12, 8, 0.7, "#cdbf8f");
    }
    if (category === "coop") {
      return path("M0 -13L12 -9V2C12 9 6 14 0 17C-6 14 -12 9 -12 2V-9Z", FS("#1b3a2a", "#f4e6b8", 2)) + heart(0, 1, 0.55, GOLD);
    }
    return swords(0.27, "#f4e6b8", GOLD, "#8a7a52");
  }

  /** Number badge text: two digits for 1-99, otherwise the number as given; returns {label, size}. */
  function badgeLabel(number) {
    const raw = String(number === undefined || number === null ? "" : number).trim();
    const label = /^\d+$/.test(raw) && raw.length < 2 ? "0" + raw : raw;
    return { label, size: label.length <= 2 ? 15 : label.length === 3 ? 12 : 10 };
  }

  /** Wraps the card parts into the final <svg> element. */
  function wrapSvg(c, label, body) {
    return (
      `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" font-family="${FONT}">` +
      `<title>${esc(label)}</title><defs>${commonDefs(c)}${c.defs.join("")}</defs>${body}</svg>`
    );
  }

  /**
   * Draws the title (gold-cream with a dark outline) into the band between the category icon and the number badge.
   * Up to two lines; `maxSize` / `minSize` bound the auto-shrink.
   */
  function titleParts(c, title, maxSize, minSize, bandTop, bandHeight, cx, maxW) {
    const fit = fitTitle(title, maxW, maxSize, minSize, 2);
    const lh = fit.size * 1.06;
    return textBlock(fit.lines, cx, bandTop, bandHeight, fit.size, lh, maxW, true, c.u("ttl"), `stroke="${INK}" stroke-opacity=".75" stroke-width="3" paint-order="stroke" stroke-linejoin="round"`);
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // ILLUSTRATIONS. Each function draws one game in the centre of the panel: origin = panel centre, about x -110..110, y -76..76
  // (the panel clips to x +-128, y +-87; the compact card shows a larger panel). `c` is the card context (gradients, glows).
  // ---------------------------------------------------------------------------------------------------------------------

  const ART = {};

  /** 01 The Ladder: four rising steps numbered 1-4 with a dotted arrow up. */
  ART.ladder = (c) => {
    let s = glow(c, "V", 0, 10, 110);
    for (let i = 0; i < 4; i++) {
      const h = 30 + i * 22;
      const x = -100 + i * 52;
      const y = 68 - h;
      s += rect(x, y, 46, h, 5, `fill="${c.u("violet")}" stroke="${i === 3 ? GOLD : VIOLET_L}" stroke-width="${i === 3 ? 2.5 : 1.5}"`);
      s += rect(x + 3, y + 3, 40, 5, 2, `fill="#fff" opacity=".28"`);
      s += text(x + 23, y + (i === 0 ? 17 : 27), String(i + 1), i === 0 ? 22 : 25, CREAM);
    }
    s += path("M-84 -28Q-20 -76 56 -62", S(GOLD, 3, 'stroke-dasharray="1 7"'));
    s += path("M52 -74L76 -58L50 -50Z", `fill="${GOLD}"`);
    s += spark(86, -62, 8, GOLD_L, 0.9);
    return s;
  };

  /** 02 Sniper: a bullseye in a red scope crosshair. */
  ART.sniper = (c) => {
    let s = glow(c, "R", 0, 0, 100) + bullseye(0, 0, 54);
    s += circ(0, 0, 68, S(RED, 2.5));
    [[-100, 0, -26, 0], [26, 0, 100, 0], [0, -76, 0, -26], [0, 26, 0, 76]].forEach(([a, b, d, e]) => {
      s += line(a, b, d, e, S("#ff6b7d", 2.5));
    });
    for (let k = 1; k <= 2; k++) {
      s += line(-34 - k * 14, -4, -34 - k * 14, 4, S("#ff6b7d", 1.5)) + line(34 + k * 14, -4, 34 + k * 14, 4, S("#ff6b7d", 1.5));
    }
    s += circ(0, 0, 3, `fill="#fff"`) + circ(0, 0, 10, S("#fff", 1.2, 'opacity=".7"'));
    return s;
  };

  /** 03 High Noon: a sun-ray clock at twelve and two darts duelling at the same spot. */
  ART.highNoon = (c) => {
    let s = glow(c, "G", 0, -26, 82);
    for (let i = 0; i < 12; i++) {
      const a = polar(0, -26, 36, i * 30);
      const b = polar(0, -26, i % 3 ? 45 : 52, i * 30);
      s += line(a[0], a[1], b[0], b[1], S(GOLD, i % 3 ? 3 : 4.5));
    }
    s += circ(0, -26, 31, FS(CREAM, "#d9a441", 3.5));
    for (let i = 0; i < 12; i++) {
      const a = polar(0, -26, 25, i * 30);
      const b = polar(0, -26, i % 3 ? 28 : 22, i * 30);
      s += line(a[0], a[1], b[0], b[1], S(INK, i % 3 ? 1.5 : 2.5));
    }
    s += line(0, -26, 0, -50, S(INK, 3.5)) + line(0, -26, 0, -42, S("#6a3fd6", 4.5)) + circ(0, -26, 3.5, `fill="${GOLD}"`);
    s += dart(-8, 50, 180, 1.05, VIOLET) + dart(8, 50, 0, 1.05, RED);
    s += spark(0, 50, 9, GOLD_L) + line(-84, 66, 84, 66, S("#fff", 1.5, 'opacity=".2" stroke-dasharray="2 5"'));
    return s;
  };

  /** 04 Copycat: a dart on the left board, its ghost copy on the right board, a mirror between them. */
  ART.copycat = (c) => {
    let s = glow(c, "V", 0, 0, 120);
    s += board(-64, 0, 36) + board(64, 0, 36);
    s += circ(-54, -18, 5.5, `fill="${GOLD}" stroke="${INK}" stroke-width="1.5"`);
    s += dart(-54, -18, -55, 0.8, VIOLET);
    s += circ(74, -18, 8, S(GOLD, 2, 'stroke-dasharray="3 3"'));
    s += grp("", dart(74, -18, -55, 0.8, VIOLET), 'opacity=".5"');
    s += line(0, -62, 0, 62, S("#fff", 1.5, 'opacity=".35" stroke-dasharray="3 4"'));
    s += path("M-14 0H14M-8 -6L-14 0L-8 6M8 -6L14 0L8 6", S(GOLD, 3));
    return s;
  };

  /** 05 Blackjack: two cards (ace and king) and a big 21. */
  ART.blackjack = (c) => {
    let s = glow(c, "G", 40, 0, 90);
    s += card(-58, 6, -14, "A", "spade", INK) + card(-24, 2, 9, "K", "heart", "#c8283a");
    s += text(52, -4, "21", 58, c.u("goldV"), OUTLINE);
    s += line(22, 28, 84, 28, S(GOLD, 3)) + spark(86, -40, 7, GOLD_L, 0.9) + spark(26, -46, 5, GOLD_L, 0.7);
    return s;
  };

  /** 06 Tug of War: the rope with a target bubble and the three multipliers. */
  ART.tugOfWar = (c) => ropeArt(c, false);

  /** 07 Bomb Squad: a lit bomb with a red countdown and a pass arrow. */
  ART.bombSquad = (c) => {
    c.def(
      `<radialGradient id="${c.id("bomb")}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#6b6486"/><stop offset="1" stop-color="#14101f"/></radialGradient>`
    );
    let s = glow(c, "R", -8, 12, 100) + circ(-10, 14, 46, S(RED, 2, 'opacity=".35" stroke-dasharray="3 5"'));
    s += circ(-10, 14, 40, `fill="${c.u("bomb")}" stroke="#0a0714" stroke-width="2"`);
    s += ell(-26, -2, 10, 6, `fill="#fff" opacity=".22" transform="rotate(-35 -26 -2)"`);
    s += grp("rotate(24 8 -28)", rect(-4, -42, 24, 15, 3, FS("#8d96ab", "#4b5470", 1.5)));
    s += path("M14 -42C22 -60 40 -50 44 -64", S("#c9a24a", 4));
    s += glow(c, "G", 46, -66, 22) + spark(46, -66, 13, "#ffe066") + spark(46, -66, 7, "#fff");
    s += text(-10, 16, "3", 46, RED, `stroke="#ffb3bd" stroke-width="1.2"`);
    s += path("M64 24H96M86 14L97 24L86 34", S(GOLD, 4, 'stroke-dasharray="1 0"'));
    s += spark(-70, -36, 6, GOLD_L, 0.7);
    return s;
  };

  /** 08 Last Stand: three hearts, the last one broken by a dart. */
  ART.lastStand = (c) => {
    let s = glow(c, "R", -30, 0, 100);
    [-64, 0].forEach((x) => {
      s += heart(x, 2, 2.1, c.u("red"), `stroke="#ffd0d6" stroke-width="1.2"`);
      s += path(`M${x - 22} -14Q${x - 14} -24 ${x - 4} -20`, S("#fff", 3, 'opacity=".45"'));
    });
    s += heart(64, 2, 2.1, "#3a3550", `stroke="#8a84a6" stroke-width="1.2" stroke-dasharray="4 3"`);
    s += path("M64 -24L58 -8L68 2L60 22", S("#8a84a6", 2.5));
    s += dart(60, -2, -35, 1, RED);
    return s;
  };

  /** 09 Higher or Lower: an arrow up, a score and an arrow down. */
  ART.higherOrLower = (c) => {
    let s = glow(c, "V", 0, 0, 100);
    s += path("M0 -76L32 -44H13V-30H-13V-44H-32Z", FS(c.u("green"), "#c9ffe0", 1.8));
    s += path("M0 76L32 44H13V30H-13V44H-32Z", FS(c.u("red"), "#ffd0d6", 1.8));
    s += rect(-40, -22, 80, 44, 12, FS("#1c0f3d", GOLD, 2.5));
    s += text(0, 1, "40", 34, GOLD_L);
    return s;
  };

  /** 10 Odd vs. Even: two tiles of odd and even numbers with a VS between them. */
  ART.oddVsEven = (c) => {
    let s = glow(c, "V", -50, 0, 80) + glow(c, "R", 50, 0, 80);
    const tile = (x, fill, edge, nums) =>
      rect(x, -50, 82, 100, 14, FS(fill, edge, 2.5)) +
      nums.map((v, i) => text(x + 41, -26 + i * 26, String(v), 24, CREAM)).join("");
    s += tile(-104, c.u("violet"), VIOLET_L, [3, 7, 19]) + tile(22, c.u("red"), "#ffd0d6", [4, 12, 20]);
    s += circ(0, 0, 17, FS("#1c0f3d", GOLD, 2.5)) + text(0, 1, "VS", 15, GOLD_L);
    return s;
  };

  /** 11 The Auction: a gavel on its block, a bid bubble and coins. */
  ART.auction = (c) => {
    let s = glow(c, "G", 10, 10, 100);
    s += rect(-8, 50, 92, 16, 5, FS("#5a3414", "#2b1708", 2)) + rect(-2, 44, 80, 8, 3, FS(c.u("wood"), "#2b1708", 1.5));
    s += grp(
      "translate(-22 -2) rotate(-32)",
      rect(-5, 12, 10, 66, 4, FS(c.u("wood"), "#3a210c", 1.5)) +
        rect(-34, -16, 68, 30, 7, FS(c.u("wood"), "#3a210c", 2)) +
        rect(-24, -16, 7, 30, 2, `fill="${c.u("goldV")}"`) +
        rect(17, -16, 7, 30, 2, `fill="${c.u("goldV")}"`)
    );
    s += path("M56 34L66 24M72 40L84 34M52 22L58 12", S(GOLD_L, 3));
    s += rect(30, -74, 68, 34, 14, FS(CREAM, INK, 2.5)) + path("M42 -41L36 -28L54 -40Z", FS(CREAM, INK, 2.5)) + rect(40, -42, 14, 4, 0, `fill="${CREAM}"`);
    s += text(64, -57, "3×", 24, INK);
    s += circ(-76, 44, 12, FS(c.u("goldV"), "#8a5d12", 2)) + circ(-76, 44, 6, S("#8a5d12", 1.5)) + circ(-58, 54, 12, FS(c.u("goldV"), "#8a5d12", 2));
    return s;
  };

  /** 12 Killer Target: a skull inside a crosshair and three number chips, one crossed out. */
  ART.killerTarget = (c) => {
    let s = glow(c, "R", 0, -12, 90);
    s += circ(0, -14, 52, S(RED, 2.5)) + circ(0, -14, 43, S(RED, 1, 'opacity=".5" stroke-dasharray="2 4"'));
    [[-82, -14, -52, -14], [52, -14, 82, -14], [0, -84, 0, -66]].forEach(([a, b, d, e]) => {
      s += line(a, b, d, e, S("#ff6b7d", 2.5));
    });
    s += circ(0, -17, 25, FS("#f2ead4", "#9b8f6b", 2)) + rect(-14, 1, 28, 17, 5, FS("#f2ead4", "#9b8f6b", 2));
    s += circ(-9, -15, 7.5, `fill="${INK}"`) + circ(9, -15, 7.5, `fill="${INK}"`) + path("M0 -6L-4 3H4Z", `fill="${INK}"`);
    s += line(-6, 6, -6, 17, S(INK, 2)) + line(0, 6, 0, 17, S(INK, 2)) + line(6, 6, 6, 17, S(INK, 2));
    [[-46, 7], [0, 11], [46, 16]].forEach(([x, v], i) => {
      s += rect(x - 19, 50, 38, 24, 7, FS(i === 1 ? "#4a1424" : "#2a1a4f", i === 1 ? RED : VIOLET_L, 1.5)) + text(x, 62, String(v), 16, CREAM);
    });
    s += line(-11, 53, 11, 71, S(RED, 3.5)) + line(11, 53, -11, 71, S(RED, 3.5));
    return s;
  };

  /** 13 Memory Master: three numbers to memorise, then three slots to fill from memory. */
  ART.memoryMaster = (c) => {
    let s = glow(c, "T", 0, 0, 110);
    [[-60, 7], [0, 13], [60, 20]].forEach(([x, v]) => {
      s += rect(x - 26, -66, 52, 46, 10, FS("#14284f", TEAL, 2.5)) + text(x, -43, String(v), 28, "#b8fff9");
    });
    s += path("M-12 -8L0 4L12 -8", S(GOLD, 4));
    [[-60, "7", true], [0, "13", true], [60, "?", false]].forEach(([x, v, done]) => {
      s += rect(x - 26, 16, 52, 46, 10, done ? FS("#103a2b", GREEN, 2.5) : `fill="#1c0f3d" stroke="${VIOLET_L}" stroke-width="2" stroke-dasharray="5 4"`);
      s += text(x, 39, v, done ? 28 : 32, done ? "#c8ffdc" : VIOLET_L);
    });
    s += spark(-92, -62, 5, GOLD_L, 0.7) + spark(92, 70, 5, GOLD_L, 0.7);
    return s;
  };

  /** 14 Around the Clock: the top of a labelled board, a clockwise arrow and the first three numbers lit. */
  ART.aroundTheClock = (c) => {
    const R = 104;
    const cy = 98;
    const rd = 142;
    let s = glow(c, "G", 0, 20, 130) + board(0, cy, R, { labels: true });
    s += path(wedge(0, cy, R * 0.2, R, -9, 45), `fill="#ffd24d" fill-opacity=".3" stroke="${GOLD_L}" stroke-width="2.5" stroke-linejoin="round"`);
    for (let i = -2; i <= 4; i++) {
      const p = polar(0, cy, rd, i * 18);
      const lit = i >= 0 && i <= 2;
      s += circ(p[0], p[1], lit ? 6.5 : 4, lit ? `fill="${GOLD}" stroke="${INK}" stroke-width="1.5"` : `fill="#fff" opacity=".35"`);
    }
    const a = polar(0, cy, rd, -30);
    const b = polar(0, cy, rd, 58);
    s += path(`M${n(a[0])} ${n(a[1])}A${rd} ${rd} 0 0 1 ${n(b[0])} ${n(b[1])}`, S(GOLD, 2, 'opacity=".55"'));
    const ang = ((64 - 90) * Math.PI) / 180;
    const tip = polar(0, cy, rd, 64);
    const tx = -Math.sin(ang);
    const ty = Math.cos(ang);
    s += path(`M${n(tip[0] + tx * 9)} ${n(tip[1] + ty * 9)}L${n(tip[0] - ty * 6)} ${n(tip[1] + tx * 6)}L${n(tip[0] + ty * 6)} ${n(tip[1] - tx * 6)}Z`, `fill="${GOLD}"`);
    return s;
  };

  /** 15 Double Trouble: the double ring of the board around a big 2x. */
  ART.doubleTrouble = (c) => {
    let s = glow(c, "R", 0, 0, 100);
    let red = "";
    let green = "";
    for (let i = 0; i < 20; i++) {
      const d = wedge(0, 0, 50, 66, i * 18 - 9, i * 18 + 9);
      if (i % 2) green += d;
      else red += d;
    }
    s += circ(0, 0, 68, `fill="#120b24" stroke="#c9a24a" stroke-width="2"`) + path(red, `fill="#d63a4c"`) + path(green, `fill="#2f9e60"`);
    s += circ(0, 0, 48, FS("#2a0f22", "#ff6b7d", 2.5)) + circ(0, 0, 40, S(RED, 1.2, 'opacity=".5"'));
    s += text(0, 2, "2×", 46, CREAM, `stroke="${RED}" stroke-width="1.5"`);
    s += dart(...polar(0, 0, 58, 45), -45, 0.9, GOLD);
    return s;
  };

  /** 16 Triple Threat: the triple ring between the singles, a violet disc with x3 inside. */
  ART.tripleThreat = (c) => {
    let s = glow(c, "V", 0, 0, 100);
    let dark = "";
    let cream = "";
    let red = "";
    let green = "";
    for (let i = 0; i < 20; i++) {
      const a1 = i * 18 - 9;
      const a2 = i * 18 + 9;
      if (i % 2) {
        cream += wedge(0, 0, 47, 66, a1, a2);
        green += wedge(0, 0, 36, 47, a1, a2);
      } else {
        dark += wedge(0, 0, 47, 66, a1, a2);
        red += wedge(0, 0, 36, 47, a1, a2);
      }
    }
    s += circ(0, 0, 68, `fill="#120b24" stroke="#c9a24a" stroke-width="2"`) + path(dark, `fill="#2a2540"`) + path(cream, `fill="#e3d7b5"`);
    s += path(red, `fill="#d63a4c"`) + path(green, `fill="#2f9e60"`);
    s += circ(0, 0, 36, FS("#1c0f3d", VIOLET_L, 2.5));
    s += text(0, 2, "×3", 36, "#e5d6ff", `stroke="${VIOLET}" stroke-width="1.5"`);
    s += dart(...polar(0, 0, 41.5, -40), -130, 0.9, VIOLET);
    return s;
  };

  /** 17 Three of a Kind: three darts landing in the same board segment (20). */
  ART.threeOfAKind = (c) => {
    let s = glow(c, "V", 0, 0, 100);
    const cx = 0;
    const cy = 142;
    const R = 166;
    const rings = [[0.86, 1, "#d63a4c"], [0.58, 0.86, "#2a2540"], [0.46, 0.58, "#d63a4c"], [0.2, 0.46, "#2a2540"]];
    rings.forEach(([a, b, col]) => {
      s += path(wedge(cx, cy, R * a, R * b, -17, 17), `fill="${col}" stroke="#c9a24a" stroke-width="1"`);
    });
    s += circ(0, -64, 17, FS("#1c0f3d", GOLD, 2.5)) + text(0, -63, "20", 18, GOLD_L);
    s += dart(-10, -12, 125, 1.05, VIOLET) + dart(0, -8, 90, 1.05, RED) + dart(10, -12, 55, 1.05, GOLD);
    return s;
  };

  /** 18 Colour Battle: the board ring split into red (left) and green (right) halves around a VS. */
  ART.colourBattle = (c) => {
    let s = glow(c, "V", 0, 0, 100);
    let r1 = "";
    let r2 = "";
    let g1 = "";
    let g2 = "";
    for (let i = 0; i < 10; i++) {
      const left = wedge(0, 0, 38, 66, 180 + i * 18, 198 + i * 18);
      const right = wedge(0, 0, 38, 66, i * 18, 18 + i * 18);
      if (i % 2) {
        r2 += left;
        g2 += right;
      } else {
        r1 += left;
        g1 += right;
      }
    }
    s += circ(0, 0, 68, `fill="#120b24" stroke="#c9a24a" stroke-width="2"`);
    s += path(r1, `fill="#ef4458"`) + path(r2, `fill="#a3182c"`) + path(g1, `fill="#46d27a"`) + path(g2, `fill="#1f8a4c"`);
    s += circ(0, 0, 38, FS("#1c0f3d", GOLD, 2.5)) + line(0, -66, 0, -38, S(GOLD, 2)) + line(0, 38, 0, 66, S(GOLD, 2));
    s += text(0, 1, "VS", 26, GOLD_L);
    s += dart(...polar(0, 0, 52, -62), -152, 0.95, VIOLET) + dart(...polar(0, 0, 52, 62), -28, 0.95, GOLD);
    return s;
  };

  /** 19 The Wall: a brick wall with a broken corner, falling bricks and a dart. */
  ART.theWall = (c) => {
    let s = glow(c, "R", 0, 0, 100);
    for (let r = 0; r < 4; r++) {
      const shift = r % 2 ? 19.5 : 0;
      const count = r % 2 ? 4 : 5;
      for (let i = 0; i < count; i++) {
        if ((r === 0 && i >= 3) || (r === 1 && i === 3)) continue;
        const x = -96 + shift + i * 39;
        const y = -52 + r * 23;
        s += rect(x, y, 36, 20, 3, FS("#b9523d", "#4a1d16", 1.5)) + rect(x + 3, y + 3, 30, 4, 2, `fill="#fff" opacity=".2"`);
      }
    }
    s += grp("translate(76 54) rotate(24)", rect(-18, -10, 36, 20, 3, FS("#b9523d", "#4a1d16", 1.5)));
    s += grp("translate(36 70) rotate(-14)", rect(-14, -8, 28, 16, 3, FS("#a2432f", "#4a1d16", 1.5)));
    s += path("M58 -30L66 -18L56 -12", S("#4a1d16", 2)) + spark(86, -40, 6, GOLD_L, 0.8);
    s += dart(-20, -42, -150, 1, VIOLET);
    return s;
  };

  /** 20 Take It or Leave It: a challenge card with a green accept and a red pass button. */
  ART.takeItOrLeaveIt = (c) => {
    let s = glow(c, "G", 0, -24, 90);
    s += rect(-36, -72, 72, 76, 10, `fill="${CREAM}" stroke="${GOLD}" stroke-width="3" stroke-dasharray="7 4"`);
    s += text(0, -42, "T20", 28, INK) + text(0, -14, "?", 24, VIOLET);
    s += path("M-12 8Q-48 8 -48 28", S(GOLD, 2.5, 'stroke-dasharray="3 4"')) + path("M12 8Q48 8 48 28", S(GOLD, 2.5, 'stroke-dasharray="3 4"'));
    s += circ(-48, 50, 22, FS(c.u("green"), "#d7ffe6", 2.5)) + path("M-59 50L-51 58L-37 42", S("#fff", 5));
    s += circ(48, 50, 22, FS(c.u("red"), "#ffd7dc", 2.5)) + path("M36 50H58M50 40L60 50L50 60", S("#fff", 5));
    return s;
  };

  /** 21 Blind Target: a board hidden behind a dark veil and a big question mark. */
  ART.blindTarget = (c) => {
    let s = glow(c, "V", 0, 0, 100) + board(0, 0, 54);
    s += circ(0, 0, 62, `fill="${INK}" opacity=".82"`) + circ(0, 0, 62, S(VIOLET_L, 2, 'stroke-dasharray="4 4"'));
    s += text(0, 4, "?", 92, c.u("goldV"), OUTLINE);
    s += dart(-34, 22, 205, 0.9, VIOLET) + dart(34, 26, -30, 0.9, RED);
    return s;
  };

  /** 22 Beat My Score: bars that keep rising, the last one above the line to beat. */
  ART.beatMyScore = (c) => {
    c.def(
      `<linearGradient id="${c.id("bar")}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6fb4ff"/><stop offset="1" stop-color="#2b4fc9"/></linearGradient>`
    );
    let s = glow(c, "T", 0, 0, 100);
    s += line(-104, 66, 104, 66, S(VIOLET_L, 2, 'opacity=".5"'));
    [[17, 28], [32, 52], [45, 76], [60, 104]].forEach(([v, h], i) => {
      const x = -96 + i * 48;
      const last = i === 3;
      s += rect(x, 66 - h, 36, h, 6, `fill="${last ? c.u("goldV") : c.u("bar")}" stroke="${last ? "#8a5d12" : "#c7dcff"}" stroke-width="1.5"`);
      s += text(x + 18, 66 - h - 11, String(v), last ? 19 : 15, last ? GOLD_L : CREAM);
    });
    s += line(-104, -10, 104, -10, S("#fff", 1.5, 'stroke-dasharray="4 4" opacity=".55"'));
    s += star(66, -68, 11, GOLD) + spark(-90, -52, 5, GOLD_L, 0.7);
    return s;
  };

  /** 23 Treasure Hunt: an open chest with coins and a gem, golden light and a dotted route to the X. */
  ART.treasureHunt = (c) => {
    let s = glow(c, "G", 0, -8, 110);
    s += path("M-94 70Q-70 30 -52 54T-30 40", S(GOLD_L, 2.5, 'stroke-dasharray="2 6"')) + path("M-100 62l10 10m0-10l-10 10", S(RED, 3));
    s += path("M-44 6L-40 -30Q0 -42 40 -30L44 6Z", FS(c.u("wood"), "#3a210c", 2.5));
    s += rect(-46, 4, 92, 12, 3, `fill="#0b0520" stroke="#3a210c" stroke-width="2"`);
    [[-26, 3], [-8, -3], [12, 0], [30, 4]].forEach(([x, y]) => {
      s += circ(x, y, 10, FS(c.u("goldV"), "#8a5d12", 1.8)) + circ(x, y, 5, S("#8a5d12", 1.2));
    });
    s += path("M0 -26L9 -14L0 -2L-9 -14Z", FS("#7ef2ff", "#2b8fb0", 1.8)) + path("M-9 -14H9M0 -26V-2", S("#fff", 1, 'opacity=".6"'));
    s += rect(-46, 14, 92, 40, 6, FS(c.u("wood"), "#3a210c", 2.5));
    s += rect(-32, 14, 9, 40, 0, `fill="${c.u("goldV")}" stroke="#8a5d12" stroke-width="1"`) + rect(23, 14, 9, 40, 0, `fill="${c.u("goldV")}" stroke="#8a5d12" stroke-width="1"`);
    s += rect(-9, 24, 18, 18, 4, FS(c.u("goldV"), "#8a5d12", 1.5)) + circ(0, 31, 3, `fill="${INK}"`) + rect(-1.4, 31, 2.8, 7, 1, `fill="${INK}"`);
    s += spark(-58, -34, 8, GOLD_L) + spark(60, -26, 6, GOLD_L, 0.9) + spark(22, -52, 5, GOLD_L, 0.8);
    return s;
  };

  /** 24 Checkout Duel: the double ring around the remaining score 40, a D20 tag and a chequered finish flag. */
  ART.checkoutDuel = (c) => {
    let s = glow(c, "R", -14, -6, 100);
    let red = "";
    let green = "";
    for (let i = 0; i < 20; i++) {
      const d = wedge(-14, -6, 46, 62, i * 18 - 9, i * 18 + 9);
      if (i % 2) green += d;
      else red += d;
    }
    s += circ(-14, -6, 64, `fill="#120b24" stroke="#c9a24a" stroke-width="2"`) + path(red, `fill="#d63a4c"`) + path(green, `fill="#2f9e60"`);
    s += circ(-14, -6, 44, FS("#1c0f3d", GOLD, 2)) + text(-14, -6, "40", 38, GOLD_L);
    s += rect(-42, 48, 56, 24, 12, FS(c.u("red"), "#ffd7dc", 2)) + text(-14, 60, "D20", 16, CREAM);
    s += line(78, -74, 78, -6, S("#cfd6e4", 3));
    for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) s += rect(80 + k * 8, -74 + r * 8, 8, 8, 0, `fill="${(r + k) % 2 ? INK : "#fff"}"`);
    s += rect(80, -74, 32, 24, 0, `fill="none" stroke="#fff" stroke-width="1"`);
    s += dart(...polar(-14, -6, 54, 100), 10, 0.85, VIOLET);
    return s;
  };

  /** 25 Bullseye Poker: three fanned cards (a straight) on a bullseye. */
  ART.bullseyePoker = (c) => {
    let s = glow(c, "G", 0, 6, 100) + grp("", bullseye(0, 8, 64), 'opacity=".75"');
    s += card(-36, 4, -17, "18", "diamond", "#c8283a", 48, 66) + card(0, -2, 0, "19", "spade", INK, 48, 66) + card(36, 4, 17, "20", "heart", "#c8283a", 48, 66);
    s += circ(70, -58, 12, FS(c.u("goldV"), "#8a5d12", 2)) + circ(70, -58, 6, S("#8a5d12", 1.5)) + spark(-82, -52, 6, GOLD_L, 0.8);
    return s;
  };

  /** 26 Battle Royale: the last survivor under a crown, eliminated players crossed out. */
  ART.battleRoyale = (c) => {
    let s = glow(c, "G", 0, 0, 100);
    s += circ(0, 26, 38, S(GOLD, 3, 'stroke-dasharray="1 0"')) + person(0, 30, 2.1, CREAM, `stroke="${GOLD}" stroke-width="1.2"`);
    s += crown(c, 0, -46, 1.25);
    [[-84, 42], [-50, 50], [50, 50], [84, 42]].forEach(([x, y]) => {
      s += person(x, y, 1.15, "#6b6486") + line(x - 13, y - 17, x + 13, y + 15, S(RED, 4));
      s += line(x + 13, y - 17, x - 13, y + 15, S(RED, 4));
    });
    s += spark(-70, -50, 6, GOLD_L, 0.8) + spark(72, -46, 6, GOLD_L, 0.8);
    return s;
  };

  /** 27 Gold Rush: a pickaxe, a heap of nuggets, a coin stack and sparkles. */
  ART.goldRush = (c) => {
    let s = glow(c, "G", 0, 20, 120);
    s += line(-70, 62, 38, -52, S("#7a4a1f", 8)) + line(-70, 62, 38, -52, S("#c68443", 3));
    s += path("M8 -66Q50 -82 84 -34", S("#cfd6e4", 10)) + path("M8 -66Q50 -82 84 -34", S("#6f7a92", 3, 'opacity=".7"'));
    const nugget = (x, y, k) =>
      path(
        `M${x - 16 * k} ${y + 10 * k}L${x - 11 * k} ${y - 8 * k}L${x + 2 * k} ${y - 14 * k}L${x + 15 * k} ${y - 6 * k}L${x + 17 * k} ${y + 10 * k}Z`,
        FS(c.u("goldV"), "#8a5d12", 1.8)
      ) + path(`M${x - 8 * k} ${y - 4 * k}L${x + 2 * k} ${y - 9 * k}`, S("#fff", 2, 'opacity=".7"'));
    s += nugget(-44, 58, 1.2) + nugget(-12, 62, 1.1) + nugget(-26, 40, 1) + nugget(8, 44, 1.1);
    for (let i = 0; i < 5; i++) {
      s += `<g transform="translate(66 ${58 - i * 9})">${rect(-20, 0, 40, 9, 0, `fill="#c99a2e"`)}${ell(0, 9, 20, 6, FS("#f0c35a", "#8a5d12", 1.4))}${ell(0, 0, 20, 6, FS(c.u("goldV"), "#8a5d12", 1.4))}</g>`;
    }
    s += spark(-70, -30, 8, GOLD_L) + spark(60, -18, 6, GOLD_L, 0.9) + spark(-10, -56, 5, GOLD_L, 0.8) + spark(34, 8, 5, GOLD_L, 0.8);
    return s;
  };

  /** 28 Trap Door: a wooden floor with an open hatch, a falling player and a red warning. */
  ART.trapDoor = (c) => {
    let s = rect(-104, -66, 208, 132, 8, FS(c.u("wood"), "#3a210c", 3));
    for (let i = 1; i < 8; i++) s += line(-104 + i * 26, -66, -104 + i * 26, 66, S("#3a210c", 1.6, 'opacity=".6"'));
    s += rect(-38, -26, 76, 62, 4, `fill="#05020c" stroke="#2b1708" stroke-width="4"`) + glow(c, "V", 0, 38, 60);
    s += polygon("-38,-26 38,-26 52,-58 -52,-58", FS("#b97a3d", "#3a210c", 3)) + line(-50, -50, 50, -50, S("#3a210c", 1.6, 'opacity=".6"'));
    s += grp("translate(0 2) rotate(14)", person(0, 0, 1.7, CREAM, 'opacity=".95"'));
    s += path("M70 -40L82 -64L94 -40Z", FS(RED, "#ffd7dc", 2.5)) + text(82, -48, "!", 16, "#fff");
    return s;
  };

  /** 29 King of the Hill: a crown on top of a green hill, challengers climbing. */
  ART.kingOfTheHill = (c) => {
    let s = glow(c, "G", 0, -30, 90);
    s += path("M-130 80Q-60 -10 10 20Q60 40 130 80Z", `fill="#0f4a3a"`);
    s += path("M-130 80C-80 80 -44 -26 0 -26C44 -26 80 80 130 80Z", FS(c.u("green"), "#c9ffe0", 2));
    s += path("M-44 40Q0 18 44 40", S("#fff", 2, 'opacity=".3"'));
    s += crown(c, 0, -52, 1.45);
    s += person(-62, 40, 1, "#cdbf8f") + person(70, 36, 1, "#cdbf8f");
    s += path("M-48 24L-36 8M-52 16l5 -5l6 5", S(GOLD, 3)) + path("M56 20L44 4", S(GOLD, 3));
    s += spark(-74, -34, 6, GOLD_L, 0.8) + spark(76, -40, 6, GOLD_L, 0.8);
    return s;
  };

  /** 30 Bounty Hunter: a wanted poster with a hatted silhouette, a sheriff star and the reward. */
  ART.bountyHunter = (c) => {
    let s = glow(c, "G", 0, 0, 100);
    s += grp(
      "rotate(-5)",
      rect(-46, -68, 92, 134, 6, FS(c.u("parch"), "#7a4a1f", 3)) +
        rect(-39, -61, 78, 120, 3, `fill="none" stroke="#7a4a1f" stroke-width="1.5" opacity=".7"`) +
        star(0, -42, 14, GOLD, `stroke="#8a5d12" stroke-width="1.5" stroke-linejoin="round"`) +
        circ(0, -42, 4, `fill="${INK}"`) +
        rect(-30, -26, 60, 50, 4, `fill="#e0cc98" stroke="#7a4a1f" stroke-width="1.5"`) +
        person(0, 8, 2, "#4a2a12") +
        ell(0, -16, 20, 5, `fill="#2a170a"`) +
        path("M-11 -17C-11 -32 11 -32 11 -17Z", `fill="#2a170a"`) +
        text(0, 42, "$5", 24, "#4a1d16") +
        [[-40, -62], [40, -62], [-40, 60], [40, 60]].map(([x, y]) => circ(x, y, 2.5, `fill="#5a3414"`)).join("")
    );
    s += circ(70, 36, 11, FS(c.u("goldV"), "#8a5d12", 2)) + circ(70, 36, 5, S("#8a5d12", 1.4)) + circ(84, 48, 11, FS(c.u("goldV"), "#8a5d12", 2));
    s += circ(-72, -30, 14, S(RED, 2.2)) + line(-72, -48, -72, -38, S(RED, 2.2)) + line(-72, -22, -72, -12, S(RED, 2.2)) + line(-90, -30, -80, -30, S(RED, 2.2)) + line(-64, -30, -54, -30, S(RED, 2.2));
    return s;
  };

  /** 31 The Weakest Link: a steel chain whose middle link is broken. */
  ART.weakestLink = (c) => {
    let s = glow(c, "R", 0, 0, 100);
    for (let i = 0; i < 7; i++) {
      const x = -84 + i * 28;
      if (i === 3) continue;
      s += i % 2 === 0
        ? rect(x - 20, -22, 40, 44, 18, S("#cfd6e4", 7)) + rect(x - 20, -22, 40, 44, 18, S("#6f7a92", 1.5, 'opacity=".8"'))
        : rect(x - 8, -22, 16, 44, 8, S("#9aa4b8", 7));
    }
    s += grp("translate(-8 -2) rotate(-12)", path("M4 -22C-11 -22 -12 22 4 22", S("#9aa4b8", 7)));
    s += grp("translate(9 3) rotate(14)", path("M-4 -22C11 -22 12 22 -4 22", S("#9aa4b8", 7)));
    s += star(0, 0, 17, RED, `stroke="#ffd7dc" stroke-width="1.5" stroke-linejoin="round"`) + spark(0, 0, 8, "#fff");
    s += path("M-8 -40L-2 -28L-10 -21M12 38L5 28L13 21", S(RED, 3.5));
    return s;
  };

  /** 32 Team Battle: two teams with a VS between them and five target markers each (three done). */
  ART.teamBattle = (c) => {
    let s = glow(c, "T", -60, 0, 80) + glow(c, "G", 60, 0, 80);
    const team = (x, col) =>
      person(x - 26, -2, 1.45, col) + person(x + 26, -2, 1.45, col) + person(x, -14, 1.9, col, `stroke="${INK}" stroke-width=".8"`);
    s += team(-62, "#4fd1e0") + team(62, "#ffb84d");
    s += circ(0, -2, 17, FS("#0f2f20", GOLD, 2.5)) + text(0, -1, "VS", 15, GOLD_L);
    for (let i = 0; i < 5; i++) {
      const done = i < 3;
      s += circ(-92 + i * 15, 52, 5.5, done ? `fill="#4fd1e0" stroke="${INK}" stroke-width="1.2"` : `fill="none" stroke="#4fd1e0" stroke-width="1.8"`);
      s += circ(32 + i * 15, 52, 5.5, i < 2 ? `fill="#ffb84d" stroke="${INK}" stroke-width="1.2"` : `fill="none" stroke="#ffb84d" stroke-width="1.8"`);
    }
    return s;
  };

  /** 33 Boss Battle: a horned monster with a health bar and a damage number. */
  ART.bossBattle = (c) => {
    c.def(
      `<radialGradient id="${c.id("boss")}" cx=".4" cy=".3" r=".9"><stop offset="0" stop-color="#b58cff"/><stop offset="1" stop-color="#3f2490"/></radialGradient>`
    );
    let s = glow(c, "R", 0, 10, 100);
    s += rect(-58, -76, 116, 14, 7, FS("#2a1a40", GOLD, 2)) + rect(-55, -73, 80, 8, 4, `fill="${c.u("red")}"`);
    s += heart(-72, -69, 0.7, c.u("red"), `stroke="#ffd0d6" stroke-width="1"`);
    s += path("M-36 -12L-58 -46L-20 -28Z", FS(CREAM, "#8a7a52", 2)) + path("M36 -12L58 -46L20 -28Z", FS(CREAM, "#8a7a52", 2));
    s += ell(0, 16, 56, 52, FS(c.u("boss"), "#1d0f4a", 3));
    s += ell(-19, 4, 11, 9, FS("#ffe066", INK, 2)) + ell(19, 4, 11, 9, FS("#ffe066", INK, 2));
    s += circ(-17, 6, 4, `fill="${INK}"`) + circ(17, 6, 4, `fill="${INK}"`);
    s += line(-34, -10, -8, -1, S(INK, 5)) + line(34, -10, 8, -1, S(INK, 5));
    s += path("M-30 28Q0 60 30 28Q0 36 -30 28Z", `fill="${INK}"`);
    [-18, -6, 6, 18].forEach((x) => {
      s += path(`M${x - 5} 32L${x} 41L${x + 5} 32Z`, `fill="#fff"`);
    });
    s += text(84, -22, "-3", 26, GOLD_L, `${OUTLINE} transform="rotate(12 84 -22)"`) + spark(-84, 40, 6, GOLD_L, 0.8);
    return s;
  };

  /** 34 Minefield: a dartboard with spiked mines on forbidden numbers, one glowing red. */
  ART.minefield = (c) => {
    let s = glow(c, "R", 0, 0, 110) + board(0, 2, 60);
    const mine = (x, y, r, hot) => {
      let m = "";
      for (let i = 0; i < 8; i++) {
        const a = polar(x, y, r, i * 45);
        const b = polar(x, y, r + 6, i * 45);
        m += line(a[0], a[1], b[0], b[1], S("#cfd6e4", 3.5));
      }
      return (
        (hot ? circ(x, y, r + 14, `fill="${c.u("glowR")}"`) : "") +
        m +
        circ(x, y, r, FS("#241f35", "#9aa4b8", 2)) +
        circ(x - r * 0.3, y - r * 0.3, r * 0.25, `fill="#fff" opacity=".3"`) +
        circ(x, y, r * 0.32, `fill="${hot ? "#ff4d63" : "#7a1426"}"`)
      );
    };
    s += mine(-34, -22, 15, false) + mine(32, -34, 15, true) + mine(-10, 34, 15, false) + mine(46, 24, 13, false);
    s += circ(-92, -50, 9, S(RED, 2.5)) + line(-98, -44, -86, -56, S(RED, 2.5));
    return s;
  };

  /** 35 The Vault: a steel safe door with a combination dial and three lock lamps. */
  ART.theVault = (c) => {
    c.def(
      `<linearGradient id="${c.id("safe")}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9aa4b8"/><stop offset="1" stop-color="#4a5268"/></linearGradient>`
    );
    let s = glow(c, "G", 0, 0, 110);
    s += rect(-72, -68, 144, 134, 12, FS(c.u("safe"), "#2a3045", 3)) + rect(-62, -58, 124, 114, 8, `fill="none" stroke="#2a3045" stroke-width="2.5"`);
    [[-66, -62], [66, -62], [-66, 60], [66, 60]].forEach(([x, y]) => {
      s += circ(x, y, 3, `fill="#2a3045"`);
    });
    s += rect(-78, -44, 8, 22, 3, `fill="#6f7a92"`) + rect(-78, 22, 8, 22, 3, `fill="#6f7a92"`);
    s += circ(0, -8, 38, FS("#1a1f2e", "#c9d1e0", 3));
    for (let i = 0; i < 36; i++) {
      const a = polar(0, -8, 33, i * 10);
      const b = polar(0, -8, i % 3 ? 36 : 30, i * 10);
      s += line(a[0], a[1], b[0], b[1], S("#cfd6e4", i % 3 ? 1 : 1.8));
    }
    s += circ(0, -8, 22, FS(c.u("steel"), "#4b5470", 2));
    for (let i = 0; i < 3; i++) {
      const b = polar(0, -8, 20, i * 120);
      s += line(0, -8, b[0], b[1], S("#2a3045", 5)) + circ(b[0], b[1], 4, `fill="#2a3045"`);
    }
    s += circ(0, -8, 8, FS(c.u("goldV"), "#8a5d12", 1.5));
    s += path("M-5 -52L5 -52L0 -44Z", `fill="${GOLD}" stroke="${INK}" stroke-width="1"`);
    [[-22, GREEN], [0, GREEN], [22, "#3a4256"]].forEach(([x, col]) => {
      s += circ(x, 44, 6, `fill="${col}" stroke="#1a1f2e" stroke-width="1.5"`);
    });
    s += spark(-84, -60, 6, GOLD_L, 0.8) + spark(86, 40, 6, GOLD_L, 0.8);
    return s;
  };

  /** 36 Power Pull: the same rope with points (a +60 pull, 150 to win). */
  ART.powerPull = (c) => ropeArt(c, true);

  /** Rope / bar illustration shared by Tug of War (target bubble, multipliers) and Power Pull (points, score pills). */
  function ropeArt(c, points) {
    const m = points ? -22 : 20;
    c.def(
      `<linearGradient id="${c.id("rope")}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8b5cff"/><stop offset=".47" stop-color="#4a2a9a"/><stop offset=".53" stop-color="#a3182c"/><stop offset="1" stop-color="#ff4d63"/></linearGradient>`
    );
    let s = glow(c, "V", -56, 8, 70) + glow(c, "R", 56, 8, 70);
    s += path("M-108 8L-84 -18V34Z", `fill="${VIOLET}"`) + path("M108 8L84 -18V34Z", `fill="${RED}"`);
    s += rect(-88, -6, 176, 28, 14, `fill="${c.u("rope")}" stroke="${CREAM}" stroke-width="2"`);
    s += rect(-82, -2, 164, 7, 3.5, `fill="#fff" opacity=".14"`);
    s += line(-78, 8, 78, 8, `stroke="#f1e1b8" stroke-width="5" stroke-dasharray="7 3" opacity=".92"`);
    s += line(0, -12, 0, 28, `stroke="#fff" stroke-width="1.5" stroke-dasharray="3 3" opacity=".6"`);
    s += line(m, -20, m, 36, S("#fff", 3)) + circ(m, 8, 10, FS(GOLD, INK, 2.5)) + circ(m, 8, 3.5, `fill="${INK}"`);
    if (!points) {
      s += rect(-30, -74, 60, 34, 12, FS(CREAM, INK, 2.5)) + path("M-8 -40L0 -29L8 -40Z", FS(CREAM, INK, 2.5));
      s += rect(-7, -41, 14, 4, 0, `fill="${CREAM}"`) + text(0, -57, "17", 25, INK);
      [-48, 0, 48].forEach((x, i) => {
        s += rect(x - 20, 44, 40, 24, 12, FS("#2a1a4f", VIOLET_L, 1.5)) + text(x, 56, "+" + (i + 1), 15, CREAM);
      });
    } else {
      s += rect(-34, -74, 68, 34, 12, FS(c.u("goldV"), INK, 2.5)) + path("M-8 -40L0 -29L8 -40Z", FS("#f0c35a", INK, 2.5));
      s += rect(-7, -41, 14, 4, 0, `fill="#f0c35a"`) + text(0, -57, "+60", 24, INK);
      s += rect(-98, 44, 78, 26, 13, FS("#2f1a66", VIOLET_L, 1.5)) + rect(20, 44, 78, 26, 13, FS("#4a1424", RED, 1.5));
      s += text(-52, 57, "150", 17, CREAM) + text(52, 57, "150", 17, CREAM);
      s += path("M-90 57L-80 50V64Z", `fill="${VIOLET_L}"`) + path("M90 57L80 50V64Z", `fill="${RED}"`);
    }
    return s;
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // PUBLIC API
  // ---------------------------------------------------------------------------------------------------------------------

  /**
   * The card of one minigame.
   * @param {string} key one of keys()
   * @param {object} [options] title, text (translated strings, default INFO), number (badge, default the game id), categoryLabel
   *   (accessible name of the category), ribbon (bottom ribbon text; default INFO), tone ("duel" | "multi" | "coop", default
   *   the category), idPrefix (unique gradient ids when several cards are inline in one page), compact (hide the description:
   *   larger illustration for small cards), selected, disabled
   * @returns {string} a self-contained SVG string
   */
  function svg(key, options) {
    const info = INFO[key];
    if (!info) throw new Error("Unknown minigame card: " + key);
    const o = options || {};
    const tone = TONES[o.tone] ? o.tone : info.category;
    const c = makeContext(safePrefix(o.idPrefix, "mgc-" + key + "-"), TONES[tone]);
    const title = str(o.title, info.name);
    const desc = str(o.text, info.text);
    const catLabel = str(o.categoryLabel, CATEGORY_LABELS[info.category]);
    const ribbon = o.ribbon === false ? "" : str(o.ribbon, info.ribbon || "");
    const compact = Boolean(o.compact);
    const badge = badgeLabel(o.number === undefined || o.number === null ? info.id : o.number);
    const frame = shell(c, o);

    const panelTop = 76;
    const panelBottom = compact ? 392 : 256;
    const panelH = panelBottom - panelTop;
    c.def(`<clipPath id="${c.id("clip")}"><rect x="22" y="${panelTop}" width="256" height="${panelH}" rx="12"/></clipPath>`);
    const art = ART[key](c);
    const cy = panelTop + panelH / 2;
    const scale = compact ? 1.15 : 1.12;

    let body = frame.under;
    body += grp(`translate(33 40)`, categoryIcon(info.category));
    body += circ(268, 38, 16, FS(c.u("gold"), "#fff3c4", 1.5));
    body += text(268, 38, badge.label, badge.size, INK, 'font-weight="900"');
    body += titleParts(c, title, 26, 14, 20, 50, 152, 192);
    body += rect(22, panelTop, 256, panelH, 12, `fill="${c.u("panel")}" stroke="${c.t.edge}" stroke-opacity=".6" stroke-width="1.6"`);
    if (compact) {
      // The illustrations are landscape; the tall compact panel gets the game number as a faint watermark.
      body += `<g aria-hidden="true" clip-path="url(#${c.id("clip")})">${text(150, cy, badge.label, 200, c.t.edge, 'opacity=".09" font-weight="900"')}</g>`;
    }
    body += `<g clip-path="url(#${c.id("clip")})">${grp(`translate(150 ${n(cy)}) scale(${scale})`, art)}</g>`;
    if (!compact) {
      const fit = fitText(desc, 248, 116);
      body += textBlock(fit.lines, 150, 268, 120, fit.size, fit.size * 1.26, 252, false, "#f3ebff");
    }
    body += frame.over;
    if (ribbon) {
      const rw = Math.min(150, Math.max(96, textWidth(ribbon, 12, true) + 30));
      body +=
        rect(150 - rw / 2, 394, rw, 22, 11, FS(c.u("gold"), "#8a5d12", 1.4)) +
        text(150, 405, ribbon, 12, INK, `letter-spacing=".6"${textWidth(ribbon, 12, true) > rw - 16 ? ` textLength="${n(rw - 18)}" lengthAdjust="spacingAndGlyphs"` : ""}`);
    }
    body += frame.dim;
    return wrapSvg(c, `${title} (${badge.label}) - ${catLabel}`, body);
  }

  /**
   * The Dart Royale deck card face that launches a random minigame: "duel" (crossed swords) or "event" (group and a question mark).
   * @param {"duel"|"event"} kind
   * @param {object} [options] title, text (translated), categoryLabel, idPrefix, selected, disabled
   * @returns {string} a self-contained SVG string
   */
  function generic(kind, options) {
    if (kind !== "duel" && kind !== "event") throw new Error("Unknown generic card: " + kind);
    const o = options || {};
    const isDuel = kind === "duel";
    const c = makeContext(safePrefix(o.idPrefix, "mgc-" + kind + "-"), TONES[isDuel ? "duel" : "multi"]);
    const title = str(o.title, isDuel ? "Duel" : "Event");
    const desc = str(o.text, isDuel ? "Challenge an opponent to a random minigame." : "Everyone plays a random minigame.");
    const label = str(o.categoryLabel, CATEGORY_LABELS[isDuel ? "duel" : "multi"]);
    const frame = shell(c, o);

    let emblem = glow(c, isDuel ? "V" : "T", 0, 0, 120);
    emblem += circ(0, 0, 80, `fill="#0b0520" fill-opacity=".55" stroke="${c.u("gold")}" stroke-width="4"`);
    emblem += circ(0, 0, 71, S(c.t.edge, 1.5, 'opacity=".7" stroke-dasharray="2 6"'));
    if (isDuel) {
      emblem += swords(1.5, c.u("steel"), c.u("goldV"), "#4b5470");
      emblem += spark(-56, -50, 9, GOLD_L, 0.9) + spark(58, 46, 7, GOLD_L, 0.8) + spark(60, -56, 5, VIOLET_L, 0.8);
    } else {
      emblem += text(0, -2, "?", 118, c.u("goldV"), OUTLINE);
      [[-60, 0], [60, 0], [180, 0]].forEach(([deg]) => {
        const p = polar(0, 0, 78, deg);
        emblem += circ(p[0], p[1], 22, FS("#0b1a3e", GOLD, 2.5)) + person(p[0], p[1] + 2, 1.15, CREAM);
      });
      emblem += spark(-58, 40, 7, GOLD_L, 0.8) + spark(56, 30, 5, "#9fe8f0", 0.8);
    }

    let body = frame.under;
    body += grp("translate(33 40)", categoryIcon(isDuel ? "duel" : "multi"));
    body += grp("translate(267 380) rotate(180)", categoryIcon(isDuel ? "duel" : "multi"));
    body += titleParts(c, title.toUpperCase(), 30, 16, 52, 56, 150, 224);
    body += rect(28, 112, 244, 190, 14, `fill="${c.u("panel")}" stroke="${c.t.edge}" stroke-opacity=".6" stroke-width="1.6"`);
    body += grp("translate(150 207)", emblem);
    const fit = fitText(desc, 214, 74);
    body += textBlock(fit.lines, 150, 308, 80, fit.size, fit.size * 1.26, 216, false, "#f3ebff");
    body += frame.over + frame.dim;
    return wrapSvg(c, `${title} - ${label}`, body);
  }

  /**
   * The small category icon as a stand-alone SVG (legend, filters).
   * @param {"duel"|"multi"|"coop"} category
   * @param {object} [options] color (CSS colour of the icon, default gold-cream), title (accessible name)
   * @returns {string} an SVG string, viewBox -16 -16 32 32
   */
  function icon(category, options) {
    if (!TONES[category]) throw new Error("Unknown minigame category: " + category);
    const o = options || {};
    const label = str(o.title, CATEGORY_LABELS[category]);
    return (
      `<svg xmlns="${NS}" viewBox="-16 -16 32 32" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>` +
      categoryIcon(category) +
      `</svg>`
    );
  }

  /** The 36 keys in id order (a copy). */
  const keys = () => KEYS.slice();

  const api = { INFO, CATEGORY_LABELS, svg, generic, icon, keys };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MinigameCards = api;
})(typeof window !== "undefined" ? window : globalThis);
