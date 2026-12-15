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

// Run with: node tests/js/minigame_cards_test.js
// The minigame card artwork (js/minigameCards.js): the table of the 36 games, the SVG output (well-formed, self-contained,
// escaped, unique ids, compact mode, a distinct illustration per game) and the two deck card faces. Also checks that the
// committed static files in images/minigames are up to date (tools/build-minigame-cards.js).
const fs = require("fs");
const path = require("path");
const Cards = require("../../js/minigameCards.js");
const { render } = require("../../tools/build-minigame-cards.js");

let checks = 0;
let failures = 0;
function equal(actual, expected, label) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  }
}
const check = (condition, label) => equal(Boolean(condition), true, label);

/** Returns a list of structure problems of an SVG string: unbalanced / mismatched tags, duplicate ids, undefined url(#id). */
function problems(svg) {
  const out = [];
  const stack = [];
  const re = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g;
  let m;
  let tags = 0;
  while ((m = re.exec(svg))) {
    tags++;
    if (m[4]) continue;
    if (m[1]) {
      if (stack.pop() !== m[2]) out.push(`mismatched </${m[2]}>`);
    } else stack.push(m[2]);
  }
  if (stack.length) out.push(`unclosed: ${stack.join(",")}`);
  if (tags !== (svg.match(/</g) || []).length) out.push("tag the checker could not parse");
  if (svg.replace(/<[^>]*>/g, "").match(/[<>]/)) out.push("unescaped < or > in text");
  const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((x) => x[1]);
  if (new Set(ids).size !== ids.length) out.push("duplicate ids");
  [...svg.matchAll(/url\(#([^)]+)\)/g)].forEach((x) => {
    if (!ids.includes(x[1])) out.push(`undefined id ${x[1]}`);
  });
  return out;
}

// ---- the table
const keys = Cards.keys();
equal(keys.length, 36, "36 keys");
equal(keys, ["ladder", "sniper", "highNoon", "copycat", "blackjack", "tugOfWar", "bombSquad", "lastStand", "higherOrLower", "oddVsEven", "auction", "killerTarget", "memoryMaster", "aroundTheClock", "doubleTrouble", "tripleThreat", "threeOfAKind", "colourBattle", "theWall", "takeItOrLeaveIt", "blindTarget", "beatMyScore", "treasureHunt", "checkoutDuel", "bullseyePoker", "battleRoyale", "goldRush", "trapDoor", "kingOfTheHill", "bountyHunter", "weakestLink", "teamBattle", "bossBattle", "minefield", "theVault", "powerPull"], "keys in id order");
equal(keys.map((k) => Cards.INFO[k].id), Array.from({ length: 36 }, (_, i) => i + 1), "ids 1-36 in order and unique");
equal(Object.keys(Cards.INFO).length, 36, "INFO has 36 entries");
keys.forEach((k) => {
  const i = Cards.INFO[k];
  check(i.key === k && i.name && i.text && ["duel", "multi", "coop"].includes(i.category), `${k}: complete INFO entry`);
});
equal([6, 36].map((id) => Cards.INFO[keys[id - 1]].ribbon), ["VARIANT A", "VARIANT B"], "variant ribbons of Tug of War and Power Pull");
equal(keys.filter((k) => Cards.INFO[k].category === "coop").map((k) => Cards.INFO[k].id), [32, 33], "coop games");
equal(keys.filter((k) => Cards.INFO[k].category === "multi").map((k) => Cards.INFO[k].id), [26, 27, 28, 29, 30, 31, 34, 35], "multi games");
equal(keys.filter((k) => Cards.INFO[k].category === "duel").length, 26, "26 duel games");
equal([Cards.INFO.oddVsEven.name, Cards.INFO.ladder.name, Cards.INFO.tugOfWar.name, Cards.INFO.powerPull.name], ["Odd vs. Even", "The Ladder", "Tug of War", "Power Pull"], "spec names");
const handlerKeys = [...fs.readFileSync(path.join(__dirname, "../../js/minigames/tug.js"), "utf8").matchAll(/id: (\d+), key: "(\w+)"/g)];
handlerKeys.forEach((h) => equal(keys[Number(h[1]) - 1], h[2], `card key matches handler ${h[2]}`));

// ---- every card
const seen = new Map();
keys.forEach((k) => {
  const svg = Cards.svg(k);
  const info = Cards.INFO[k];
  equal(problems(svg), [], `${k}: well-formed`);
  check(svg.startsWith("<svg ") && svg.endsWith("</svg>"), `${k}: one svg element`);
  check(svg.includes('viewBox="0 0 300 420"'), `${k}: viewBox`);
  check(!/https?:/.test(svg.replace('xmlns="http://www.w3.org/2000/svg"', "")), `${k}: no http reference`);
  check(!/<script|<foreignObject|<image|<use|href=|\son\w+=|@import|<style/i.test(svg), `${k}: no script, image, href or style`);
  check(!/url\((?!#)/.test(svg), `${k}: only local url() references`);
  check(svg.includes(`>${String(info.id).padStart(2, "0")}</text>`), `${k}: number badge`);
  check(svg.includes(info.name.replace("&", "&amp;")) || info.name.split(" ").every((w) => svg.includes(w)), `${k}: title`);
  check(svg.includes(info.text.split(" ")[0]) && svg.includes("font-size"), `${k}: description`);
  check(svg.length > 2500, `${k}: has an illustration`);
  const body = svg.replace(/id="[^"]*"/g, "").replace(/url\(#[^)]*\)/g, "").replace(/<title>.*?<\/title>/, "");
  const owner = seen.get(body);
  check(!owner, `${k}: differs from ${owner}`);
  seen.set(body, k);
});

// the illustration alone must differ too: compact cards drop the texts, so compare the panel content of those
const art = new Set(keys.map((k) => Cards.svg(k, { compact: true, number: 1, title: "X", idPrefix: "a-", ribbon: false }).replace(/>X \(01\)[^<]*</, "><")));
equal(art.size, 36, "36 distinct illustrations (same title and number)");

// ---- options
{
  const svg = Cards.svg("ladder", { title: 'A <b>&"x"</b> \'q\'', text: "Text <i> & more" });
  check(svg.includes("A &lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt; &#39;q&#39;"), "title is XML-escaped");
  check(svg.includes("Text &lt;i&gt; &amp; more") || svg.includes("&lt;i&gt;"), "text is XML-escaped");
  equal(problems(svg), [], "escaped card is well-formed");
  check(!svg.includes("<b>"), "no raw markup from options");
}
{
  const a = Cards.svg("sniper", { idPrefix: "x1-" });
  const b = Cards.svg("sniper", { idPrefix: "x2-" });
  const idsA = [...a.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const idsB = new Set([...b.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  check(idsA.length > 5 && idsA.every((id) => id.startsWith("x1-")) && !idsA.some((id) => idsB.has(id)), "idPrefix makes the ids unique");
  check(a.includes("url(#x1-") && !a.includes("url(#x2-"), "references follow the prefix");
  check(!Cards.svg("sniper", { idPrefix: '"><script>' }).includes("<script"), "idPrefix is sanitised");
}
{
  const full = Cards.svg("ladder");
  const small = Cards.svg("ladder", { compact: true });
  check(full.includes(Cards.INFO.ladder.text.split(".")[0].split(" ")[0]) && /miss loses/.test(full), "full card shows the description");
  check(!/miss loses|Take turns/.test(small), "compact hides the description");
  check(small.length < full.length && small.includes("The Ladder"), "compact keeps the title");
  check(/>01<\/text>/.test(small), "compact keeps the number badge");
  check(Cards.svg("ladder", { number: 7 }).includes(">07</text>") && Cards.svg("ladder", { number: "A1" }).includes(">A1</text>"), "custom number badge");
  check(/Mein Titel/.test(Cards.svg("ladder", { title: "Mein Titel", text: "Mein Text" })) && /Mein Text/.test(Cards.svg("ladder", { title: "Mein Titel", text: "Mein Text" })), "translated title and text");
  check(Cards.svg("tugOfWar", { ribbon: "VARIANTE A" }).includes("VARIANTE A") && !Cards.svg("tugOfWar", { ribbon: false }).includes("VARIANT A"), "ribbon option");
  check(!Cards.svg("ladder").includes("VARIANT"), "no ribbon on other games");
  check(Cards.svg("ladder", { selected: true }).length > full.length && Cards.svg("ladder", { disabled: true }).length > full.length, "selected / disabled add marks");
  check(Cards.svg("ladder", { tone: "coop" }) !== full && Cards.svg("ladder", { tone: "nope" }) === full, "tone option (unknown tone falls back)");
  check(Cards.svg("ladder", { categoryLabel: "Duell" }).includes("Duell"), "category label in the accessible name");
  let threw = false;
  try {
    Cards.svg("nope");
  } catch (e) {
    threw = true;
  }
  check(threw, "unknown key throws");
}

// ---- long and awkward texts stay inside the card
{
  const long = "Ein sehr langes Wort wie Donaudampfschifffahrtsgesellschaftskapitän und noch mehr Text ".repeat(6);
  const svg = Cards.svg("theWall", { title: "Donaudampfschifffahrtsgesellschaft Übertreibung", text: long });
  equal(problems(svg), [], "long texts: well-formed");
  const sizes = [...svg.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
  check(sizes.every((s) => s >= 10), "long texts: font never below 10");
  check(svg.includes("…") || svg.includes("textLength"), "long texts: truncated or squeezed");
  equal(problems(Cards.svg("ladder", { title: "", text: "   " })), [], "empty strings fall back");
}

// ---- deck cards
["duel", "event"].forEach((kind) => {
  const svg = Cards.generic(kind, { title: "Titel", text: "Beschreibung" });
  equal(problems(svg), [], `generic ${kind}: well-formed`);
  check(svg.includes('viewBox="0 0 300 420"') && svg.includes("TITEL") && svg.includes("Beschreibung"), `generic ${kind}: title and text`);
  check(!/https?:/.test(svg.replace('xmlns="http://www.w3.org/2000/svg"', "")) && !/<script|href=/.test(svg), `generic ${kind}: self-contained`);
  check(/DUEL|EVENT/.test(Cards.generic(kind)), `generic ${kind}: default title`);
});
check(Cards.generic("duel") !== Cards.generic("event"), "duel and event faces differ");
check(Cards.generic("event", { idPrefix: "a-" }).includes('id="a-') && !Cards.generic("event", { idPrefix: "a-" }).includes('id="mgc-'), "generic idPrefix");
{
  let threw = false;
  try {
    Cards.generic("solo");
  } catch (e) {
    threw = true;
  }
  check(threw, "unknown generic kind throws");
}

// ---- category icons
["duel", "multi", "coop"].forEach((cat) => equal(problems(Cards.icon(cat)), [], `icon ${cat}: well-formed`));
check(new Set(["duel", "multi", "coop"].map((c) => Cards.icon(c))).size === 3, "three different category icons");

// ---- the committed static files are current
{
  const dir = path.join(__dirname, "../../images/minigames");
  render().forEach(({ file, content }) => {
    const target = path.join(dir, file);
    check(fs.existsSync(target) && fs.readFileSync(target, "utf8") === content, `images/minigames/${file} is up to date (run node tools/build-minigame-cards.js)`);
  });
}

console.log(`minigame cards: ${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
