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

// Plain-language wording for the Vision workspace: dart field names, which engine
// (OpenCV or AI) produced a result, and offsets described in words. Users never
// see raw board coordinates. The functions are pure so Node can test them.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.VisionText = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MULTIPLIER = { S: "Single", D: "Double", T: "Triple" };

  /**
   * Turn a scoring code such as "T20" into words ("Triple 20").
   * @param {string} code Score code from the Vision service: S/D/T plus sector, "Bull", "Outer Bull" or "Miss".
   * @returns {string} Readable name; unknown codes are returned unchanged.
   */
  function hitName(code) {
    const text = String(code ?? "");
    if (text === "Bull") return "Bullseye";
    if (text === "Outer Bull") return "Outer bull";
    const match = /^([SDT])(\d{1,2})$/.exec(text);
    return match ? `${MULTIPLIER[match[1]]} ${match[2]}` : text;
  }

  const DIRECTIONS = ["above", "to the upper right", "to the right", "to the lower right",
    "below", "to the lower left", "to the left", "to the upper left"];

  /**
   * Describe how far and in which direction a camera's reading is from the true hit.
   * Board axes follow the service: x grows to the right, y grows downward, sector 20 is up.
   * @param {number} dx Horizontal offset in millimetres.
   * @param {number} dy Vertical offset in millimetres.
   * @returns {string} For example "about 7 mm to the upper left", or "right on target" below 1.5 mm.
   */
  function offsetWords(dx, dy) {
    const distance = Math.hypot(dx, dy);
    if (!Number.isFinite(distance) || distance < 1.5) return "right on target";
    const clockwise = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    return `about ${Math.round(distance)} mm ${DIRECTIONS[Math.round(clockwise / 45) % 8]}`;
  }

  const ENGINES = {
    opencv: { label: "OpenCV", detail: "Classic image processing compares the empty board with the new photo." },
    ai: { label: "AI model", detail: "A trained neural network located the dart tip." },
    hybrid: { label: "OpenCV + AI", detail: "OpenCV and the AI model found the same tip." },
    manual: { label: "By hand", detail: "You placed this yourself." },
  };

  /**
   * Describe which engine found a camera's dart tip and whether the other engine agreed.
   * @param {object} result One entry of an event's camera_results.
   * @returns {{kind: string, label: string, note: string}} kind is opencv, ai or hybrid.
   */
  function throwEngine(result) {
    const kind = ENGINES[result?.method] ? result.method : "opencv";
    let note = ENGINES[kind].detail;
    if (kind === "opencv") {
      if (result?.ai_missed) note = "OpenCV found the dart. The AI model found nothing.";
      else if (result?.ai_disagreement) note = "OpenCV found the dart. The AI model pointed elsewhere, so check by eye.";
      else if (result?.ai_tip) note = "OpenCV found the dart and the AI model agreed. The AI only compared; it did not change the score.";
    }
    return { kind, label: ENGINES[kind].label, note };
  }

  /**
   * Explain how much to trust a combined result in a few words.
   * @param {string} confidence "confirmed", "uncertain" or "disputed".
   * @param {boolean} nearWire True when the hit is within the wire tolerance.
   * @returns {{tone: string, text: string}} tone is ok, warn or bad for styling.
   */
  function trustWords(confidence, nearWire) {
    if (nearWire) return { tone: "warn", text: "Very close to a wire. Check by eye." };
    if (confidence === "confirmed") return { tone: "ok", text: "Cameras agree" };
    if (confidence === "disputed") return { tone: "bad", text: "Cameras disagree. Check by eye." };
    return { tone: "warn", text: "Only one camera is sure" };
  }

  /**
   * Describe which parts of the board a set of reviewed throws still leaves uncovered.
   * @param {{x: number, y: number}[]} throws True hit positions in millimetres.
   * @returns {string[]} Sides that have no reviewed throw, such as "left" or "bottom".
   */
  function missingCoverage(throws) {
    const sides = { top: (t) => t.y < -40, bottom: (t) => t.y > 40, left: (t) => t.x < -40, right: (t) => t.x > 40 };
    return Object.entries(sides).filter(([, inside]) => !throws.some(inside)).map(([name]) => name);
  }

  return { hitName, offsetWords, throwEngine, trustWords, missingCoverage, ENGINES };
});
