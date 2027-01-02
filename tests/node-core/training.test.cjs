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

/** Exercise X01 reconstruction, access and effective history on isolated scorecards. */
const assert = require("node:assert/strict");
const test = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { migrateDatabase } = require("../../dist/core/src/database/schema.js");
const { resultRecorder } = require("../../dist/core/src/games/record-result.js");
const { trainingReader, replayVisit, analyseTraining } = require("../../dist/core/src/games/training.js");

/** Encode successive visits in the scorer's canonical tuple format. */
const log = visits => visits.flatMap((visit, i) => visit.map(([n, m = 1], j) => [i * 3 + j + 1, 1, 1, i + 1, n, m]));
const start32 = [[[20,3],[20,3],[20,3]], [[20,3],[9],[20]]];

test("a leg-ending visit is a single opportunity, including after a bust", () => {
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db);
  db.exec("INSERT INTO players(id,name,email,is_guest) VALUES(1,'A','',0),(2,'B','',0),(3,'Guest','',1)");
  const read = trainingReader(db), save = resultRecorder(db);
  const game = { gameId:"one", gameType:"301", gameFormat:"First to", winnerId:1, checkinRule:"Straight",
    checkoutRule:"Double", numSets:1, numLegs:1, gameEndDateTime:"2020-03-16T12:00:00Z" };
  const rows = [{id:1,playerStats:{ currentTotalGamePoints:301,currentGameThrows:12,
    dartLog:log([...start32,[[20,3]],[[16],[8],[4,2]]]) }}];
  save(game, rows);
  save(game, rows);
  save({...game,gameId:"cr",gameType:"cricket"}, rows);
  const a = read("1");
  assert.deepEqual(a.finishes.find(f=>f.start===32),{start:32,rule:"Double",wins:1,attempts:2,busts:1});
  assert.equal(a.average,75.25);
  assert.equal(a.firstNine,269/3);
  assert.equal(a.recorded,10);
  assert.equal(a.visits,1);
  assert.equal(a.median,180);
  assert.equal(read("2").average,null);
  assert.equal(read("1","30d").games,0);
  assert.equal(read("1","all","501").games,0);
  assert.deepEqual(read().players.map(p=>p.name),["A","B"]);
  for(const id of ["3","1,2","0","999"]) assert.throws(()=>read(id));
  assert.throws(()=>read("1","all","cricket"));
  assert.throws(()=>read("1","week"));
  db.exec("DELETE FROM game_history WHERE game_id='one'");
  assert.equal(read("1").games,0);
  db.close();
});

test("incomplete visits, exact doubles, bulls, misses and impossible checkouts", () => {
  const dart = (segment,multiplier=1)=>({segment,multiplier});
  assert.equal(replayVisit(32,"Double",[dart(16)]),null);
  assert.equal(replayVisit(32,"Double",[dart(16,2)]).won,true);
  assert.equal(replayVisit(32,"Double",[dart(16),dart(16)]).bust,true);
  assert.equal(replayVisit(25,"Straight",[dart(25)]).won,true);
  assert.equal(replayVisit(50,"Double",[dart(25,2)]).won,true);
  const game={id:"g",type:"301",opening:"Straight",rule:"Double",points:142,darts:6};
  const feed=()=>[dart(20,3),dart(20,3),dart(11,2),dart(0),dart(0),dart(0)]
    .map((d,i)=>({...d,ordinal:i+1,set_no:1,leg_no:1,round_no:1+Math.floor(i/3)}));
  const stats=analyseTraining([game],feed);
  assert.deepEqual(stats.finishes,[]);
  assert.deepEqual(stats.positions,[60,60,22]);
  assert.equal(stats.bins.find(b=>b.segment===0).hits,3);
  assert.equal(analyseTraining([{...game,opening:"Double"}],feed).visits,0);
  assert.equal(analyseTraining([{...game,darts:7}],feed).visits,0);
});

test("large deterministic history pools same-visit positions and non-overlapping trends", () => {
  const games=Array.from({length:5000},(_,i)=>({id:String(i),type:"701",opening:"Straight",rule:"Double",points:0,darts:18}));
  const stats=analyseTraining(games,id=>Array.from({length:18},(_,i)=>({
    ordinal:i+1,set_no:1,leg_no:1,round_no:1+Math.floor(i/3),segment:i%3===0?0:Number(id)<4990?10:20,multiplier:1,
  })));
  assert.equal(stats.recorded,90000);
  assert.deepEqual(stats.positions,[0,10.02,10.02]);
  assert.deepEqual(stats.range,[20,40]);
  assert.equal(stats.trends[0].change,-100);
  assert.equal(stats.trends[0].recent.visits,60);
});

