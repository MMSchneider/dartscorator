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

/** Assemble browser sound choices from bundled caller packs, the library and saved settings. */

import { lstat, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { jsonObject, legacyTruthy } from "../api/request-json.js";
import { alsaMixerState } from "./alsa-mixer.js";
import { readJsonFile } from "./json-file.js";
import { configuredScoreVoice, localSpeechVoices, localTtsConfig, ttsEngines, validTrainingVoice } from "./player-name-tts.js";
import { classicCaller, libraryRelative, soundFiles, soundVolume, type SoundFile, type SoundSettings } from "./sound-library.js";

/** Callers share event IDs and labels across recorded, synthesized and custom sound choices. */
export const soundEvents: Record<string, { label: string; description: string }> = {
  practice_start: {"label":"Solo game started","description":"When a new game begins with one player"},
  bust: {"label":"Bust","description":"A player throws more than the remaining score"},
  leg_win: {"label":"Leg won","description":"A player wins a leg"},
  set_win: {"label":"Set won","description":"A player wins a set"},
  game_win: {"label":"Game won","description":"A player wins the game"},
  score_180: {"label":"180","description":"Maximum score of 180 in one round"},
  score_140: {"label":"140","description":"Exactly 140 points in one round"},
  score_100plus: {"label":"100+","description":"More than 100 points in one round"},
  classical: {"label":"Klassiker","description":"5, 20 and 1 in one round"},
  big_fish: {"label":"Big Fish","description":"T20, T20 and Bull in one round"},
  champagne: {"label":"Champagne","description":"Bull, Bull and D16 in one round"},
  shanghai: {"label":"Shanghai","description":"T20, 20 and D20 in one round"},
  x01_dart_impact: {"label":"X01: dart impact","description":"When automatic scoring detects a new hit. Enable Dart impact under Score announcements."},
  x01_board_clear: {"label":"X01: board clear","description":"When darts are removed after a completed turn. Enable Board clear under Score announcements."},
  x01_next_player: {"label":"X01: next player","description":"When the turn passes to another player"},
  x01_no_score: {"label":"X01: no score","description":"The recorded score call for a completed visit worth zero points"},
  checkout: {"label":"X01: checkout available","description":"At the start of a turn when the player can finish the leg"},
  cricket_open: {"label":"Cricket: number open","description":"Cricket: a player closes a number that is still open for the others (points can be scored)"},
  cricket_closed: {"label":"Cricket: number closed","description":"Cricket: the last player closes a number, it is dead"},
  cricket_turn_end: {"label":"Cricket: next player","description":"After three darts in Cricket, when the next player is on turn"},
  cricket_no_score: {"label":"Cricket: no score","description":"After a visit with zero marks and zero points"},
  cricket_bull: {"label":"Cricket: bull","description":"When a dart hits the outer bull"},
  cricket_bullseye: {"label":"Cricket: bullseye","description":"When a dart hits the inner bull"},
  connect_four_next_player: {"label":"Next player","description":"When the turn passes to another player in Connect Four"},
  connect_four_claim: {"label":"Field claimed","description":"When a dart or field selection claims a box in Connect Four"},
  around_hit: {"label":"Around the World: target hit","description":"When a dart advances to the next target. The usual win sound plays when the leg ends."},
  around_turn: {"label":"Around the World: next turn","description":"After the third dart, when the next turn begins"},
  royale_target: {"label":"Dart Royale: new card","description":"When a throwing card is drawn: the target is announced"},
  royale_hit: {"label":"Dart Royale: challenge completed","description":"When a throwing challenge is hit and its reward goes into the pot"},
  royale_bank: {"label":"Dart Royale: bank","description":"When a player banks the pot"},
  royale_bust: {"label":"Dart Royale: bust","description":"When a challenge is missed and the pot is lost"},
  royale_multiplier: {"label":"Dart Royale: multiplier","description":"When a multiplier card doubles or triples the pot"},
  royale_bonus: {"label":"Dart Royale: bonus","description":"When a bonus card adds points to the pot"},
  royale_jackpot: {"label":"Dart Royale: jackpot","description":"When the jackpot card is drawn"},
  royale_freeze: {"label":"Dart Royale: freeze","description":"When the freeze card banks the pot and ends the turn"},
  royale_prison: {"label":"Dart Royale: prison","description":"When the prison card takes the pot"},
  royale_shield: {"label":"Dart Royale: shield","description":"When a shield is drawn or protects a miss"},
  royale_steal: {"label":"Dart Royale: steal","description":"When points are taken from an opponent"},
  royale_duel: {"label":"Dart Royale: duel","description":"When a duel against an opponent starts"},
  royale_retrieve: {"label":"Dart Royale: retrieve darts","description":"After every third dart: the darts have to be taken out of the board"},
  royale_round: {"label":"Dart Royale: new round","description":"When a new round begins"},
  royale_win: {"label":"Dart Royale: winner","description":"When the game is over"},
  minigame_card: {"label":"Minigame: card drawn","description":"When a Duel or Event card starts a minigame"},
  minigame_intro: {"label":"Minigame: introduction","description":"When the rules of the minigame are shown"},
  minigame_start: {"label":"Minigame: start","description":"When the players are ready and the minigame begins"},
  minigame_turn: {"label":"Minigame: next player","description":"When the turn passes to the next participant"},
  minigame_hit: {"label":"Minigame: scoring dart","description":"When a minigame dart scores on the board"},
  minigame_miss: {"label":"Minigame: miss","description":"When a minigame dart misses the scoring board"},
  minigame_countdown: {"label":"Minigame: countdown","description":"Memory sequence, bomb fuse and other countdowns"},
  minigame_eliminated: {"label":"Minigame: eliminated","description":"When a participant is out of the minigame"},
  minigame_win: {"label":"Minigame: win","description":"When a minigame is won"},
  minigame_lose: {"label":"Minigame: defeat","description":"When a minigame is lost"},
  minigame_draw: {"label":"Minigame: draw","description":"When a minigame ends without a winner"},
  minigame_reward: {"label":"Minigame: reward","description":"When points, a shield or a life are awarded"},
};

// Several legacy packs keep these recordings under extras or reuse a phrase across game modes.
const eventExtras: Record<string, string[]> = {
  game_start: ["extras/general/start.wav","extras/x01/game_on.wav"],
  practice_start: ["extras/general/practice.wav"],
  leg_win: ["extras/x01/game_shot.wav"],
  set_win: ["extras/x01/game_shot.wav"],
  game_win: ["extras/x01/game_shot.wav","extras/general/well_played.wav","extras/general/game_over.wav"],
  x01_no_score: ["extras/x01/no_score.wav"],
  checkout: ["extras/x01/you_require.wav"],
  cricket_no_score: ["extras/cricket/no_score.wav"],
  cricket_bull: ["extras/cricket/bull.wav"],
  cricket_bullseye: ["extras/cricket/bullseye.wav"],
  x01_next_player: ["events/cricket_turn_end/next_player.wav"],
  around_turn: ["events/cricket_turn_end/next_player.wav"],
  royale_round: ["events/cricket_turn_end/next_player.wav"],
  royale_win: ["extras/x01/game_shot.wav", "extras/general/well_played.wav", "extras/general/game_over.wav"],
  minigame_win: ["extras/x01/game_shot.wav", "extras/general/well_played.wav"],
  minigame_turn: ["events/cricket_turn_end/next_player.wav"],
  minigame_start: ["extras/general/start.wav", "extras/x01/game_on.wav"],
  minigame_miss: ["extras/x01/no_score.wav"],
  connect_four_next_player: ["events/cricket_turn_end/next_player.wav"],
};

const factoryFiles: Record<string, string> = {
  connect_four_next_player: "nextPlayer.wav",
  connect_four_claim: "dart_hit.wav",
  x01_dart_impact: "dart_impact.wav",
  x01_board_clear: "board_clear.wav",
};

const extraDefaults: Record<string, string> = {
  game_start: "start.wav",
  practice_start: "practice.wav",
  x01_no_score: "no_score.wav",
  checkout: "you_require.wav",
  cricket_no_score: "no_score.wav",
  cricket_bull: "bull.wav",
  cricket_bullseye: "bullseye.wav",
  connect_four_next_player: "next_player.wav",
};

export const outputModes = ["auto", "server", "browser", "both"];
export const scoreModes = ["default", "off", "WAV", "Hybrid", "AI"];

/** A recognized caller has both its manifest and the sentinel recordings 0.wav and 180.wav. */
export interface CallerPack {
  id: string;
  name: string;
  events: SoundSettings;
}

/** Find caller packs in identifier order, preserving the browser's pack selection list. */
export async function callerPacks(root: string): Promise<Map<string, CallerPack>> {
  const packs = await readdir(join(root, "packs")).catch(() => []);
  const found = await Promise.all(packs.filter(id => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id)).sort().map(async id => {
    const directory = join(root, "packs", id);
    const manifest = jsonObject(await readJsonFile(join(directory, "pack.json")));
    if (typeof manifest.name !== "string") return undefined;
    for (const score of [0, 180]) {
      if (!(await stat(join(directory, "scores", score + ".wav")).catch(() => undefined))?.isFile()) return undefined;
    }
    return [id, { id, name: manifest.name, events: jsonObject(manifest.events) }] as const;
  }));
  return new Map(found.filter(pack => pack !== undefined));
}

