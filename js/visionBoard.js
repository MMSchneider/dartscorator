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

  function transform(points, source, boardRadius) {
    // Fit board -> normalized image. Normalize the millimeter input for the least-squares solve.
    const rows = [];
    source.forEach(([x, y], i) => {
      x /= boardRadius;
      y /= boardRadius;
      const [u, v] = points[i];
      rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    });
    const matrix = Array.from({ length: 8 }, (_, i) =>
      Array.from({ length: 9 }, (_, j) => rows.reduce((sum, row) => sum + row[i] * row[j], 0)));
    for (let i = 0; i < 8; i++) {
      let pivot = i;
      for (let row = i + 1; row < 8; row++) {
        if (Math.abs(matrix[row][i]) > Math.abs(matrix[pivot][i])) pivot = row;
      }
      [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
      const divisor = matrix[i][i];
      if (Math.abs(divisor) < 1e-10) throw new Error("Spread at least four landmarks across the board.");
      matrix[i] = matrix[i].map((value) => value / divisor);
      for (let row = 0; row < 8; row++) {
        if (row === i) continue;
        const scale = matrix[row][i];
        matrix[row] = matrix[row].map((value, j) => value - scale * matrix[i][j]);
      }
    }
    const [a, b, c, d, e, f, g, h] = matrix.map((row) => row[8]);
    const project = (x, y) => {
      x /= boardRadius;
      y /= boardRadius;
      const w = g * x + h * y + 1;
      return [(a * x + b * y + c) / w, (d * x + e * y + f) / w];
    };
    project.toBoard = (u, v) => {
      const ax = a - u * g, ay = b - u * h;
      const bx = d - v * g, by = e - v * h;
      const determinant = ax * by - ay * bx;
      if (Math.abs(determinant) < 1e-10) throw new Error("Check the board outline before placing a reference field.");
      return [
        boardRadius * ((u - c) * by - ay * (v - f)) / determinant,
        boardRadius * (ax * (v - f) - (u - c) * bx) / determinant
      ];
    };
    return project;
  }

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

  function orientLandmarks(geo, project, clicked, source, sector) {
    const [x, y] = project.toBoard(...clicked);
    const radius = Math.hypot(x, y);
    if (!(radius > geo.outer_bull_radius_mm && radius < geo.double_outer_radius_mm)) {
      throw new Error("Click inside the numbered scoring field, between the bull and the outer double wire.");
    }
    const angle = Math.atan2(x, -y) * 180 / Math.PI;
    const clickedIndex = Math.round(angle / geo.sector_angle_degrees);
    const steps = (clickedIndex - geo.sector_order.indexOf(sector)) % geo.sector_order.length;
    if (!steps) return null;
    const delta = steps * geo.sector_angle_degrees * Math.PI / 180;
    const cos = Math.cos(delta), sin = Math.sin(delta);
    return source.map(([x, y]) => project(cos * x - sin * y, sin * x + cos * y).map(clamp));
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

  return { clamp, escape, polar, transform, draw, alignmentIssuePaths, drawAlignmentIssues, orientLandmarks,
    drawReferenceField, referenceFieldPath };
})();

