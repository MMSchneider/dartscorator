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

// Zoom and pan for photos and boards in the Vision workspace. Works with mouse wheel,
// drag, two-finger pinch and the +/-/fit buttons. The content is scaled with a CSS
// transform, so pointer-to-image maths elsewhere keeps working: getBoundingClientRect()
// and getScreenCTM() already include the transform.
window.VisionZoom = (() => {
  "use strict";
  const DRAG_THRESHOLD_PX = 5;

  /**
   * Make `content` zoomable and pannable inside `viewport`.
   * The content must already be laid out to fit the viewport at scale 1.
   * @param {HTMLElement} viewport Clipping element. Give it `touch-action: none` and `overflow: hidden`.
   * @param {HTMLElement} content Child to scale. Its transform origin is set to the top left.
   * @param {object} [options]
   * @param {number} [options.min=1] Smallest scale. Scale 1 always shows the whole content.
   * @param {number} [options.max=12] Largest scale.
   * @param {string} [options.ignore] CSS selector for descendants that handle their own pointer input, such as draggable markers.
   * @param {HTMLElement} [options.toolbar] Element whose [data-zoom="in|out|fit"] buttons control the view.
   * @param {(view: {scale: number, tx: number, ty: number}) => void} [options.onChange] Called after every change.
   * @returns {{getView: Function, setView: Function, zoomBy: Function, zoomToPoint: Function, reset: Function, destroy: Function}}
   */
  function attach(viewport, content, options = {}) {
    const { min = 1, max = 12, ignore = "", toolbar = null, onChange = null } = options;
    const pointers = new Map();
    let scale = 1, tx = 0, ty = 0;
    let pinch = null, dragStart = null, dragging = false, suppressClick = false;

    content.style.transformOrigin = "0 0";

    /**
     * Where the content sits on screen right now. `ratio` is screen pixels per CSS pixel of the content:
     * it is 1 normally, but differs when the page uses CSS `zoom` (the app's display scale), because
     * getBoundingClientRect() reports screen pixels while offsetWidth and translate() use CSS pixels.
     */
    function measure() {
      const rect = content.getBoundingClientRect(), width = content.offsetWidth;
      const ratio = width && rect.width ? rect.width / (width * scale) : 1;
      return { ratio, x: rect.left - tx * ratio, y: rect.top - ty * ratio };
    }

    // Keep the picture covering the viewport so the user cannot lose it off screen. x and y are CSS pixels.
    function clampedTranslation(m, nextScale, x, y) {
      if (nextScale <= min + 1e-3) return [0, 0];
      const view = viewport.getBoundingClientRect();
      // A hidden viewport has no size to clamp against, so keep the requested position until it is shown.
      if (!view.width || !view.height) return [x, y];
      const axis = (offset, size, low, high, start) => {
        const scaled = size * nextScale * m.ratio, covers = scaled >= high - low;
        const left = Math.min(Math.max(start + offset * m.ratio, covers ? high - scaled : low), covers ? low : high - scaled);
        return (left - start) / m.ratio;
      };
      return [axis(x, content.offsetWidth, view.left, view.right, m.x),
        axis(y, content.offsetHeight, view.top, view.bottom, m.y)];
    }

    function apply(nextScale, x, y, m = measure()) {
      const target = Math.min(max, Math.max(min, nextScale));
      [tx, ty] = clampedTranslation(m, target, x, y);
      scale = target;
      content.style.transform = scale === 1 && !tx && !ty ? "" : `translate(${tx}px, ${ty}px) scale(${scale})`;
      onChange?.({ scale, tx, ty });
    }

    function zoomAt(nextScale, clientX, clientY, m = measure()) {
      const target = Math.min(max, Math.max(min, nextScale));
      const pointX = (clientX - m.x - tx * m.ratio) / (scale * m.ratio);
      const pointY = (clientY - m.y - ty * m.ratio) / (scale * m.ratio);
      apply(target, (clientX - m.x) / m.ratio - pointX * target, (clientY - m.y) / m.ratio - pointY * target, m);
    }

    function viewportCentre() {
      const rect = viewport.getBoundingClientRect();
      return [rect.left + rect.width / 2, rect.top + rect.height / 2];
    }

    const api = {
      getView: () => ({ scale, tx, ty }),
      setView: (view) => apply(view?.scale || 1, view?.tx || 0, view?.ty || 0),
      zoomBy: (factor, clientX, clientY) => {
        const [cx, cy] = Number.isFinite(clientX) ? [clientX, clientY] : viewportCentre();
        zoomAt(scale * factor, cx, cy);
      },
      /** Centre the view on a point given as fractions (0 to 1) of the content, at the requested scale. */
      zoomToPoint: (fractionX, fractionY, targetScale) => {
        const [cx, cy] = viewportCentre(), m = measure();
        const target = Math.min(max, Math.max(min, targetScale));
        apply(target, (cx - m.x) / m.ratio - fractionX * content.offsetWidth * target,
          (cy - m.y) / m.ratio - fractionY * content.offsetHeight * target, m);
      },
      reset: () => apply(1, 0, 0),
      destroy: () => {
        observer?.disconnect();
        viewport.removeEventListener("wheel", onWheel);
        viewport.removeEventListener("pointerdown", onDown);
        viewport.removeEventListener("pointermove", onMove);
        viewport.removeEventListener("pointerup", onUp);
        viewport.removeEventListener("pointercancel", onUp);
        viewport.removeEventListener("click", onClick, true);
        toolbar?.removeEventListener("click", onToolbar);
      },
    };

    function onWheel(event) {
      event.preventDefault();
      zoomAt(scale * Math.exp(-event.deltaY * (event.ctrlKey ? .01 : .0018)), event.clientX, event.clientY);
    }

    function pinchState() {
      const [a, b] = [...pointers.values()];
      return { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }

    function onDown(event) {
      if (event.button > 1 || (ignore && event.target.closest(ignore))) return;
      // Only one mouse pointer exists. A stale entry, left when the button was released outside the
      // viewport, would otherwise make the next press look like a two-finger pinch.
      if (event.pointerType === "mouse") pointers.clear();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        pinch = { ...pinchState(), scale };
        dragStart = null;
        dragging = true;
        suppressClick = true;
      } else if (pointers.size === 1) {
        dragStart = { id: event.pointerId, x: event.clientX, y: event.clientY, tx, ty };
        dragging = false;
      }
    }

    function onMove(event) {
      const known = pointers.get(event.pointerId);
      if (!known) return;
      if (event.pointerType === "mouse" && event.buttons === 0) { onUp(event); return; }
      known.x = event.clientX;
      known.y = event.clientY;
      if (pinch && pointers.size >= 2) {
        const now = pinchState(), m = measure();
        const target = Math.min(max, Math.max(min, pinch.scale * now.distance / pinch.distance));
        const pointX = (pinch.x - m.x - tx * m.ratio) / (scale * m.ratio);
        const pointY = (pinch.y - m.y - ty * m.ratio) / (scale * m.ratio);
        apply(target, (now.x - m.x) / m.ratio - pointX * target, (now.y - m.y) / m.ratio - pointY * target, m);
        pinch = { ...pinch, x: now.x, y: now.y, distance: now.distance, scale };
        return;
      }
      if (!dragStart || dragStart.id !== event.pointerId) return;
      const dx = event.clientX - dragStart.x, dy = event.clientY - dragStart.y;
      if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      if (!dragging) {
        dragging = true;
        suppressClick = true;
        try { viewport.setPointerCapture(event.pointerId); } catch (_) { /* The pointer may already be gone. */ }
        viewport.classList.add("is-panning");
      }
      const { ratio } = measure();
      apply(scale, dragStart.tx + dx / ratio, dragStart.ty + dy / ratio);
    }

    function onUp(event) {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!pointers.size) {
        dragStart = null;
        dragging = false;
        viewport.classList.remove("is-panning");
        // The click that ends a drag must not place a point or score a throw.
        setTimeout(() => { suppressClick = false; }, 0);
      }
    }

    function onClick(event) {
      if (!suppressClick) return;
      event.stopPropagation();
      event.preventDefault();
    }

    function onToolbar(event) {
      const button = event.target.closest("[data-zoom]");
      if (!button) return;
      if (button.dataset.zoom === "fit") api.reset();
      else api.zoomBy(button.dataset.zoom === "in" ? 1.6 : 1 / 1.6);
    }

    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("pointerdown", onDown);
    viewport.addEventListener("pointermove", onMove);
    viewport.addEventListener("pointerup", onUp);
    viewport.addEventListener("pointercancel", onUp);
    viewport.addEventListener("click", onClick, true);
    toolbar?.addEventListener("click", onToolbar);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => apply(scale, tx, ty)) : null;
    observer?.observe(viewport);
    return api;
  }

  return { attach };
})();
