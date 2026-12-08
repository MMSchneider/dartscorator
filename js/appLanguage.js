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

(function () {
  "use strict";

  const storageKey = "dartscorator-ui-language";
  const preferences = window.DartScoratorPreferences;
  let language = preferences?.defaults.language === "de" ? "de" : "en";
  try {
    const own = localStorage.getItem(storageKey);
    if (own === "de" || own === "en") language = own;
  } catch (_) { /* English is available without browser storage. */ }

  const catalog = language === "de" ? window.DartScoratorGerman : null;
  const text = (source, values = {}) => {
    if (typeof source !== "string") return source;
    const message = catalog && Object.hasOwn(catalog, source) ? catalog[source] : source;
    return message.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? values[key] : match);
  };

  function localizeMarkup(root) {
    if (!catalog) return;
    const skip = "script, style, code, pre, svg, textarea, [contenteditable], [translate=no]";
    const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return node.parentElement?.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    while (nodes.nextNode()) {
      const node = nodes.currentNode;
      const original = node.data;
      const source = original.trim().replace(/\s+/g, " ");
      const translated = text(source);
      if (translated === source) continue;
      // Form controls may use their visible label as the value sent to the scorer.
      const option = node.parentElement.closest("option");
      if (option && !option.hasAttribute("value")) option.value = option.value;
      node.data = original.replace(/\S[\s\S]*\S|\S/, () => translated);
    }

    const attributes = ["aria-label", "alt", "title", "placeholder", "data-info", "data-info-title"];
    const selector = attributes.map((name) => `[${name}]`).join(",");
    function localizeAttributes(element) {
      if (element.closest(skip)) return;
      attributes.forEach((name) => {
        if (!element.hasAttribute(name)) return;
        const source = element.getAttribute(name).trim().replace(/\s+/g, " ");
        const translated = text(source);
        if (translated !== source) element.setAttribute(name, translated);
      });
    }
    if (root.matches(selector)) localizeAttributes(root);
    root.querySelectorAll(selector).forEach(localizeAttributes);
  }

  window.DartScoratorLanguage = { language, text, localizeMarkup };
  document.documentElement.lang = language;
  // This script runs after the static HTML and before the page scripts render player data.
  localizeMarkup(document.documentElement);

  const selector = document.getElementById("app-language");
  if (selector) {
    selector.value = language;
    selector.addEventListener("change", () => {
      try {
        localStorage.setItem(storageKey, selector.value);
      } catch (_) {
        selector.value = language;
        document.getElementById("app-language-status").textContent = text("This browser could not save the language.");
        return;
      }
      preferences?.save("language", selector.value);
      location.reload();
    });
  }
})();