/** Fall back to the bundled Classic caller when the saved caller no longer exists. */
export function activeCaller(settings: SoundSettings, packs: ReadonlyMap<string, CallerPack>, classic: CallerPack): CallerPack {
  return (typeof settings._caller === "string" ? packs.get(settings._caller) : undefined) ?? classic;
}

/** Collect a caller's event directory, followed by eligible shared and factory recordings. */
export async function callerEventFiles(root: string, caller: string, event: string): Promise<SoundFile[]> {
  const directory = "packs/" + caller;
  const files = await soundFiles(root, directory + "/events/" + event, "pack");
  const candidates = (eventExtras[event] ?? []).map(path => directory + "/" + path);
  if (Object.hasOwn(factoryFiles, event)) candidates.push("library/" + factoryFiles[event]);
  for (const path of candidates) {
    const name = basename(path);
    const id = "pack:" + name;
    if (files.some(file => file.id === id)) continue;
    const info = await lstat(join(root, path)).catch(() => undefined);
    if (info?.isFile()) files.push({ id, name, path: "audio/" + path, size: info.size });
  }
  return files;
}

/** Return the available WAV scores in legacy filename order, including a possible checkout prefix. */
export async function callerScores(root: string, directory: string, checkout = false): Promise<number[]> {
  const pattern = checkout ? /^you_require_(0|[1-9][0-9]{0,2})\.wav$/ : /^(0|[1-9][0-9]{0,2})\.wav$/;
  const entries = await readdir(join(root, directory), { withFileTypes: true }).catch(() => []);
  return entries.filter(entry => entry.isFile()).map(entry => entry.name).sort()
    .map(name => Number(pattern.exec(name)?.[1])).filter(score => score <= 501);
}

