(function () {
  "use strict";

  const rules = window.AroundWorld;
  const escape = (text) => String(text).replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

  function render(root, leg, players) {
    const active = players[leg.current];
    if (!active) return;
    const total = leg.numbers.length;
    const cleared = leg.progress[leg.current];
    const complete = leg.winner !== null;
    const direction = leg.numbers[0] === 20 ? "20 → 1" : "1 → 20";
    const target = rules.targetFor(leg);
    const ticks = leg.numbers.map((number, index) => {
      const angle = index * Math.PI * 2 / total;
      const x = (50 + 43 * Math.sin(angle)).toFixed(2);
      const y = (50 - 43 * Math.cos(angle)).toFixed(2);
      const style = `--x:${x}%;--y:${y}%`;
      const status = index < cleared ? "is-cleared" : index === cleared ? "is-target" : "";
      return `<li class="aw-tick ${status}" style="${style}">${number === 25 ? "◎" : number}</li>`;
    }).join("");
    const cards = players.map((player, index) => {
      const count = leg.progress[index];
      const visit = rules.visitFor(leg, index);
      const current = index === leg.current;
      const darts = [0, 1, 2].map((slot) => {
        const dart = visit[slot];
        const status = dart ? (dart.hit ? "is-hit" : "is-miss") : "";
        const label = dart ? `${dart.text} (${dart.hit ? "target hit" : "off target"})` : "No dart";
        return `<span class="aw-dart ${status}" aria-label="${escape(label)}">${dart ? escape(dart.text) : "–"}</span>`;
      }).join("");
      return `<article class="aw-player${current ? " is-active" : ""}">
        <div class="aw-player-head"><strong>${escape(player.name)}</strong><span>${count}/${total}</span></div>
        <progress max="${total}" value="${count}" aria-label="${escape(player.name)} targets completed"></progress>
        <div class="aw-player-meta"><span>${count === total ? "Finished" : `Next ${rules.label(rules.targetFor(leg, index))}`}</span>
          <span>${player.legs || 0} L · ${player.sets || 0} S</span></div>
        <div class="aw-darts">${darts}</div>
      </article>`;
    }).join("");

    if (root.hidden) {
      root.hidden = false;
      root.innerHTML = `<div class="aw-stage">
        <div class="aw-clock">
          <ol class="aw-ticks" aria-hidden="true"></ol>
          <div class="aw-face" role="status">
            <span class="aw-aim"></span><strong></strong><span class="aw-active-name"></span>
          </div>
        </div>
        <div class="aw-context"></div>
      </div>
      <div class="aw-players" aria-label="Player progress"></div>`;
    }
    const tickList = root.querySelector(".aw-ticks");
    if (tickList.innerHTML !== ticks) tickList.innerHTML = ticks;
    root.querySelector(".aw-clock").style.setProperty("--aw-completion", `${100 * cleared / total}%`);
    const face = root.querySelector(".aw-face");
    const prompt = complete ? "Leg complete" : "Aim for";
    const value = complete ? "✓" : rules.label(target);
    const text = { ".aw-aim": prompt, "strong": value, ".aw-active-name": active.name };
    for (const [selector, content] of Object.entries(text)) {
      const node = face.querySelector(selector);
      if (node.textContent !== content) node.textContent = content;
    }
    root.querySelector(".aw-context").textContent = `${direction}${total === 21 ? " + Bull" : ""} · Round ${leg.round}${complete ? "" : ` · Dart ${leg.dart + 1} of 3`}`;
    root.querySelector(".aw-players").innerHTML = cards;
  }

  function renderGame(game) {
    document.body.classList.add("aw-mode");
    const players = game.players.map((player) => ({ name: player.name, sets: player.numberOfSetsWon, legs: player.numberOfLegsWon }));
    render(document.getElementById("aroundView"), game.around, players);
    const keypad = document.getElementById("buttonContainer");
    const target = rules.targetFor(game.around);
    keypad.querySelectorAll('button[onclick^="gameData.handleThrow"], #doubleButton, #tripleButton').forEach((key) => {
      const action = key.getAttribute("onclick");
      if (action === "gameData.handleThrow(25)") key.textContent = "Bull";
      if (action === "gameData.handleThrow(0)") key.textContent = "Miss";
      key.disabled = Boolean(game.pendingWin);
      key.classList.toggle("aw-key-target", !game.pendingWin && action === `gameData.handleThrow(${target})`);
    });
  }

  const display = document.getElementById("around-display");
  if (display) {
    const update = () => {
      const state = window.DartScoratorLiveState?.();
      document.body.classList.toggle("d-around", Boolean(state?.around));
      if (state?.around) render(display, state.around, state.players);
      else display.hidden = true;
    };
    window.addEventListener("dart-state", update);
    update();
  }

  window.AroundWorldBoard = { renderGame };
})();
