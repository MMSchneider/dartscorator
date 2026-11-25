// The scoreboard layout is a browser preference, independent of saved games.
window.DartScoratorGameTheme = {
  get() {
    const saved = localStorage.getItem("selectedTheme");
    if (saved === "3") return 3;
    if (saved !== "2") localStorage.setItem("selectedTheme", "2");
    return 2;
  },

  set(value) {
    const theme = Number(value) === 3 ? 3 : 2;
    localStorage.setItem("selectedTheme", String(theme));
    return theme;
  },
};
