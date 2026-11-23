// Around the World rules. A leg contains only JSON data so it can be saved and replayed.
(function (root) {
  "use strict";

  function normalizeConfig(config) {
    return {
      direction: config?.direction === "descending" ? "descending" : "ascending",
      bull: config?.bull !== false,
      announcements: ["turn", "target"].includes(config?.announcements) ? config.announcements : "off",
    };
  }

  function newLeg(config, playerCount, starter = 0) {
    const numbers = Array.from({ length: 20 }, (_, index) => config.direction === "descending" ? 20 - index : index + 1);
    if (config.bull) numbers.push(25);
    return {
      numbers,
      progress: Array(playerCount).fill(0),
      visits: Array.from({ length: playerCount }, () => []),
      starter,
      current: starter,
      round: 1,
      dart: 0,
      winner: null,
    };
  }

  const label = (number) => number === 25 ? "Bull" : String(number);
  const directionLabel = (config) => config.direction === "descending" ? "20 → 1" : "1 → 20";
  const targetFor = (leg, player = leg.current) => leg.numbers[leg.progress[player]];

  function throwDart(leg, number, multiplier) {
    const player = leg.current;
    if (leg.winner !== null || !Number.isInteger(number) || ![1, 2, 3].includes(multiplier)) return null;
    if (number < 0 || (number > 20 && number !== 25) || (number === 25 && multiplier === 3)) return null;

    const hit = number === targetFor(leg);
    if (leg.dart === 0) leg.visits[player] = [];
    const text = number === 0 ? "Miss" : (["", "D", "T"][multiplier - 1] + label(number));
    leg.visits[player].push({ text, hit });
    leg.dart++;

    if (hit) {
      leg.progress[player]++;
      if (leg.progress[player] === leg.numbers.length) leg.winner = player;
    }

    const turnComplete = leg.winner === null && leg.dart === 3;
    if (turnComplete) {
      leg.current = (player + 1) % leg.progress.length;
      if (leg.current === leg.starter) leg.round++;
      leg.dart = 0;
    }
    return { player, hit, turnComplete };
  }

  function visitFor(leg, player) {
    return player === leg.current && leg.dart === 0 ? [] : leg.visits[player];
  }

  const api = { normalizeConfig, newLeg, label, directionLabel, targetFor, throwDart, visitFor };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.AroundWorld = api;
})(typeof window === "undefined" ? globalThis : window);
