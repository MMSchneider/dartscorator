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

/** Verify stored game history, player comparisons and reports against disposable SQLite databases. */
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const { migrateDatabase } = require("../../dist/core/src/database/schema.js");
const { resultDeleter } = require("../../dist/core/src/games/delete-result.js");
const { gameReportReader } = require("../../dist/core/src/games/game-report.js");
const { historyReader } = require("../../dist/core/src/games/history.js");
const { playerStatsReader } = require("../../dist/core/src/games/player-statistics.js");
const { resultRecorder } = require("../../dist/core/src/games/record-result.js");
const { statsCalendar } = require("../../dist/core/src/games/statistics-calendar.js");
const { statisticsReportReader } = require("../../dist/core/src/games/statistics-report.js");
const { gameReportMessage } = require("../../dist/core/src/mail/game-report-message.js");
const { statisticsReportMessage } = require("../../dist/core/src/mail/statistics-report-message.js");

test("history preserves empty summaries and keeps target games out of the X01 totals", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const read = historyReader(db);
  const { server_time, ...empty } = read();
  assert.ok(Number.isInteger(server_time));
  assert.deepEqual(empty, {
    games: [], tournaments: [], standings: [],
    totals: { games: 0, players: 0, seconds: 0, darts: 0, average: 0, n180: 0, highest: 0, first_ts: null, last_ts: null },
    records: { best_average: null, highest_round: null },
  });

  db.exec("INSERT INTO players (id, name, email) VALUES (19, 'Alpha', ''), (20, 'Bravo', '')");
  const record = resultRecorder(db);
  const info = {
    gameFormat: "First to", checkinRule: "Straight", checkoutRule: "Double", numSets: 1, numLegs: 1,
    winnerId: 20, gameStartDateTime: "2025-11-24T11:23:00-03:00", gameEndDateTime: "2025-11-24T14:24:01Z",
  };
  const short = { id: 19, playerStats: {
    currentGameAverage: 90.125, currentGameThrows: 3, currentTotalGamePoints: 90, currentHighestTotal: 180,
    currentNumberOf180s: 1, currentNumberOfGamesWon: 1,
  } };
  const long = { id: 20, playerStats: { currentGameAverage: 60.05, currentGameThrows: 12, currentTotalGamePoints: 240 } };
  record({ ...info, gameId: "a-match", gameType: "501" }, [short, long]);
  record({ ...info, gameId: "b-around", gameType: "around" }, [short]);
  record({ ...info, gameId: "c-connect", gameType: "connect4" }, [short]);
  record({ ...info, gameId: "d-empty", gameType: "501" }, []);

  const { games, standings, totals, records } = read();
  assert.deepEqual(games.map(game => game.id), ["b-around", "a-match"]);
  assert.deepEqual(games[1].players.map(({ id, won, average }) => [id, won, average]),
    [[20, true, 60.05], [19, false, 90.13]]);
  assert.deepEqual(games[1].start_ts, Date.parse(info.gameStartDateTime) / 1000);
  assert.deepEqual(standings.map(({ id, best_avg, form }) => [id, best_avg, form]),
    [[20, 60.1, ["W"]], [19, 0, ["L"]]]);
  const end = Date.parse(info.gameEndDateTime) / 1000;
  assert.deepEqual(totals, {
    games: 1, players: 2, seconds: 61, darts: 15, average: 66, n180: 1, highest: 180, first_ts: end, last_ts: end,
  });
  assert.deepEqual(records, { best_average: { id: 20, name: "Bravo", value: 60.1 }, highest_round: { id: 19, name: "Alpha", value: 180 } });
});

