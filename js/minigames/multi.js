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

// Group minigames of Dart Royale (2-8 participants), registered with js/minigames/core.js:
//   29 King of the Hill, 30 Bounty Hunter, 31 The Weakest Link, 32 Team Battle (coop, two teams), 33 Boss Battle (coop),
//   34 Minefield, 35 The Vault.
// The rules as implemented, the parameters, tie breaks, limits and the result that the host receives are in docs/minigames/multi.md.
//
// Conventions of this file: all state lives in m.data (JSON only), all randomness comes from the state counter (M.random* / M.shuffle),
// one thrower at a time (m.active), and the games take part of the generic life cycle of core.js (finish exactly once). A participant who
// leaves (forfeit) is removed from the game; the game goes on while it still makes sense, else the remaining side wins (or it is cancelled).
// Individual difficulty (m.assist[slot] = -1 / 0 / +1) is applied where it is natural; every game documents what it does with it.
(function (root) {
  "use strict";
  const M = typeof module !== "undefined" && module.exports ? require("./core.js") : root.Minigames;
  const { T } = M;

  const range = (n) => Array.from({ length: n }, (_, i) => i);
  /** Remove `value` from `list` (in place); returns its former index or -1. */
  function remove(list, value) {
    const i = list.indexOf(value);
    if (i >= 0) list.splice(i, 1);
    return i;
  }
  /** Darts of a turn: the base count, one more for an assist of +1, one less (at least 1) for -1. */
  const dartsOf = (base, assist) => Math.max(1, base + (assist > 0 ? 1 : assist < 0 ? -1 : 0));
  /** The part of a normalised dart that is shown (n, m) for the darts widget. */
  const plain = (d, tone) => (tone ? { n: d.n, m: d.m, tone } : { n: d.n, m: d.m });
  /** Slots of `slots` that have the highest `value(slot)` (all of them on a tie). */
  function topSlots(slots, value) {
    let best = -Infinity;
    let out = [];
    for (const slot of slots) {
      const v = value(slot);
      if (v > best) {
        best = v;
        out = [slot];
      } else if (v === best) out.push(slot);
    }
    return out;
  }
  /** Banked points per slot from the host context, or null when the host gave none. */
  const bankedOf = (m) => (m.context && Array.isArray(m.context.banked) ? m.context.banked : null);
  /** The number of one slot's banked points when it is known (finite), else null. */
  function bankedPoints(m, slot) {
    const banked = bankedOf(m);
    const v = banked ? Number(banked[slot]) : NaN;
    return Number.isFinite(v) ? Math.max(0, Math.floor(v)) : null;
  }
  /**
   * Wrap a forfeit handler for the contract of the games of this file: it returns true while the game goes on after the participant left
   * (core.js forfeit() should then not cancel it) and false when the game is over or cannot go on (the handler returned false, e.g. the
   * bounty target left, or the game is finished).
   */
  const goesOn = (fn) => (m, slot) => {
    const ok = fn(m, slot);
    return ok !== false && !m.done;
  };
  const common = {
    minPlayers: 2, maxPlayers: 8, difficulty: 1,
    input: { keypad: true, dartpad: true, camera: true, remote: true },
  };

  // ------------------------------------------------------------------ 29 King of the Hill
  /** Does result `a` beat result `b`? Higher segment multiplier, then higher score; a hit of the target always beats a miss of it. */
  const betterHit = (a, b) => a.rank > b.rank || (a.rank === b.rank && a.score > b.score);

  /** The current king: the earliest holder of the best result among the remaining participants (a tie keeps the king), or null. */
  function kingOf(s) {
    let king = null;
    for (const slot of s.alive) {
      const r = s.res[slot];
      if (r && (king === null || betterHit(r, s.res[king]))) king = slot;
    }
    return king;
  }

  /** The next participant of the queue starts a turn. */
  function kothTurn(m) {
    const s = m.data;
    m.active = s.queue[0];
    s.cur = [];
    s.left = dartsOf(m.params.darts, m.assist[m.active]);
  }

  /** The hill is decided: the king wins. */
  function kothFinish(m) {
    const s = m.data;
    const king = kingOf(s);
    const scores = {};
    s.alive.forEach((slot) => { if (s.res[slot]) scores[slot] = s.res[slot].score; });
    return M.finish(m, { winners: [king], scores, extra: { king, target: s.target }, note: T("{name} holds the hill", { name: m.names[king] }) });
  }

  const kingOfTheHill = {
    id: 29, key: "kingOfTheHill", name: "King of the Hill", category: "multi", art: "kingOfTheHill", minPlayers: 2, maxPlayers: 8, difficulty: 1,
    duration: 60, weight: 10, sounds: ["minigame_crown", "minigame_win"],
    summary: "The king defends a number. Beat the king's hit to take the hill.",
    rules: ["The first player is the king and throws at the shown number.", "Every challenger throws once. A better hit takes the hill: a higher ring wins, a hit beats a miss.", "A tie keeps the king. After the last challenger the king wins."],
    params: { darts: { type: "int", min: 1, max: 3, default: 1, label: "Darts per player (the best one counts)" } },

    /** The first participant is the king; one random number is the hill for the whole game. */
    init(m) {
      const alive = range(m.n);
      m.data = { target: M.randomNumber(m), alive, queue: alive.slice(), res: alive.map(() => null), cur: [], left: 1 };
      kothTurn(m);
    },

    /** A dart of the thrower. The visit ends after the configured number of darts; its best dart is the result of the player. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      s.cur.push(plain(d));
      s.left--;
      if (s.left > 0) return;
      let best = { rank: 0, score: 0 };
      for (const x of s.cur) {
        const hit = x.n === s.target ? { rank: M.MULT[x.m], score: x.n * M.MULT[x.m] } : { rank: 0, score: 0 };
        if (betterHit(hit, best)) best = hit;
      }
      s.res[slot] = { ...best, darts: s.cur };
      s.queue.shift();
      M.note(m, "visit", { slot, rank: best.rank });
      if (!s.queue.length) return kothFinish(m);
      kothTurn(m);
    },

    /** A leaving participant is out: the king is recomputed from the remaining results; the last one left wins. */
    forfeit(m, slot) {
      const s = m.data;
      if (remove(s.alive, slot) < 0) return;
      remove(s.queue, slot);
      s.res[slot] = null;
      if (s.alive.length === 1) return M.finish(m, { winners: [s.alive[0]], note: T("{name} left the game", { name: m.names[slot] }) });
      if (m.active !== slot) return;
      if (!s.queue.length) return kothFinish(m);
      kothTurn(m);
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const king = kingOf(s);
      const name = slot === null ? "" : m.names[slot];
      const tone = (x) => (x.n === s.target ? "good" : "bad");
      const rows = s.alive.filter((i) => s.res[i]).map((i) => ({ slot: i, darts: s.res[i].darts.map((x) => plain(x, tone(x))) }));
      if (slot !== null && s.cur.length) rows.push({ slot, darts: s.cur.map((x) => plain(x, tone(x))) });
      return {
        prompt: slot === null ? T("{name} holds the hill", { name: king === null ? "" : m.names[king] })
          : king === null ? T("{name} defends the hill: hit {n}", { name, n: s.target })
            : T("{name} challenges {king}: hit {n}", { name, king: m.names[king], n: s.target }),
        hint: T("A higher ring takes the hill. A tie keeps the king."),
        active: slot,
        slots: range(m.n).map((i) => ({ score: s.res[i] ? s.res[i].score : 0, tag: i === king ? T("King") : undefined, out: !s.alive.includes(i) })),
        widgets: [{ type: "target", label: T("Hit {n}!", { n: s.target }), n: s.target, m: "any", tone: "hot" }, { type: "darts", rows }],
        input: { dart: slot !== null },
      };
    },
  };

  // ------------------------------------------------------------------ 30 Bounty Hunter
  /** The leader = the slot with the most banked points (a tie: the first slot); slot 0 when the host gave no points. */
  function leaderOf(m) {
    let leader = 0;
    let best = -Infinity;
    range(m.n).forEach((slot) => {
      const v = bankedPoints(m, slot);
      if (v !== null && v > best) {
        best = v;
        leader = slot;
      }
    });
    return leader;
  }

  /** The next hunter starts a turn. */
  function bountyTurn(m) {
    const s = m.data;
    m.active = s.queue[0];
    s.cur = [];
    s.left = dartsOf(m.params.darts, m.assist[m.active]);
  }

  /** All hunters have thrown: split the bounty among the successful hunters (in throw order) and report it. */
  function bountyFinish(m) {
    const s = m.data;
    const hits = s.hunters.filter((slot) => s.hit[slot]);
    const transfers = [];
    if (hits.length) {
      const base = Math.floor(s.bounty / hits.length);
      const rest = s.bounty % hits.length;
      hits.forEach((to, i) => {
        const amount = base + (i < rest ? 1 : 0);
        if (amount > 0) transfers.push({ from: s.leader, to, amount });
      });
    }
    const scores = {};
    s.hunters.forEach((slot) => { scores[slot] = s.hit[slot] ? 1 : 0; });
    scores[s.leader] = -transfers.reduce((sum, t) => sum + t.amount, 0);
    const extra = { leader: s.leader, bounty: s.bounty, transfers, leaderHolds: hits.length === 0, hunters: s.hunters.slice() };
    if (!hits.length) return M.finish(m, { draw: true, scores, extra, note: T("Nobody claimed the bounty: {name} keeps the points", { name: m.names[s.leader] }) });
    return M.finish(m, { winners: hits, scores, extra, note: T("The bounty on {name} was claimed", { name: m.names[s.leader] }) });
  }

  const bountyHunter = {
    id: 30, key: "bountyHunter", name: "Bounty Hunter", category: "multi", art: "bountyHunter", minPlayers: 3, maxPlayers: 8, difficulty: 1,
    duration: 60, weight: 8, sounds: ["minigame_bounty", "minigame_win"],
    summary: "The leader carries a bounty. Hit your number to claim it.",
    rules: ["The player with the most points becomes the bounty target and does not throw.", "Every other player gets a dart at a random number of their own.", "Hit it to claim a share of the bounty. If nobody hits, the leader keeps all points."],
    params: {
      maxBounty: { type: "int", min: 1, max: 50, default: 5, label: "Maximum bounty (points)" },
      darts: { type: "int", min: 1, max: 3, default: 1, label: "Darts per hunter" },
      minMultiplier: { type: "int", min: 1, max: 3, default: 1, label: "Required ring (1 any, 2 double, 3 triple)" },
    },

    /** The leader is the target; every hunter gets a random number; the bounty is capped by maxBounty and the leader's banked points. */
    init(m) {
      const leader = leaderOf(m);
      const hunters = range(m.n).filter((slot) => slot !== leader);
      const targets = range(m.n).map(() => null);
      hunters.forEach((slot) => { targets[slot] = M.randomNumber(m); });
      const banked = bankedPoints(m, leader);
      m.data = {
        leader, hunters, queue: hunters.slice(), targets, hit: range(m.n).map(() => false), res: range(m.n).map(() => null), cur: [], left: 1,
        bounty: banked === null ? m.params.maxBounty : Math.min(m.params.maxBounty, banked),
      };
      bountyTurn(m);
    },

    /** A dart of the hunter: a hit of the personal number (with the required ring) claims the bounty and ends the turn early. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const hit = d.n === s.targets[slot] && d.mult >= m.params.minMultiplier;
      s.cur.push(plain(d));
      s.left--;
      if (hit) s.hit[slot] = true;
      if (!hit && s.left > 0) return;
      s.res[slot] = s.cur;
      s.queue.shift();
      M.note(m, "hunt", { slot, hit });
      if (!s.queue.length) return bountyFinish(m);
      bountyTurn(m);
    },

    /** A leaving hunter is dropped (no hit counts); the leaving leader cancels the game (default of core.js). */
    forfeit(m, slot) {
      const s = m.data;
      if (slot === s.leader) return false;
      if (remove(s.hunters, slot) < 0) return;
      remove(s.queue, slot);
      s.hit[slot] = false;
      s.res[slot] = null;
      if (!s.queue.length) return bountyFinish(m);
      if (m.active === slot) bountyTurn(m);
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = slot === null ? "" : m.names[slot];
      const n = slot === null ? null : s.targets[slot];
      const need = m.params.minMultiplier;
      const rows = s.hunters.filter((i) => s.res[i]).map((i) => ({ slot: i, darts: s.res[i].map((x) => plain(x, s.hit[i] && x.n === s.targets[i] ? "good" : "bad")) }));
      if (slot !== null && s.cur.length) rows.push({ slot, darts: s.cur.map((x) => plain(x, "bad")) });
      const widgets = [];
      if (n !== null) {
        widgets.push({ type: "target", label: need === 3 ? T("Hit a triple {n}!", { n }) : need === 2 ? T("Hit a double or triple {n}!", { n }) : T("Hit {n}!", { n }), n, m: need === 3 ? "T" : "any", tone: "hot" });
      }
      widgets.push({ type: "banner", text: T("Bounty on {name}: {amount} points", { name: m.names[s.leader], amount: s.bounty }), tone: "warn" }, { type: "darts", rows });
      return {
        prompt: slot === null ? T("The bounty hunt is over") : T("{name}: hit {n} to claim the bounty on {leader}", { name, n, leader: m.names[s.leader] }),
        hint: T("Hit your number to win a share of the bounty."),
        active: slot,
        slots: range(m.n).map((i) => ({
          score: bankedPoints(m, i) === null ? undefined : bankedPoints(m, i),
          tag: i === s.leader ? T("Bounty target") : undefined,
          out: i !== s.leader && !s.hunters.includes(i),
          text: s.hit[i] ? T("Claimed") : undefined,
        })),
        widgets,
        input: { dart: slot !== null },
      };
    },
  };

  // ------------------------------------------------------------------ 31 The Weakest Link
  /** Sort key of a visit for the elimination: total (with the assist bonus), then the last, second and first dart. Lower = weaker. */
  const linkKey = (m, slot, darts) => [darts.reduce((a, b) => a + b, 0) + m.assist[slot] * 10, darts[2], darts[1], darts[0]];
  /** Is key `a` weaker than key `b`? */
  function weakerKey(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
    return false;
  }

  /** A new round: every remaining player throws a visit of three darts. */
  function linkRound(m) {
    const s = m.data;
    s.queue = s.alive.slice();
    s.visits = range(m.n).map(() => null);
    s.cur = [];
    m.active = s.queue[0];
  }

  /** The decision after the round limit: the highest total over all rounds wins, a tie is a draw. */
  function linkFallback(m) {
    const s = m.data;
    const top = topSlots(s.alive, (slot) => s.totals[slot]);
    const scores = {};
    s.alive.forEach((slot) => { scores[slot] = s.totals[slot]; });
    if (top.length > 1) return M.finish(m, { draw: true, scores, extra: { out: s.out.slice() }, note: T("Round limit reached: a tie") });
    return M.finish(m, { winners: top, scores, extra: { out: s.out.slice() }, note: T("Round limit reached: the best total wins") });
  }

  /** All throwers of the round have thrown: the weakest one is out (ties: lowest last dart, second, first dart, then the earliest slot). */
  function linkEndRound(m) {
    const s = m.data;
    const throwers = s.alive.filter((slot) => s.visits[slot]);
    let weak = throwers[0];
    for (const slot of throwers) if (weakerKey(linkKey(m, slot, s.visits[slot]), linkKey(m, weak, s.visits[weak]))) weak = slot;
    const total = linkKey(m, weak, s.visits[weak])[0];
    remove(s.alive, weak);
    s.out.push(weak);
    s.last = { slot: weak, total, round: s.round };
    M.note(m, "out", { slot: weak });
    if (s.alive.length === 1) return linkWin(m, s.alive[0]);
    if (s.round >= m.params.maxRounds) return linkFallback(m);
    s.round++;
    linkRound(m);
  }

  /** The last player wins. */
  function linkWin(m, slot) {
    const s = m.data;
    return M.finish(m, { winners: [slot], scores: Object.fromEntries(range(m.n).map((i) => [i, s.totals[i]])), extra: { out: s.out.slice() }, note: T("{name} is the strongest link", { name: m.names[slot] }) });
  }

  const weakestLink = {
    id: 31, key: "weakestLink", name: "The Weakest Link", category: "multi", art: "weakestLink", minPlayers: 3, maxPlayers: 8, difficulty: 1,
    duration: 240, weight: 5, sounds: ["minigame_out", "minigame_win"],
    summary: "Three darts each. The lowest score is out until one player is left.",
    rules: ["Every remaining player throws three darts.", "The lowest total is eliminated. A tie goes to the lower last dart, then the earlier player.", "The last player standing wins."],
    params: { maxRounds: { type: "int", min: 2, max: 30, default: 10, label: "Maximum rounds" } },

    /** Everybody is in; round 1 starts with the first slot. */
    init(m) {
      m.data = { alive: range(m.n), round: 1, queue: [], visits: [], cur: [], totals: range(m.n).map(() => 0), out: [], last: null };
      linkRound(m);
    },

    /** A dart of the visit; after the third dart the next player throws, after the last one the round is evaluated. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      s.cur.push(d.score);
      if (s.cur.length < 3) return;
      s.visits[slot] = s.cur;
      s.totals[slot] += s.cur.reduce((a, b) => a + b, 0);
      s.cur = [];
      s.queue.shift();
      if (s.queue.length) m.active = s.queue[0];
      else linkEndRound(m);
    },

    /** A leaving player is out at once (the round goes on without a visit of the leaver); the last one left wins. */
    forfeit(m, slot) {
      const s = m.data;
      if (remove(s.alive, slot) < 0) return;
      remove(s.queue, slot);
      s.visits[slot] = null;
      if (s.alive.length === 1) return linkWin(m, s.alive[0]);
      if (m.active !== slot) return;
      s.cur = [];
      if (s.queue.length) m.active = s.queue[0];
      else linkEndRound(m);
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = slot === null ? "" : m.names[slot];
      const rows = s.alive.filter((i) => s.visits[i]).map((i) => ({ slot: i, darts: s.visits[i].map((v) => ({ n: v, m: "S", text: T("{points}", { points: v }) })) }));
      if (slot !== null && s.cur.length) rows.push({ slot, darts: s.cur.map((v) => ({ n: v, m: "S", text: T("{points}", { points: v }) })) });
      const widgets = [{ type: "darts", rows }];
      if (s.last) widgets.push({ type: "banner", text: T("{name} was the weakest link ({points} points)", { name: m.names[s.last.slot], points: s.last.total }), tone: "bad" });
      return {
        prompt: slot === null ? T("The weakest link is gone") : T("{name}: throw three darts", { name }),
        hint: T("Round {round}: the lowest total is out", { round: s.round }),
        active: slot,
        slots: range(m.n).map((i) => ({ score: s.totals[i], out: !s.alive.includes(i), text: s.visits[i] ? T("{points} this round", { points: s.visits[i].reduce((a, b) => a + b, 0) }) : undefined })),
        widgets,
        input: { dart: slot !== null },
      };
    },
  };

  // ------------------------------------------------------------------ 32 Team Battle
  /** The next thrower: teams alternate (team 0 first), the members of a team take turns. */
  function teamActive(m) {
    const s = m.data;
    const members = s.teams[s.team];
    m.active = members.length ? members[s.thrown[s.team] % members.length] : null;
  }

  /** The result: team `winner` (or -1 for a draw) with the teams as extra. */
  function teamFinish(m, winner, why) {
    const s = m.data;
    const scores = {};
    s.orig.forEach((members, t) => members.forEach((slot) => { scores[slot] = s.progress[t]; }));
    const extra = { winnerTeam: winner, teams: s.orig.map((slots, t) => ({ slots: slots.slice(), progress: s.progress[t], hits: s.hits[t], darts: s.thrown[t] })) };
    if (winner < 0) return M.finish(m, { draw: true, scores, extra, note: T("The teams are level") });
    return M.finish(m, { winners: s.teams[winner].slice(), scores, extra, note: why });
  }

  /** Both teams have thrown equally often: decide, or play on. */
  function teamRoundEnd(m) {
    const s = m.data;
    const done = s.progress.map((p) => p >= s.goal);
    if (done[0] || done[1]) {
      if (done[0] && done[1]) return teamFinish(m, s.hits[0] === s.hits[1] ? -1 : s.hits[0] > s.hits[1] ? 0 : 1, T("Both teams finished: the better rings decide"));
      return teamFinish(m, done[0] ? 0 : 1, (done[0] ? T("Team 1 completed all targets") : T("Team 2 completed all targets")));
    }
    if (s.thrown[0] >= m.params.maxThrows) {
      const winner = s.progress[0] !== s.progress[1] ? (s.progress[0] > s.progress[1] ? 0 : 1) : s.hits[0] !== s.hits[1] ? (s.hits[0] > s.hits[1] ? 0 : 1) : -1;
      return teamFinish(m, winner, T("Out of darts: the team with more targets wins"));
    }
    s.team = 0;
    teamActive(m);
  }

  const teamBattle = {
    id: 32, key: "teamBattle", name: "Team Battle", category: "coop", art: "teamBattle", minPlayers: 4, maxPlayers: 8, difficulty: 2,
    duration: 180, weight: 6, sounds: ["minigame_team", "minigame_win"],
    summary: "Two teams race to hit five random numbers in order.",
    rules: ["The players are split into two balanced teams.", "Both teams have the same numbers. A hit of the current number by any member counts.", "Teams and members alternate. The first team to hit all numbers wins."],
    params: {
      targets: { type: "int", min: 3, max: 10, default: 5, label: "Numbers to complete" },
      maxThrows: { type: "int", min: 10, max: 100, default: 40, label: "Darts per team" },
    },

    /** Random alternate split (the odd extra player joins the team with fewer banked points, else team 1) and the shared target list. */
    init(m) {
      const order = M.shuffle(m, range(m.n));
      const extra = m.n % 2 ? order.pop() : null;
      const a = [];
      const b = [];
      order.forEach((slot, i) => (i % 2 ? b : a).push(slot));
      if (extra !== null) {
        const sum = (list) => list.reduce((t, i) => t + (bankedPoints(m, i) || 0), 0);
        (sum(b) < sum(a) ? b : a).push(extra);
      }
      a.sort((x, y) => x - y);
      b.sort((x, y) => x - y);
      m.data = {
        teams: [a, b], orig: [a.slice(), b.slice()], targets: M.distinctNumbers(m, m.params.targets), goal: m.params.targets,
        progress: [0, 0], hits: [0, 0], thrown: [0, 0], team: 0, last: null,
      };
      teamActive(m);
    },

    /** A dart of the active member: a hit of the team's current number (assist +1: also its board neighbours) completes it. */
    dart(m, d) {
      const s = m.data;
      const t = s.team;
      const slot = m.active;
      const target = s.targets[s.progress[t]];
      const near = m.assist[slot] > 0 && d.n >= 1 && d.n <= 20 && M.boardDistance(d.n, target) <= 1;
      const hit = d.n === target || near;
      s.thrown[t]++;
      if (hit) {
        s.progress[t]++;
        s.hits[t] += d.mult;
      }
      s.last = { slot, team: t, hit, n: d.n, target };
      M.note(m, "team", { slot, team: t, hit });
      if (m.fair === false && s.progress[t] >= s.goal) return teamFinish(m, t, (t ? T("Team 2 completed all targets") : T("Team 1 completed all targets")));
      if (t === 0) {
        s.team = 1;
        return teamActive(m);
      }
      teamRoundEnd(m);
    },

    /** A leaving member is removed from the team; a team without members loses at once. */
    forfeit(m, slot) {
      const s = m.data;
      const t = s.teams.findIndex((members) => members.includes(slot));
      if (t < 0) return;
      remove(s.teams[t], slot);
      if (!s.teams[t].length) return teamFinish(m, 1 - t, T("{name} left the game", { name: m.names[slot] }));
      if (m.active === slot) teamActive(m);
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = slot === null ? "" : m.names[slot];
      const t = s.team;
      const n = slot === null ? null : s.targets[Math.min(s.progress[t], s.goal - 1)];
      const teamOf = (i) => s.orig.findIndex((members) => members.includes(i));
      return {
        prompt: slot === null ? T("The battle is over") : T("{name}: hit {n}", { name, n }),
        hint: T("Any member's hit of the current number counts for the team"),
        active: slot,
        slots: range(m.n).map((i) => ({ tag: T(teamOf(i) ? "Team 2" : "Team 1"), out: !s.teams[teamOf(i)].includes(i) })),
        widgets: [
          ...(n === null ? [] : [{ type: "target", label: T("Hit {n}!", { n }), n, m: "any", tone: "hot" }]),
          { type: "teams", teams: s.teams.map((slots, i) => ({ name: T(i ? "Team 2" : "Team 1"), slots: slots.slice(), progress: Math.min(s.progress[i], s.goal), goal: s.goal })) },
        ],
        input: { dart: slot !== null },
      };
    },
  };

  // ------------------------------------------------------------------ 33 Boss Battle
  /** A new round (everybody throws once), the draw order is the slot order. */
  function bossRound(m) {
    const s = m.data;
    s.queue = s.alive.slice();
    m.active = s.queue[0];
    s.target = M.randomNumber(m);
  }

  /** The result of the battle: contributions are the damage per slot, `extra.bossDefeated` tells the outcome. */
  function bossFinish(m, defeated, note) {
    const s = m.data;
    const contributions = Object.fromEntries(range(m.n).map((i) => [i, s.dmg[i]]));
    const extra = { bossDefeated: defeated, hp: s.hp, maxHp: s.max, throws: s.thrown };
    if (defeated) return M.finish(m, { winners: s.alive.slice(), losers: range(m.n).filter((i) => !s.alive.includes(i)), scores: contributions, contributions, extra, note });
    return M.finish(m, { winners: [], losers: range(m.n), scores: contributions, contributions, extra, note });
  }

  const bossBattle = {
    id: 33, key: "bossBattle", name: "Boss Battle", category: "coop", art: "bossBattle", minPlayers: 2, maxPlayers: 8, difficulty: 2,
    duration: 180, weight: 7, sounds: ["minigame_boss", "minigame_win"],
    summary: "Everybody fights one boss together. Hit the shown number to hurt it.",
    rules: ["Players take turns with one dart at a random number.", "A hit of the number hurts the boss: single 1, double 2, triple 3.", "Defeat the boss before the darts run out. The reward is shared by damage."],
    params: {
      bossHp: { type: "int", min: 5, max: 100, default: 20, label: "Boss health" },
      maxThrows: { type: "int", min: 6, max: 300, default: 60, label: "Darts in total" },
    },

    /** The boss starts with full health; every dart gets a fresh random number. */
    init(m) {
      m.data = { hp: m.params.bossHp, max: m.params.bossHp, alive: range(m.n), queue: [], dmg: range(m.n).map(() => 0), thrown: 0, target: 1, last: null };
      bossRound(m);
    },

    /** A dart: a hit of the number deals mult + assist (at least 0) damage, capped by the remaining health. A miss of the number does nothing. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const hit = d.n === s.target;
      const damage = hit ? Math.min(s.hp, Math.max(0, d.mult + m.assist[slot])) : 0;
      s.hp -= damage;
      s.dmg[slot] += damage;
      s.thrown++;
      s.last = { slot, damage, hit };
      M.note(m, "damage", { slot, damage });
      if (s.hp <= 0) return bossFinish(m, true, T("The boss is defeated"));
      s.queue.shift();
      const fair = m.fair !== false;
      const roundDone = !s.queue.length;
      if (s.thrown >= m.params.maxThrows && (!fair || roundDone)) return bossFinish(m, false, T("The boss survived"));
      if (roundDone) return bossRound(m);
      m.active = s.queue[0];
      s.target = M.randomNumber(m);
    },

    /** A leaving participant stops fighting (and gets no reward); the others go on. Nobody left: the game is cancelled. */
    forfeit(m, slot) {
      const s = m.data;
      if (remove(s.alive, slot) < 0) return;
      if (!s.alive.length) return false;
      remove(s.queue, slot);
      if (m.active !== slot) return;
      if (!s.queue.length) {
        if (s.thrown >= m.params.maxThrows) return bossFinish(m, false, T("The boss survived"));
        return bossRound(m);
      }
      m.active = s.queue[0];
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = slot === null ? "" : m.names[slot];
      return {
        prompt: slot === null ? (s.hp <= 0 ? T("The boss is defeated") : T("The boss survived")) : T("{name}: hit {n}", { name, n: s.target }),
        hint: T("Single 1, double 2, triple 3 damage. {left} darts left", { left: Math.max(0, m.params.maxThrows - s.thrown) }),
        active: slot,
        slots: range(m.n).map((i) => ({ score: s.dmg[i], out: !s.alive.includes(i) })),
        widgets: [
          ...(slot === null ? [] : [{ type: "target", label: T("Hit {n}!", { n: s.target }), n: s.target, m: "any", tone: "hot" }]),
          { type: "boss", hp: s.hp, max: s.max, name: T("The Boss"), ...(s.last ? { last: { slot: s.last.slot, damage: s.last.damage } } : {}) },
        ],
        input: { dart: slot !== null },
      };
    },
  };

  // ------------------------------------------------------------------ 34 Minefield
  const MAX_MINES = 18;

  /** Another random board number becomes forbidden (nothing once MAX_MINES are placed). */
  function addMine(m) {
    const s = m.data;
    if (s.mines.length >= MAX_MINES) return;
    s.mines.push(M.pick(m, range(20).map((i) => i + 1).filter((n) => !s.mines.includes(n))));
  }

  /** The new round starts with all surviving players. */
  function mineRound(m) {
    const s = m.data;
    s.queue = s.alive.slice();
    s.dying = [];
    m.active = s.queue[0];
  }

  /** The decision when the round ends: one survivor wins; nobody left: the best safe points of those who fell in this round; the limit: best points. */
  function mineEndRound(m) {
    const s = m.data;
    const scores = Object.fromEntries(range(m.n).map((i) => [i, s.pts[i]]));
    const extra = { safeThrows: s.safe.slice(), out: s.out.slice(), rounds: s.round };
    const decide = (pool, why, tieWhy) => {
      const top = topSlots(pool, (slot) => s.pts[slot]);
      return top.length === 1 ? M.finish(m, { winners: top, scores, extra, note: why }) : M.finish(m, { draw: true, scores, extra, note: tieWhy });
    };
    if (s.alive.length === 1) return M.finish(m, { winners: s.alive.slice(), scores, extra, note: T("{name} is the last survivor", { name: m.names[s.alive[0]] }) });
    if (!s.alive.length) return decide(s.dying, T("Everybody fell in the same round: the most safe points win"), T("Everybody fell in the same round: a tie"));
    if (s.round >= m.params.maxRounds) return decide(s.alive, T("Round limit reached: the most safe points win"), T("Round limit reached: a tie"));
    s.round++;
    mineRound(m);
  }

  /** The turn of the active player is over; continue with the next one, or decide. */
  function mineAdvance(m) {
    const s = m.data;
    s.queue.shift();
    if (m.fair === false && s.alive.length === 1) return mineEndRound(m);
    if (!s.queue.length) return mineEndRound(m);
    m.active = s.queue[0];
  }

  const minefield = {
    id: 34, key: "minefield", name: "Minefield", category: "multi", art: "minefield", minPlayers: 2, maxPlayers: 8, difficulty: 2,
    duration: 90, weight: 8, sounds: ["minigame_mine", "minigame_win"],
    summary: "Stay away from the forbidden numbers. Every safe throw adds another one.",
    rules: ["Some numbers are forbidden. Hitting one or missing the board eliminates you.", "Every safe throw makes another number forbidden. The bull is always safe.", "The last player standing wins."],
    params: {
      mines: { type: "int", min: 3, max: 10, default: 5, label: "Forbidden numbers at the start" },
      maxRounds: { type: "int", min: 3, max: 50, default: 15, label: "Maximum rounds" },
    },

    /** The first forbidden numbers are drawn; assist +1 gives a second life. */
    init(m) {
      const mines = M.distinctNumbers(m, m.params.mines);
      m.data = {
        mines, alive: range(m.n), queue: [], dying: [], round: 1, lives: m.assist.map((a) => (a > 0 ? 2 : 1)), safe: range(m.n).map(() => 0), pts: range(m.n).map(() => 0), out: [], last: null,
      };
      mineRound(m);
    },

    /** A dart: a miss or a forbidden number costs a life (out at 0), anything else is safe (points, and a new forbidden number). */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const mine = d.n >= 1 && d.n <= 20 && s.mines.includes(d.n);
      if (d.n === 0 || mine) {
        s.lives[slot]--;
        s.last = { slot, n: d.n, kind: mine ? "mine" : "miss" };
        if (s.lives[slot] <= 0) {
          remove(s.alive, slot);
          s.dying.push(slot);
          s.out.push(slot);
        }
      } else {
        s.safe[slot]++;
        s.pts[slot] += d.score;
        addMine(m);
        s.last = { slot, n: d.n, kind: "safe" };
      }
      M.note(m, "mine", { slot, kind: s.last.kind });
      mineAdvance(m);
    },

    /** A leaving player is eliminated; the last one left wins. */
    forfeit(m, slot) {
      const s = m.data;
      if (remove(s.alive, slot) < 0) return;
      s.out.push(slot);
      if (s.alive.length === 1) return M.finish(m, { winners: [s.alive[0]], note: T("{name} left the game", { name: m.names[slot] }) });
      remove(s.queue, slot);
      if (m.active !== slot) return;
      if (s.queue.length) m.active = s.queue[0];
      else mineEndRound(m);
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = slot === null ? "" : m.names[slot];
      const items = range(20).map((i) => {
        const n = i + 1;
        return { n, state: s.last && s.last.kind === "mine" && s.last.n === n ? "mine" : s.mines.includes(n) ? "forbidden" : "normal" };
      });
      const multi = m.assist.some((a) => a > 0);
      return {
        prompt: slot === null ? T("The minefield is cleared") : T("{name}: stay away from the mines", { name }),
        hint: T("A forbidden number or a miss eliminates you. The bull is safe."),
        active: slot,
        slots: range(m.n).map((i) => ({ score: s.safe[i], out: !s.alive.includes(i), ...(multi ? { lives: Math.max(0, s.lives[i]), maxLives: m.assist[i] > 0 ? 2 : 1 } : {}) })),
        widgets: [{ type: "numbers", mode: "ring", items, center: T("{count} mines", { count: s.mines.length }) }],
        input: { dart: slot !== null },
      };
    },
  };

  // ------------------------------------------------------------------ 35 The Vault
  /** How close a thrown number is to the current digit: "hot" (within 2 places on the board), "warm" (within 5) or "cold"; null without a number. */
  function vaultLevel(n, digit) {
    if (n === 0) return null;
    if (n > 20) return "cold";
    const dist = M.boardDistance(n, digit);
    return dist <= 2 ? "hot" : dist <= 5 ? "warm" : "cold";
  }

  /** The darts are used up: most opened locks wins, a tie (also nobody) is a draw. */
  function vaultFallback(m) {
    const s = m.data;
    const top = topSlots(s.alive, (slot) => s.opened[slot]);
    const scores = Object.fromEntries(range(m.n).map((i) => [i, s.opened[i]]));
    const extra = { unlocked: s.index, code: s.code.slice() };
    if (top.length === 1 && s.opened[top[0]] > 0) return M.finish(m, { winners: top, scores, extra, note: T("Out of darts: the most opened locks win") });
    return M.finish(m, { draw: true, scores, extra, note: T("Out of darts: the vault stays closed") });
  }

  const theVault = {
    id: 35, key: "theVault", name: "The Vault", category: "multi", art: "theVault", minPlayers: 2, maxPlayers: 8, difficulty: 2,
    duration: 150, weight: 6, sounds: ["minigame_vault", "minigame_win"],
    summary: "Crack the hidden combination. Whoever opens the last lock wins.",
    rules: ["The vault has hidden numbers. Players take turns throwing one dart.", "Hitting the number of the current lock opens it. Hot and cold hints show how close you are.", "Whoever opens the last lock wins the jackpot."],
    params: {
      digits: { type: "int", min: 2, max: 5, default: 3, label: "Locks in the combination" },
      maxThrows: { type: "int", min: 10, max: 300, default: 90, label: "Darts in total" },
      hints: { type: "bool", default: true, label: "Hot / cold hints" },
    },

    /** A hidden combination of different board numbers (kept in the state, never shown before it is opened). */
    init(m) {
      const alive = range(m.n);
      m.data = { code: M.distinctNumbers(m, m.params.digits), index: 0, alive, pos: 0, opened: alive.map(() => 0), thrown: 0, hint: null };
      m.active = alive[0];
    },

    /** A dart of the player: the current digit opens on a hit (assist +1: also on a board neighbour); the last digit wins. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const digit = s.code[s.index];
      const hit = d.n >= 1 && d.n <= 20 && (d.n === digit || (m.assist[slot] > 0 && M.boardDistance(d.n, digit) <= 1));
      s.thrown++;
      if (hit) {
        s.opened[slot]++;
        s.index++;
        s.hint = { slot, n: d.n, level: "open", lock: s.index };
        M.note(m, "open", { slot, lock: s.index });
        if (s.index >= s.code.length) {
          return M.finish(m, { winners: [slot], scores: Object.fromEntries(range(m.n).map((i) => [i, s.opened[i]])), extra: { code: s.code.slice(), unlocked: s.index, openedBy: slot }, note: T("{name} opened the vault", { name: m.names[slot] }) });
        }
      } else {
        s.hint = { slot, n: d.n, level: m.params.hints ? vaultLevel(d.n, digit) : null };
      }
      if (s.thrown >= m.params.maxThrows) return vaultFallback(m);
      s.pos = (s.pos + 1) % s.alive.length;
      m.active = s.alive[s.pos];
    },

    /** A leaving player is dropped; the last one left opens the vault by default (wins). */
    forfeit(m, slot) {
      const s = m.data;
      const i = remove(s.alive, slot);
      if (i < 0) return;
      if (s.alive.length === 1) return M.finish(m, { winners: [s.alive[0]], note: T("{name} left the game", { name: m.names[slot] }) });
      if (i < s.pos) s.pos--;
      if (s.pos >= s.alive.length) s.pos = 0;
      m.active = s.alive[s.pos];
    },

    /** Show the active lock and the last dart's feedback. Reveal the full code in the result. */
    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = slot === null ? "" : m.names[slot];
      const digits = s.code.map((n, i) => (m.done || i < s.index ? n : null));
      const widgets = [{ type: "vault", digits, index: Math.min(s.index, s.code.length - 1), opened: s.index }];
      const h = s.hint;
      if (h && h.level) {
        const who = { name: m.names[h.slot], n: h.n };
        widgets.push(h.level === "open" ? { type: "banner", text: T("{name} opened lock {lock}!", { name: m.names[h.slot], lock: h.lock }), tone: "good" }
          : {
            type: "banner",
            text: h.level === "hot" ? T("{name}: {n} is hot. The target is 1 or 2 wedges away.", who)
              : h.level === "warm" ? T("{name}: {n} is warm", who) : T("{name}: {n} is cold", who),
            tone: h.level === "cold" ? "bad" : "warn",
          });
      }
      return {
        prompt: slot === null ? T(s.index === s.code.length ? "The vault is open" : "The vault stays closed")
          : T("{name}: open lock {lock} of {count}", { name, lock: s.index + 1, count: s.code.length }),
        hint: m.params.hints ? T("Hit the hidden number. Hot and cold tell you how close you are.") : T("Hit the hidden number to open the lock."),
        active: slot,
        slots: range(m.n).map((i) => ({ score: s.opened[i], out: !s.alive.includes(i) })),
        widgets,
        input: { dart: slot !== null },
      };
    },
  };

  [kingOfTheHill, bountyHunter, weakestLink, teamBattle, bossBattle, minefield, theVault].forEach((game) => M.register({ ...common, ...game, forfeit: goesOn(game.forfeit), input: { ...common.input, ...(game.input || {}) } }));
})(typeof window !== "undefined" ? window : globalThis);
