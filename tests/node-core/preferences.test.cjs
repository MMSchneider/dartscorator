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

// Covers the server-side defaults for browser-local preferences and their script form used by page heads.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const { loadConfig } = require("../../dist/core/src/configuration/core-config.js");
const { createApp } = require("../../dist/core/src/server/app.js");
const { normalizeUiPreferences } = require("../../dist/core/src/services/ui-preferences.js");

const { heatmapBoard } = require("../../dist/core/js/dartHeatmap.js");
const heatmap = { gradient: "Custom", custom: ["#000011", "#334466", "#446677", "#88aaee", "#ffeeaa"],
  wireColor: "#e1ddc2", wireWidth: 3.2 };

test("heatmap colours and wire settings are validated for browser and standalone SVG", () => {
  for (const invalid of [{ wireWidth: 0 }, { wireWidth: 4.1 }, { gradient: "__proto__" },
    { wireColor: 'red" onclick="bad' }, { custom: ["#abcdef"] }, { custom: [...heatmap.custom.slice(1), "<svg>"] }]) {
    assert.deepEqual(normalizeUiPreferences({ heatmap: { ...heatmap, ...invalid } }), {});
  }
  const bins = [1, 2, 9].map((hits, i) => ({ segment: 20, multiplier: i + 1, hits }));
  for (const standalone of [true, false]) {
    const { svg } = heatmapBoard(bins, standalone, heatmap);
    assert.match(svg, /data-bed="S20" fill="#000011" stroke="#e1ddc2" stroke-width="3.2"/);
    assert.match(svg, /data-bed="D20" fill="#394f6c"/);
    assert.match(svg, /data-bed="T20" fill="#ffeeaa"/);
    assert.match(heatmapBoard(bins, standalone, { ...heatmap, gradient: "Ocean" }).svg, /data-bed="T20" fill="#bcffed"/);
    assert.match(heatmapBoard(bins, standalone).svg, /stroke="#c5d3e6" stroke-width="2.2"/);
  }
});

test("heatmap separates clustered counts, preserves ties and excludes misses", () => {
  const bins = [1, 2, 3, 98, 99, 99, 100].map((hits, i) => ({ segment: i + 1, multiplier: 1, hits }));
  bins.push({ segment: 0, multiplier: 1, hits: 800 });
  const board = heatmapBoard(bins);
  assert.equal(board.peak, 100);
  assert.equal(board.positions.size, 6);
  assert.equal(board.positions.get(1), 0);
  assert.equal(board.positions.get(100), 1);
  assert.ok(board.positions.get(2) > .1);
  assert.ok(board.positions.get(99) < .9);
  const colours = [...board.svg.matchAll(/data-bed="S(\d+)" fill="(#[0-9a-f]{6})"/g)];
  const fields = new Map(colours.map(([, field, colour]) => [Number(field), colour]));
  assert.equal(fields.get(5), fields.get(6));
  assert.equal(new Set(bins.slice(0, -1).map(bin => fields.get(bin.segment))).size, 6);
  assert.equal(heatmapBoard([bins[2]]).positions.get(3), 1);
  assert.equal(heatmapBoard([]).positions.size, 0);
  assert.equal(heatmapBoard(bins, true).positions.get(98), board.positions.get(98));
});

test("preferences keep only valid, recognized values", () => {
  assert.deepEqual(normalizeUiPreferences({ scale: "134", language: "de", theme: "3", dateFormat: "browser", extra: 1 }),
    { scale: 130, language: "de", theme: 3, dateFormat: "browser" });
  assert.deepEqual(normalizeUiPreferences({ scale: 500, theme: 5, language: "fr", dateFormat: "x" }), { scale: 180 });
  assert.deepEqual(normalizeUiPreferences({ scale: "", theme: null }), {});
  assert.deepEqual(normalizeUiPreferences("nonsense"), {});
});

test("saved preferences merge, persist and are served as JSON and as a page script", async t => {
  const data = await mkdtemp(join(tmpdir(), "dartscorator-preferences-"));
  const server = createApp(loadConfig({ DARTS_DATA_DIR: data })).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(data, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = body => fetch(`${base}/php/ui_preferences.php`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  assert.deepEqual(await (await fetch(`${base}/api/ui-preferences`)).json(), {});
  assert.equal((await post({ scale: 140 })).status, 200);
  assert.equal((await post({ language: "de", theme: 3 })).status, 200);
  assert.equal((await post({ language: "fr", unknown: true })).status, 400);
  assert.equal((await post({ heatmap })).status, 200);
  assert.equal((await post({ heatmap: { ...heatmap, wireWidth: -1 } })).status, 400);
  const saved = { scale: 140, language: "de", theme: 3, heatmap };
  assert.deepEqual(await (await fetch(`${base}/api/ui-preferences`)).json(), saved);
  assert.deepEqual(JSON.parse(await readFile(join(data, "ui_preferences.json"), "utf8")), saved);

  const script = await fetch(`${base}/php/ui_preferences.php?format=js`);
  assert.match(script.headers.get("content-type"), /javascript/);
  assert.equal(await script.text(), `window.DartScoratorServerPreferences = Object.freeze(${JSON.stringify(saved)});`);
  assert.equal((await fetch(`${base}/api/ui-preferences`, { method: "DELETE" })).status, 405);
});
