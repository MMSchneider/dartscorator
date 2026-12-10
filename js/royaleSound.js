/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// The sounds and announcements of Dart Royale. They use the audio of the scoring page (js/game.js): the sound events royale_* of the
// settings (a recording or an own sound per event), and in the speech modes AI / Hybrid the English or German phrase of the event,
// spoken by the configured voice. Everything is queued and generated asynchronously: no announcement ever waits for the game.
// With the setting "humorous commentary" some events have a second, funnier phrase.
(function () {
  "use strict";

  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  /** The challenge in words: "hit 20", "hit any double", ... */
  function targetPhrase(ch, german) {
    if (!ch) return "";
    const seg = (s) => `${s.m === "D" ? (german ? "Doppel " : "double ") : s.m === "T" ? (german ? "Triple " : "triple ") : ""}${s.n}`;
    switch (ch.kind) {
      case "number": return german ? `triff die ${ch.target}` : `hit ${ch.target}`;
      case "gamble": return german ? `Gamble: triff die ${ch.target}` : `gamble: hit ${ch.target}`;
      case "multi": return german ? `triff die ${ch.target} ${ch.need} Mal` : `hit ${ch.target} ${ch.need} times`;
      case "bull": return german ? "triff das Bull" : "hit the bull";
      case "wildcard": return german ? "triff ein beliebiges Feld" : "hit any segment";
      case "anyDouble": return german ? "triff ein beliebiges Doppel" : "hit any double";
      case "anyTriple": return german ? "triff ein beliebiges Triple" : "hit any triple";
      case "exact": return german ? `triff ${seg(ch.seg)}` : `hit ${seg(ch.seg)}`;
      default: return "";
    }
  }

  /**
   * The sound event and the phrases of an event of the game, or null. ctx = {name(i), challenge, humor}.
   * Returns {id, en, de}: id is the sound event, en / de the words for the speech modes.
   */
  function phrase(ev, ctx) {
    const who = ctx.name(ev.player);
    const humor = ctx.humor;
    switch (ev.type) {
      case "target": return { id: "royale_target", en: `${who}, ${targetPhrase(ctx.challenge, false)}`, de: `${who}, ${targetPhrase(ctx.challenge, true)}` };
      case "hit": return { id: "royale_hit", en: `${who} hits. Plus ${ev.reward}.`, de: `${who} trifft. Plus ${ev.reward}.` };
      case "bank": return { id: "royale_bank", en: `${who} banks ${ev.amount} points.`, de: `${who} sichert ${ev.amount} Punkte.` };
      case "bust": {
        const fun = humor ? pick([[`${who} has lost ${ev.amount} points. Ouch!`, `${who} hat ${ev.amount} Punkte verloren. Autsch!`], [`And it is gone. Goodbye ${ev.amount} points.`, `Und weg sind sie. Tschüss ${ev.amount} Punkte.`]]) : null;
        return { id: "royale_bust", en: fun ? fun[0] : `${who} busts.`, de: fun ? fun[1] : `${who} hat verloren.` };
      }
      case "multiplier": return { id: "royale_multiplier", en: `Pot times ${ev.factor}.`, de: `Pot mal ${ev.factor}.` };
      case "bonus": return { id: "royale_bonus", en: `Bonus. Plus ${ev.amount}.`, de: `Bonus. Plus ${ev.amount}.` };
      case "jackpot": return { id: "royale_jackpot", en: humor ? "Jackpot! Somebody is feeling lucky today!" : "Jackpot!", de: humor ? "Jackpot! Heute hat jemand Glück!" : "Jackpot!" };
      case "freeze": return { id: "royale_freeze", en: `Freeze. ${who} banks ${ev.amount}.`, de: `Freeze. ${who} sichert ${ev.amount}.` };
      case "prison": return { id: "royale_prison", en: humor ? `${who} goes to prison. No parole!` : `${who} goes to prison.`, de: humor ? `${who} geht ins Gefängnis. Keine Bewährung!` : `${who} geht ins Gefängnis.` };
      case "shield": return { id: "royale_shield", en: "Shield.", de: "Schutzschild." };
      case "shieldUsed": return { id: "royale_shield", en: "The shield saves the pot.", de: "Das Schutzschild rettet den Pot." };
      case "steal": return ev.amount > 0
        ? { id: "royale_steal", en: `${who} steals ${ev.amount} from ${ctx.name(ev.victim)}.`, de: `${who} klaut ${ev.amount} von ${ctx.name(ev.victim)}.` } : null;
      case "duel": return { id: "royale_duel", en: `Duel! ${who} against ${ctx.name(ev.opponent)}. Hit ${ev.target}.`, de: `Duell! ${who} gegen ${ctx.name(ev.opponent)}. Triff die ${ev.target}.` };
      case "retrieve": return { id: "royale_retrieve", en: "Please take your darts.", de: "Bitte die Darts ziehen." };
      case "round": return ev.number > 1 ? { id: "royale_round", en: `Round ${ev.number}.`, de: `Runde ${ev.number}.` } : null;
      case "gameOver": return { id: "royale_win", en: `${ev.winners.map(ctx.name).join(" and ")} win${ev.winners.length === 1 ? "s" : ""} the game.`, de: `${ev.winners.map(ctx.name).join(" und ")} gewinnt das Spiel.` };
      default: return null;
    }
  }

  /** Queue the sound and the words of one phrase on the audio queue of the scoring page. */
  function play(spoken, playerName) {
    if (typeof queueAudioFile !== "function" || !spoken) return;
    const replace = ["royale_bust", "royale_win", "royale_prison", "royale_freeze"].includes(spoken.id);
    if (replace) clearGameAudio();
    const { players, currentPlayer, speechType, speechLanguage } = gameData;
    const name = playerName ?? currentPlayer?.name ?? "";
    const player = players.find((item) => item.name === name) ?? { name };
    addLiveEvent(spoken.id, "", name);
    const speech = localSpeechClip(speechLanguage);
    queueAudioFile((settings, signal, expiresAt) => {
      const event = soundEvent(settings, spoken.id);
      const recorded = eventRecording(event)?.path;
      if (customSoundAssignment(event)) return recorded;
      const mode = announcementMode(settings, speechType);
      if (mode !== "AI" && mode !== "Hybrid") return recorded;
      const text = germanSpeech(settings, speechLanguage) ? spoken.de : spoken.en;
      if (mode === "AI") return speech(text, signal, expiresAt).then((file) => file ?? recorded);
      return withHybridName(settings, player, speechLanguage, recorded, recorded, signal, expiresAt);
    });
  }

  window.RoyaleSound = { phrase, play, targetPhrase };
})();
