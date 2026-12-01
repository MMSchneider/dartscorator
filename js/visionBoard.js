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

// Drawing and coordinate helpers shared by calibration and the Live Hit Map.
window.VisionBoard = (() => {
  "use strict";
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  const polar = (radius, degrees) => {
    const angle = degrees * Math.PI / 180;
    return [radius * Math.sin(angle), -radius * Math.cos(angle)];
  };

  const path = (points) => points.map(([x, y], index) => String(index ? "L" : "M") + x + " " + y).join(" ");
  const sequence = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const ringPath = (radius, project) => path(sequence(120, (i) => project(...polar(radius, i * 3)))) + "Z";
  const dividerPath = (geo, project, index) => {
    const angle = (index - .5) * geo.sector_angle_degrees;
    return path([project(...polar(geo.outer_bull_radius_mm, angle)), project(...polar(geo.double_outer_radius_mm, angle))]);
  };

  function alignmentIssuePaths(geo, project, check) {
    if (Number.isFinite(check.radius_mm)) return [ringPath(check.radius_mm, project)];
    if (check.unit === "mm") return geo.sector_order.map((_, index) => dividerPath(geo, project, index));
    return [];
  }

  function drawAlignmentIssues(geo, project, checks) {
    return checks.flatMap((check) => alignmentIssuePaths(geo, project, check))
      .map((outline) => '<path class="vision-wire vision-wire-issue" d="' + outline + '"/>').join("");
  }

  function referenceFieldPath(geo, project, sector) {
    const index = geo.sector_order.indexOf(sector);
    const arc = (radius) => sequence(9, (i) => project(...polar(radius, (index - .5 + i / 8) * geo.sector_angle_degrees)));
    const outline = arc(geo.double_outer_radius_mm).concat(arc(geo.outer_bull_radius_mm).reverse());
    return path(outline) + "Z";
  }

  function drawReferenceField(geo, project, sector) {
    return '<path class="vision-reference-field" d="' + referenceFieldPath(geo, project, sector) + '"/>';
  }

  function draw(geo, project, activeCode, fill = false, wires = true) {
    const radii = [geo.inner_bull_radius_mm, geo.outer_bull_radius_mm, geo.triple_inner_radius_mm,
      geo.triple_outer_radius_mm, geo.double_inner_radius_mm, geo.double_outer_radius_mm];
    const interval = geo.sector_angle_degrees;
    const circle = (r) => ringPath(r, project);
    const regions = geo.sector_order.map((sector, i) => {
      const start = (i - .5) * interval;
      return [[radii[1], radii[2], "S"], [radii[2], radii[3], "T"], [radii[3], radii[4], "S"],
        [radii[4], radii[5], "D"]].map(([inner, outer, prefix], band) => {
        const code = prefix + sector;
        if (!fill && code !== activeCode) return "";
        const arc = (r) => sequence(9, (j) => project(...polar(r, start + j * interval / 8)));
        const scoreColor = band % 2 ? (i % 2 ? "green" : "red") : (i % 2 ? "light" : "dark");
        return '<path class="vision-region ' + scoreColor + (code === activeCode ? " selected" : "") +
          '" d="' + path(arc(outer).concat(arc(inner).reverse())) + 'Z"/>';
      }).join("");
    }).join("");
    const bulls = [["Bull", radii[0], "red"], ["Outer Bull", radii[1], "green"]].reverse().map(([code, r, color]) => {
      if (!fill && code !== activeCode) return "";
      return '<path class="vision-region ' + color + (code === activeCode ? " selected" : "") +
        '" fill-rule="evenodd" d="' + circle(r) + (code === "Outer Bull" ? circle(radii[0]) : "") + '"/>';
    }).join("");
    if (!wires) return regions + bulls;
    const rings = radii.map((r) => '<path class="vision-wire" d="' + circle(r) + '"/>').join("");
    const spokes = geo.sector_order.map((_, i) => '<path class="vision-wire" d="' + dividerPath(geo, project, i) + '"/>').join("");
    return regions + bulls + rings + spokes;
  }

  return { clamp, escape, polar, draw, alignmentIssuePaths, drawAlignmentIssues,
    drawReferenceField, referenceFieldPath };
})();

