// The channel of this page: which game/board it belongs to. Live state (display, keypad) and keypad keys are exchanged per
// channel, so several games can run next to each other (boards of a tournament). The default channel "main" is the normal
// single game and behaves exactly as before.
//
//   game.html?channel=t1-b2      scoring page of board 2 of tournament 1
//   keypad.html?channel=t1-b2    keypad of that board
//   display.html?channel=t1-b2   display of that board
//   &hw=1                        this scoring page also listens to the hardware Dartkeypad (keyserver, board of the Pi)
(function () {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const requested = params.get("channel") || "main";
  const channel = /^[A-Za-z0-9_-]{1,40}$/.test(requested) ? requested : "main";

  window.DartScoratorChannel = {
    channel,
    isMain: channel === "main",
    // The hardware keypad of the Pi belongs to the main game, or to the board that is marked with hw=1
    hardwareKeypad: channel === "main" || params.get("hw") === "1",
    // "?channel=..." / "&channel=..." for the URLs of the PHP endpoints, empty for the main channel
    param(prefix = "?") {
      return channel === "main" ? "" : `${prefix}channel=${encodeURIComponent(channel)}`;
    },
  };
})();
