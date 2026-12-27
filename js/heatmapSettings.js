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

// Edit the shared heatmap style against sample throws, committing only on explicit save.
(() => {
  "use strict";
  const { gradients, defaults, draw, normalizeHeatmapStyle } = window.DartHeatmap;
  const get = name => document.getElementById("hm-" + name);
  const t = source => window.DartScoratorLanguage?.text(source) ?? source;
  const sample = [[20,3,13],[20,1,7],[20,2,2],[5,1,3],[1,1,5],[19,3,10],[19,1,4],
    [16,2,8],[18,1,1],[10,2,6],[3,1,2],[25,1,9],[25,2,12],[0,1,2]]
    .map(([segment, multiplier, hits]) => ({ segment, multiplier, hits }));
  let saved = normalizeHeatmapStyle(window.DartScoratorServerPreferences?.heatmap) || defaults;
  let draft;
  const presets = [...Object.keys(gradients), "Custom"].map(name => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.gradient = name;
    button.textContent = t(name);
    button.append(document.createElement("i"));
    button.onclick = () => {
      draft.gradient = name;
      preview();
    };
    get("presets").append(button);
    return button;
  });
  const stops = defaults.custom.map((_, index) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "color";
    label.append(input, (index * 25) + "%");
    get("stops").append(label);
    input.oninput = () => {
      draft.custom[index] = input.value;
      preview();
    };
    return input;
  });

  /** Refresh sample board and preset swatches without replacing the active colour input. */
  function preview() {
    for (const button of presets) {
      const name = button.dataset.gradient;
      button.setAttribute("aria-pressed", String(name === draft.gradient));
      button.lastElementChild.style.background = "linear-gradient(90deg," + (gradients[name] || draft.custom).join(",") + ")";
    }
    get("stops").hidden = draft.gradient !== "Custom";
    get("size").value = draft.wireWidth.toFixed(1);
    draw(get("board"), sample, false, draft);
    get("save").disabled = JSON.stringify(draft) === JSON.stringify(saved);
    get("status").textContent = get("save").disabled ? "" : t("Unsaved changes");
  }

  /** Copy saved or factory values so editing custom stops cannot change the reset target. */
  function edit(style) {
    draft = normalizeHeatmapStyle(style);
    get("wire").value = draft.wireColor;
    get("width").value = draft.wireWidth;
    stops.forEach((input, i) => { input.value = draft.custom[i]; });
    preview();
  }

  get("width").oninput = event => { draft.wireWidth = event.target.valueAsNumber; preview(); };
  get("wire").oninput = event => { draft.wireColor = event.target.value; preview(); };
  get("reset").onclick = () => edit(defaults);
  get("form").onsubmit = async event => {
    event.preventDefault();
    const form = get("form");
    form.inert = true;
    try {
      const response = await fetch("./api/ui-preferences", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ heatmap: draft }),
      });
      const confirmed = response.ok && normalizeHeatmapStyle((await response.json()).heatmap);
      if (!confirmed) throw new Error();
      saved = confirmed;
      edit(saved);
      get("status").textContent = t("Saved. Reload open boards to apply the changes.");
    } catch {
      get("status").textContent = t("Could not save the heatmap. Please try again.");
    } finally {
      form.inert = false;
    }
  };
  window.addEventListener("dartscorator-backup-restored", async () => {
    try {
      const response = await fetch("./api/ui-preferences", { cache: "no-store" });
      if (!response.ok) throw new Error();
      saved = normalizeHeatmapStyle((await response.json()).heatmap) || defaults;
      edit(saved);
    } catch {
      get("status").textContent = t("Reload this page to see the restored settings.");
    }
  });
  edit(saved);
  // A direct #heatmap link can land beyond the visible part of the phone tab strip.
  const tab = document.getElementById("tab-heatmap");
  if (tab.classList.contains("active")) tab.scrollIntoView({ block: "nearest", inline: "center" });
})();
