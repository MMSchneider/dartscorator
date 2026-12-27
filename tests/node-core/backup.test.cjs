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

/** Verify the backup service on a file-backed SQLite database through the actual HTTP routes. */

const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdir, mkdtemp, readFile, readdir, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const { appBackups } = require("../../dist/core/src/backup/service.js");
const { loadConfig } = require("../../dist/core/src/configuration/core-config.js");
const { openDatabase } = require("../../dist/core/src/database/database.js");
const { publishDatabaseRestore } = require("../../dist/core/src/database/live-restore.js");
const { backupDatabase } = require("../../dist/core/src/database/maintenance.js");
const { createApp } = require("../../dist/core/src/server/app.js");
const { ZipFile } = require("yazl");
const { createWriteStream } = require("node:fs");
const { pipeline } = require("node:stream/promises");

const endpoint = "/php/database_backup.php";
const wav = Buffer.from("RIFF\x04\x00\x00\x00WAVE", "latin1");

/** Create a disposable database, settings directory and listener used by the same API as the Backup tab. */
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "dartscorator-app-backups-"));
  const data = join(root, "data");
  const library = join(root, "audio", "events", "library");
  const file = join(root, "private", "darts.db");
  await mkdir(data);
  await mkdir(library, { recursive: true });
  const config = loadConfig({ DARTSCORATOR_APP_ROOT: root, DARTSCORATOR_DB_PATH: file });
  const db = openDatabase(file);
  const backups = appBackups(config, db);
  const server = createApp(config, db, backups).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
    await rm(root, { force: true, recursive: true });
  });
  const request = (path, options) => fetch("http://127.0.0.1:" + server.address().port + path, options);
  return { root, data, library, file, db, backups, request };
}

/** Post the URL-encoded action shape used by older clients. */
async function command(request, action, fields = {}, status = 200) {
  const response = await request(endpoint, { method: "POST", body: new URLSearchParams({ action, ...fields }) });
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}

/** Upload a backup using the same multipart fields as Settings. */
async function upload(request, bytes, name, status = 200) {
  const body = new FormData();
  body.set("action", "restore");
  body.set("backup", new Blob([bytes]), name);
  const response = await request(endpoint, { method: "POST", body });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}

