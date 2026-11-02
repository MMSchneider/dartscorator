// Keeps the screen on while a game is scored (iPad / phone as scoring device). Where the browser has no Screen Wake Lock API
// (older Safari, Fire TV WebView) nothing happens. The lock is released by the browser when the page is hidden and asked for again.
(function () {
  "use strict";

  if (!("wakeLock" in navigator)) return;
  let lock = null;

  async function request() {
    if (lock || document.visibilityState !== "visible") return;
    try {
      lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => (lock = null));
    } catch (error) {
      lock = null; // refused (battery saver, no user action yet): tried again on the next touch
    }
  }

  request();
  document.addEventListener("pointerdown", request);
  document.addEventListener("visibilitychange", request);
})();
