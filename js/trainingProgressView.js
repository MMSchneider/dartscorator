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

/** Render practice-only history with exact challenge selection and one suggested next exercise. */
window.TrainingProgressView = function (options) {
  "use strict";
  const {$,t,h,fmt,esc,exercises,instructions,start,single} = options;
  const progress = window.TrainingProgress;
  const engine = window.TrainingStarter;
  let groups = [], player, selected, draft, book, newest;
  const title = item => t(exercises[item.drill][0]);
  const roundsLabel = n => n === 1 ? h("1 round") : h("{n} rounds",{n});
  const date = time => new Date(time).toLocaleString(document.documentElement.lang,
    {day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});

  /** Give different goals for the same drill distinct, compact labels. */
  function label(item) {
    const id = item.drill;
    let suffix = "";
    if (engine.checkoutDrills.includes(id)) suffix = t(item.rule + " out");
    if (item.floor) suffix = item.floor+"+";
    if (item.fields) suffix = [suffix,item.fields.map(n=>(id === "adaptive" ? "D" : "")+n).join(" → ")]
      .filter(Boolean).join(" · ");
    if (["best","beat"].includes(id)) suffix = item.baseline == null ? t("Baseline") :
      t("Goal: beat {n} points.", {n:fmt(item.baseline/(id==="beat"?3:1))});
    return [title(item),suffix].filter(Boolean).join(" · ");
  }

  /** Express one round or a mean of rounds in the same scoring units. */
  function metric(item,value) {
    const id = item.drill;
    const n = fmt(value);
    if (engine.checkoutDrills.includes(id)) return value === 1 ? t("1 finish") : t("{n} finishes",{n});
    if (id === "minimum" || id === "sudden") return value === 1 ? t("1 goal met") : t("{n} goals met",{n});
    if (id === "consistency") return t("Streak of {n}",{n});
    if (id === "clock") return n+" / 20";
    if (id === "beat") return t("{n} points per visit",{n:fmt(value/3)});
    if (engine.exact.includes(id) || ["starter","weak","switch"].includes(id)) return n+" / 9";
    return t("{n} points",{n});
  }

  /** Rates use the actual number of darts requested, or visits starting at each finish. */
  function targets(report) {
    const {samples,kind,item} = report;
    const fields = Object.keys(samples);
    if (["number","exact"].includes(kind) && item.drill !== "clock") {
      const order = engine.rotation(item);
      fields.sort((a,b)=>order.indexOf(Number(a))-order.indexOf(Number(b)));
    }
    if (!fields.length) return "";
    const names = {number:"Number hits",exact:"Exact hits",checkout:"Checkouts by visit start",bull:"Bull hits"};
    const prefix = kind === "exact" ? item.drill === "triple" ? "T" : "D" : "";
    const rows = fields.map(field => {
      const {hits,tries} = samples[field];
      const percent = 100*hits/tries;
      return `<tr><th scope="row">${kind==="bull" ? "25 / 50" : prefix+field}</th><td>${hits} / ${tries}</td>
        <td><span class="tr-rate" aria-hidden="true"><i style="width:${percent}%"></i></span>${fmt(percent)}%</td></tr>`;
    }).join("");
    const table = `<table><thead><tr><th>${h(kind==="checkout" ? "Start" : "Target")}</th>
      <th>${h("Successes / attempts")}</th><th>${h("Rate")}</th></tr></thead><tbody>${rows}</tbody></table>`;
    return fields.length > 6 ? `<details><summary>${h(names[kind])}</summary>${table}</details>` :
      `<h4>${h(names[kind])}</h4>${table}`;
  }

  /** Prefer the next level when it changes, preserving the exact previous challenge as a separate action. */
  function advice(report) {
    const {item,samples,kind,sessions} = report;
    const next = single(item.drill);
    if (draft) return {text:t("Finish your paused session before starting another challenge."),action:()=>start(),button:"Resume training"};
    if (item.floor && next.floor !== item.floor) {
      return {text:t("Try the current floor of {n} points. Results at other levels stay separate.",{n:next.floor}),
        button:"Try current level",action:()=>start(next),alternative:true};
    }
    const lowest = Object.keys(samples).filter(k=>samples[k].tries >= 3)
      .sort((a,b)=>samples[a].hits/samples[a].tries-samples[b].hits/samples[b].tries)[0];
    let text = t(sessions === 1 ? "Repeat this challenge to get your first comparison." : "Try to beat your best round under the same rules.");
    if (lowest && samples[lowest].hits < samples[lowest].tries && ["number","exact"].includes(kind)) {
      const prefix = kind === "exact" ? item.drill === "triple" ? "T" : "D" : "";
      text = t("Repeat the challenge and focus on {field}. You hit it {hits} times in {tries} darts.",
        {field:prefix+lowest,...samples[lowest]});
    }
    return {text,button:"Repeat this challenge",action:()=>start(item)};
  }

  /** Compare recent and earlier sessions for the exact selection, without mixing dates or challenges. */
  function compare() {
    const group = groups[Number($("challenge").value)];
    const host = $("comparison");
    if (!group) {
      host.innerHTML = `<h3>${h("Your first result")}</h3>
        <p>${h("Complete a session to set a baseline. Your scores and target counts will appear here.")}</p>
        <button class="btn btn-outline-success" id="tr-next">${h(draft ? "Resume training" : "Start training")}</button>`;
      $("next").onclick = () => start();
      return;
    }
    selected = progress.key(group.item);
    const report = progress.report(group);
    const {item,best,size,earlier,recent,latest,sessions} = report;
    const next = advice(report);
    const score = value => esc(metric(item,value));
    const period = sample => `${score(sample.average)} · ${roundsLabel(sample.rounds)}`;
    const rates = size && earlier.rate != null && recent.rate != null;
    const delta = rates ? recent.rate - earlier.rate : 0;
    const rateTrend = rates ? `<p class="tr-rate-trend">${h(report.kind === "checkout" ? "Visit conversion" : "Hit rate")} ·
      ${fmt(earlier.rate)}% → ${fmt(recent.rate)}%<br>
      ${h("{n} percentage points",{n:(delta > 0 ? "+" : "")+fmt(delta)})}</p>` : "";
    host.innerHTML = `<div class="tr-progress-grid"><div>
      <p>${esc(instructions(item))}</p>
      <dl><dt>${h("Latest round average")}</dt><dd>${score(latest.average)}</dd>
      <dt>${h("Best round")}</dt><dd>${score(best)}</dd></dl>
      <h4>${h("Trend")} · ${sessions === 1 ? h("1 session") : h("{n} sessions",{n:sessions})}</h4>
      ${size ? `<p>${size === 1 ? h("1 session per group") : h("{n} sessions per group",{n:size})}</p><dl>
        <dt>${h("Earlier results")}</dt><dd>${period(earlier)}</dd>
        <dt>${h("Recent")}</dt><dd>${period(recent)}</dd></dl>${rateTrend}` :
       `<p>${h("Baseline recorded. A second matching session enables comparison.")}</p>`}
      </div><div>${targets(report)}
      <div class="tr-next"><h4>${h("Next practice")}</h4><p>${esc(next.text)}</p>
      <button class="btn btn-outline-success" id="tr-next">${h(next.button)}</button>
      ${next.alternative ? `<button class="btn btn-outline-light" id="tr-same">${h("Repeat this challenge")}</button>` : ""}</div></div></div>`;
    $("next").onclick = next.action;
    if (next.alternative) $("same").onclick = () => start(item);
  }

  /** Keep completed and discarded entries visibly separate. Plans show each task and its round mean. */
  function recentList() {
    const entries = book.completed.slice(0,8).map(entry =>
      `<li><time>${esc(date(entry.time))}</time><div>${entry.groups.map(g=>
        `<div>${esc(label(g.item))} · ${esc(metric(g.item,g.sum/g.rounds))} · ${roundsLabel(g.rounds)}</div>`).join("")}</div></li>`).join("");
    const abandoned = book.abandoned.slice(0,8).map(entry =>
      `<li><time>${esc(date(entry.time))}</time><span>${entry.drill==="plan" ? h("Session plan") : esc(title(entry))}
      · ${h("{n} darts",{n:entry.darts})}</span></li>`).join("");
    $("recent").innerHTML = (entries ? `<h4>${h("Recently completed")}</h4><ul>${entries}</ul>` : "") +
      (abandoned ? `<details><summary>${h("Abandoned sessions")} · ${book.abandoned.length}</summary>
      <p>${h("Excluded from records, comparisons and difficulty changes.")}</p><ul>${abandoned}</ul></details>` : "");
  }

  /** Preserve a manual selection across network refreshes, but prefer a newly confirmed result. */
  function render(value,id,session) {
    if (!value) return;
    if (id !== player || newest !== value.completed[0]?.time) selected = null;
    newest = value.completed[0]?.time;
    player = id;
    book = value;
    draft = session;
    groups = progress.groups(book);
    $("choice").hidden = !groups.length;
    $("challenge").replaceChildren(...groups.map((group,i)=>new Option(label(group.item),String(i))));
    $("challenge").selectedIndex = Math.max(0,groups.findIndex(group=>progress.key(group.item)===selected));
    compare();
    recentList();
  }
  $("challenge").onchange = compare;
  return {render};
};
