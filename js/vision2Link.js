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

/** Bind the Vision 2 link and embedded Vision 3 workspace to the shared camera switch. */
for (const version of [2, 3]) {
  const name = "Vision " + version;
  const key = "vision" + version;
  const box = document.getElementById("v" + version + "-enabled");
  const status = document.getElementById("v" + version + "-power-status");
  const panel = document.getElementById(key + "-panel");
  const link = document.getElementById(key + "-link");
  const mode = window.DartScoratorVisionMode;
  if (!box || !status || !panel || !mode) continue;
  let busy = false;

  if (link) link.href = key + "/?back=" + encodeURIComponent(location.origin + location.pathname);

  /** Show the state of this service: null = the service does not answer (not installed or not running). */
  function show(state) {
    const on = state[key];
    box.disabled = on === null;
    box.checked = on === true;
    panel.hidden = on !== true;
    if (panel.hidden) panel.querySelectorAll("iframe").forEach(frame => frame.remove());
    status.textContent = on === null ? name + " is not running on this installation."
      : on ? (link ? name + " is on. Open its page to choose the camera." : "Vision 3 is on. Start with Local learning below.")
      : name + " is off.";
  }

  box.addEventListener("change", async () => {
    const wanted = box.checked;
    busy = true;
    box.disabled = true;
    status.textContent = wanted ? "Starting " + name + "…" : "Stopping " + name + "…";
    try {
      show(await mode.set(key, wanted));
    } catch (error) {
      show(mode.current());
      status.textContent = error.message;
    } finally {
      busy = false;
      box.disabled = mode.current()[key] === null;
    }
  });

  window.addEventListener("dartscorator-vision-mode", (event) => { if (!busy) show(event.detail); });
  mode.refresh().then(show);
}

/** Keep each worker view alive across tab changes so camera edits and test rounds survive. */
function setupVision3Tabs(workspace) {
  if (!workspace) return;
  const tabs = [...workspace.querySelectorAll('[role="tab"]')];
  let selected = tabs[0];

  /** Load only the visible view. The worker serves the same documents for standalone users. */
  function showView() {
    const view = document.getElementById(selected.getAttribute("aria-controls"));
    if (!view.getClientRects().length) return;
    if (!view.dataset.src) {
      view.dispatchEvent(new Event("v3-show"));
      return;
    }
    if (view.querySelector("iframe")) return;
    const frame = document.createElement("iframe");
    frame.title = selected.textContent;
    frame.src = view.dataset.src;
    frame.addEventListener("load", () => {
      const body = frame.contentDocument?.body;
      if (!body) return;
      body.classList.add("in-settings");
      // Follow changes in preview aspect ratio, expandable settings and training history.
      const observer = new ResizeObserver(([entry]) => {
        if (entry.contentRect.height) frame.height = String(Math.ceil(entry.contentRect.height));
      });
      observer.observe(body);
      frame.contentWindow.addEventListener("pagehide", () => observer.disconnect(), {once: true});
    });
    view.append(frame);
  }

  /** Select one tab and keep only that control in the keyboard tab order. */
  function select(tab) {
    selected = tab;
    for (const item of tabs) {
      item.tabIndex = item === tab ? 0 : -1;
      item.setAttribute("aria-selected", String(item === tab));
      document.getElementById(item.getAttribute("aria-controls")).hidden = item !== tab;
    }
    showView();
    workspace.dispatchEvent(new CustomEvent("v3-tab-change", {detail: tab.id}));
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", event => {
      const next = {ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
        Home: 0, End: tabs.length - 1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      tabs[next].focus();
      select(tabs[next]);
    });
  });
  // Entering Settings → Vision and enabling Vision 3 can happen in either order.
  let visible = false;
  new ResizeObserver(() => {
    const shown = Boolean(workspace.getClientRects().length);
    if (shown && !visible) showView();
    visible = shown;
  }).observe(workspace);
}

setupVision3Tabs(document.getElementById("vision3-panel"));
