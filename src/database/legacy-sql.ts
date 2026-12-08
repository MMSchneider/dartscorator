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

/** Convert the data in a full DartScorator mysqldump or mariadb-dump without executing its SQL. */

import { createWriteStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { HttpError } from "../server/http-error.js";
import { MigrationError, tables, timeZone, validateSchema } from "./legacy-model.cjs";
import { format, importSnapshot, snapshotLines } from "./legacy-snapshot.cjs";

/** Zone assumptions for legacy DATETIME fields. The dump supplies UTC TIMESTAMP values. */
export interface LegacyZones {
  applicationTimeZone: string;
  databaseTimeZone: string;
}

/** Columns retain their source order. INSERT bodies are parsed as typed literals when streamed. */
interface DumpTable {
  name: string;
  columns: [string, string][];
  primaryKey: string[];
  nextId: string | null;
  inserts: string[];
  count: number;
}

const legacyLimit = 64 * 1024 * 1024;
const sandboxDirective = /^\/\*M!999999\\- enable the sandbox mode \*\/;?$/;
/** MariaDB dump wrappers with no row data. They are recognized and discarded, never executed. */
const mariaDbDumpWrappers = new Set([
  "/*M!100616 SET @OLD_NOTE_VERBOSITY=@@NOTE_VERBOSITY, NOTE_VERBOSITY=0 */;",
  "/*M!100616 SET NOTE_VERBOSITY=@OLD_NOTE_VERBOSITY */;",
  "SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;",
  "COMMIT;",
  "SET AUTOCOMMIT=@OLD_AUTOCOMMIT;",
]);
const escapes = new Map(Object.entries({ "0": "\0", b: "\b", n: "\n", r: "\r", t: "\t", Z: "\x1a", "\\": "\\", "'": "'", '"': '"' }));

/** Reject an unsupported dump construct without including uploaded data in the diagnostic. */
function badDump(reason: string): never {
  throw new MigrationError(`Unsupported legacy SQL backup: ${reason}.`);
}

/** Decode one quoted MySQL string, consuming escaped quotes and original control characters. */
function stringLiteral(text: string, start: number): [string, number] {
  const chunks: string[] = [];
  let segment = start + 1;
  for (let i = segment; i < text.length; i++) {
    if (text[i] === "'") return [chunks.join("") + text.slice(segment, i), i + 1];
    if (text[i] !== "\\") continue;
    const escaped = escapes.get(text[i + 1]);
    if (escaped === undefined) badDump("invalid string escape");
    chunks.push(text.slice(segment, i), escaped);
    segment = ++i + 1;
  }
  return badDump("an INSERT string is incomplete");
}

/** Yield positional rows of literals, preserving decimals as strings and hex BLOBs as base64. */
function* insertRows(text: string, table: DumpTable): Generator<(string | null)[]> {
  let offset = 0;
  const skipSpace = () => { while (text[offset] === " " || text[offset] === "\t") offset++; };
  const expect = (symbol: string) => {
    skipSpace();
    if (text[offset++] !== symbol) badDump(`${table.name} has an invalid INSERT row`);
  };
  const unquoted = /(?:NULL|0x[0-9a-fA-F]+|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/y;
  for (;;) {
    expect("(");
    const row = table.columns.map(([, type], i) => {
      if (i) expect(",");
      skipSpace();
      const blob = /blob$/.test(type);
      if (text[offset] === "'") {
        const [value, end] = stringLiteral(text, offset);
        offset = end;
        if (blob && value) badDump(`${table.name} has a BLOB without hex encoding`);
        return value;
      }
      unquoted.lastIndex = offset;
      const value = unquoted.exec(text)?.[0];
      if (!value) return badDump(`${table.name} has a value other than a literal`);
      offset = unquoted.lastIndex;
      if (value === "NULL") return null;
      if (value.startsWith("0x")) {
        if (!blob || value.length % 2 !== 0) badDump(`${table.name} has an invalid hex BLOB`);
        return Buffer.from(value.slice(2), "hex").toString("base64");
      }
      if (blob) badDump(`${table.name} has an invalid BLOB`);
      return value;
    });
    expect(")");
    yield row;
    skipSpace();
    if (text[offset] === ";" && offset + 1 === text.length) return;
    expect(",");
  }
}

/** Read the default dump layout, including its table definitions, and account for every data row. */
function readDump(text: string): DumpTable[] {
  const lines = text.split(/\r?\n/);
  const header = lines.find(line => line.trim() && !sandboxDirective.test(line.trim()));
  if (!/^-- (?:Dart Scorator database backup|MariaDB dump|MySQL dump)/.test(header ?? "")) badDump("unrecognized dump header");
  const parsed = new Map<string, DumpTable>();
  const dropped = new Set<string>();
  let definition: DumpTable | undefined;
  let pending: { table: DumpTable; lines: string[] } | undefined;
  let utc = false;
  let complete = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (complete) badDump("data after the dump footer");
    // MariaDB may put each tuple on a separate line. The exporter escapes embedded newlines.
    const insert = pending ? null : /^INSERT INTO `(\w+)` VALUES(?:\s+|$)/.exec(line);
    if (insert) {
      const table = parsed.get(insert[1]);
      if (definition || !table || !utc) return badDump("the INSERT lacks its table definition or UTC clock declaration");
      pending = { table, lines: [] };
    }
    if (pending) {
      const body = insert ? line.slice(insert[0].length) : line;
      if (body) pending.lines.push(body);
      if (body.endsWith(";")) {
        const values = pending.lines.join(" ");
        for (const _row of insertRows(values, pending.table)) pending.table.count++;
        pending.table.inserts.push(values);
        pending = undefined;
      }
      continue;
    }
    if (/^-- Dump completed on\b/.test(line)) { complete = true; continue; }
    if (line.startsWith("-- ") || line === "--" || sandboxDirective.test(line)) continue;
    if (definition) {
      const column = /^`(\w+)`\s+([a-z]+)\b/i.exec(line);
      const key = /^PRIMARY KEY \((`\w+`(?:,\s*`\w+`)*)\),?$/.exec(line);
      const end = /^\) ENGINE=InnoDB\b(.*);$/i.exec(line);
      if (column) definition.columns.push([column[1], column[2].toLowerCase()]);
      else if (key) definition.primaryKey = key[1].split(",").map(field => field.trim().slice(1, -1));
      else if (end) {
        definition.nextId = /\bAUTO_INCREMENT=(\d+)\b/i.exec(end[1])?.[1] ?? null;
        definition = undefined;
      } else if (!/^(?:UNIQUE KEY |KEY |CONSTRAINT |FOREIGN KEY |CHECK \()/.test(line)) {
        badDump(`${definition.name} has an unexpected schema field`);
      }
      continue;
    }
    const drop = /^DROP TABLE IF EXISTS `(\w+)`;$/.exec(line);
    if (drop) {
      if (!tables.includes(drop[1]) || dropped.has(drop[1])) badDump("unexpected table in the dump");
      dropped.add(drop[1]);
      continue;
    }
    const create = /^CREATE TABLE `(\w+)` \($/.exec(line);
    if (create) {
      if (!dropped.has(create[1]) || parsed.has(create[1])) badDump("unexpected or duplicate table definition");
      definition = { name: create[1], columns: [], primaryKey: [], nextId: null, inserts: [], count: 0 };
      parsed.set(definition.name, definition);
      continue;
    }
    const setting = /^\/\*![0-9]+ SET (.+?)\s*\*\/;$/.exec(line);
    if (setting) {
      if (/\bNO_BACKSLASH_ESCAPES\b/i.test(setting[1])) badDump("unsupported SQL escape mode");
      if (/^NAMES /i.test(setting[1]) && !/^NAMES utf8(?:mb[34])?$/i.test(setting[1])) badDump("unsupported text encoding");
      if (/^TIME_ZONE\s*=/i.test(setting[1])) {
        if (/^TIME_ZONE\s*=\s*'\+00:00'$/i.test(setting[1])) utc = true;
        else if (/^TIME_ZONE\s*=\s*@OLD_TIME_ZONE$/i.test(setting[1])) utc = false;
        else badDump("TIMESTAMP values must be exported in UTC");
      }
      continue;
    }
    if (mariaDbDumpWrappers.has(line) || /^LOCK TABLES `\w+` WRITE;$/.test(line) || line === "UNLOCK TABLES;" ||
        /^\/\*![0-9]+ ALTER TABLE `\w+` (?:DISABLE|ENABLE) KEYS \*\/;$/.test(line)) continue;
    badDump("an unexpected SQL statement or dump layout");
  }
  if (!complete || definition || pending || dropped.size !== parsed.size) badDump("the dump is incomplete");
  return tables.flatMap(name => parsed.has(name) ? [parsed.get(name)!] : []);
}

/** Convert the dump to the checked row-snapshot format and reuse the offline importer's validation. */
export async function migrateLegacySql(file: string, destination: string, stage: string, zones: LegacyZones): Promise<void> {
  if ((await stat(file)).size > legacyLimit) throw new HttpError(413, "The legacy SQL dump is larger than 64 MB.");
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file));
    const parsed = readDump(text);
    const source = {
      server: "legacy-sql-dump", applicationTimeZone: timeZone(zones.applicationTimeZone), databaseTimeZone: timeZone(zones.databaseTimeZone),
    };
    const header = { format, version: 1, source, tables: parsed.map(({ inserts: _inserts, ...table }) => table) };
    validateSchema(header.tables);
    const snapshot = join(stage, "legacy.jsonl");
    const byName = new Map(parsed.map(table => [table.name, table]));
    await pipeline(snapshotLines(header, function* ({ name }: DumpTable) {
      const table = byName.get(name)!;
      for (const values of table.inserts) yield* insertRows(values, table);
    }), createWriteStream(snapshot, { flags: "wx", mode: 0o600 }));
    await importSnapshot({ source: snapshot, destination, ambiguous: "reject", dryRun: false }, {});
  } catch (error) {
    if (error instanceof MigrationError) throw new HttpError(400, error.message);
    if (error instanceof TypeError && (error as NodeJS.ErrnoException).code === "ERR_ENCODING_INVALID_ENCODED_DATA") {
      throw new HttpError(400, "The legacy SQL dump must use UTF-8 encoding.");
    }
    throw error;
  }
}
