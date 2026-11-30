(function () {
  "use strict";

  const storageKey = "dartscorator-ui-language";
  let language = "en";
  try {
    if (localStorage.getItem(storageKey) === "de") language = "de";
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
      location.reload();
    });
  }
})();
