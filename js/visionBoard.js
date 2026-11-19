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
    return (x, y) => {
      x /= boardRadius;
      y /= boardRadius;
      const w = g * x + h * y + 1;
      return [(a * x + b * y + c) / w, (d * x + e * y + f) / w];
    };
  }

  const path = (points) => points.map(([x, y], index) => String(index ? "L" : "M") + x + " " + y).join(" ");
  const sequence = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  function draw(geo, project, activeCode, fill = false, wires = true) {
    const radii = [geo.inner_bull_radius_mm, geo.outer_bull_radius_mm, geo.triple_inner_radius_mm,
      geo.triple_outer_radius_mm, geo.double_inner_radius_mm, geo.double_outer_radius_mm];
    const interval = geo.sector_angle_degrees;
    const circle = (r) => path(sequence(120, (i) => project(...polar(r, i * 3)))) + "Z";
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
    const spokes = geo.sector_order.map((_, i) => {
      const angle = (i - .5) * interval;
      return '<path class="vision-wire" d="' + path([project(...polar(radii[1], angle)), project(...polar(radii[5], angle))]) + '"/>';
    }).join("");
    return regions + bulls + rings + spokes;
  }

  return { clamp, escape, polar, transform, draw };
})();

