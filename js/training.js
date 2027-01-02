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

// Start-page Training tab. Read finished X01 evidence on selection only. Practice never enters a match queue.
(() => {
  "use strict";
  const $ = id => document.getElementById("tr-" + id);
  const tab = document.getElementById("tab-training");
  const pane = document.getElementById("pane-training");
  const starter = window.TrainingStarter;
  const plans = window.TrainingPlan;
  const progress = window.TrainingProgress;
  const t = window.DartScoratorLanguage.text;
  const esc = window.TournamentView.esc;
  const h = (source, values) => esc(t(source, values));
  const fmt = n => n == null ? "—" : n.toLocaleString(document.documentElement.lang, { maximumFractionDigits: 1 });
  const api = query => window.DartScoratorApi.requestJson("training" + query, 7000);
  const prefix = "dartscorator.starter.v1.";
  const memory = new Map();
  let rosterRequest = 0, practice = {};
  let player = "0", session = null, screen = "home", request = 0, volatile = false;
  const active = () => tab.classList.contains("active");
  const name = () => $("player").selectedOptions[0]?.textContent || t("Guest");

  const coach = window.TrainingCoach.create(voiceState);

  /** Reflect the player's preference separately from a temporary mute or unavailable engine. */
  function voiceState(silent = false) {
    const enabled = practice.spoken === true;
    const button = $("voice");
    $("speech").checked = enabled;
    button.setAttribute("aria-pressed",String(enabled));
    button.dataset.silent = String(silent);
    button.firstElementChild.className = "fas " + (enabled && !silent ? "fa-volume-up" : "fa-volume-mute");
    button.setAttribute("aria-describedby","tr-speech-info");
    button.title = t(silent ? "Voice unavailable. Check Settings → Training and master volume." : "Spoken coaching");
    $("speech-info").textContent = silent ? button.title :
      t("Choose your voice in Settings → Training.");
  }

  /** Save opt-in per profile. A live toggle may announce the current task without entering a dart. */
  function toggleVoice(enabled) {
    coach.reset();
    practice.spoken = enabled;
    voiceState();
    persist();
    if (screen === "live") update();
  }
  $("speech").onchange = () => toggleVoice($("speech").checked);
  $("voice").onclick = () => dual.selected() ? dual.toggleVoice() : toggleVoice(!practice.spoken);
  window.addEventListener("pagehide",coach.reset);
  document.addEventListener("visibilitychange",() => { if (document.hidden) coach.reset(); });

  /** Keep practice isolated per directory ID. Anonymous practice lasts only for this tab. */
  function store(key, value) {
    if (value !== undefined) memory.set(key, value);
    try {
      const storage = ["0","guest2","pair-tab","pair-mode"].includes(key) ? sessionStorage : localStorage;
      if (value !== undefined) storage.setItem(prefix + key, JSON.stringify(value));
      else return JSON.parse(storage.getItem(prefix + key));
    } catch {
      volatile = true;
      return memory.get(key);
    }
  }

  /** Persist the effective cursor and redo suffix together, including an unconfirmed final dart. */
  function persist() {
    store(player, { session, practice, previousPlan, recentSingle, results, last: results.starter });
    store("player", player);
  }

  /** Localisable exercise titles, score rules and optional fixed visit labels. */
  const exercises = {
    starter: ["Three targets", "Three darts per number. Any multiplier counts as one hit.", starter.targets],
    minimum: ["Minimum Score", "Score at least 40 per visit. Beat your longest streak.", ["40+", "40+", "40+"]],
    first: ["First Blood", "Throw all three darts. Only the first dart of each visit scores.", ["1", "1", "1"]],
    nine: ["Nine Darts", "Score as many points as possible in nine darts.", ["1–3", "4–6", "7–9"]],
    ladder: ["Checkout Ladder", "Start at 32. Finish in one visit to go up 2, otherwise go down 2.", ["32", "±2", "±2"]],
    safe: ["No Bust", "One visit per finish. Count checkouts and bust-free visits separately.", [32,40,50]],
    weak: ["Weak Spot", "Aim for the displayed number for three darts. Any multiplier counts."],
    double: ["Double Trouble", "Throw three darts at each double. Only exact doubles count."],
    triple: ["Triple Master", "Throw three darts at each triple. Only exact triples count."],
    beat: ["Beat Yourself", "Beat your average points per visit over three visits."],
    pressure: ["Pressure Cooker", "Finish 61 in three visits. The simulated opponent advances after each visit. A bust restores your starting score."],
    neighbour: ["Neighbour Trouble", "Three darts per number. Score +1 on target, −1 on either adjacent number and zero elsewhere."],
    consistency: ["Consistency King", "Build the longest streak of visits scoring 40 or more."],
    clock: ["Around the Clock", "Hit 1 through 20 in order. Any multiplier advances the target immediately. Stop when you hit 20 or use all 30 darts."],
    adaptive: ["Adaptive Doubles", "Three darts per double. Practise less successful doubles and a rotating third target. Only exact hits count."],
    sprint: ["Scoring Sprint", "Score as many points as possible in 30 darts."],
    rescue: ["Checkout Rescue", "One visit per finish. A bust ends the attempt."],
    best: ["Personal Best", "Beat your highest nine-dart total in this exercise."],
    switch: ["Switch Master", "Aim at 20, 19 and 18 in that order every visit. Any multiplier counts."],
    bull: ["Bull Challenge", "Score one point for outer bull and two for inner bull."],
    sudden: ["Sudden Death", "Reach 30, then 40, then 50 points. Stop on the first failed visit or after three visits."],
  };
  const metrics = {
    minimum: "Visits below 40 rose from {before} to {now}.",
    first: "Your first dart averaged {now} points versus {before} for darts two and three.",
    nine: "Your first three visits averaged {now} points versus {before} in later visits.",
    ladder: "You finished {now} visits from 32, down from {before}.",
    safe: "Busts on reachable finishes rose from {before} to {now}.",
  };
  let reportData = null, results = {};

  /** Show the two measured samples with their own denominators, in the player's language. */
  function explanation(item) {
    const rate = !["nine","first"].includes(item.drill);
    const value = s => rate ? s.total + "/" + s.visits : fmt(s.total / s.visits);
    return t(metrics[item.drill], { now: value(item.observed), before: value(item.reference) });
  }

  /** Render the actual comparison, including the game and sample counts on each side. */
  function evidence(item) {
    const rate = !["nine","first"].includes(item.drill);
    const sample = s => [t("{n} games", { n:s.games }), t("{n} visits", { n:s.visits }),
      rate ? fmt(100 * s.total / s.visits) + "%" : t("{n} points", {n:fmt(s.total/s.visits)})].join(" · ");
    const labels = rate ? ["Recent","Earlier results"] : item.drill === "first" ? ["Dart 1","Darts 2–3"] : ["Visits 1–3","Later visits"];
    const context = [name(), item.type, t("Straight in"), t(item.rule + " out"), $("period").selectedOptions[0].textContent];
    return `<small>${esc(context.join(" · "))}</small><p>${esc(explanation(item))}</p>
      <div>${h(labels[0])} · ${esc(sample(item.observed))}</div>
      <div>${h(labels[1])} · ${esc(sample(item.reference))}</div>
      <small>${h("Gap")} · ${h(rate ? "{n} percentage points" : "{n} points", {n:fmt(item.gap)})}
      · ${h(item.strength === "extended" ? "Larger sample" : "Standard sample")}</small>`;
  }

  /** Keep in-progress plans independent from period filters and match-data refreshes. */
  let minutes = 10, shuffled = false, edited = null, previousPlan = null, recentSingle = null;
  const roles = {warm:"Warm-up", focus:"Focus", close:"Closing challenge",
    combined:"Warm-up to challenge", challenge:"Focus and challenge"};

  /** A draft is resumed verbatim. Otherwise honour swaps before generating from current evidence. */
  function recommendation() {
    return session || (edited ? {plan:edited} : plans.recommend(minutes,reportData,practice));
  }

  /** Show the frozen rotation without implying that a score was an attempted field. */
  function sequenceFor(item) {
    const id = item.drill;
    if (["weak","double","adaptive","triple","neighbour","rescue"].includes(id)) {
      const prefix = id === "triple" ? "T" : starter.exact.includes(id) ? "D" : "";
      return starter.rotation(item).map(n=>prefix+n);
    }
    if (["minimum","consistency"].includes(id)) return Array(3).fill((item.floor || 40)+"+");
    if (id === "sudden") return ["30+","40+","50+"];
    return exercises[id][2] || [];
  }

  /** Display the actual finish condition before a single exercise begins. */
  function budgetText(id) {
    if (starter.checkoutDrills.includes(id) || id === "sudden") return t("Up to 9 darts");
    if (id === "clock") return t("Up to 30 darts");
    return t("{n} darts", {n:starter.maxDarts(id)});
  }

  /** Include the physical targets, personal goal and out rule before starting. */
  function instructions(item) {
    const id = item.drill;
    const out = starter.checkoutDrills.includes(id) ? t(item.rule + " out") + " · " : "";
    const fields = ["starter","weak","neighbour","safe","rescue",...starter.exact].includes(id) ?
      sequenceFor(item).join(" → ") + " · " : "";
    if (id === "minimum" || id === "consistency") {
      const level = practice.progress?.levels[id];
      const rule = t(id === "minimum" ? "Score at least {n} per visit. Beat your longest streak." :
        "Build the longest streak of visits scoring {n} or more.", {n:item.floor || 40});
      return !session && level?.change && level.floor === item.floor ?
        rule + " " + t("After three sessions: {before} → {now}.", {before:level.floor-level.change,now:level.floor}) : rule;
    }
    let goal = "";
    if (id === "beat" || id === "best") goal = " " + (item.baseline == null ? t("Set a baseline this round.") :
      t("Goal: beat {n} points.", {n:fmt(item.baseline/(id==="beat" ? 3 : 1))}));
    return fields + out + t(exercises[id][1]) + goal;
  }

  /** Offer all 20 exercises with their score and stop rules, plus the original starter below. */
  function library() {
    $("library").hidden = !!session;
    $("paused").hidden = !session;
    if (session) return;
    const group = $("group").value;
    const groups = {
      aim:["weak","double","triple","neighbour","clock","adaptive","switch","bull"],
      score:["first","minimum","beat","consistency","sprint","best","nine","sudden"],
      finish:["ladder","pressure","rescue","safe"],
    };
    $("single").innerHTML = Object.entries(groups).filter(([id])=>group === "all" || group === id)
      .map(([id,drills])=>`<section><h3>${h({aim:"Accuracy",score:"Scoring",finish:"Finishing"}[id])}</h3>` +
        drills.map(drill=>`<article><div><h4>${h(exercises[drill][0])}</h4>
          <small>${esc(budgetText(drill))}</small><p>${esc(instructions(single(drill)))}</p></div>
          <button class="btn btn-outline-success" data-single="${drill}" aria-label="${h("Practise {name}", {name:t(exercises[drill][0])})}">${h("Start")}</button></article>`).join("")+"</section>").join("");
  }

  /** A planned visit budget is an upper bound when a win or missed threshold ends the round. */
  function visitBudget(blocks) {
    const canEndEarly = blocks.some(item => ["sudden","pressure"].includes(item.drill));
    const n = blocks.reduce((sum,item)=>sum+item.repeats*3,0);
    return t(canEndEarly ? "Up to {n} visits" : "{n} visits", {n});
  }

  /** Render one compact sequence and optional controls. Swapping keeps the same number of visits. */
  function showBlocks(plan, reasons) {
    const blocks = plan?.blocks || [];
    $("duration").hidden = !!session;
    $("custom-wrap").hidden = !!session || $("minutes").value !== "custom";
    $("options").hidden = !plan;
    $("options").querySelector("summary").textContent = t(session ? "Session rules" : "Rules and swaps");
    $("blocks").innerHTML = blocks.map((item, index) => {
      const reason = reasons.find(r=>r.drill === item.drill && r.kind !== "rotation");
      const role = t(roles[item.role]);
      const name = t(exercises[item.drill][0]);
      const options = starter.short.map(id =>
        `<option value="${id}"${item.drill === id ? " selected" : ""}>${h(exercises[id][0])}</option>`).join("");
      return `<section><label><strong>${index+1} · ${esc(role)}</strong>
        ${session ? esc(name) : `<select class="form-select" data-swap="${index}">${options}</select>`}</label>
        <p>${esc(visitBudget([item]))} · ${esc(instructions(item))}</p>
        ${reason ? `<small>${esc(focusReason(reason,item))}</small>` : ""}</section>`;
    }).join("");
    $("reset").hidden = !edited || !!session;
    $("draft").hidden = !session;
    library();
    $("repeat-plan").hidden = !!session || !previousPlan;
  }

  /** Use the matched out rule for a single recommended exercise, otherwise default to Double Out. */
  function single(drill) {
    return starter.personalise(reportData?.priorities.find(item => item.drill === drill) || {drill,rule:"Double"},practice);
  }

  const historyView = window.TrainingProgressView({$,t,h,fmt,esc,exercises,instructions,start,single});

  /** Explain the actual focus, using counts from the selected matches or confirmed practice. */
  function focusReason(reason, item, owner = practice) {
    if (!reason.kind) return explanation(reason);
    if (reason.kind === "rotation") return t(owner.progress.completed.length ?
      "This time, the plan favours a less recent exercise." : "Start with a balanced plan. Your next session will use your results.");
    if (reason.kind === "accuracy") return t("You hit {target} on {hits} of {tries} darts in your last three sessions on that target.",
      {target:(item.drill === "adaptive" ? "D" : "")+reason.field,hits:reason.hits,tries:reason.tries});
    const p = reason.profile;
    const context = p.type + " · " + t(p.rule+" out") + " · ";
    if (reason.kind === "finish") return context + t("You finished {wins} of {attempts} visits from {start}. Practise {targets}.",
      {...p.recurring[0],targets:item.fields.join(" → ")});
    if (reason.kind === "bust") return context + t("You went bust on {total} of {visits} reachable finishes.",p.busts);
    return context + t("{low} of {visits} scoring visits were below {cutoff}. Your median was {median}.",
      {visits:p.visits,median:fmt(p.median),low:reason.kind === "spread" ? p.low : p.under40,
        cutoff:reason.kind === "spread" ? p.cutoff : 40});
  }

  /** Render the primary action and direct links to other supported priorities. */
  function showPlan() {
    const choice = recommendation();
    const definition = choice.plan;
    const run = session?.plan ? plans.progress(session) : null;
    const plan = run?.item || (definition ? definition.blocks.find(item=>item.role === "focus") || definition.blocks.at(-1) : choice);
    const [title] = exercises[plan.drill];
    const sequence = sequenceFor(plan);
    const checkout = starter.checkoutDrills.includes(plan.drill);
    const focus = plan.drill !== "starter";
    $("random").hidden = !!session;
    const label = t(session ? "Resume training" : "Start training");
    $("start").querySelector("span").textContent = label;
    pane.querySelectorAll(".tr-practise").forEach(button => { button.textContent = label; });
    const reasons = choice.reasons || [];
    $("title").textContent = t(title);
    $("caption").textContent = t(session ? "Resume training" : edited ? (shuffled ? "Random training" : "Custom session") :
      reasons.some(r=>r.kind !== "rotation") ? "Recommended practice" : "Balanced session");
    $("budget").textContent = definition ? visitBudget(definition.blocks) : budgetText(plan.drill);
    $("estimate").textContent = t("About {n} min", {n:definition?.minutes || (starter.maxDarts(plan.drill) === 30 ? 7 : 2)});
    $("reason").textContent = run?.item ? t("Round {n} of {total}", {n:run.completed.length+1, total:plans.budget(definition.minutes)}) +
      " · " + instructions(plan) : session ? t("Continue where you paused.") : edited ? instructions(plan) :
      focusReason(reasons[0],plan) + (plan.floor ? " " + t("Aim for {n} per visit.",{n:plan.floor+"+"}) : "");
    const list = pane.querySelector(".tr-sequence");
    list.hidden = !definition && !sequence.length;
    list.classList.toggle("tr-plan", !!definition);
    list.innerHTML = definition ? definition.blocks.map((item, index) =>
      `<li${index === run?.index ? ' aria-current="step"' : ""}><span>${h(roles[item.role])}</span><strong>${h(exercises[item.drill][0])}</strong>
      <span>${esc(visitBudget([item]))}</span></li>`).join("") : sequence.map((target, i) =>
      `<li><strong>${target}</strong><span>${h("Visit {n}", { n: i + 1 })}</span></li>`).join("");
    pane.querySelector(".tr-rule").textContent = definition ?
      t("Each round lasts up to three visits. Take your time.") : instructions(plan);
    showBlocks(definition,reasons);
    historyView.render(practice.progress,player,session);
    const priorities = reportData?.priorities || [];
    $("priorities").hidden = !priorities.length;
    $("priorities").innerHTML = priorities.length ? `<h3>${h("Practice priorities")}</h3><div class="tr-findings">` +
      priorities.map((item, i) => `<article><h4>${i+1} · ${h(exercises[item.drill][0])}</h4>
        ${evidence(item)}<p>${esc(instructions(single(item.drill)))}</p>
        ${session ? "" : `<button class="btn btn-outline-success" data-focus="${i}">${h("Practise {name}", {name:t(exercises[item.drill][0])})}</button>`}
      </article>`).join("") + "</div>" : "";
    const lastDrill = recentSingle || plan;
    const last = results[starter.identity(lastDrill)];
    const activePlan = session?.plan;
    const recent = !recentSingle && previousPlan?.scores;
    const finished = run?.completed.length || 0;
    $("last").innerHTML = activePlan
      ? `<b>${finished} / ${plans.budget(activePlan.minutes)}</b><p>${h("Rounds completed")}</p>`
      : !session && recent ? `<b>${h("{n} visits", {n:recent.reduce((sum,row)=>sum+(row.visits || 3),0)})}</b><p>${h("Last session")} · ${h(exercises[previousPlan.plan.blocks.at(-1).drill][0])} · ${esc(outcome(previousPlan.plan.blocks.at(-1),recent.at(-1)))}</p>`
      : session
      ? `<b>${session.cursor}${checkout ? "" : " / "+starter.maxDarts(plan.drill)}</b><p>${h("Darts entered · Resume when ready")}</p>`
      : last ? `<b>${lastDrill.drill === "starter" ? last.total + " / 9" : esc(outcome(lastDrill, last))}</b><p>${h("Last session")} · ${h(exercises[lastDrill.drill][0])}</p>`
      : `<p>${h(focus ? "Your first round sets a baseline." : "Your first nine darts will set a baseline for this exercise.")}</p>`;
    $("last").innerHTML += `<small>${h(volatile ? "Browser storage unavailable. Keep this page open." :
      player === "0" ? "Guest practice stays in this tab." : "Measured solo throws are saved on the server after confirmation. Practice never changes match statistics.")}</small>`;
  }

  /** Return to the displayed player without discarding paused throws. */
  function home() {
    window.dispatchEvent(new Event("training-pause"));
    coach.reset();
    screen = "home";
    document.body.classList.remove("training-live");
    $("home").hidden = dual.selected();
    $("live").hidden = $("summary").hidden = true;
    showPlan();
  }

  /** Change player without touching the match roster or sharing another player's state. */
  function selectPlayer(id) {
    coach.reset();
    player = id;
    $("player").value = id;
    const previous = store(id);
    flushPractice(id);
    edited = null;
    practice = previous?.practice && typeof previous.practice === "object" ? previous.practice : {};
    voiceState();
    $("guidance").value = ["personal","off"].includes(practice.guidance) ? practice.guidance : "standard";
    practice.progress = progress.restore(practice.progress,practice);
    session = previous?.session?.plan ? plans.restore(previous.session) :
      previous?.session ? starter.restore(previous.session) : null;
    // A parallel sparse log preserves the existing scorer's two-number dart tuples.
    if (session && Array.isArray(previous.session.measurements))
      session.measurements = previous.session.measurements.slice(0, session.darts.length);
    recentSingle = starter.drills.includes(previous?.recentSingle?.drill) ? previous.recentSingle :
      !previous?.previousPlan && previous?.last ? {drill:"starter"} : null;
    const saved = plans.restorePlan(previous?.previousPlan?.plan);
    const scores = previous?.previousPlan?.scores;
    previousPlan = saved && Array.isArray(scores) && scores.length === plans.budget(saved.minutes) &&
      scores.every(score => score && [score.total,score.longest,score.clean].every(Number.isInteger))
      ? {plan:saved,scores} : null;
    reportData = null;
    results = {};
    for (const [key, result] of Object.entries(previous?.results || {})) {
      if (Number.isInteger(result?.total) && result.total >= -9 && result.total <= 1800 &&
          Number.isInteger(result.clean) && Number.isInteger(result.longest)) results[key] = result;
    }
    if (Number.isInteger(previous?.last?.total) && previous.last.total >= 0 && previous.last.total <= 9)
      results.starter = previous.last;
    store("player", id);
    home();
    loadStats();
  }

  /** Keep network errors recoverable and never present a failed fetch as zero matches. */
  function failure() {
    $("status").innerHTML = `${h("Match data unavailable. You can still practise.")} <button class="btn btn-outline-light">${h("Try again")}</button>`;
    $("status").querySelector("button").onclick = () => enter(true);
  }

  /** Prioritise drafts on entry. During retry, keep the current identity if still available. */
  async function enter(keepPlayer = false) {
    const generation = ++rosterRequest;
    ++request;
    $("status").textContent = t("Loading players…");
    $("dual").disabled = true;
    $("start").disabled = true;
    $("player").disabled = true;
    try {
      const { players } = await api("");
      if (generation !== rosterRequest || !active()) return;
      $("player").replaceChildren(new Option(t("Guest"), "0"), ...players.map(p => new Option(p.name, String(p.id))));
      const preferred = store("player");
      const selected = players.filter(p => p.position != null);
      const pending = players.find(p => store(String(p.id))?.session);
      // A reconnect must not switch a practising guest to a selected match player.
      const id = keepPlayer ? (players.some(p => String(p.id) === player) ? player : "0") :
        preferred === "0" && store("0")?.session ? "0" :
        players.find(p => String(p.id) === preferred && store(preferred)?.session)?.id ??
        pending?.id ?? (selected.length === 1 ? selected[0].id :
        players.find(p => String(p.id) === preferred)?.id ?? selected[0]?.id ?? 0);
      selectPlayer(String(id));
    } catch {
      if (generation !== rosterRequest || !active()) return;
      selectPlayer($("player").value || "0");
      failure();
    } finally {
      if (generation === rosterRequest && active()) {
        $("dual").disabled = $("start").disabled = $("player").disabled = false;
        dual.roster(player);
      }
    }
  }

  /** Restrict comparisons to the chosen period, player and mode. Never let a slow response overwrite a newer choice. */
  async function loadStats() {
    const generation = ++request;
    $("average").replaceChildren();
    $("status").textContent = "";
    reportData = null;
    showPlan();
    $("analysis").textContent = t("Choose a saved player for match insights.");
    if (player === "0") return;
    $("status").textContent = t("Loading match data…");
    $("analysis").textContent = "";
    const query = new URLSearchParams({ player, mode: $("mode").value, period: $("period").value });
    try {
      const stats = await api("?" + query);
      if (generation !== request) return;
      $("status").textContent = "";
      const context = [$("mode"), $("period")].map(el => el.selectedOptions[0].textContent).join(" · ");
      if (stats.games) $("average").innerHTML = `<small>${esc(context)}</small><b>${fmt(stats.average)}</b>
        ${h("Official three-dart average")} · ${h("{n} games", { n: stats.games })}`;
      const count = stats.bins.reduce((sum, bin) => sum + (starter.targets.includes(bin.segment) ? bin.hits : 0), 0);
      const observation = stats.recorded ? t("{hits} of {total} recorded darts landed on 20, 19 or 18.", { hits: count, total: stats.recorded })
        : t("No recorded X01 darts in this selection. Start with a short baseline.");
      reportData = stats;
      showPlan();
      insights(stats, observation);
      if (stats.practiceDarts?.length) practiceBoard($("analysis"), stats.practiceDarts);
    } catch {
      if (generation === request) failure();
    }
  }

  /** List observed segments clockwise, including all multipliers. Scales use the full sample. */
  function neighbourBars(number,counts,total) {
    const [before,after] = starter.neighbours(number);
    return [before,number,after].map(n => {
      const count = counts[n] || 0;
      return `<div><span>${h("Number {n}",{n})}</span><i aria-hidden="true"><i style="width:${100*count/total}%"></i></i><strong>${fmt(count)}</strong></div>`;
    }).join("");
  }

  /** Keep hypothetical intent outside the measured distribution and the recommendation flow. */
  function patterns(report,s) {
    const counts = {};
    for (const bin of s.bins) counts[bin.segment] = (counts[bin.segment] || 0) + bin.hits;
    const estimates = (s.estimatedRepeats || []).map(group => {
      const {number,visits,games,rule,type} = group;
      return `<section><h5>${h("Possible repeat of {n}",{n:number})}</h5>
        <p>${esc(type)} · ${h(rule+" out")} · ${h("{n} games",{n:games})} · ${h("{n} visits",{n:visits})}</p>
        <div class="tr-bars">${neighbourBars(number,group.counts,visits)}</div></section>`;
    }).join("");
    report.querySelector(".tr-patterns").innerHTML = `
      <summary>${h("Numbers and neighbours")}</summary>
      <p>${h("Recorded darts · {n}",{n:fmt(s.recorded)})}</p>
      <label>${h("Board number")}<select class="form-select" id="tr-number">
        ${starter.board.map(n=>`<option>${n}</option>`).join("")}</select></label>
      <div id="tr-observed" class="tr-bars" aria-live="polite" aria-atomic="true"></div>
      <p>${h("Counts include singles, doubles and triples. A neighbouring number tells us where the dart scored. The intended target is unknown.")}</p>
      ${estimates ? `<details id="tr-estimates"><summary>${h("Estimated targets · third dart")}</summary>
        <p>${h("The first two darts scored on the same number, 19 or 20, with at least one triple and no double. Even 60 more points would leave too much to finish next visit.")}</p>
        <p>${h("The player may have stayed on that number. The counts show actual third darts. All third darts count, including bulls, other numbers and misses.")}</p>
        ${estimates}</details>` : ""}`;
    const select = $("number");
    select.onchange = () => { $("observed").innerHTML = neighbourBars(Number(select.value),counts,s.recorded); };
    select.onchange();
  }

  /** Show measured distributions, visit denominators, and rule-specific checkout starts without guessing targets. */
  function insights(s, finding) {
    const report = $("analysis");
    const lead = s.priorities[0];
    const heading = lead ? h(exercises[lead.drill][0]) : esc(finding);
    report.innerHTML = `<h3>${heading}</h3>${lead ? evidence(lead) + "<p>"+esc(finding)+"</p>" : ""}<button class="btn btn-outline-success tr-practise">${h(session ? "Resume training" : "Start training")}</button>`;
    if (!s.recorded) return;
    const bars = s.positions.map((value, i) => `<div><span>${h("Dart {n}", { n: i + 1 })}</span>
      <i><i style="width:${value / 60 * 100}%"></i></i><strong>${fmt(value)}</strong></div>`).join("");
    const metric = (label, value) => `<dt>${h(label)}</dt><dd>${value}</dd>`;
    const context = sample => sample.visits ? `${fmt(sample.average)} · ${h("{n} visits", { n: sample.visits })}` : "—";
    const rates = sample => `${sample.low}/${sample.visits} (${fmt(sample.lowRate)}%)`;
    const detail = `<div class="tr-evidence"><div><h3>${h("Scoring visits")} · ${s.visits}</h3>
      ${s.visits ? `<dl>${metric("Median", fmt(s.median))}${metric("Range", s.range.join(" – "))}
      ${metric("Under 40", s.low + "/" + s.visits + " · " + fmt(100 * s.low / s.visits) + "%")}
      ${metric("Opening leg", context(s.opening))}${metric("Later legs", context(s.later))}</dl>
      <h4>${h("Average points per dart")}</h4><div class="tr-bars">${bars}</div>` :
      `<p>${h("No comparable scoring visits in this selection.")}</p>`}
      <dl>${metric("First nine", s.nineLegs ? fmt(s.firstNine) + " · " + h("{n} legs", { n: s.nineLegs }) : "—")}
      ${metric("Replayed games", s.replayed + "/" + s.games)}</dl></div>
      <div><h3>${h("Throw heatmap")}</h3><div class="dart-heatmap"></div>
      <details><summary>${h("Recorded fields")}</summary><p>${s.bins.map(b =>
        (b.segment ? ["","S","D","T"][b.multiplier] + b.segment : h("Misses")) + " × " + b.hits).join(" · ")}</p></details></div></div>
      <details class="tr-patterns"></details>
      ${s.trends.map(t => `<h4>${esc(t.rules.split(" ")[0]) + " " + h(t.rules.split(" ")[1])} · ${h("Under 40")}</h4><p>${h("{n} games per group", {n:t.recent.games})} ·
        ${rates(t.previous)} → ${rates(t.recent)} · ${h("{n} percentage points", {n:fmt(t.change)})}</p>`).join("")}
      ${s.finishes.length ? `<details><summary>${h("Finishing by visit start")}</summary>
        <table><thead><tr>${["Start","Out","Wins","Busts"].map(x=>"<th>"+h(x)+"</th>").join("")}</tr></thead>
        <tbody>${s.finishes.map(f=>`<tr><th>${f.start}</th><td>${h(f.rule)}</td><td>${f.wins}/${f.attempts} · ${fmt(100*f.wins/f.attempts)}%</td><td>${f.busts}</td></tr>`).join("")}</tbody></table></details>` : ""}
      <details><summary>${h("How this is calculated")}</summary>
      <p>${h("Each comparison needs at least {games} games per side, with {scoring} scoring visits or {checkout} checkout attempts each. Larger samples reach twice the minimum for games and visits. These are sample sizes, not proof of a trend.", s.thresholds)}</p>
      <p>${h("We flag gaps of at least {points} points or {percentagePoints} percentage points. Opening visits are turns one to three in each leg. First darts are compared with the average of darts two and three in the same visits.", s.thresholds)}</p>
      <p>${h("Official averages use credited points and charged darts. A bust scores zero and costs three darts. The board counts only actual throws, including misses.")}</p>
      <p>${h("Replay requires complete straight-in logs with straight or double out. First nine averages the first three completed non-winning turns of each leg. Scoring visits start above 170 and contain three darts, including misses.")}</p>
      <p>${h("Finishing counts a win in the same visit from a reachable score. Busts count as failures. Trends compare the two latest equal groups of up to ten comparable games, earlier group first.")}</p></details>`;
    report.insertAdjacentHTML("beforeend", detail);
    patterns(report,s);
    window.DartHeatmap.draw(report.querySelector(".dart-heatmap"), s.bins);
  }

  /** Hide only the touch controls. External inputs keep using the same replay and correction path. */
  function showKeypad(visible) {
    $("keys").hidden = !visible;
    $("keypad").setAttribute("aria-expanded",String(visible));
    $("keypad").title = t(visible ? "Hide Keypad" : "Show Keypad");
  }
  const keypadPreference = "dartscorator.training.keypad";
  try { showKeypad(localStorage.getItem(keypadPreference) !== "hidden"); }
  catch { showKeypad(true); }
  $("keypad").onclick = () => {
    showKeypad($("keys").hidden);
    try { localStorage.setItem(keypadPreference,$("keys").hidden ? "hidden" : "shown"); }
    catch { /* The switch still works when browser storage is disabled. */ }
  };

  /** Keep one persistent keypad so progress updates never move focus between darts. */
  function buildKeys() {
    const keys = [...starter.numbers].map((key,i) => [key, String(i + 1)]);
    keys.push(["K","25"],["M",t("Miss")],["N","2×"],["O","3×"],["Q",t("Undo")],["R",t("Redo")]);
    for (const [key,label] of keys) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.key = key;
      button.textContent = label;
      if (key === "N" || key === "O") button.setAttribute("aria-label", t(key === "N" ? "Double" : "Triple"));
      button.onclick = () => input(key);
      $("keys").append(button);
    }
  }

  /** Readable actual dart notation, never the requested field. */
  function notation([n,m]) { return n ? ["","","D","T"][m] + n : t("Miss"); }

  /** Format results in the drill's units. Baselines are frozen nine-dart totals. */
  function outcome(plan, result) {
    const n = result.total;
    const id = plan.drill;
    if (["starter","switch","weak",...starter.exact].includes(id)) return t(n === 1 ? "1 hit in 9 darts" : "{n} hits in 9 darts", {n});
    if (id === "minimum") return t("{n}/3 at {floor}+ · Best streak {streak}", {n,floor:plan.floor || 40,streak:result.longest});
    if (id === "consistency") return t("Best streak: {n} visits",{n:result.longest});
    if (id === "sudden") return t("{n}/3 thresholds reached",{n});
    if (id === "clock") return t("{n}/20 numbers cleared",{n});
    if (id === "pressure") return t(n ? "You finished before the opponent" : "The simulated opponent finished first");
    if (starter.checkoutDrills.includes(id))
      return t("{n}/3 finishes · {clean}/3 without busting", {n, clean:result.clean});
    if (id === "best" || id === "beat") {
      const divisor = id === "beat" ? 3 : 1;
      const score = t(id === "beat" ? "{n} points per visit" : "{n} points", {n:fmt(n/divisor)});
      return score + " · " + (plan.baseline == null ? t("Baseline set") :
        t(n > plan.baseline ? "Beat {n}" : n === plan.baseline ? "Matched {n}" : "Below {n}", {n:fmt(plan.baseline/divisor)}));
    }
    return t("{n} points", {n});
  }

  /** Earlier scores cannot be classified against a new benchmark containing those same scores. */
  function priorOutcome(item,result) {
    if (item.drill === "beat") return t("{n} points per visit",{n:fmt(result.total/3)});
    if (item.drill === "best") return t("{n} points",{n:result.total});
    return outcome(item,result);
  }

  /** Draw the numbered sector or exact ring in board order. Only internal drill targets reach this SVG. */
  function drawBoard(target, board) {
    board.hidden = target == null;
    if (board.hidden || board.dataset.target === String(target)) return;
    board.dataset.target = target;
    const field = Number(String(target).replace(/^[DT]/,""));
    const ring = String(target)[0];
    const green = "#65f6ca";
    const sectors = starter.board.map((n,i) => {
      const active = n === field;
      const base = i%2 ? "#526983" : "#1d3148";
      const band = i%2 ? "#326863" : "#944855";
      // Each 18° slice runs clockwise from nine degrees before the numbered spoke.
      const wedge = (radius,color) => {
        const x = radius*Math.sin(Math.PI/20), y = -radius*Math.cos(Math.PI/20);
        return `<path fill="${color}" d="M0 0 L${-x} ${y} A${radius} ${radius} 0 0 1 ${x} ${y}Z"/>`;
      };
      const single = active && !["D","T"].includes(ring) ? green : base;
      return `<g transform="rotate(${i*18})">
        ${wedge(84,active && ring !== "T" ? green : band)}${wedge(76,single)}
        ${wedge(53,active && ring !== "D" ? green : band)}${wedge(45,single)}
        <text transform="translate(0 -94) rotate(${-i*18})" dy="4" fill="${active ? green : "#d3dfee"}">${n}</text></g>`;
    });
    board.innerHTML = `<svg viewBox="-106 -106 212 212" text-anchor="middle" font-size="12" font-weight="700">
      <circle r="105" fill="#08131f"/>${sectors.join("")}
      <circle r="10" fill="${target === "Bull" ? green : "#326863"}"/>
      <circle r="5" fill="${target === "Bull" ? "#fff" : "#944855"}"/></svg>`;
  }

  /** Keep the completed visit visible until its successor ends, including across plan blocks. */
  function visitHistory(previous, get = $) {
    get("previous").textContent = previous ? t("Last visit") : t("Ready to throw");
    if (!previous) { get("result").textContent = ""; return; }
    const {darts,round,drill} = previous;
    const hits = (starter.numbered.includes(drill) && drill !== "neighbour") || starter.exact.includes(drill);
    const outcome = round.start != null ? t(round.won ? "Checkout" : round.bust ? "Bust" : "Unfinished") :
      hits ? t(round.score === 1 ? "1 hit" : "{n} hits",{n:round.score}) : t("{n} points",{n:round.score});
    get("result").textContent = darts.map(notation).join("  ·  ") + "   →   " + outcome;
  }

  /** Keep requested fields separate from the actual visit boxes, even when the target changes per dart. */
  function liveTask(item,result,get = $, profile = practice) {
    const {darts,rounds,target,checkout,total,hits,limit,longest} = result;
    const id = item.drill;
    const aim = starter.numbered.includes(id) || starter.exact.includes(id);
    const threshold = ["minimum","consistency","sudden"].includes(id);
    const exact = starter.exact.includes(id);
    const goal = item.baseline == null ? null : fmt(item.baseline / (id === "beat" ? 3 : 1));
    const label = checkout ? "Check out" : exact ? (id === "triple" ? "Hit the triple" : "Hit the double") :
      aim ? "Hit the number" : threshold ? "Score at least" : id === "bull" ? "Aim for" :
      id === "first" ? "First dart scores" : "Score as much as possible";
    const tip = checkout ? t(item.rule + " out") : id === "switch" ? "20 → 19 → 18" :
      id === "neighbour" ? t("Neighbours cost 1 point") : id === "clock" ? t("Hit to advance") :
      exact ? t("Exact hits only") : aim ? t("Any multiplier counts") :
      threshold ? t("In three darts") : id === "bull" ? t("Outer +1 · Inner +2") :
      id === "first" ? t("Throw all three darts") :
      goal !== null ? t(id === "beat" ? "Beat Ø {n}" : "Beat {n} points",{n:goal}) : t("Visit points");
    get("label").textContent = t(label);
    get("tip").textContent = tip;
    get("fill").style.width = 100 * (checkout ? rounds.length * 3 + result.visit.length : darts.length) / limit + "%";
    drawBoard(aim || id === "bull" ? target : null,get("board"));
    get("target").textContent = target;
    const visit = t("Visit {n}", {n:rounds.length+1}) + " / " + limit/3;
    const points = t("{n} points", {n:total});
    let status = visit + " · " + (checkout ? t(item.rule + " out") : points);
    if (id === "pressure") status = t("Opponent {n}/3", {n:rounds.length}) + " · " + t(item.rule + " out");
    else if (threshold) status = visit + " · " + t("{n} points",{n:hits[rounds.length]}) +
      (id === "consistency" ? " · " + t("Best {n}",{n:longest}) : "");
    else if (id === "clock") status = darts.length+"/30 · "+t("{n}/20 numbers cleared",{n:total});
    else if (aim && id !== "neighbour") status = t(total === 1 ? "{n} / 9 darts · 1 hit" : "{n} / 9 darts · {hits} hits", {n:darts.length,hits:total});
    else if (id === "beat" || id === "best") {
      const current = id === "beat" ? (rounds.length ? fmt(total / rounds.length) : "–") : total;
      status = visit + " · " + (id === "beat" ? "Ø " : "") + current + " / " + (goal ?? t("Baseline"));
    }
    get("count").textContent = status;
    get("guide").hidden = !checkout;
    if (checkout) showRoute(target,3-result.visit.length,item.rule,get,profile);
  }

  /** Use the replayed leave even after a miss, bust or correction. Keep advice out of recorded darts. */
  function showRoute(score,darts,rule,get,profile) {
    const mode = get("guidance").value;
    const personal = mode === "personal";
    const hint = mode === "off" ? {route:[]} :
      window.TrainingCheckout.suggest(score,darts,rule,personal ? profile.progress : null);
    const {route,standard,evidence} = hint;
    get("route").textContent = route.map(label => /^\d+$/.test(label) ? "S"+label : label).join(" → ");
    get("basis").textContent = mode === "off" ? "" : !route.length ? t("No finish this visit") :
      evidence ? t("Drills · {a} {hits}/{n} · {b} {base}/{n}", {
        a:route.at(-1), b:standard.at(-1), hits:evidence.hits, base:evidence.baseline, n:evidence.tries
      }) : personal ? t("Using standard route") : "";
  }

  /** Compare like-for-like rounds only when the ordered versioned definition matches. */
  function planSummary(completed) {
    const plan = session.plan;
    const previous = JSON.stringify(previousPlan?.plan) === JSON.stringify(plan) ? previousPlan.scores : null;
    let offset = 0;
    const rows = plan.blocks.map(item => {
      const start = offset;
      offset += item.repeats;
      const scores = completed.slice(start, offset).map((score,i) =>
        `<li>${esc(outcome(item,score))}${previous ? `<small> · ${h("Earlier results")} · ${esc(outcome(item,previous[start+i]))}</small>` : ""}</li>`).join("");
      const title = h(roles[item.role]) + " · " + h(exercises[item.drill][0]);
      const list = `<ol>${scores}</ol>`;
      return item.repeats > 3 ? `<details><summary>${title} · ${h("{n} visits",{n:completed.slice(start,offset).reduce((sum,row)=>sum+row.visits,0)})}</summary>${list}</details>` :
        `<section><h4>${title}</h4>${list}</section>`;
    }).join("");
    return `<div class="tr-caption">${esc(name())} · ${h("Session complete")}</div>
      <h2>${h("{n} visits", {n:completed.reduce((sum,row)=>sum+row.visits,0)})} · ${h("{n} darts", {n:session.cursor})}</h2>
      <div class="tr-results">${rows}</div><p>${h("Repeat the plan to compare each round.")}</p>`;
  }

  /** Only report a target when the exercise explicitly names a number, ring or bull. */
  function requestedTarget() {
    const run = session.plan ? plans.progress(session) : null;
    const drill = run?.item?.drill || session.drill;
    if (drill !== "bull" && !starter.exact.includes(drill) && !starter.numbered.includes(drill)) return null;
    return String((run?.score || starter.progress(session)).target);
  }

  /** Trim undone darts and keep original ordinals even when manual entries have no location. */
  function measuredDarts(state) {
    return state.darts.slice(0, state.cursor).flatMap(([n,m], i) => {
      const row = state.measurements?.[i];
      return Array.isArray(row) && row.length === 3 && row.slice(0,2).every(Number.isFinite)
        ? [[i+1, n, m, ...row]] : [];
    });
  }

  /** Show the measured subset separately. Only exact targets have a unique centre for error statistics. */
  function practiceBoard(host, rows) {
    const panel = document.createElement("section");
    panel.className = "tr-precision";
    panel.innerHTML = "<h3>" + h("Solo practice · measured throws") + "</h3><select class='form-select'></select>" +
      "<div class='dart-heatmap'></div><p></p>";
    const filter = panel.querySelector("select");
    filter.setAttribute("aria-label", t("Target"));
    filter.add(new Option(t("All targets"), ""));
    for (const target of new Set(rows.map(row => row[5]).filter(Boolean))) filter.add(new Option(target, target));
    filter.hidden = filter.length === 1;
    filter.onchange = () => {
      const target = filter.value;
      const subset = rows.filter(row => !target || row[5] === target);
      const log = subset.map(([i,n,m,x,y]) => [i,1,1,1,n,m,x,y]);
      const bins = window.DartHeatmap.counts({playerStats:{dartLog:log}}, {}, "game");
      window.DartHeatmap.draw(panel.querySelector(".dart-heatmap"), bins);
      const detail = panel.querySelector("p");
      detail.textContent = "";
      if (!target) return;
      const bull = target === "Bull";
      const ring = target[0] === "D" ? 2 : target[0] === "T" ? 3 : 0;
      const number = bull ? 25 : Number(ring ? target.slice(1) : target);
      const hits = subset.filter(([,n,m]) => n === number && (!ring || m === ring)).length;
      detail.textContent = hits + "/" + subset.length + " · " + fmt(100*hits/subset.length) + "%";
      const average = values => values.reduce((a,b) => a+b,0) / values.length;
      if (subset.length > 1) {
        const cx = average(subset.map(row => row[3])), cy = average(subset.map(row => row[4]));
        const spread = average(subset.map(row => Math.hypot(row[3]-cx, row[4]-cy)));
        detail.textContent += " · " + t("Mean grouping radius") + " " + fmt(spread) + " mm";
      }
      if (!bull && !ring) return;
      const angle = starter.board.indexOf(Number(target.slice(1))) * Math.PI / 10;
      const radius = target === "Bull" ? 0 : target[0] === "T" ? 103 : 166;
      const dx = subset.map(row => row[3] - radius * Math.sin(angle));
      const dy = subset.map(row => row[4] - radius * Math.cos(angle));
      const mean = values => fmt(average(values));
      detail.textContent += " · " + t("Mean distance to centre") + " " + mean(dx.map((v,i) => Math.hypot(v,dy[i]))) +
        " mm · " + t("Mean offset (right/up)") + " " + mean(dx) + " / " + mean(dy) + " mm";
    };
    host.append(panel);
    filter.onchange();
  }

  /** Keep completion reversible until the user repeats or returns to Training. */
  function summary(content) {
    coach.reset();
    screen = "summary";
    $("live").hidden = true;
    $("summary").hidden = false;
    $("summary").innerHTML = content + `
      <button class="btn btn-success" id="tr-repeat">${h("Repeat")}</button>
      <button class="btn btn-outline-light" id="tr-back">${h("Back to Training")}</button>
      <button class="btn btn-outline-warning" id="tr-undo">${h("Undo")}</button>`;
    $("repeat").onclick = () => finish(true);
    $("back").onclick = () => finish(false);
    $("undo").onclick = () => input("Q");
    const measured = measuredDarts(session);
    if (measured.length) practiceBoard($("summary"), measured);
    $("summary").focus();
  }

  /** Replay the active visit across boundaries. Corrections invalidate audio without announcing it. */
  function update(error, correcting = false) {
    const run = session.plan ? plans.progress(session) : null;
    if (run?.done) return summary(planSummary(run.completed));
    const item = run?.item || session;
    const result = run?.score || starter.progress(session);
    const { darts, hits, rounds, checkout } = result;
    const basic = item.drill === "starter";
    const previous = results[starter.identity(item)];
    const last = previous?.baseline === item.baseline ? previous : null;
    if (result.done) {
      const scores = rounds.map((r,i) => basic || starter.exact.includes(item.drill) || item.drill === "weak"
        ? sequenceFor(item)[i]+" · "+hits[i]+"/3" :
        checkout ? r.start+" · "+t(r.won ? "Checkout" : r.bust ? "Bust" : "Unfinished") : r.score);
      return summary(`<div class="tr-caption">${esc(name())} · ${h(exercises[item.drill][0])} · ${h("Session complete")}</div>
        <h2>${esc(outcome(session, result))}</h2>
        <p>${scores.map(esc).join(" &nbsp; | &nbsp; ")}</p>
        <p>${darts.map(notation).map(esc).join(" · ")}</p>
        ${last ? "<p>"+h("Earlier results")+" · "+esc(priorOutcome(session,last))+"</p>" : ""}
        <p>${h(basic ? "Repeat the same sequence and compare your hit count." : "Repeat the drill to compare your result.")}</p>
        `);
    }
    const prefix = run ? (run.completed.length+1) + "/" + plans.budget(session.plan.minutes) + " · " : "";
    $("name").innerHTML = `<span>${esc(name())}</span><small>${prefix}${h(exercises[item.drill][0])}</small>`;
    screen = "live";
    $("summary").hidden = true;
    $("live").hidden = false;
    liveTask(item,result);
    if (practice.spoken === true && !correcting && !error) coach.update(item,result,run?.completed.length || 0);
    renderThrows(result,run,error);
    multiplierKeys(session.multiplier);
  }

  /** Render only this player's throws, including the previous visit across block boundaries. */
  function renderThrows(result,run,error,get = $) {
    const {darts,visit,feedback} = result;
    [...get("boxes").children].forEach((box,i) => {
      box.textContent = visit[i] ? notation(visit[i]) : "–";
      box.classList.toggle("tr-next-dart", i === visit.length);
      box.classList.toggle("tr-miss", visit[i]?.[0] === 0);
      box.classList.toggle("tr-hit", !!visit[i] && !!result.marks[darts.length-visit.length+i]);
    });
    const prior = run?.completed.at(-1);
    visitHistory(result.previousVisit || prior?.previousVisit,get);
    const prev = darts.at(-1) || prior?.last;
    const message = darts.length ? feedback : prior?.feedback;
    get("feedback").textContent = error ? t(error) : !prev ? t("Enter the field you hit.") :
      message ? t("Last dart: {dart} · {result}", { dart: notation(prev), result: t(message) }) :
      t("Last dart: {dart}", {dart:notation(prev)});
  }

  /** Reflect the active player's pending multiplier on the single shared keypad. */
  function multiplierKeys(multiplier) {
    for (const [key,m] of [["N",2],["O",3]]) $("keys").querySelector(`[data-key="${key}"]`).setAttribute("aria-pressed", String(multiplier === m));
  }

  /** Retry confirmed sessions after a lost response. IDs are stable across reloads on plain LAN HTTP. */
  const sending = new Set();
  async function flushPractice(id) {
    if (id === "0" || sending.has(id)) return;
    sending.add(id);
    const key = "measured-" + id;
    try {
      while (true) {
        const batch = store(key)?.[0];
        if (!batch) return;
        await window.DartScoratorApi.readJson(options => window.DartScoratorApi.request("recognition/practice", {
          ...options, method: "POST", headers: {"Content-Type":"application/json","X-Recognition":"1"},
          body: JSON.stringify(batch)
        }), 7000);
        store(key, (store(key) || []).filter(row => row.sessionId !== batch.sessionId));
        if (player === id && screen === "home") loadStats();
      }
    } catch {
      if (player === id) $("status").textContent = t("Measured throws pending. Reconnect to save.");
    } finally { sending.delete(id); }
  }
  window.addEventListener("online", () => flushPractice(player));

  /** A completed session is committed once, after the opportunity to undo the last dart. */
  function finish(repeat) {
    const completed = session;
    const darts = measuredDarts(completed);
    if (player !== "0" && darts.length) {
      const key = "measured-" + player;
      const sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,"0")).join("");
      store(key, [...(store(key) || []), {playerId:Number(player), sessionId, darts}]);
      flushPractice(player);
    }
    ({previousPlan,recentSingle,results} = window.TrainingDual.confirm(
      {practice,previousPlan,recentSingle,results},completed));
    session = null;
    edited = null;
    persist();
    // A standalone comparison starts with the newly confirmed benchmark. Repeated plans stay frozen.
    if (repeat) start(["best","beat"].includes(completed.drill) ? single(completed.drill) : completed);
    else { home(); $("start").focus(); }
  }

  /** Use one input path for touch, keyboard activation, phone and the existing start-page bridge. */
  function input(key, xy) {
    if (!active()) return;
    if (key === "S") {
      if (screen === "live" && !dual.selected()) window.DartScoratorResetBoard?.();
      return;
    }
    if (dual.selected()) return dual.input(key);
    if (!session || screen === "home") return;
    if (screen === "summary" && key !== "Q") {
      if (key === "R") finish(false);
      return;
    }
    if (screen === "live" && window.DartScoratorDraftKey?.(key)) return;
    const correcting = screen === "summary";
    const before = session.cursor;
    const target = xy ? requestedTarget() : null;
    const error = session.plan ? plans.press(session, key) : starter.press(session, key);
    if (key !== "R" && session.cursor > before) {
      const log = session.measurements ||= [];
      log.length = before;
      log.push(xy ? [...xy, target] : null);
    }
    persist();
    if (key === "Q" || key === "R") coach.cancel();
    update(error,key === "Q" || key === "R");
    if (correcting) ($("keys").hidden ? $("keypad") : $("keys").firstElementChild).focus();
  }

  /** Resume only the displayed player's draft. No ordinary game settings or checkpoints are written. */
  function start(selection) {
    if ($("player").disabled) return;
    if (!session && !selection && $("minutes").value === "custom" && !$("custom").reportValidity()) return;
    const choice = selection || recommendation();
    session ||= choice.plan ? plans.begin(choice.plan) : starter.restore({drill:choice.drill, rule:choice.rule, ...starter.settings(choice)});
    persist();
    $("home").hidden = true;
    document.body.classList.add("training-live");
    update();
    window.scrollTo(0,0);
    if (screen === "live") ($("keys").hidden ? $("keypad") : $("keys").firstElementChild).focus({preventScroll:true});
  }
  /** Update only a preview. The selected minutes never impose a live time limit. */
  function duration() {
    const custom = $("minutes").value === "custom";
    $("custom-wrap").hidden = !custom;
    if (custom && !$("custom").checkValidity()) {
      $("custom").reportValidity();
      return;
    }
    minutes = custom ? $("custom").valueAsNumber : Number($("minutes").value);
    edited = null;
    showPlan();
  }
  $("guidance").onchange = () => {
    practice.guidance = $("guidance").value;
    persist();
    update();
  };
  $("minutes").onchange = duration;
  $("custom").onchange = duration;
  $("custom").oninput = () => { if ($("custom").checkValidity()) duration(); };
  // Preview only. A draft can be replaced only through the existing explicit discard controls.
  $("random").onclick = () => {
    if (session || $("player").disabled || ($("minutes").value === "custom" && !$("custom").reportValidity())) return;
    const blocks = recommendation().plan.blocks;
    const lead = blocks.find(b=>b.role === "focus") || blocks.at(-1);
    edited = plans.randomPlan(minutes,practice,lead.drill);
    shuffled = true;
    showPlan();
  };
  $("reset").onclick = () => {
    edited = null;
    showPlan();
    $("random").focus({preventScroll:true});
  };
  $("blocks").onchange = event => {
    const index = Number(event.target.dataset.swap);
    shuffled = false;
    edited = plans.swap(recommendation().plan, index, event.target.value, practice);
    showPlan();
    $("blocks").querySelectorAll("select")[index].focus({preventScroll:true});
  };
  $("repeat-plan").onclick = () => start(previousPlan);
  /** Never commit a partial run. Keep the frozen definition on restart, including its original goal. */
  async function discard(restart) {
    const draft = session;
    if (!draft || !await window.DartScoratorMessages.confirm(
      "Discard the current throws? This session will not count as completed.",
      restart ? "Restart session" : "Abandon session") || draft !== session) return;
    progress.abandon(practice.progress,draft);
    session = null;
    persist();
    if (restart) start(draft);
    else {
      home();
      $("status").textContent = t("Session abandoned. No result saved.");
      $("start").focus();
    }
  }
  $("group").onchange = library;
  $("restart").onclick = () => discard(true);
  $("abandon").onclick = () => discard(false);
  const dual = window.TrainingDualView({$,t,h,esc,api,store,exercises,instructions,visitBudget,
    liveTask,renderThrows,multiplierKeys,outcome,focusReason,visitHistory,storageFailed:()=>volatile,
    refreshSolo:()=>selectPlayer(player)});
  /** Only solo live training accepts physical darts. Preserve the normal key, save and undo path. */
  window.recognitionTraining = {
    /** Identify the current plan block and visit so an early checkout stops the batch. */
    context() {
      if (!active() || dual.selected() || screen !== "live" || !session || session.multiplier !== 1) return null;
      const run = session.plan ? plans.progress(session) : null;
      const score = run ? run.score : starter.progress(session);
      return score && !score.done ? [player, run?.offset, score.rounds.length, session.cursor] : null;
    },
    /** Restore the previous training cursor when a live hit is corrected. */
    undo() { input("Q"); },
    /** Decode a segment into the same keys as the manual training pad. */
    enter({number, multiplier, xy}) {
      if (multiplier > 1) input(multiplier === 2 ? "N" : "O");
      input(number === 25 ? "K" : number === 0 ? "M" : "1234567890ABCDEFGHIJ"[number - 1], xy);
    },
  };

  $("pause").onclick = () => {
    if (dual.selected()) return dual.pause();
    home();
    $("start").focus();
  };
  $("start").onclick = () => start();
  $("player").onchange = () => selectPlayer($("player").value);
  $("mode").onchange = $("period").onchange = loadStats;
  pane.addEventListener("click", event => {
    const individual = event.target.closest("[data-single]");
    if (individual) start(single(individual.dataset.single));
    const focus = event.target.closest("[data-focus]");
    if (focus) start(single(reportData.priorities[Number(focus.dataset.focus)].drill));
    if (event.target.closest(".tr-practise")) start(event.target.closest("#tr-exercise") ? {drill:"starter"} : undefined);
    const link = event.target.closest("[data-section]");
    if (link) {
      const section = $(link.dataset.section);
      if (section.tagName === "DETAILS") section.open = true;
      (section.querySelector("summary") || section).focus({preventScroll:true});
      section.scrollIntoView({block:"start"});
    }
  });
  buildKeys();
  window.DartTraining = { active, key: input };
  window.addEventListener("online", () => { if (active() && screen === "home" && !dual.selected()) enter(true); });
  window.addEventListener("offline", () => { if (active()) failure(); });

  /** Match remains the default. Bootstrap owns focus, visibility and arrow-key navigation. */
  function syncTab() {
    document.body.classList.toggle("training-open", active());
    if (active()) enter();
    else {
      ++request;
      ++rosterRequest;
      if (dual.selected()) dual.pause();
      if (screen !== "home") home();
    }
    window.DartScoratorHomeQuickActions?.refresh();
  }
  document.getElementById("game-tabs").addEventListener("shown.bs.tab", event => {
    const hash = event.target === tab ? "#training" : event.target.id === "tab-tournament" ? "#tournament" : "";
    if (location.hash !== hash) history.pushState(null, "", location.pathname + location.search + hash);
    syncTab();
  });
  /** Restore the real tab on a direct link or history navigation. */
  function restoreTab() {
    const id = location.hash === "#training" ? "training" : location.hash === "#tournament" ? "tournament" : "match";
    const button = document.getElementById("tab-" + id);
    if (!button.classList.contains("active")) bootstrap.Tab.getOrCreateInstance(button).show();
  }
  window.addEventListener("popstate", restoreTab);
  if (location.hash === "#training") restoreTab();
})();
