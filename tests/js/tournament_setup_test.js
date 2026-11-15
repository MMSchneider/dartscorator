let checks = 0;
let failures = 0;

function equal(actual, expected, label) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  }
}

// Deliberately pretend the normal Match tab contains completely different
// values. A new tournament must not read any of them.
global.window = {
  TournamentView: { esc: String, FORMAT: {} },
};
global.document = {
  readyState: "complete",
  getElementById(id) {
    const matchTab = {
      "game-type": { value: "301" },
      "game-format": { value: "Best of" },
      sets: { value: "9" },
      legs: { value: "11" },
      "checkin-rule": { value: "Bulls" },
      "checkout-rule": { value: "Straight" },
    };
    return matchTab[id] || null;
  },
};

const { defaultMatchSettings, freshState } = require("../../js/tournamentSetup.js");
const expected = {
  gameType: "501",
  gameFormat: "First to",
  numSets: 1,
  numLegs: 3,
  checkinRule: "Straight",
  checkoutRule: "Double",
};

equal(defaultMatchSettings(), expected, "tournament defaults do not come from the Match tab");
equal(freshState().ms.default, expected, "a new wizard starts with tournament defaults");
equal(freshState().reset, "0", "double elimination defaults to one grand final");

const first = defaultMatchSettings();
first.numLegs = 9;
equal(defaultMatchSettings().numLegs, 3, "each tournament receives an independent settings object");

delete global.window;
delete global.document;

console.log(`tournament setup: ${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