const { evidenceGame, trainingFindings } = require("../../dist/core/src/games/training-findings.js");

/** Build chronological rows with separate denominator counts on either side of a comparison. */
function samples(counts, fields) {
  return counts.map((n,i) => ({...evidenceGame("501","Double"), ...fields(n,i)}));
}

test("scoring thresholds include 30 visits over three games and exactly five points", () => {
  const compare = (counts, gap, limits) => trainingFindings(samples(counts, n=>({
    scoring:n, first:10*n, others:2*(10+gap)*n,
  })), 17, "30d", limits);
  const a = compare([10,10,10],5);
  assert.equal(a.recommendation,"focus");
  assert.deepEqual(a.priorities.map(p=>[p.drill,p.player,p.period,p.type,p.rule,p.gap,p.strength]),
    [["first",17,"30d","501","Double",5,"standard"]]);
  assert.equal(compare([10,10,9],5).recommendation,"starter");
  assert.equal(compare([15,15],5).recommendation,"starter");
  assert.equal(compare([10,10,10],4.9).recommendation,"maintenance");
  assert.equal(compare([10,10,10],5,{points:6}).recommendation,"maintenance");
  assert.equal(compare([10,10,10,10,10,10],5).priorities[0].strength,"extended");
  assert.equal(trainingFindings([],1,"all").recommendation,"starter");
});

test("opening and later scoring visits must independently meet both thresholds", () => {
  const rows = samples([10,10,10], n=>({early:n,earlyPoints:n*40,later:n,laterPoints:n*45}));
  const findings = () => trainingFindings(rows,1,"all").priorities;
  assert.equal(findings()[0].drill,"nine");
  rows[0].laterPoints--;
  assert.deepEqual(findings(),[]);
  rows[0].laterPoints++;
  rows[0].later--;
  assert.deepEqual(findings(),[]);
  rows[0].later++;
  rows[0].early = 0;
  rows[1].early = 20;
  assert.deepEqual(findings(),[]);
});

test("rate comparisons use pooled non-overlapping games with exact 10 point gaps", () => {
  const rows = samples([7,7,6,6,7,7], (n,i)=>({
    from32:n, wins32:i<3 ? 3 : i===3 ? 1 : 3, finishes:n, busts:i===3 ? 2 : 0,
    scoring:10, low:i<3 ? 2 : 3,
  }));
  const findings = (input=rows, limits={}) => trainingFindings(input,1,"all",limits).priorities;
  const [a,b] = findings();
  assert.equal(a.drill,"ladder");
  assert.equal(b.drill,"minimum");
  assert.equal(a.gap,10);
  assert.deepEqual(a.observed,{games:3,visits:20,total:7});
  assert.deepEqual(a.reference,{games:3,visits:20,total:9});
  assert.equal(b.gap,10);
  assert.equal(findings().length,2);
  assert.deepEqual(findings(rows,{percentagePoints:11}),[]);
  assert.deepEqual(findings(rows,{games:4}),[]);
  assert.deepEqual(findings(rows,{checkout:21,scoring:31}),[]);
  for (const index of [0,5]) {
    const copy = structuredClone(rows);
    copy[index].from32--;
    assert.ok(!findings(copy).some(p=>p.drill==="ladder"));
    copy[index].rule = "Straight";
    assert.deepEqual(findings(copy),[]);
    copy[index].type = "301";
    copy[index].rule = "Double";
    assert.deepEqual(findings(copy),[]);
  }
  rows[3].wins32++;
  assert.deepEqual(findings().map(p=>p.drill),["minimum","safe"]);
  rows[3].busts--;
  rows[3].low--;
  assert.deepEqual(findings(),[]);
});

test("ranking caps and deduplicates related evidence across game types", () => {
  const rows = samples([10,10,10,10,10,10], (n,i)=>({
    first:0, others:400, scoring:n, low:i<3 ? 0 : 1,
    early:n, earlyPoints:400, later:n, laterPoints:500,
    finishes:n, busts:i<3 ? 0 : 4,
  }));
  const priorities = trainingFindings([...rows,...rows.map(row=>({...row,type:"301"}))],1,"all").priorities;
  assert.deepEqual(priorities.map(p=>p.drill),["first","safe","nine"]);
  assert.ok(priorities.every(p=>p.type==="301"));
});

