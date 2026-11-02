// Info icons next to settings: <button class="info-btn" data-info-title="Title" data-info="Explanation">.
// A tap or click shows the explanation, a tap elsewhere hides it again.
(function () {
  function init(root) {
    root.querySelectorAll(".info-btn:not([data-info-ready])").forEach((button) => {
      button.dataset.infoReady = "1";
      new bootstrap.Popover(button, {
        trigger: "focus",
        placement: "top",
        container: "body",
        customClass: "info-popover",
        title: button.dataset.infoTitle || "",
        content: button.dataset.info || "",
      });
      // Some browsers (Safari) do not focus a button on click
      button.addEventListener("click", () => button.focus());
    });
  }

  window.initInfoButtons = init;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => init(document));
  } else {
    init(document);
  }
})();
