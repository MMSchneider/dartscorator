// Display (display.html) of a game of Cricket: the board with the marks and points of the players, the darts of the visit and the player
// on turn, drawn from the live state (state.cricket, see js/cricketGame.js decorateLiveState) by the board of js/cricketBoard.js.
// The slides and the ticker are about darts scores and stay off while this game runs.
(function () {
  "use strict";

  const root = document.getElementById("cr-display");
  if (!root) return;

  let drawnGame = null;

  function ensureParts() {
    if (!root.querySelector(".cr-board")) {
      root.innerHTML = `
        <div class="cr-stage"><div class="cr-board" role="group" aria-label="Cricket board"></div></div>
        <div class="cr-prompt"><strong></strong><span></span></div>`;
    }
  }

  function render(state) {
    ensureParts();
    document.body.classList.add("d-cricket");
    root.hidden = false;
    window.CricketBoard.render(root.querySelector(".cr-board"), state, drawnGame !== state.game_id);
    drawnGame = state.game_id;
    const text = window.CricketBoard.prompt(state);
    const prompt = root.querySelector(".cr-prompt");
    prompt.dataset.mode = text.mode;
    prompt.querySelector("strong").textContent = text.main;
    prompt.querySelector("span").textContent = text.sub;
  }

  function update() {
    const state = window.DartScoratorLiveState ? window.DartScoratorLiveState() : null;
    if (state && state.cricket) {
      render(state);
    } else {
      document.body.classList.remove("d-cricket");
      root.hidden = true;
      root.innerHTML = "";
      drawnGame = null;
    }
  }

  window.addEventListener("dart-state", update);
  // the first state may have arrived while this script was still loading
  update();
})();