test("recent profiles separate steady weaknesses by out rule and retain frequent failed starts", () => {
  const games = samples([10,10,10], n => ({
    scores:[10,10,10,10,55,55,55,55,55,55], scoring:n, low:4, finishes:7, busts:2,
    starts:new Map([[62,{attempts:2,wins:0}],[32,{attempts:5,wins:4}]]),
  }));
  const result = trainingFindings([...games, {...games[0],rule:"Straight"}],1,"all");
  assert.deepEqual(result.priorities,[]);
  const [profile,small] = result.profiles;
  assert.equal(profile.median,55);
  assert.equal(profile.cutoff,42);
  assert.equal(profile.low,12);
  assert.equal(profile.lowGames,3);
  assert.equal(profile.busts.total,6);
  assert.deepEqual(profile.recurring,[{start:62,games:3,attempts:6,wins:0}]);
  assert.equal(small.median,null);
  assert.deepEqual(small.recurring,[]);
  const newer = samples(Array(10).fill(10),n=>({scores:Array(n).fill(60),scoring:n}));
  assert.equal(trainingFindings([...games,...newer],1,"all").profiles[0].low,0);
});

test("saved effective visits produce the player's 32 comparison and deletion invalidates it", () => {
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db);
  db.exec("INSERT INTO players(id,name,email,is_guest) VALUES(1,'A','',0),(2,'B','',0)");
  const read = trainingReader(db), save = resultRecorder(db);
  for (let i=0; i<6; i++) {
    // Seven legs per game. Recent visits fail once from 32 before a successful checkout.
    const visits = [...start32, ...(i<3 ? [] : [[[0],[0],[0]]]), [[16],[8],[4,2]]];
    const dartLog = Array.from({length:7},(_,leg)=>log(visits).map(([ordinal,set,,round,n,m])=>
      [ordinal + leg*visits.length*3,set,leg+1,round,n,m])).flat();
    const game = {gameId:"focus"+i,gameType:"301",gameFormat:"First to",winnerId:1,checkinRule:"Straight",
      checkoutRule:"Double",numSets:1,numLegs:7,gameEndDateTime:"2020-03-1"+i+"T12:00:00Z"};
    const stats = [{id:1, playerStats:{ currentTotalGamePoints:301*7,currentGameThrows:dartLog.length,dartLog }}];
    save(game,stats);
    save(game,stats);
  }
  const [lead] = read("1","all","301").priorities;
  assert.equal(lead.drill,"ladder");
  assert.equal(lead.gap,50);
  assert.deepEqual(lead.observed,{games:3,visits:42,total:21});
  assert.deepEqual(lead.reference,{games:3,visits:21,total:21});
  assert.deepEqual(read("2").priorities,[]);
  assert.deepEqual(read("1","30d").priorities,[]);
  assert.deepEqual(read("1","all","501").priorities,[]);
  db.exec("DELETE FROM game_history WHERE game_id='focus5'");
  assert.deepEqual(read("1").priorities,[]);
  db.close();
});

/** One scoring visit per leg. Vary only the supplied pre-throw context and observed last dart. */
function repeatStats(sizes, first = [20,3], second = [20,1], outcomes = [[5,1]], settings = {}) {
  const games = sizes.map((n,i)=>({id:String(i),type:"501",opening:"Straight",rule:"Double",
    points:0,darts:n*3,...settings}));
  return analyseTraining(games,id=>Array.from({length:sizes[Number(id)]},(_,leg)=>
    [first,second,outcomes[leg%outcomes.length]].map(([segment,multiplier],i)=>({
      ordinal:leg*3+i+1,set_no:1,leg_no:leg+1,round_no:1,segment,multiplier,
    }))).flat());
}

