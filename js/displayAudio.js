// One player for all display modes: serialize events so announcements cannot overlap.
(function () {
  "use strict";
  const player = new Audio();
  player.preload = "auto";
  const queue = [];
  let busy = false;
  let blocked = false;
  let timer;
  function notice(message) {
    console.warn(message);
    const status = document.querySelector(".display-menu-status") || document.getElementById("banner");
    if (status) {
      status.textContent = message;
      status.classList.add("show");
    }
  }
  function finish() {
    clearTimeout(timer);
    busy = false;
    next();
  }
  player.addEventListener("ended", finish);
  player.addEventListener("error", () => {
    notice("Display audio could not load. Check the sound file and TV volume.");
    finish();
  });
  function next() {
    if (busy || blocked || !queue.length) return;
    const event = queue.shift();
    busy = true;
    player.src = event.url;
    player.volume = event.volume;
    timer = setTimeout(() => { player.pause(); finish(); }, 40000);
    player.play().catch(error => {
      clearTimeout(timer);
      busy = false;
      if (error.name === "NotAllowedError") {
        queue.unshift(event);
        blocked = true;
        notice("Press OK or click to enable display audio.");
      } else {
        notice("Display audio playback failed: " + error.message);
        next();
      }
    });
  }
  function play(event) {
    const path = String(event.text || "");
    if (!/^audio\/[A-Za-z0-9._ ()/-]+\.wav$/i.test(path) || path.split("/").some(part => part === "." || part === "..")) return;
    const volume = Number(event.volume);
    if (queue.length >= 30) queue.shift();
    queue.push({ url: path.split("/").map(encodeURIComponent).join("/"),
      volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1 });
    next();
  }
  function unlock() { blocked = false; next(); }
  document.addEventListener("pointerdown", unlock);
  document.addEventListener("keydown", unlock);
  function test() {
    // A generated PCM WAV tests the same HTML5 media path as recorded announcements.
    const rate = 22050;
    const count = rate / 2;
    const bytes = new Uint8Array(44 + count * 2);
    const view = new DataView(bytes.buffer);
    function word(offset, value) { for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i); }
    word(0, "RIFF"); view.setUint32(4, bytes.length - 8, true); word(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); word(36, "data");
    view.setUint32(40, count * 2, true);
    for (let i = 0; i < count; i++) view.setInt16(44 + i * 2, Math.sin(i * 2 * Math.PI * 660 / rate) * 6000 * Math.min(1, i / 200, (count - i) / 200), true);
    const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    blocked = false;
    queue.push({ url, volume: 1 }); next();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    notice("Playing a test tone. For game audio enable Settings → Sounds → Also play on the display.");
  }
  window.DartScoratorDisplayAudio = { play, unlock, test };
})();