test("deleting a result reverses career totals and preserves imported history gaps", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const record = resultRecorder(db);
  const remove = resultDeleter(db);
  db.exec(`
    INSERT INTO players (id, name, email) VALUES (19, 'Alpha', '');
    INSERT INTO players (id, name, email, allTimeGamesPlayed, allTimeAverage, allTimeHighestTotal)
      VALUES (20, 'Bravo', '', 3, 3225, 120);
  `);
  const game = {
    gameType: "501", gameFormat: "First to", checkinRule: "Straight", checkoutRule: "Double",
    numSets: 1, numLegs: 1, winnerId: 19,
  };
  const players = [19, 20].map(id => ({ id, playerStats: {
    currentGameAverage: 60.25, currentGameThrows: 15, currentTotalGamePoints: 301,
    currentHighestTotal: 180, currentCheckoutOpportunities: 3, currentSuccessfulCheckouts: 1,
    currentNumberOf180s: 1,
  } }));
  record({ ...game, gameId: "previous" }, [{ id: 19, playerStats: {
    currentGameAverage: 33.25, currentHighestTotal: 80, currentCheckoutOpportunities: 4, currentSuccessfulCheckouts: 1,
  } }]);
  const previous = db.prepare("SELECT * FROM players WHERE id = 19").get();
  record({ ...game, gameId: "current" }, players);
  record({ ...game, gameId: "target", gameType: "cricket" }, players);
  assert.deepEqual(remove("CURRENT"), { games: 1, tournament_id: null });
  assert.deepEqual(db.prepare("SELECT * FROM players WHERE id = 19").get(), previous);
  assert.deepEqual(Object.values(db.prepare(`
    SELECT allTimeGamesPlayed, allTimeAverage, allTimeHighestTotal FROM players WHERE id = 20
  `).get()), [3, 3225, 0]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM player_averages WHERE game_id = 'current'").get().n, 0);
  assert.throws(() => remove("current"), { status: 404, message: "Game not found" });

  remove("target");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cricket_player_stats").get().n, 0);
  assert.deepEqual(db.prepare("SELECT * FROM players WHERE id = 19").get(), previous);
});

