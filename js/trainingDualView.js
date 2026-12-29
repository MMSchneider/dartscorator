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

/** Cooperative setup, paired draft storage and two independent training panels sharing one keypad. */
window.TrainingDualView = function (options) {
  "use strict";
  const {$,t,h,esc,api,store,exercises,instructions,visitBudget,liveTask,renderThrows,
    multiplierKeys,outcome,focusReason,storageFailed,refreshSolo} = options;
  const engine = window.TrainingDual, plans = window.TrainingPlan;
  const history = window.TrainingProgress, starter = window.TrainingStarter;
  const slots = [0,1];
  const guest = id => id === "0" || id === "guest2";
  const logs = () => draft.players.map(p=>p.session);
  const panels = () => [...$("pair-live").children];
  const key = () => draft.players.some(p=>guest(p.id)) ? "pair-tab" : "pair";
  let selected = false, shared = false, playing = false, expanded = false, current = -1;
  let draft, names, picks = [];
  const coach = window.TrainingCoach.create(voice);

  /** Always merge into the latest stored profile, preserving its independent solo log. */
  function profile(id) {
    const data = store(id) || {};
    const practice = data.practice || {};
    practice.progress = history.restore(practice.progress,practice);
    return {...data,practice};
  }

  /** Resolve names from the roster rather than storing them in the draft. */
  function playerName(i) {
    const id = draft?.players[i].id ?? picks[i].id;
    return names.get(id) || t("Player {n}",{n:i+1});
  }

  /** A shared draft involving a guest inherits the guest's tab-only lifetime. */
  function save() {
    store(key(),draft);
    $("dual").classList.add("has-draft");
    $("pair-storage").hidden = !storageFailed();
  }

  /** Switch workspaces without changing the selected solo player or either saved draft. */
  function mode(value) {
    selected = value;
    store("pair-mode",value);
    $("home").hidden = value;
    $("pair-home").hidden = !value;
    $("solo").setAttribute("aria-pressed",String(!value));
    $("dual").setAttribute("aria-pressed",String(value));
    if (value) setup();
    else refreshSolo();
  }

  /** Recover the paired session on tab entry. A missing player cannot be silently reassigned. */
  function roster(preferred) {
    names = new Map([...$("player").options].map(option=>[option.value,option.textContent]));
    names.set("0",t("Guest {n}",{n:1}));
    names.set("guest2",t("Guest {n}",{n:2}));
    draft = engine.restore(store("pair-tab")) || engine.restore(store("pair"));
    shared = draft?.shared === true;
    const second = [...names.keys()].find(id=>!guest(id) && id !== preferred);
    picks = [preferred,second || (preferred === "0" ? "guest2" : "0")].map(id=>({id}));
    $("dual").classList.toggle("has-draft",!!draft);
    if (store("pair-mode")) mode(true);
  }

  /** Each picker owns its async report. Responses from a previous identity are discarded. */
  async function load(i,id) {
    const pick = picks[i] = {id,practice:profile(id).practice};
    const card = $("pickers").children[i];
    const get = part => card.querySelector('[data-pick="'+part+'"]');
    get("spoken").checked = pick.practice.spoken === true;
    get("guide").value = pick.practice.guidance || "standard";
    pick.loading = !guest(id);
    preview(i);
    if (!pick.loading) return;
    try { pick.report = await api("?player="+id+"&mode=all&period=all"); }
    catch { pick.failed = true; }
    if (picks[i] !== pick || !selected || playing || draft) return;
    pick.loading = false;
    preview(i);
  }

  /** Freeze the current preview on start, including random draws and individual difficulty. */
  function preview(i) {
    const pick = picks[i], card = $("pickers").children[i];
    const get = part => card.querySelector('[data-pick="'+part+'"]');
    const drill = get("mode").value;
    const minutes = get("minutes").valueAsNumber;
    const plan = drill === "recommend" || drill === "random";
    get("duration").hidden = !plan;
    get("shuffle").hidden = drill !== "random";
    pick.selection = null;
    const text = get("preview");
    if (pick.loading && drill === "recommend") text.textContent = t("Loading match data…");
    else if (plan && !get("minutes").checkValidity()) text.textContent = t("Choose 1 to 180 minutes.");
    else if (plan) {
      const choice = drill === "random" ?
        {plan:pick.random ||= plans.randomPlan(minutes,pick.practice)} :
        plans.recommend(minutes,pick.report,pick.practice);
      pick.selection = choice;
      const blocks = choice.plan.blocks;
      const lead = blocks.find(b=>b.role === "focus") || blocks.at(-1);
      text.innerHTML = '<strong>'+blocks.map(b=>h(exercises[b.drill][0])).join(" → ")+'</strong><br>'+
        esc(visitBudget(blocks))+" · "+esc(choice.reasons ? focusReason(choice.reasons[0],lead,pick.practice) : instructions(lead));
      if (pick.failed && drill === "recommend") text.append(" "+t("Match data unavailable. You can still practise."));
    } else {
      pick.selection = starter.personalise({drill,rule:"Double"},pick.practice);
      text.textContent = instructions(pick.selection);
    }
    get("shuffle").disabled = !pick.random;
    validate();
  }

  /** Shared tasks mirror the first frozen preview. Player two retains independent speech and hints. */
  function validate() {
    const cards = $("pickers").children;
    if (cards.length < 2) return;
    $("pair-individual").setAttribute("aria-pressed",String(!shared));
    $("pair-same").setAttribute("aria-pressed",String(shared));
    cards[1].querySelector("[data-choice]").hidden = shared;
    const copy = cards[1].querySelector("[data-copy]");
    copy.hidden = !shared;
    if (shared) {
      const first = picks[0].selection;
      copy.textContent = !first ? cards[0].querySelector('[data-pick="preview"]').textContent :
        first.plan ? first.plan.blocks.map(b=>t(exercises[b.drill][0])).join(" → ")+" · "+visitBudget(first.plan.blocks) :
        t(exercises[first.drill][0])+" · "+instructions(first);
    }
    $("pair-help").textContent = t(shared ? "Both players follow player one’s session. Coaching and hints are individual." :
      "Choose a session for each player. Take turns after each visit.");
    const duplicate = picks[0].id === picks[1].id;
    $("pair-message").textContent = duplicate ? t("Choose two different players.") : "";
    $("pair-start").disabled = duplicate || !picks[0].selection || (!shared && !picks[1].selection);
  }

  /** Populate both independent setup forms, or show the frozen tasks while paused. */
  function setup() {
    const host = $("pickers");
    $("pair-message").textContent = storageFailed() ? t("Browser storage unavailable. Keep this page open.") : "";
    $("pair-end").hidden = !draft;
    $("pair-choice").hidden = !!draft;
    $("pair-start").textContent = t(draft ? "Resume training" : "Start Dual Training");
    $("pair-start").disabled = true;
    host.replaceChildren();
    if (draft) {
      const {sides,active} = engine.state(logs());
      $("pair-start").disabled = draft.players.some(p=>!names.has(p.id));
      if ($("pair-start").disabled) $("pair-message").textContent = t("Player unavailable. Reload the player list to resume.");
      $("pair-end").textContent = t(sides.some(s=>s.done) ? "End session" : "Abandon session");
      $("pair-help").textContent = t("Continue where you paused.");
      for (const [i,side] of sides.entries()) {
        const item = side.done ? draft.players[i].session : side.item;
        const task = item.plan ? item.plan.blocks.map(b=>h(exercises[b.drill][0])).join(" → ") : h(exercises[item.drill][0]);
        host.insertAdjacentHTML("beforeend",`<section class="tr-panel"><div class="tr-caption">${h(side.done ? "Session complete" : i===active ? "Throwing" : "Waiting")}</div>
          <h3>${esc(playerName(i))}</h3>${task} · ${h("{n} darts",{n:draft.players[i].session.cursor})}</section>`);
      }
      return;
    }
    $("pair-help").textContent = t("Choose a session for each player. Take turns after each visit.");
    const roster = [...names].map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join("");
    const drills = starter.drills.map(id=>`<option value="${id}">${h(exercises[id][0])}</option>`).join("");
    for (const i of slots) {
      const card = document.createElement("section");
      card.className = "tr-panel";
      card.innerHTML = `<label><span class="tr-caption">${h("Player {n}",{n:i+1})}</span>
          <select class="form-select" data-pick="player">${roster}</select></label>
        <div data-choice><label>${h("Training")}<select class="form-select" data-pick="mode">
          <option value="recommend">${h("Recommended practice")}</option><option value="random">${h("Random training")}</option>
          <optgroup label="${h("Exercises")}">${drills}</optgroup></select></label>
        <div class="tr-pair-actions"><label data-pick="duration">${h("Minutes")}
          <input type="number" class="form-control" min="1" max="180" required value="10" data-pick="minutes"></label>
          <button class="btn btn-outline-success" data-pick="shuffle" hidden>${h("Shuffle")}</button></div>
        <p data-pick="preview" role="status"></p></div><p data-copy hidden></p>
        <label>${h("Checkout guidance")}<select class="form-select" data-pick="guide">
          <option value="standard">${h("Standard route")}</option><option value="personal">${h("Personalised route")}</option>
          <option value="off">${h("Hints off")}</option></select></label>
        <label class="tr-speech"><input type="checkbox" data-pick="spoken"> ${h("Spoken coaching")}</label>`;
      host.append(card);
      const get = part => card.querySelector('[data-pick="'+part+'"]');
      get("player").value = picks[i].id;
      get("player").onchange = e=>load(i,e.target.value);
      get("minutes").oninput = get("mode").onchange = () => { picks[i].random = null; preview(i); };
      get("shuffle").onclick = () => {
        const blocks = picks[i].random.blocks;
        const lead = blocks.find(b=>b.role === "focus") || blocks.at(-1);
        picks[i].random = plans.randomPlan(picks[i].random.minutes,picks[i].practice,lead.drill);
        preview(i);
      };
      load(i,picks[i].id);
    }
  }

  /** Panel parts use scoped selectors so a redraw never touches the other player or solo controls. */
  function panel(i) {
    const el = document.createElement("article");
    el.className = "tr-pair-side";
    el.innerHTML = `<header><strong>${esc(playerName(i))}</strong><span data-part="turn"></span></header>
      <div data-part="exercise"></div>
      <div class="tr-pair-side-body">
        <div class="tr-pair-side-row">
          <div class="tr-pair-side-task">
            <span data-part="label"></span><b data-part="target"></b>
            <div data-part="tip"></div>
          </div>
          <div data-part="board" aria-hidden="true"></div>
          <div data-part="guide"><select class="form-select" data-part="guidance" aria-label="${h("Checkout guidance")}">
            <option value="standard">${h("Standard route")}</option><option value="personal">${h("Personalised route")}</option>
            <option value="off">${h("Hints off")}</option></select>
            <strong data-part="route"></strong><small data-part="basis"></small></div>
        </div>
        <div class="tr-pair-side-darts">
          <div data-part="count"></div>
          <div class="tr-meter"><div data-part="fill"></div></div>
          <div data-part="boxes"><span></span><span></span><span></span></div>
        </div>
      </div>
      <div data-part="completed" hidden></div>
      <footer>
        <div data-part="feedback"></div>
        <div><span data-part="previous"></span> <b data-part="result"></b></div>
      </footer>`;
    const guidance = el.querySelector('[data-part="guidance"]');
    guidance.value = draft.players[i].guidance;
    guidance.onchange = () => { draft.players[i].guidance = guidance.value; save(); render(null,true); };
    return el;
  }

  /** Bind the shared speaker switch only to the current player. */
  function voice(silent = false) {
    if (!playing || current < 0) return;
    const button = $("voice"), enabled = draft.players[current].spoken;
    button.setAttribute("aria-pressed",String(enabled));
    button.dataset.silent = String(silent);
    button.firstElementChild.className = "fas " + (enabled && !silent ? "fa-volume-up" : "fa-volume-mute");
    button.title = t(silent ? "Voice unavailable. Check Settings → Training and master volume." : "Spoken coaching");
  }

  /** Present each player's own outcome. No shared score, winner or ranking is calculated. */
  function results(i,side) {
    const s = draft.players[i].session;
    const rows = s.plan ? side.completed.map(row=>h(exercises[s.plan.blocks[row.index].drill][0])+" · "+esc(outcome(s.plan.blocks[row.index],row))) :
      [esc(outcome(s,side.score))];
    return `<strong>${h("{n} darts",{n:s.cursor})}</strong><ol>${rows.map(row=>"<li>"+row+"</li>").join("")}</ol>`;
  }

  /** Keep completed visits visible during handover. Corrections never trigger spoken cues. */
  function render(error,quiet=false) {
    const {active,sides} = engine.state(logs());
    const changed = current !== active;
    if (changed) coach.reset();
    current = active;
    const done = active < 0;
    $("live").hidden = done;
    $("summary").hidden = !done;
    if (done) {
      $("summary").innerHTML = `<h2>${h("Session complete")}</h2><div class="tr-pair-grid">${sides.map((s,i)=>
        `<section><h3>${esc(playerName(i))}</h3>${results(i,s)}</section>`).join("")}</div>
        <button class="btn btn-success" id="tr-pair-save">${h("Save results")}</button>
        <button class="btn btn-outline-warning" id="tr-pair-undo">${h("Undo")}</button>`;
      $("pair-save").onclick = ()=>finish();
      $("pair-undo").onclick = ()=>input("Q");
      $("summary").focus();
      return;
    }
    $("name").textContent = t("{name} to throw",{name:playerName(active)});
    $("name").setAttribute("role","status");
    $("expand").hidden = !sides.some(s=>s.done);
    if ($("expand").hidden) expanded = false;
    $("expand").textContent = t(expanded ? "Show both" : "Expand");
    $("pair-live").classList.toggle("is-expanded",expanded);
    for (const [i,el] of panels().entries()) {
      const side = sides[i], s = draft.players[i].session;
      const get = part => el.querySelector('[data-part="'+part+'"]');
      el.dataset.state = side.done ? "complete" : i === active ? "active" : "waiting";
      get("turn").textContent = t(side.done ? "Session complete" : i === active ? "Throwing" : "Waiting");
      el.querySelector(".tr-pair-side-body").hidden = side.done;
      get("completed").hidden = !side.done;
      const prior = side.completed.at(-1);
      if (side.done) {
        get("exercise").textContent = s.plan ? t("{n} visits",{n:side.visits}) : t(exercises[s.drill][0]);
        get("completed").innerHTML = results(i,side);
        const previous = prior?.previousVisit || side.score.previousVisit;
        get("feedback").hidden = true;
        options.visitHistory(previous,get);
        continue;
      }
      const {item,score} = side;
      get("exercise").textContent = (s.plan ? (side.completed.length+1)+"/"+plans.budget(s.plan.minutes)+" · " : "")+t(exercises[item.drill][0]);
      liveTask(item,score,get,picks[i].practice);
      renderThrows(score,side,i===active ? error : null,get);
      // A completed visit already lists its darts. Reserve the extra cue for live throws and errors.
      get("feedback").hidden = i !== active || (!error && s.cursor > 0 && !score.visit.length);
      if (i===active && draft.players[i].spoken && !quiet && !error)
        coach.update(item,score,side.completed.length,playerName(i));
    }
    if (changed) voice();
    multiplierKeys(draft.players[active].session.multiplier);
  }

  /** Start or resume both frozen logs. The original picker values are never read during recovery. */
  function start() {
    if (playing || $("pair-start").disabled) return;
    if (!draft) {
      const players = picks.map((pick,i)=>{
        const card = $("pickers").children[i];
        return {id:pick.id,session:engine.begin(shared ? picks[0].selection : pick.selection),
          spoken:card.querySelector('[data-pick="spoken"]').checked,
          guidance:card.querySelector('[data-pick="guide"]').value};
      });
      draft = {version:1,players,shared};
    }
    picks = draft.players.map(p=>({id:p.id,practice:profile(p.id).practice}));
    save();
    playing = true;
    current = -1;
    expanded = false;
    $("pair-home").hidden = true;
    $("live").classList.add("tr-paired");
    $("pair-live").hidden = false;
    $("pair-live").replaceChildren(...slots.map(panel));
    document.body.classList.add("training-live");
    render();
    window.scrollTo(0,0);
    if (current >= 0) ($("keys").hidden ? $("keypad") : $("keys").firstElementChild).focus({preventScroll:true});
  }

  /** Pause without awarding results. The setup page protects the saved players from reassignment. */
  function pause() {
    if (!playing) return;
    playing = false;
    coach.reset();
    $("name").removeAttribute("role");
    $("live").classList.remove("tr-paired");
    $("pair-live").hidden = $("expand").hidden = $("live").hidden = $("summary").hidden = true;
    $("pair-home").hidden = false;
    document.body.classList.remove("training-live");
    setup();
    $("pair-start").focus({preventScroll:true});
    window.scrollTo(0,0);
  }

  /** Save completed work only. Ending early records the other log as abandoned, never a zero score. */
  function finish() {
    if (!draft) return;
    const {sides} = engine.state(logs());
    const updates = draft.players.map((p,i)=>{
      const data = profile(p.id);
      if (sides[i].done) return engine.confirm(data,p.session);
      history.abandon(data.practice.progress,p.session);
      return data;
    });
    draft.players.forEach((p,i)=>store(p.id,updates[i]));
    store(key(),null);
    pause();
    draft = null;
    $("dual").classList.remove("has-draft");
    setup();
    $("pair-message").textContent = t(storageFailed() ? "Browser storage unavailable. Keep this page open." :
      sides.some(s=>s.done) ? "Results saved" : "Session abandoned. No result saved.");
  }

  /** Ignore input during configuration. Undo from the combined summary reopens the final visit. */
  function input(key) {
    if (!playing) return;
    if (current < 0 && key !== "Q") {
      if (key === "R") finish();
      return;
    }
    const wasDone = current < 0;
    const error = engine.press(logs(),key);
    save();
    if (key === "Q" || key === "R") coach.cancel();
    render(error,key === "Q" || key === "R");
    if (wasDone) $("keypad").focus();
  }

  /** Persist coaching only for this paired session. */
  function toggleVoice() {
    if (!playing || current < 0) return;
    const p = draft.players[current];
    p.spoken = !p.spoken;
    coach.reset();
    voice();
    save();
    render();
  }

  $("pair-same").onclick = ()=>{ shared = true; validate(); };
  $("pair-individual").onclick = ()=>{ shared = false; validate(); };
  $("solo").onclick = ()=>{ if (selected) mode(false); };
  $("dual").onclick = ()=>{
    if (selected) return;
    if (!draft && !picks[0].practice && $("player").value !== picks[0].id) roster($("player").value);
    mode(true);
  };
  $("pair-start").onclick = start;
  $("expand").onclick = ()=>{ expanded = !expanded; render(null,true); };
  $("pair-end").onclick = async () => {
    const before = draft;
    if (!before) return;
    const finished = engine.state(logs()).sides.some(s=>s.done);
    if (await window.DartScoratorMessages.confirm(finished ?
      "Save completed results and discard unfinished throws?" : "Discard both players’ unfinished throws?",
      "End session") && draft === before && !playing) finish();
  };
  window.addEventListener("pagehide",coach.reset);
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) coach.reset(); });
  return {selected:()=>selected,roster,pause,input,toggleVoice};
};
