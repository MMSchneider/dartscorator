// Who is this device? A stable id (the same one that js/activeGameSync.js uses) and a name that is shown to the other devices
// of a tournament ("iPad Bar" holds this match, "Phone" is the keypad of board 2).
(function () {
  "use strict";

  const ID_KEY = "dartscorator.clientId";
  const LABEL_KEY = "dartscorator.deviceLabel";

  const id = (() => {
    let value = localStorage.getItem(ID_KEY);
    if (!value) {
      value = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).slice(0, 40);
      localStorage.setItem(ID_KEY, value);
    }
    return value;
  })();

  function guess() {
    const ua = navigator.userAgent || "";
    if (/AFTM|AFTT|AFTB|AFTS|Silk/i.test(ua)) return "Fire TV";
    if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
    if (/iPhone/i.test(ua)) return "iPhone";
    if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Phone" : "Tablet";
    if (/Raspberry|armv|aarch64|X11; Linux/i.test(ua)) return "Pi";
    return "Computer";
  }

  window.DartScoratorDevice = {
    id,
    label: () => (localStorage.getItem(LABEL_KEY) || guess()).slice(0, 40),
    setLabel(value) {
      const clean = String(value || "").replace(/\s+/g, " ").trim().slice(0, 40);
      if (clean) localStorage.setItem(LABEL_KEY, clean);
      else localStorage.removeItem(LABEL_KEY);
    },
  };
})();