/** Include shared and X01 events in the X01 override panel, excluding each other game mode's own events. */
export function isX01SoundEvent(event: string): boolean {
  return Object.hasOwn(soundEvents, event) && !/^(?:cricket_|around_|connect_four_|royale_|minigame_)/.test(event);
}

/** Score mode, optional name override, and muted events for X01 games. */
export function x01SoundPreferences(settings: SoundSettings) {
  const saved = jsonObject(settings._x01_sound);
  const muted = new Set(Array.isArray(saved.muted_events)
    ? saved.muted_events.filter((event): event is string => typeof event === "string" && isX01SoundEvent(event)) : []);
  // Existing mute lists predate these optional cues. Preserve silent boards on upgrade.
  if (!saved.board_effects_configured) {
    muted.add("x01_dart_impact");
    muted.add("x01_board_clear");
  }
  return {
    score_mode: typeof saved.score_mode === "string" && scoreModes.includes(saved.score_mode) ? saved.score_mode : "default",
    announce_darts: saved.announce_darts === true,
    player_names: typeof saved.player_names === "boolean" ? saved.player_names : null,
    muted_events: [...muted],
  };
}

/** Build the existing response consumed by the Sound tab and scorer. */
export async function buildSoundList(
  root: string, libraryDirectory: string, settings: SoundSettings, packs: ReadonlyMap<string, CallerPack>, classic: CallerPack,
) {
  const { id, events: defaults } = activeCaller(settings, packs, classic);
  const directory = "packs/" + id;
  const [scores, afterName, checkout, library, mixer] = await Promise.all([
    callerScores(root, directory + "/scores"), callerScores(root, directory + "/extras/after_name"),
    callerScores(root, directory + "/extras/checkout", true), soundFiles(root, libraryRelative, "library", libraryDirectory), alsaMixerState(),
  ]);
  const libraryById = new Map(library.map(file => [file.id, file]));
  const libraryChoices = jsonObject(settings._library_choices);
  const packChoices = jsonObject(jsonObject(settings._pack_choices)[id]);
  const events = await Promise.all(Object.entries(soundEvents).map(async ([event, labels]) => {
    const files = await callerEventFiles(root, id, event);
    const byId = new Map(files.map(file => [file.id, file]));
    const fallback = byId.get("pack:" + String(defaults[event] ?? extraDefaults[event] ?? "")) ??
      byId.get("pack:" + (factoryFiles[event] ?? "")) ?? null;
    const libraryId = "library:" + String(libraryChoices[event] ?? "");
    const saved = libraryById.has(libraryId) ? libraryId : packChoices[event];
    const choice = typeof saved === "string" && (saved === "" || saved === "*" || byId.has(saved) || libraryById.has(saved))
      ? saved : "default";
    return { ...labels, id: event, x01: isX01SoundEvent(event), files, selected: choice, default: fallback,
      playback: choice === "default" ? fallback : libraryById.get(choice) ?? byId.get(choice) ?? null };
  }));
  const tts = localTtsConfig(settings);
  const output = typeof settings._output === "string" && outputModes.includes(settings._output) ? settings._output : "auto";
  return {
    callers: [...packs.values()].map(({ id, name }) => ({ id, name })),
    caller: { id, scores, after_name_scores: afterName, checkout_scores: checkout },
    announce_player_names: afterName.length > 0 && legacyTruthy(jsonObject(settings._announce_player_names)[id]),
    name_tts_engine: tts.engine,
    name_tts_engines: ttsEngines,
    score_tts_voice: configuredScoreVoice(settings, tts),
    score_tts_voices: tts.voices,
    training_tts_voice: validTrainingVoice(settings._training_tts_voice) ? settings._training_tts_voice : "auto",
    training_tts_voices: localSpeechVoices(),
    output,
    volume: soundVolume(settings._volume) ?? 100,
    x01_sound: x01SoundPreferences(settings),
    display_sound: legacyTruthy(settings._display_sound),
    mixer,
    library,
    events,
  };
}