test("ZIP restores live SQLite, sound files and settings, with an independent safety copy", async t => {
  const { root, request, db, backups, data, library } = await fixture(t);
  const vision = join(root, "vision");
  const priorVision = process.env.DARTS_VISION_DATA_DIR;
  process.env.DARTS_VISION_DATA_DIR = vision;
  t.after(() => {
    if (priorVision === undefined) delete process.env.DARTS_VISION_DATA_DIR;
    else process.env.DARTS_VISION_DATA_DIR = priorVision;
  });
  await mkdir(join(vision, "references"), { recursive: true });
  const reference = join(vision, "references", "camera-one.jpg");
  const originalImage = Buffer.from([0xff, 0xd8, 0xff, 42]);
  await writeFile(reference, originalImage);
  await writeFile(join(vision, "config.json"), '{"cameras":[{"calibration":{"reference":"camera-one.jpg"}}]}');
  await writeFile(join(library, "First.wav"), wav);
  await writeFile(join(data, "sound_settings.json"), '{"_volume":54}');
  await writeFile(join(data, "mail_settings.json"), '{"smtp_host":"backup.example.test","smtp_password":"fixture-secret"}');
  await writeFile(join(data, "display_slides.json"), '{"home":{"on":true}}');
  const preferences = JSON.stringify({ scale: 130, language: "de", theme: 3, dateFormat: "browser",
    heatmap: { gradient: "Ocean", wireColor: "#aabbcc", wireWidth: 2.5,
      custom: ["#111111", "#222222", "#333333", "#444444", "#555555"] } });
  await writeFile(join(data, "ui_preferences.json"), preferences);
  db.exec("INSERT INTO players (id, name, email) VALUES (10, 'Saved player', '')");
  db.exec("INSERT INTO tournaments (id,name,format,admin_pin_hash,settings) VALUES (3,'Fixture Cup','single_elim','','{}')");
  db.exec("INSERT INTO tournament_players VALUES (3,10,1,NULL,NULL)");
  db.prepare("INSERT INTO tournament_token_key VALUES (1, ?)").run(Buffer.alloc(32, 3));
  const first = await command(request, "create");
  const archive = await request(endpoint + "?action=download&file=" + first.backup.name);
  assert.equal(archive.status, 200);
  assert.equal(archive.headers.get("content-type"), "application/zip");
  assert.match(archive.headers.get("content-disposition"), /attachment/);
  assert.equal(archive.headers.get("cache-control"), "no-store");
  const bytes = Buffer.from(await archive.arrayBuffer());
  assert.equal(bytes.length, first.backup.size);
  db.exec("UPDATE players SET name = 'Changed player'; DELETE FROM tournaments; DELETE FROM tournament_token_key");
  await rm(join(library, "First.wav"));
  await writeFile(join(library, "Extra.wav"), wav);
  await writeFile(join(data, "mail_settings.json"), '{}');
  await writeFile(join(data, "ui_preferences.json"), '{"scale":80}');
  await writeFile(reference, Buffer.from([0xff, 0xd8, 0xff, 11]));
  const restored = await upload(request, bytes, "fixture.zip");
  assert.match(restored.safety_backup, /^before-restore-/);
  assert.equal((await request("/php/players.php").then(response => response.json()))[0].name, "Saved player");
  assert.equal(db.prepare("SELECT player_id FROM tournament_players").get().player_id, 10);
  assert.deepEqual(Buffer.from(db.prepare("SELECT signing_key FROM tournament_token_key").get().signing_key), Buffer.alloc(32, 3));
  assert.deepEqual(await readdir(library), ["First.wav"]);
  assert.deepEqual(await readFile(join(library, "First.wav")), wav);
  assert.deepEqual(await readFile(reference), originalImage);
  assert.match(await readFile(join(data, "mail_settings.json"), "utf8"), /fixture-secret/);
  assert.equal(await readFile(join(data, "ui_preferences.json"), "utf8"), preferences);
  await command(request, "restore_stored", { file: restored.safety_backup });
  assert.equal(db.prepare("SELECT name FROM players").get().name, "Changed player");
  assert.deepEqual(await readdir(library), ["Extra.wav"]);
  assert.equal(db.prepare("INSERT INTO players (name,email) VALUES ('Next','')").run().lastInsertRowid, 11);

  const date = new Date("2026-03-01T10:00:00Z");
  assert.match(await backups.automatic(date), /^automatic-2026-03-01-/);
  assert.equal(await backups.automatic(date), null);
  const legacy = join(data, "database_backups");
  await mkdir(legacy);
  const old = "dartscorator-2025-01-02-030405.sql";
  await writeFile(join(legacy, old), "Legacy fixture");
  const listed = await request(endpoint).then(response => response.json());
  assert.equal(listed.engine, "sqlite");
  assert.equal(listed.backups.filter(backup => backup.automatic).length, 1);
  assert.equal(listed.backups.find(backup => backup.name === old).restorable, false);
  assert.equal(listed.backups.find(backup => backup.name === old).convertible, true);
  assert.match((await command(request, "restore_stored", { file: old }, 400)).error, /unrecognized dump header/);
  const bad = await request(endpoint + "?action=download&file=..%2F" + old);
  assert.equal(bad.status, 400);
  assert.equal(await request(endpoint + "?action=download&file=dartscorator-2025-02-01-000000.zip").then(response => response.status), 404);

  const crafted = join(root, "invalid.zip");
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from("unexpected"), "unexpected.txt");
  const written = pipeline(zip.outputStream, createWriteStream(crafted));
  zip.end();
  await written;
  assert.match((await upload(request, await readFile(crafted), "invalid.zip", 400)).error, /unexpected/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM players").get().count, 2);
});

