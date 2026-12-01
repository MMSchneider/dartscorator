(function () {
  "use strict";

  const text = (value, values = {}) => window.DartScoratorLanguage?.text(value, values) ??
    value.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? values[key] : match);
  let pending = Promise.resolve();

  function show(message, action, values) {
    const dialog = document.createElement("dialog");
    const native = typeof dialog.showModal === "function";
    const overlay = document.createElement("div");
    const previousFocus = document.activeElement;
    const parent = previousFocus?.closest("dialog[open], .modal.show") ?? document.body;
    dialog.className = "app-message";
    dialog.setAttribute("aria-label", text(action ? "Confirmation" : "Message"));
    dialog.setAttribute("aria-describedby", "app-message-text");

    const description = document.createElement("p");
    description.id = "app-message-text";
    description.textContent = text(String(message), values);
    const actions = document.createElement("div");
    actions.className = "app-message-actions";
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "app-message-button";
    dismiss.textContent = text(action ? "Cancel" : "OK");
    dismiss.autofocus = true;
    actions.append(dismiss);
    let accept;
    if (action) {
      accept = document.createElement("button");
      accept.type = "button";
      accept.className = "app-message-button app-message-primary";
      accept.textContent = text(action);
      actions.append(accept);
    }
    dialog.append(description, actions);

    return new Promise((resolve) => {
      let accepted = false;
      function finish() {
        overlay.remove();
        dialog.remove();
        if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
        resolve(accepted);
      }
      function close(result) {
        accepted = result;
        if (native) dialog.close();
        else finish();
      }
      dismiss.addEventListener("click", () => close(false));
      accept?.addEventListener("click", () => close(true));
      dialog.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          // A Bootstrap parent modal must stay open when this message is dismissed.
          event.stopPropagation();
          if (!native) close(false);
        } else if (!native && event.key === "Tab") {
          event.preventDefault();
          (accept && document.activeElement === dismiss ? accept : dismiss).focus();
        }
      });
      if (native) {
        dialog.addEventListener("close", finish, { once: true });
        parent.append(dialog);
        dialog.showModal();
      } else {
        overlay.className = "app-message-overlay";
        dialog.setAttribute("open", "");
        dialog.setAttribute("role", "dialog");
        dialog.setAttribute("aria-modal", "true");
        overlay.append(dialog);
        parent.append(overlay);
      }
      dismiss.focus({ preventScroll: true });
    });
  }

  function enqueue(message, action, values) {
    const next = pending.then(() => show(message, action, values));
    pending = next.catch(() => {});
    return next;
  }

  window.DartScoratorMessages = Object.freeze({
    notice: (message) => enqueue(message),
    confirm: (message, action, values) => enqueue(message, action, values),
  });
})();
