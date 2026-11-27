(function () {
  "use strict";

  const section = document.getElementById("match-commentary");
  const start = document.getElementById("start-game-button");
  const voiceSelect = section.querySelector("select[name=voice]");
  let available = [];
  window.CommentaryApi.request("config", { signal: AbortSignal.timeout(5000) }).then(({ voices }) => {
    available = voices.filter((voice) => voice.available);
    const languages = new Intl.DisplayNames(["en"], { type: "language" });
    voiceSelect.append(...available.map((voice) => new Option(languages.of(voice.language) + " · " + voice.label, voice.id)));
    section.hidden = false;
  }).catch(() => {});

  start.addEventListener("click", () => {
    const options = {};
    for (const field of section.querySelectorAll("select,input")) {
      if (!field.value || !field.checkValidity()) continue;
      if (field.name === "voice") {
        const voice = available.find((item) => item.id === field.value);
        if (voice) Object.assign(options, { language: voice.language, voice: voice.id });
      } else options[field.name] = field.type === "number" || field.name === "humour" ? Number(field.value)
        : ["enabled", "names"].includes(field.name) ? field.value === "true" : field.value;
    }
    try { sessionStorage.setItem("dartscorator.commentary.override", JSON.stringify(options)); } catch (_) {}
  }, true);
})();