test("tournament deletion removes all linked games and rolls back together with checkpoint cleanup", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const record = resultRecorder(db);
  const remove = resultDeleter(db);
  db.exec(`
    INSERT INTO players (id, name, email) VALUES (19, 'Alpha', '');
    INSERT INTO tournaments (id, name, format, admin_pin_hash, settings)
      VALUES (6, 'Fixture', 'knockout', '', '{}'), (7, 'Empty fixture', 'knockout', '', '{}');
    INSERT INTO tournament_players (tournament_id, player_id, seed) VALUES (6, 19, 1);
    INSERT INTO tournament_matches (id, tournament_id, stage, round, slot, settings, game_id)
      VALUES (1, 6, 'K', 1, 1, '{}', 'linked'), (2, 6, 'K', 1, 2, '{}', 'missing');
    INSERT INTO tournament_board_clients (tournament_id, board_no, role, client_id, last_seen)
      VALUES (6, 1, 'scorer', 'fixture', CURRENT_TIMESTAMP);
    INSERT INTO active_games (game_key, state) VALUES ('t6-m1', '{}'), ('t61-m1', '{}'), ('normal', '{}');
  `);
  const game = {
    gameType: "501", gameFormat: "First to", checkinRule: "Straight", checkoutRule: "Double",
    numSets: 1, numLegs: 1, winnerId: 19,
  };
  const players = [{ id: 19, playerStats: { currentGameAverage: 55, currentHighestTotal: 85 } }];
  record({ ...game, gameId: "tournament" }, players, { id: 6, matchId: 1 });
  record({ ...game, gameId: "linked" }, players);
  record({ ...game, gameId: "orphan" }, players, { id: 5, matchId: 2 });

  db.exec("CREATE TRIGGER reject_delete BEFORE DELETE ON tournaments BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
  assert.throws(() => remove("tournament"), /fixture failure/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM player_averages").get().n, 3);
  assert.equal(db.prepare("SELECT allTimeGamesPlayed AS n FROM players WHERE id = 19").get().n, 3);
  assert.ok(db.prepare("SELECT 1 FROM active_games WHERE game_key = 't6-m1'").get());
  db.exec("DROP TRIGGER reject_delete");

  assert.deepEqual(remove("tournament"), { games: 2, tournament_id: 6 });
  assert.deepEqual(remove("orphan"), { games: 1, tournament_id: null });
  assert.deepEqual(remove(7), { games: 0, tournament_id: 7 });
  assert.throws(() => remove(6), { status: 404, message: "Tournament not found" });
  for (const table of ["tournaments", "tournament_players", "tournament_matches", "tournament_board_clients",
    "game_history", "game_player_stats", "player_averages"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
  assert.deepEqual(db.prepare("SELECT game_key FROM active_games ORDER BY game_key").all().map(row => row.game_key),
    ["normal", "t61-m1"]);
  assert.deepEqual(Object.values(db.prepare(`
    SELECT allTimeGamesPlayed, allTimeAverage, allTimeHighestTotal FROM players WHERE id = 19
  `).get()), [0, 0, 0]);
});

test("reports preserve the Cricket fallback for games recorded before target totals", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const report = gameReportReader(db).read;
  assert.throws(() => report(""), { status: 404, message: "No games have been played yet." });
  db.exec("INSERT INTO players (id, name, email) VALUES (19, 'Alpha', 'alpha@example.test')");
  resultRecorder(db)({
    gameId: "cricket-fixture", gameType: "cricket", gameFormat: "First to", checkinRule: "-", checkoutRule: "Standard",
    numSets: 1, numLegs: 1, winnerId: 19,
  }, [{ id: 19, playerStats: { currentGameAverage: 3.5, currentGameThrows: 3 }, cricketMarks: 4 }]);
  db.exec("DELETE FROM cricket_player_stats");

  assert.throws(() => report(""), { status: 404, message: "No games have been played yet." });
  const { players: [player], nav } = report("cricket-fixture");
  assert.equal(player.mpr, 3.5);
  assert.equal(player.marks, 4);
  assert.equal(player.target_hits_available, false);
  assert.deepEqual(player.target_hits, { 15: 0, 16: 0, 17: 0, 18: 0, 19: 0, 20: 0, 25: 0 });
  assert.deepEqual(nav, { prev: null, next: null, number: 1, total: 1 });
});

test("X01 reports bound the browser trend and render the email chart as a PNG", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec("INSERT INTO players (id, name, email) VALUES (19, 'Alpha', ''), (20, 'Bravo', '')");
  const record = resultRecorder(db);
  for (let i = 1; i <= 23; i++) {
    const time = `2026-01-01T10:00:${i === 22 ? 21 : String(i).padStart(2, "0")}Z`;
    record({
      gameId: `game-${String(i).padStart(2, "0")}`, gameType: "501",
      gameFormat: "First to", checkinRule: "Straight", checkoutRule: "Double", numSets: 1, numLegs: 1, winnerId: 19,
      gameStartDateTime: time, gameEndDateTime: time, gameDuration: 60,
    }, [19, 20].map(id => ({ id, playerStats: {
      currentGameAverage: i === 21 ? 33.25 : 30, currentGameThrows: 9, currentTotalGamePoints: 90,
    } })));
  }

  const reports = gameReportReader(db);
  const { players: [winner], nav, insights, pairs } = reports.read("game-21");
  assert.equal(reports.read("").game.id, "game-23");
  assert.deepEqual(nav, { prev: "game-20", next: "game-22", number: 21, total: 23 });
  assert.equal(winner.prev.games, 21);
  assert.equal(winner.total.games, 22);
  assert.equal(winner.series.length, 20);
  assert.deepEqual(winner.series.slice(-2).map(point => point.current), [true, false]);
  assert.deepEqual(pairs, [{ a: 19, b: 20, games: 22, a_wins: 22, b_wins: 0 }]);
  assert.ok(insights.some(({ text }) => text === "New personal best average for Alpha: 33.2 (previous best 30.0)."));

  const messageData = reports.forMail("game-21");
  assert.equal(messageData.chart[0].points.length, 12);
  assert.doesNotMatch((await gameReportMessage(reports.forMail("game-20"))).html, /Throw heatmaps/);
  db.exec(`INSERT INTO game_throws (game_id,ordinal,player_id,set_no,leg_no,round_no,segment,multiplier) VALUES
    ('game-21',1,19,1,1,1,20,3), ('game-21',2,19,1,1,1,20,3), ('game-21',3,19,1,1,1,0,1),
    ('game-21',4,20,1,1,1,25,2), ('game-22',1,19,1,1,1,20,3)`);
  db.exec("UPDATE game_throws SET hit_x=-8.5, hit_y=103 WHERE game_id='game-21' AND ordinal=1");
  const mapped = await gameReportMessage(reports.forMail("game-21"));
  assert.match(mapped.html, /1 measured/);
  assert.match(mapped.html, /src="cid:heatmap-19"/);
  assert.match(mapped.html, /src="cid:heatmap-20"/);
  assert.match(mapped.html, /src="cid:trend"/);
  assert.match(mapped.text, /Alpha: 3 recorded darts · 1 miss · T20 × 2/);
  assert.match(mapped.text, /Bravo: 1 recorded dart · 0 misses · D25 × 1/);
  assert.deepEqual(mapped.images.map(image => image.cid), ["heatmap-19", "heatmap-20"]);
  for (const { content } of mapped.images) {
    assert.equal(content.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.deepEqual([content.readUInt32BE(16), content.readUInt32BE(20)], [496, 496]);
  }
  const message = await gameReportMessage(messageData);
  assert.match(message.html, /src="cid:trend"/);
  assert.equal(message.trend.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.deepEqual([message.trend.readUInt32BE(16), message.trend.readUInt32BE(20)], [820, 540]);
});

test("player statistics use local calendar days through DST and preserve leap-day overflow", () => {
  const zone = "Europe/Berlin";
  const sinceMarch = statsCalendar("30d", Date.parse("2026-04-04T22:30:00Z"), zone);
  assert.equal(sinceMarch.since, Date.parse("2026-03-05T23:30:00Z") / 1000);
  assert.deepEqual(sinceMarch.months.at(-1), { key: "2026-04", label: "Apr", year: "2026" });
  assert.equal(sinceMarch.monthOf(Date.parse("2026-03-31T22:00:00Z") / 1000), "2026-04");
  const leap = statsCalendar("12m", Date.parse("2024-02-29T11:00:00Z"), zone);
  assert.equal(leap.since, Date.parse("2023-03-01T11:00:00Z") / 1000);
});

test("player profiles keep X01 trends and standings apart from target modes and undecided pairs", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec(`
    INSERT INTO players (id, name, email) VALUES (19, 'Álpha', ''), (20, 'alpha', ''), (21, 'Zulu', ''), (22, 'Idle', '');
    INSERT INTO selected_players (game_id, player_id, position) VALUES (1, 20, 0), (1, 19, 1);
  `);
  const record = resultRecorder(db);
  const game = { gameFormat: "First to", checkinRule: "Straight", checkoutRule: "Double", numSets: 1, numLegs: 1 };
  for (let day = 1; day <= 11; day++) {
    const time = `2026-03-${String(day).padStart(2, "0")}T10:00:00Z`;
    record({ ...game, gameId: `x01-${day}`, gameType: "501", winnerId: day === 11 ? 21 : 19,
      gameStartDateTime: time, gameEndDateTime: time, gameDuration: 120,
    }, (day === 11 ? [19, 20, 21] : [19, 20]).map(id => ({ id, playerStats: {
      currentGameAverage: day * 3, currentGameThrows: 9, currentTotalGamePoints: day * 9,
    } })));
  }
  record({ ...game, gameId: "cricket-game", gameType: "cricket", winnerId: 22 }, [
    { id: 22, playerStats: { currentGameThrows: 10 } },
  ]);
  const read = playerStatsReader(db);
  const now = Date.parse("2026-03-20T12:00:00Z");
  const selected = read("", "all", now);
  assert.deepEqual(selected.selected, [20, 19]);
  assert.equal(selected.source, "selected");
  assert.deepEqual(selected.all_players.map(player => [player.id, player.games]), [[19, 11], [20, 11], [22, 0], [21, 1]]);
  const [alpha] = read("19,19,999", "30d", now).profiles;
  assert.equal(alpha.trend, 15);
  assert.deepEqual(alpha.form, [...Array(9).fill("W"), "L"]);
  assert.equal(alpha.best_streak, 10);
  assert.deepEqual(alpha.opponents[0], { id: 20, name: "alpha", games: 11, wins: 10, losses: 0, decided: 10, win_rate: 100 });
  assert.deepEqual(selected.pairs, [{ a: 19, b: 20, games: 11, a_wins: 10, b_wins: 0 }]);
  assert.equal(selected.activity.at(-1).games, 11);
  assert.equal(selected.recent[0].players.length, 3);
  assert.equal(selected.profiles[1].records.best_average.game_id, "x01-11");
  assert.deepEqual(read("22", "all", now).profiles, []);
});

test("statistics mail bounds chart data and distinguishes report periods from player recipients", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const ids = [1, 2, 3, 4, 5, 6, 7, 8];
  const createPlayer = db.prepare("INSERT INTO players (id, name, email) VALUES (?, ?, ?)");
  for (const id of ids) createPlayer.run(id, `Player <${id}>`, `player${id}@example.test`);
  const record = resultRecorder(db);
  const recordGame = (day, players, gameType = "501", darts = 12) => {
    const time = day + "T12:00:00Z";
    record({
      gameId: `${gameType}-${day}`, gameFormat: "First to", gameType, numSets: 1, numLegs: 1,
      checkinRule: "Straight", checkoutRule: "Double",
      gameStartDateTime: time, gameEndDateTime: time, gameDuration: 120, winnerId: players[0],
    }, players.map(id => ({ id, playerStats: {
      currentGameAverage: 60 + id, currentGameThrows: darts, currentTotalGamePoints: darts * 20,
    } })));
  };
  recordGame("2025-01-01", [1, 8]);
  recordGame("2026-02-01", [1, 8]);
  for (let day = 1; day <= 16; day++) recordGame(`2026-03-${String(day).padStart(2, "0")}`, ids.slice(0, 7));
  recordGame("2026-03-17", [1, 2], "501", 3);
  recordGame("2026-03-18", [1, 8], "cricket");
  const read = statisticsReportReader(db);
  const now = Date.parse("2026-03-20T12:00:00Z");
  const overall = { mode: "overall", toPlayers: true };
  db.exec(`INSERT INTO game_throws (game_id,ordinal,player_id,set_no,leg_no,round_no,segment,multiplier) VALUES
    ('501-2025-01-01',1,1,1,1,1,10,1), ('501-2025-01-01',2,8,1,1,1,25,2), ('cricket-2026-03-18',1,1,1,1,1,20,2),
    ('501-2026-03-01',1,1,1,1,1,10,1), ('501-2026-03-17',1,1,1,1,1,10,1),
    ('501-2026-03-17',2,2,1,1,1,0,1)`);
  const selected = await statisticsReportMessage(read("30d", [1], { mode: "player", playerId: 1 }, now));
  assert.match(selected.text, /Player <1>: 2 recorded darts · 0 misses · S10 × 2/);
  assert.match(selected.html, /alt="Player &lt;1&gt; throw heatmap"/);
  assert.deepEqual(selected.images.map(image => image.cid), ["heatmap-1", "fields-1"]);
  assert.match(selected.html, /src="cid:fields-1"/);
  assert.match(selected.text, /10 \| 3 \| 0 \| 0 \| 3/);
  assert.equal(selected.images[1].content.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const recent = read("30d", [], overall, now);
  assert.deepEqual([
    recent.totals.games, read("12m", [], overall, now).totals.games, read("all", [], overall, now).totals.games,
  ], [17, 18, 19]);
  assert.deepEqual(recent.chart.map(series => series.name), ids.slice(0, 6).map(id => `Player <${id}>`));
  for (const { points } of recent.chart) {
    assert.equal(points.length, 15);
    assert.equal(points[0].ts, Date.parse("2026-03-02T12:00:00Z") / 1000);
    assert.equal(points.at(-1).ts, Date.parse("2026-03-16T12:00:00Z") / 1000);
  }
  assert.equal(recent.recent.length, 8);
  assert.equal(recent.monthly.at(-1).games, 17);
  assert.equal(recent.emails.length, 7);
  assert.deepEqual(read("30d", [8], overall, now).emails, []);
  const player = { mode: "player", playerId: 8 };
  const idle = read("30d", [], player, now);
  assert.deepEqual(idle.emails, ["player8@example.test"]);
  const empty = await statisticsReportMessage(idle);
  assert.match(empty.text, /No games in this period\./);
  assert.equal(empty.trend, undefined);
  assert.deepEqual(empty.images.map(image => image.cid), ["fields-8"]);
  assert.match(empty.text, /Bull \| 0 \| 1 \| 0 \| 1/);
  const message = await statisticsReportMessage(recent);
  assert.deepEqual(message.images.map(image => image.cid).sort(), ["fields-1", "fields-2", "heatmap-1", "heatmap-2"]);
  assert.match(message.text, /Player <2>: 1 recorded dart · 1 miss · No board hits/);
  assert.match(message.html, /Player &lt;1&gt;/);
  assert.match(message.html, /Game average of the last 15 games of each player \(six most active players\)/);
  assert.equal(message.trend.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});

test("standings and profiles pool darts and checkout opportunities by X01 out rule", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec("INSERT INTO players (id, name, email) VALUES (19, 'Alpha', '')");
  const record = resultRecorder(db);
  const games = [
    ["Straight", 3, 60, 1, 1], ["Straight", 9, 120, 0, 3],
    ["Double", 6, 100, 0, 2], ["Bulls", 3, 90, 1, 1],
  ];
  for (const [i, [checkoutRule, darts, points, hits, attempts]] of games.entries()) {
    record({ gameId: "split-" + i, gameType: "501", gameFormat: "First to", winnerId: 19,
      checkinRule: "Straight", checkoutRule, numSets: 1, numLegs: 1,
    }, [{ id: 19, playerStats: {
      currentGameThrows: darts, currentTotalGamePoints: points,
      currentSuccessfulCheckouts: hits, currentCheckoutOpportunities: attempts,
    } }]);
    if (!i) assert.deepEqual(historyReader(db)().standings[0].by_out.double,
      { average: null, co_rate: null, co_hits: 0, co_opps: 0 });
  }
  const expected = {
    single: { average: 45, co_rate: 25, co_hits: 1, co_opps: 4 },
    double: { average: 50, co_rate: 0, co_hits: 0, co_opps: 2 },
  };
  assert.deepEqual(historyReader(db)().standings[0].by_out, expected);
  assert.deepEqual(playerStatsReader(db)("19", "all").profiles[0].by_out, expected);
});

test("signature visits follow game dates, retries and deletes, with no invented legacy counts", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec("INSERT INTO players (id, name, email) VALUES (19, 'Alpha', '')");
  const record = resultRecorder(db);
  const read = playerStatsReader(db);
  const now = Date.parse("2026-12-18T12:00:00Z");
  const info = { gameId: "tracked", gameType: "501", gameFormat: "First to", winnerId: 19,
    checkinRule: "Straight", checkoutRule: "Double", numSets: 1, numLegs: 1, gameEndDateTime: "2026-01-01T10:00:00Z" };
  const counts = { classic: 1, shanghai: 2, champagne: 0, big_fish: 1 };
  const rows = [{ id: 19, playerStats: { currentGameThrows: 15, signatureVisits: counts } }];
  record(info, rows);
  record(info, rows);
  record({ ...info, gameId: "legacy" }, [{ id: 19, playerStats: { currentGameThrows: 6 } }]);
  record({ ...info, gameId: "invalid" }, [{ id: 19, playerStats: { currentGameThrows: 3, signatureVisits: counts } }]);
  record({ ...info, gameId: "new", gameEndDateTime: "2026-12-15T10:00:00Z" },
    [{ id: 19, playerStats: { currentGameThrows: 12, signatureVisits: { ...counts, classic: 0 } } }]);
  assert.equal(read("19", "30d", now).profiles[0].signature_visits.classic, 0);
  assert.deepEqual({ ...read("19", "all", now).profiles[0].signature_visits },
    { player_id: 19, tracked: 2, classic: 1, shanghai: 4, champagne: 0, big_fish: 2 });
  resultDeleter(db)("tracked");
  resultDeleter(db)("new");
  assert.equal(read("19", "all", now).profiles[0].signature_visits, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM signature_visits").get().n, 0);
});

test("individual darts preserve play order, including misses, and feed only the matching X01 period", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec("INSERT INTO players (id, name, email) VALUES (19, 'Alpha', ''), (23, 'Bravo', '')");
  const record = resultRecorder(db);
  const read = playerStatsReader(db);
  const info = { gameId: "ordered", gameType: "501", gameFormat: "First to", winnerId: 19,
    checkinRule: "Straight", checkoutRule: "Double", numSets: 2, numLegs: 2, gameEndDateTime: "2026-12-15T12:00:00Z" };
  const rows = [
    { id: 19, playerStats: { currentGameThrows: 4, dartLog: [[1, 1, 1, 1, 20, 3, 0, 103.4], [2, 1, 1, 1, 0, 1, -178, 0], [4, 2, 1, 1, 25, 2]] } },
    { id: 23, playerStats: { currentGameThrows: 1, dartLog: [[3, 1, 2, 1, 25, 1]] } },
  ];
  record(info, rows);
  record(info, rows);
  const ordered = db.prepare("SELECT player_id, set_no, leg_no, segment, multiplier FROM game_throws ORDER BY ordinal");
  assert.deepEqual(ordered.all().map(Object.values), [
    [19, 1, 1, 20, 3], [19, 1, 1, 0, 1], [23, 1, 2, 25, 1], [19, 2, 1, 25, 2],
  ]);
  record({ ...info, gameId: "older", gameEndDateTime: "2025-01-01T10:00:00Z" }, rows);
  record({ ...info, gameId: "other", gameType: "cricket" }, rows);
  assert.equal(ordered.all().length, 12);
  const now = Date.parse("2026-12-18T12:00:00Z");
  const { profiles, field_hits } = read("19,23", "30d", now);
  assert.deepEqual(field_hits[0].bins.map(Object.values).sort((a, b) => a[0] - b[0]),
    [[0, 1, 2], [20, 3, 2], [25, 2, 2]]);
  assert.deepEqual(field_hits[1].bins.map(Object.values), [[25, 1, 2]]);
  assert.deepEqual(read("19,23", "30d", Date.parse("2028-01-01")).field_hits, field_hits);
  assert.deepEqual(profiles[0].heatmap.map(Object.values).sort((a, b) => a[0] - b[0]),
    [[0, 1, 1, [[-178, 0]]], [20, 3, 1, [[0, 103.4]]], [25, 2, 1]]);
  assert.deepEqual(profiles[1].heatmap.map(Object.values), [[25, 1, 1]]);
  assert.equal(read("19", "all", now).profiles[0].heatmap.find(b => b.segment === 20).hits, 2);

  for (const bad of [[3, 1, 1, 1, 20, 1, null, 0], [3, 1, 1, 1, 20, 1, 0], [3, 1, 1, 1, 20, 1, 340, 11],
      [3, 1, 1, 1, 25, 3], [1, 1, 1, 1, 8, 1], [3, 1, 1, 1, 0, 2]]) {
    assert.throws(() => record({ ...info, gameId: "invalid" },
      [rows[0], { id: 23, playerStats: { currentGameThrows: 1, dartLog: [bad] } }]), /Invalid dart/);
    assert.equal(db.prepare("SELECT 1 FROM game_history WHERE game_id='invalid'").get(), undefined);
  }
  resultDeleter(db)("ordered");
  assert.equal(ordered.all().length, 8);
  assert.equal(read("19", "all", now).profiles[0].heatmap[0].hits, 1);
});

test("field bars count darts once, split both bulls, and rank hits independently of misses", () => {
  const { fieldChart } = require("../../dist/core/js/dartHeatmap.js");
  const bins = [[0, 1, 20], [5, 1, 6], [5, 2, 2], [5, 3, 1], [25, 1, 3], [25, 2, 1]]
    .map(([segment, multiplier, hits]) => ({ segment, multiplier, hits }));
  const { rows, misses, total } = fieldChart(bins, true);
  assert.equal(rows.length, 21);
  assert.deepEqual(rows.slice(0, 2), [
    { field: "5", counts: [6, 2, 1], sum: 9 },
    { field: "Bull", counts: [3, 1, 0], sum: 4 },
  ]);
  assert.equal(total - misses, 13);
  assert.equal(fieldChart(bins).rows[0].field, "20");
  assert.doesNotMatch(fieldChart([{ segment: 0, multiplier: 1, hits: 9 }]).svg, /NaN|Infinity/);
});