test("possible repeat targets use only the first two fields and pre-dart remainder", () => {
  const observed = repeatStats([10,10,10],undefined,undefined,[[5,3],[1,2],[0,1],[25,2],[20,1]]);
  assert.deepEqual(observed.estimatedRepeats,[{number:20,type:"501",rule:"Double",games:3,visits:30,
    counts:{0:6,1:6,5:6,20:6,25:6}}]);
  assert.equal(observed.recorded,90);
  assert.equal(observed.bins.find(b=>b.segment===5).hits,6);
  assert.deepEqual(observed.finishes,[]);
  const allOther = repeatStats([10,10,10],undefined,undefined,[[19,3]]);
  assert.equal(allOther.estimatedRepeats[0].number,20);
  assert.equal(allOther.estimatedRepeats[0].visits,30);
  assert.equal(repeatStats([10,10,10],[19,1],[19,3]).estimatedRepeats[0].number,19);
  for (const [a,b] of [[[20,3],[19,3]],[[20,1],[20,1]],[[20,2],[20,3]],[[0,1],[20,3]],
    [[25,1],[25,1]],[[18,3],[18,3]],[[6,3],[18,1]]])
    assert.deepEqual(repeatStats([10,10,10],a,b).estimatedRepeats,[]);
});

test("insufficient or ambiguous histories retain the distribution alone", () => {
  for (const sizes of [[15,15],[10,10,9]]) {
    const stats = repeatStats(sizes);
    assert.deepEqual(stats.estimatedRepeats,[]);
    assert.equal(stats.bins.length,3);
  }
  for (const options of [{type:"301"},{opening:"Double"},{rule:"Bulls"},{darts:31}]) {
    const stats = repeatStats([10,10,10],undefined,undefined,undefined,options);
    assert.deepEqual(stats.estimatedRepeats,[]);
    assert.equal(stats.recorded,90);
  }
});

test("repeat evidence excludes reachable setup scores and never pools different out rules", () => {
  // 501 - opening visit - T20 - S20. Test exactly 230/240, then one point above.
  const analyse = (rule,delta) => analyseTraining([0,1,2].map(i=>({
    id:String(i),type:"501",opening:"Straight",rule,points:0,darts:90,
  })),()=>Array.from({length:10},(_,i)=>[
    [20,3],[20,3],[20,3], [rule==="Double"?11-delta:1-delta,1],[0,1],[0,1], [20,3],[20,1],[5,1],
  ].map(([segment,multiplier],j)=>({segment,multiplier,ordinal:i*9+j+1,set_no:1,leg_no:i+1,
    round_no:1+Math.floor(j/3)}))).flat());
  for (const rule of ["Double","Straight"]) {
    assert.equal(analyse(rule,0).estimatedRepeats[0].visits,30);
    assert.equal(analyse(rule,1).estimatedRepeats[0].visits,60);
  }
  const split = analyseTraining(["Double","Straight","Double"].map((rule,i)=>({
    id:String(i),type:"501",opening:"Straight",rule,points:0,darts:30,
  })),()=>Array.from({length:30},(_,i)=>({segment:20,multiplier:3,ordinal:i+1,
    set_no:1,leg_no:1+Math.floor(i/3),round_no:1})));
  assert.deepEqual(split.estimatedRepeats,[]);
});

test("measured solo practice is atomic, retryable and separate from X01 and guests", t => {
  const { practiceRecorder } = require("../../dist/core/src/games/practice-throws.js");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec("INSERT INTO players(id,name,email,is_guest) VALUES(1,'A','',0),(2,'B','',0),(3,'Guest','',1)");
  const save = practiceRecorder(db), read = trainingReader(db);
  const darts = [[1,20,3,0,103,"T20"],[3,0,1,-176,0,null]];
  const batch = {playerId:1,sessionId:"a".repeat(32),darts};
  for (const bad of [[2,25,3,0,0,"Bull"], [2,1,1,NaN,0,null], [2,1,1,0,20,"T25"], darts[0]])
    assert.throws(() => save({...batch,darts:[darts[0],bad]}), /Invalid practice/);
  assert.throws(() => save({...batch,playerId:3}));
  assert.equal(read("1").practiceDarts,undefined);
  save(batch);
  save(batch);
  assert.deepEqual(read("1").practiceDarts,darts);
  assert.equal(read("1").recorded,0);
  assert.equal(read("2").practiceDarts,undefined);
  db.exec("UPDATE practice_throws SET recorded_at=1");
  assert.equal(read("1","30d").practiceDarts,undefined);
  db.exec("DELETE FROM players WHERE id=1");
  assert.equal(db.prepare("SELECT count(*) AS n FROM practice_throws").get().n,0);
});
