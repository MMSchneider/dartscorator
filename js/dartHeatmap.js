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

// Shared field counts and measured landing maps for scoring, practice, profiles and mail.
(function () {
  "use strict";
  const order = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  // Five colour stops from the least to the most frequently hit field.
  const gradients = {
    Classic: ["#3675de", "#12dfcf", "#ffed79", "#ff934e", "#ed0029"],
    Ocean: ["#34319a", "#345eff", "#169ff6", "#1de1da", "#bcffed"],
    Sunset: ["#6534a3", "#ba3c9b", "#f65165", "#ff963f", "#fff18a"],
    Forest: ["#124a57", "#117969", "#35b779", "#90d743", "#f9ee68"],
    Ember: ["#762143", "#ba2e3e", "#ff5b24", "#ffb12b", "#fff2bf"],
  };
  const defaults = { gradient: "Classic", custom: gradients.Classic, wireColor: "#c5d3e6", wireWidth: 2.2 };

  /** @typedef {{gradient: string, custom: string[], wireColor: string, wireWidth: number}} HeatmapStyle */

  /**
   * Whitelist every value before it enters the SVG or the server preference script.
   * @returns {HeatmapStyle | undefined} A fresh style, or undefined for invalid or missing preferences.
   */
  function normalizeHeatmapStyle(value) {
    const hex = color => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color);
    if (!value || typeof value.gradient !== "string" ||
        !(value.gradient === "Custom" || Object.prototype.hasOwnProperty.call(gradients, value.gradient)) ||
        !Array.isArray(value.custom) || value.custom.length !== 5 || !value.custom.every(hex) ||
        !hex(value.wireColor) || !Number.isFinite(value.wireWidth) || value.wireWidth < .5 || value.wireWidth > 4) return;
    return { gradient: value.gradient, custom: value.custom.slice(), wireColor: value.wireColor,
      wireWidth: Math.round(value.wireWidth * 10) / 10 };
  }

  /**
   * Blend relative frequency with the rank of each distinct count. This expands
   * crowded parts of the scale without making a large gap count as a single step.
   * Shared counts always match, and a board with only one level uses the peak.
   */
  function heatPositions(hits) {
    const levels = [...new Set(hits.values())].sort((a, b) => a - b);
    const peak = levels.at(-1);
    return new Map(levels.map((count, i) => [count, count === peak ? 1 :
      .45 * (count - levels[0]) / (peak - levels[0]) + .55 * i / (levels.length - 1)]));
  }

  /** Interpolate the legend's RGB stops at a normalized position from zero to one. */
  function hitColour(palette, fraction) {
    if (fraction >= 1) return palette[4];
    const position = fraction * 4;
    const i = Math.floor(position);
    return "#" + [1, 3, 5].map(offset => {
      const a = parseInt(palette[i].slice(offset, offset + 2), 16);
      const b = parseInt(palette[i + 1].slice(offset, offset + 2), 16);
      return Math.round(a + (b - a) * (position - i)).toString(16).padStart(2, "0");
    }).join("");
  }
  const t = text => window.DartScoratorLanguage?.text(text) ?? text;

  /** Group throws for a live card or freeze counts for a result. The next set can start before this dialog closes. */
  function counts(player, game, type, index) {
    const bins = new Map();
    let darts = player.playerStats?.dartLog || [];
    if (game.gameType === "connect4" && (type === "leg" || type === "draw")) {
      // Draws replay the same leg number. The current matrix owns only its latest darts.
      darts = darts.slice(darts.length - game.connect.darts[index]);
    }
    for (const [, set, leg, , segment, multiplier, x, y] of darts) {
      if (type !== "game" && set !== game.currentSet) continue;
      if (type !== "game" && type !== "set" && leg !== game.currentLeg) continue;
      const key = segment * 4 + multiplier;
      if (!bins.has(key)) bins.set(key, { segment, multiplier, hits: 0 });
      const bin = bins.get(key);
      bin.hits++;
      if (x != null && y != null) (bin.points ||= []).push([x, y]);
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

  /** Smooth millimetre positions on a 3 mm grid with a 7 mm Gaussian.
   * Group cells by colour so dense histories require at most 32 SVG paths. */
  function density(points, palette) {
    const cells = new Map();
    for (const [x, y] of points) {
      const col = Math.round(x / 3), row = Math.round(-y / 3);
      for (let i = col - 7; i <= col + 7; i++) {
        for (let j = row - 7; j <= row + 7; j++) {
          const key = (i + 128) * 256 + j + 128;
          const weight = Math.exp(-((3*i-x)**2 + (3*j+y)**2) / 98);
          cells.set(key, (cells.get(key) || 0) + weight);
        }
      }
    }
    const peak = Math.max(...cells.values());
    const paths = Array(33).fill("");
    for (const [key, count] of cells) {
      const level = Math.round(32 * Math.sqrt(count / peak));
      if (level < 3) continue;
      const x = 3 * ((key >> 8) - 128), y = 3 * ((key & 255) - 128);
      paths[level] += "M" + (x-1.5) + " " + (y-1.5) + "h3v3h-3Z";
    }
    return paths.map((path, i) => path ? '<path fill="' + hitColour(palette, i/32) +
      '" opacity="' + Math.min(.9, i/17) + '" d="' + path + '"/>' : "").join("");
  }

  /**
   * Build the browser or standalone mail board from numeric hit counts.
   * @param {Array} bins Scoring segments, multipliers and hit counts.
   * @param {boolean} standalone Embed the mail renderer's font and dimensions.
   * @param {HeatmapStyle} [appearance] Shared gradient and wire settings.
   * @param {string} [view] Segment counts, density, points or both measured layers.
   */
  function heatmapBoard(bins, standalone = false, appearance = undefined, view = "Combined") {
    const style = normalizeHeatmapStyle(appearance) || defaults;
    const palette = gradients[style.gradient] || style.custom;
    const { hits, total, misses } = readBins(bins);
    const points = (Array.isArray(bins) ? bins : []).flatMap(bin => Array.isArray(bin?.points) ? bin.points : [])
      .filter(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.hypot(...p) <= 340);
    const mode = points.length ? view : "Segments";
    const extent = mode === "Segments" ? 207 : points.reduce((r, [x, y]) =>
      Math.max(r, Math.ceil(Math.max(Math.abs(x), Math.abs(y))) + 5), 207);
    const peak = Math.max(0, ...hits.values());
    const positions = heatPositions(hits);
    const top = [...hits.keys()].filter(k => hits.get(k) === peak);
    /** Colours are relative to the most frequently hit bed on this board. */
    const fill = (key, base) => {
      const count = hits.get(key);
      const color = mode === "Segments" && count ? hitColour(palette, positions.get(count)) : base;
      return `data-bed="${key}" fill="${color}" stroke="${style.wireColor}" stroke-width="${style.wireWidth}"`;
    };
    // The mail renderer has no page stylesheet. Draw at twice the displayed width.
    const size = standalone ? 'width="496" height="496" font-family="DejaVu Sans"' : "";
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="${-extent} ${-extent} ${2*extent} ${2*extent}" role="img"><circle r="204" fill="#0c121c" stroke="#39485e" stroke-width="2"/>`;
    order.forEach((n, i) => {
      const angle = i * 18;
      const [x, y] = point(187, angle);
      svg += `<text x="${x}" y="${y}" dy=".35em" text-anchor="middle" fill="#f3f6fb" font-size="21" font-weight="650">${n}</text>`;
      for (const [bed, inner, outer] of [["S", 15.9, 99], ["T", 99, 107], ["S", 107, 162], ["D", 162, 170]]) {
        const base = bed === "S" ? (i % 2 ? "#485468" : "#1d293a") : (i % 2 ? "#21544e" : "#643648");
        svg += `<path d="${wedge(angle, inner, outer)}" ${fill(bed + n, base)}/>`;
      }
    });
    svg += `<circle r="15.9" ${fill("S25", "#21544e")}/><circle r="6.35" ${fill("D25", "#643648")}/>`;
    if (mode !== "Segments") {
      svg += '<g pointer-events="none">';
      if (mode !== "Scatter") svg += '<g shape-rendering="crispEdges">' + density(points, palette) + '</g>';
      if (mode !== "Precision") {
        svg += '<g fill="white" stroke="#08111d" stroke-width="1.2">';
        for (const [x, y] of points) svg += '<circle cx="' + x + '" cy="' + (-y) + '" r="2.7"/>';
        svg += '</g>';
      }
      svg += '</g>';
    }
    return { svg: svg + "</svg>", hits, total, misses, peak, top, palette, positions, mode, measured: points.length };
  }

  /** Live cards reserve a blank board before the first dart. */
  function draw(host, bins, showEmpty = false, appearance = window.DartScoratorServerPreferences?.heatmap) {
    const { svg, hits, total, misses, peak, top, palette, positions, mode, measured } = heatmapBoard(bins, false, appearance, host.dataset?.view);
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
    if (measured) {
      const select = document.createElement("select");
      select.className = "dh-view";
      select.setAttribute("aria-label", t("Heatmap view"));
      for (const name of ["Segments", "Precision", "Scatter", "Combined"]) select.add(new Option(t(name), name));
      select.value = mode;
      select.onchange = () => {
        host.dataset.view = select.value;
        draw(host, bins, showEmpty, appearance);
        host.querySelector(".dh-view").focus();
      };
      host.querySelector(".dh-info").prepend(select);
      host.querySelector("span").textContent += " · " + measured + " " + t("measured");
    }
    if (mode === "Segments" && positions.size > 1) {
      scale.textContent = String(positions.keys().next().value);
      const strip = document.createElement("i");
      strip.style.background = "linear-gradient(90deg," + palette.join(",") + ")";
      // Mark actual levels on the adaptive legend, keeping the endpoints legible.
      for (const fraction of positions.values()) {
        const tick = document.createElement("b");
        tick.style.left = (100 * fraction) + "%";
        strip.append(tick);
      }
      scale.append(strip, String(peak));
    }
    /** Show an exact count on touch or hover, including zero and both single beds. */
    const inspect = event => {
      const key = event.target.dataset.bed;
      detail.textContent = key ? key + " × " + (hits.get(key) || 0) : summary;
      board.querySelectorAll("[data-bed]").forEach(el => el.classList.toggle("dh-focus", !!key && el.dataset.bed === key));
    };
    board.onpointerover = board.onclick = board.onpointerleave = inspect;
    if (measured && !host.closest(".pc-heat")) {
      // Transform through the SVG viewport so letterboxing and touch coordinates agree.
      const full = board.getAttribute("viewBox");
      const zoom = document.createElement("button");
      zoom.type = "button";
      zoom.className = "dh-view";
      zoom.textContent = t("Zoom in");
      const toggleZoom = (x, y) => {
        const reset = board.getAttribute("viewBox") !== full;
        board.setAttribute("viewBox", reset ? full : [x-60,y-60,120,120].join(" "));
        zoom.textContent = t(reset ? "Zoom in" : "Reset zoom");
      };
      zoom.onclick = () => toggleZoom(0,0);
      board.onclick = event => {
        inspect(event);
        const point = board.createSVGPoint();
        point.x = event.clientX;
        point.y = event.clientY;
        const {x,y} = point.matrixTransform(board.getScreenCTM().inverse());
        toggleZoom(x,y);
      };
      host.querySelector(".dh-view").after(zoom);
    }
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
  if (typeof module !== "undefined" && module.exports) module.exports = { heatmapBoard, fieldChart, normalizeHeatmapStyle };
  else window.DartHeatmap = { counts, draw, result, fieldChart, gradients, defaults, normalizeHeatmapStyle };
})();
