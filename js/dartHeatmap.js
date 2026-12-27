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

// Shared segment-frequency board for scoring cards, results, profiles and email reports.
(function () {
  "use strict";
  const order = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const palette = ["#3695bc", "#36c9bf", "#ffda69", "#ff964c", "#ff5147"];
  const t = text => window.DartScoratorLanguage?.text(text) ?? text;

  /** Group throws for a live card or freeze counts for a result. The next set can start before this dialog closes. */
  function counts(player, game, type, index) {
    const bins = new Map();
    let darts = player.playerStats?.dartLog || [];
    if (game.gameType === "connect4" && (type === "leg" || type === "draw")) {
      // Draws replay the same leg number. The current matrix owns only its latest darts.
      darts = darts.slice(darts.length - game.connect.darts[index]);
    }
    for (const [, set, leg, , segment, multiplier] of darts) {
      if (type !== "game" && set !== game.currentSet) continue;
      if (type !== "game" && type !== "set" && leg !== game.currentLeg) continue;
      const key = segment * 4 + multiplier;
      if (!bins.has(key)) bins.set(key, { segment, multiplier, hits: 0 });
      bins.get(key).hits++;
    }
    return [...bins.values()];
  }

  /** Convert clockwise angles from the 20 at twelve o'clock to centred SVG coordinates. */
  function point(radius, degrees) {
    const radians = degrees * Math.PI / 180;
    return [radius * Math.sin(radians), -radius * Math.cos(radians)].map(n => n.toFixed(2));
  }

  /** One scoring bed between two circular wires. Singles share a count across both beds. */
  function wedge(angle, inner, outer) {
    return 'M' + point(inner, angle - 9) + 'L' + point(outer, angle - 9) +
      'A' + outer + ' ' + outer + ' 0 0 1 ' + point(outer, angle + 9) +
      'L' + point(inner, angle + 9) + 'A' + inner + ' ' + inner + ' 0 0 0 ' + point(inner, angle - 9) + 'Z';
  }

  /** Validate counts once for both the dartboard and field chart. */
  function readBins(bins) {
    const hits = new Map();
    for (const bin of Array.isArray(bins) ? bins : []) {
      if (!bin) continue;
      const { segment: n, multiplier: m, hits: count } = bin;
      if (![n, m, count].every(Number.isSafeInteger) || count < 1 || n < 0 || (n > 20 && n !== 25) ||
          m < 1 || m > (n === 0 ? 1 : n === 25 ? 2 : 3)) continue;
      hits.set(n === 0 ? "M" : ["", "S", "D", "T"][m] + n, count);
    }
    const total = [...hits.values()].reduce((a, b) => a + b, 0);
    const misses = hits.get("M") || 0;
    hits.delete("M");
    return { hits, total, misses };
  }

  /** Group X01 throws by field. A triple is one hit, and a miss never fills a bar. */
  function fieldChart(bins, mostHits = false) {
    const { hits, misses, total } = readBins(bins);
    const rows = [...Array.from({ length: 20 }, (_, i) => 20 - i), 25].map(n => {
      const counts = ["S", "D", "T"].map(prefix => hits.get(prefix + n) || 0);
      return { field: n === 25 ? "Bull" : String(n), counts, sum: counts.reduce((a, b) => a + b, 0) };
    });
    if (mostHits) rows.sort((a, b) => b.sum - a.sum);
    const max = Math.max(1, ...rows.map(row => row.sum));
    const colors = ["#62b6ff", "#50dfba", "#ffba65"];
    const width = 480;
    const height = 28 * (rows.length + 1);
    // Keep exact counts legible even when a small segment is too narrow to see.
    const digits = Math.max(4, String(max).length);
    const column = Math.min(77, digits * 10 + 9);
    const track = width - 4 * column - 56;
    const right = i => width - 6 - (3 - i) * column;
    const size = Math.min(16, (column - 6) / digits / .65);
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * 2}" height="${height * 2}" viewBox="0 0 ${width} ${height}" font-family="DejaVu Sans, sans-serif" font-size="${size}" fill="#f2f6fc" text-anchor="end">
      <rect width="100%" height="100%" fill="#111c2c"/>
      <text x="6" y="20" text-anchor="start" fill="#abbdd1">#</text>`;
    ["S", "D", "T", "Σ"].forEach((label, i) => {
      svg += `<text x="${right(i)}" y="20" font-weight="bold" fill="${colors[i] || "#f2f6fc"}">${label}</text>`;
    });
    rows.forEach(({ field, counts, sum }, index) => {
      const y = (index + 1) * 28;
      if (index % 2 === 0) svg += `<rect y="${y}" width="100%" height="28" fill="#18273a"/>`;
      svg += `<text x="6" y="${y + 20}" text-anchor="start">${field}</text>
        <rect x="46" y="${y + 8}" width="${track}" height="12" fill="#28394d"/>`;
      let x = 46;
      counts.forEach((value, i) => {
        const length = track * value / max;
        if (value) svg += `<rect x="${x}" y="${y + 8}" width="${length}" height="12" fill="${colors[i]}"/>`;
        x += length;
        svg += `<text x="${right(i)}" y="${y + 20}" fill="${value ? colors[i] : "#8396ab"}">${field === "Bull" && i === 2 ? "–" : value}</text>`;
      });
      svg += `<text x="${right(3)}" y="${y + 20}" font-weight="bold">${sum}</text>`;
    });
    return { svg: svg + "</svg>", rows, misses, total };
  }

  /** Build a standalone board from validated numeric bins for both the browser and PNG mail renderer. */
  function heatmapBoard(bins, standalone = false) {
    const { hits, total, misses } = readBins(bins);
    const peak = Math.max(0, ...hits.values());
    const top = [...hits.keys()].filter(k => hits.get(k) === peak);
    /** Colours are relative to the most frequently hit bed on this board. */
    const fill = (key, base) => {
      const count = hits.get(key);
      const color = count ? palette[peak === 1 ? palette.length - 1 : Math.round((count - 1) / (peak - 1) * (palette.length - 1))] : base;
      return `data-bed="${key}" fill="${color}"`;
    };
    // The mail renderer has no page stylesheet. Draw at twice the displayed width.
    const size = standalone ? 'width="496" height="496" font-family="DejaVu Sans"' : "";
    const wires = standalone ? '<style>[data-bed]{stroke:#8290a4;stroke-width:.8}</style>' : "";
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="-207 -207 414 414" role="img">${wires}<circle r="204" fill="#0c121c" stroke="#39485e" stroke-width="2"/>`;
    order.forEach((n, i) => {
      const angle = i * 18;
      const [x, y] = point(187, angle);
      svg += `<text x="${x}" y="${y}" dy=".35em" text-anchor="middle" fill="#f3f6fb" font-size="21" font-weight="650">${n}</text>`;
      for (const [bed, inner, outer] of [["S", 16, 97], ["T", 97, 107], ["S", 107, 160], ["D", 160, 170]]) {
        const base = bed === "S" ? (i % 2 ? "#485468" : "#1d293a") : (i % 2 ? "#21544e" : "#643648");
        svg += `<path d="${wedge(angle, inner, outer)}" ${fill(bed + n, base)}/>`;
      }
    });
    svg += `<circle r="16" ${fill("S25", "#21544e")}/><circle r="7" ${fill("D25", "#643648")}/></svg>`;
    return { svg, hits, total, misses, peak, top };
  }

  /** Live cards reserve a blank board before the first dart. */
  function draw(host, bins, showEmpty = false) {
    const { svg, hits, total, misses, peak, top } = heatmapBoard(bins);
    if (!total && !showEmpty) {
      host.textContent = t("No recorded darts");
      return;
    }
    host.innerHTML = svg + '<div class="dh-info"><strong></strong><span></span><div class="dh-scale"></div></div>';
    const board = host.querySelector("svg");
    board.setAttribute("aria-label", t("Throw heatmap") + " · " + [...hits].map(([key, n]) => key + " × " + n).join(", "));
    const detail = host.querySelector("strong");
    const summary = top.length ? top.slice(0, 3).join(" / ") + (top.length > 3 ? " …" : "") + " × " + peak : t(total ? "No board hits" : "No recorded darts");
    detail.textContent = summary;
    host.querySelector("span").textContent = total + " " + t("darts") + " · " + t("Misses") + " " + misses;
    const scale = host.querySelector(".dh-scale");
    if (peak > 1) {
      scale.textContent = "1";
      const strip = document.createElement("i");
      strip.style.background = "linear-gradient(90deg," + palette.join(",") + ")";
      scale.append(strip, String(peak));
    }
    /** Show an exact count on touch or hover, including zero and both single beds. */
    const inspect = event => {
      const key = event.target.dataset.bed;
      detail.textContent = key ? key + " × " + (hits.get(key) || 0) : summary;
      board.querySelectorAll("[data-bed]").forEach(el => el.classList.toggle("dh-focus", !!key && el.dataset.bed === key));
    };
    board.onpointerover = board.onclick = board.onpointerleave = inspect;
  }

  /** Default to the winner and let the viewer inspect every player without changing scoring state. */
  function result(host, rows) {
    const select = document.createElement("select");
    select.setAttribute("aria-label", t("Throw heatmap"));
    rows.forEach((row, i) => select.add(new Option(row.name, String(i))));
    select.selectedIndex = Math.max(0, rows.findIndex(row => row.winner));
    const board = document.createElement("div");
    board.className = "dart-heatmap";
    host.replaceChildren(select, board);
    select.onchange = () => draw(board, rows[select.selectedIndex].heatmap);
    select.onchange();
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { heatmapBoard, fieldChart };
  else window.DartHeatmap = { counts, draw, result, fieldChart };
})();