test("legacy SQL uploads and stored ZIPs migrate using the existing safety backup workflow", async t => {
  const { root, request, db, data } = await fixture(t);
  const vision = join(root, "uncalibrated-vision");
  const priorVision = process.env.DARTS_VISION_DATA_DIR;
  process.env.DARTS_VISION_DATA_DIR = vision;
  t.after(() => {
    if (priorVision === undefined) delete process.env.DARTS_VISION_DATA_DIR;
    else process.env.DARTS_VISION_DATA_DIR = priorVision;
  });
  const schema = (await readFile(join(__dirname, "../../sql/schema.sql"), "utf8"))
    .replace(/^CREATE TABLE (`\w+`) \(/gm, "DROP TABLE IF EXISTS $1;\nCREATE TABLE $1 (");
  const row = [73, "'Júlia 張 🎯 O\\'Neil \\\\ darts'", "''", ...Array(20).fill(0),
    "'2025-01-02 12:00:00'", "NULL", 0];
  const second = [74, "'Second player'", ...row.slice(2)];
  // The legacy Docker backup adds MariaDB-specific session and transaction wrappers around the rows.
  const insert = [
    "SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;",
    "LOCK TABLES `players` WRITE;",
    "INSERT INTO `players` VALUES",
    "(" + row.join(",") + "),",
    "(" + second.join(",") + ");",
    "UNLOCK TABLES;",
    "COMMIT;",
    "SET AUTOCOMMIT=@OLD_AUTOCOMMIT;",
    "INSERT INTO `game_history` VALUES ('legacy-game','501','First to','Straight','Double',1,1,'2025-01-02 12:00:00','2025-01-02 12:01:00',60,73);",
    "INSERT INTO `game_player_stats` VALUES (1,'legacy-game',73,501,180,1,100.00,1,100.000000,15,1,1,0,0,1,1,2,0,1,0,0,0),",
    "(2,'legacy-game',74,401,140,1,0.00,0,80.000000,15,1,1,1,1,0,0,0,2,0,1,0,0);",
  ].join("\n") + "\n";
  const dump = "-- Dart Scorator database backup\n" +
    "/*M!999999\\- enable the sandbox mode */\n" +
    "/*M!100616 SET @OLD_NOTE_VERBOSITY=@@NOTE_VERBOSITY, NOTE_VERBOSITY=0 */;\n" +
    schema.replace("/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE", insert + "/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE") +
    "\n/*M!100616 SET NOTE_VERBOSITY=@OLD_NOTE_VERBOSITY */;\n";
  const footer = "-- Dump completed on 2025-01-02 12:00:00\n";
  db.exec("INSERT INTO players (name,email) VALUES ('Current player','')");
  assert.match((await upload(request, dump, "incomplete.sql", 400)).error, /incomplete/);
  assert.match((await upload(request, dump + "DELETE FROM players;\n" + footer, "unexpected.sql", 400)).error, /unexpected SQL/);
  const unsafeDirective = dump.replace("NOTE_VERBOSITY=0", "NOTE_VERBOSITY=0, SQL_MODE='NO_BACKSLASH_ESCAPES'");
  assert.match((await upload(request, unsafeDirective + footer, "unexpected-directive.sql", 400)).error, /unexpected SQL/);
  assert.equal(db.prepare("SELECT name FROM players").get().name, "Current player");

  const restored = await upload(request, dump + footer, "legacy.sql");
  assert.match(restored.notices[0], /Migrated the legacy SQL backup to SQLite/);
  assert.equal(db.prepare("SELECT name FROM players WHERE id = 73").get().name, "Júlia 張 🎯 O'Neil \\ darts");
  assert.equal(db.prepare("SELECT name FROM players WHERE id = 74").get().name, "Second player");
  assert.deepEqual(db.prepare("SELECT game_won, game_lost FROM game_player_stats ORDER BY id").all()
    .map(row => [row.game_won, row.game_lost]), [[2, 0], [0, 2]]);
  await command(request, "restore_stored", { file: restored.safety_backup });
  assert.equal(db.prepare("SELECT name FROM players").get().name, "Current player");

  const legacy = join(data, "database_backups");
  await mkdir(legacy);
  const name = "dartscorator-2025-01-02-030405.zip";
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from(dump + footer), "database.sql");
  zip.addBuffer(Buffer.from('{"_volume":37}'), "sound-settings.json");
  const reference = Buffer.from([0xff, 0xd8, 0xff, 57]);
  const visionConfig = JSON.stringify({ cameras: [{ calibration: { reference: "archive-camera.jpg" } }] });
  zip.addBuffer(Buffer.from(JSON.stringify({ mail: null, slides: null, keypad: null, vision: visionConfig })), "app-settings.json");
  zip.addBuffer(reference, "vision-references/archive-camera.jpg");
  const written = pipeline(zip.outputStream, createWriteStream(join(legacy, name)));
  zip.end();
  await written;
  const migrated = await command(request, "restore_stored", { file: name, database_time_zone: "America/New_York" });
  assert.match(migrated.safety_backup, /^before-restore-/);
  assert.equal(db.prepare("SELECT created_at FROM players WHERE id = 73").get().created_at, "2025-01-02 17:00:00");
  assert.equal(JSON.parse(await readFile(join(data, "sound_settings.json"), "utf8"))._volume, 37);
  assert.equal(await readFile(join(vision, "config.json"), "utf8"), visionConfig);
  assert.deepEqual(await readFile(join(vision, "references", "archive-camera.jpg")), reference);
});

test("raw SQLite restores database rows and rolls them back if companion publication fails", async t => {
  const { root, request, db, file, library } = await fixture(t);
  const source = join(root, "snapshot.db");
  db.exec("INSERT INTO players (name,email) VALUES ('Saved','')");
  await backupDatabase(file, source);
  db.exec("UPDATE players SET name = 'Current'");
  await writeFile(join(library, "Current.wav"), wav);
  assert.throws(() => publishDatabaseRestore(db, source, () => { throw new Error("failed fixture publication"); }),
    /failed fixture publication/);
  assert.equal(db.prepare("SELECT name FROM players").get().name, "Current");
  await upload(request, await readFile(source), "snapshot.sqlite3");
  assert.equal(db.prepare("SELECT name FROM players").get().name, "Saved");
  assert.deepEqual(await readdir(library), ["Current.wav"]);
  assert.match((await upload(request, Buffer.from("Not SQLite"), "bad.db", 400)).error, /valid Dart Scorator SQLite/);
});
