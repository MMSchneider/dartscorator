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

/** Coordinate stored app backups, safety copies, restore and the daily schedule. */

import { link, lstat, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { applicationTimeZone, type CoreConfig } from "../configuration/core-config.js";
import { migrateLegacySql, type LegacyZones } from "../database/legacy-sql.js";
import { publishDatabaseRestore } from "../database/live-restore.js";
import { backupDatabase, restoreDatabase } from "../database/maintenance.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { extractBackupArchive, writeBackupArchive } from "./archive.js";
import { archiveAssets, captureAssets, stageAssets } from "./assets.js";

const namePattern = /^(?:dartscorator|before-restore|automatic)-\d{4}-\d{2}-\d{2}-\d{6}(?:-\d+)?\.(?:zip|sql)$/;
const dateFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: applicationTimeZone(), year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

/** Stored archive metadata exposed by the Backup tab, plus its private path for streaming. */
interface StoredBackup {
  name: string;
  path: string;
  size: number;
  created: string;
  safety: boolean;
  automatic: boolean;
  /** Current SQLite format. Older archives receive conversion and validation on restore. */
  restorable: boolean;
  convertible?: true;
}

/** Return the local calendar date and time used for names and the once-daily backup check. */
function stamp(now: Date): string {
  return dateFormat.format(now).replace(" ", "-").replaceAll(":", "");
}

/** Strip internal filesystem paths from JSON returned to browsers. */
function publicBackup({ path: _path, ...record }: StoredBackup) {
  return record;
}

/** Read metadata without following symlinks or exposing other files in the backup directory. */
async function archiveInfo(path: string, name: string, restorable: boolean): Promise<StoredBackup | undefined> {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!stat?.isFile()) return;
  return { name, path, size: stat.size, created: stat.mtime.toISOString(), restorable,
    ...(restorable ? {} : { convertible: true as const }),
    safety: name.startsWith("before-restore-"), automatic: name.startsWith("automatic-") };
}

/** Service used by the HTTP routes and in-process scheduler, sharing a single backup/restore lock. */
export function appBackups(config: CoreConfig, db: DatabaseSync) {
  const directory = config.databaseFile + ".backups";
  const legacy = join(config.dataDirectory, "database_backups");
  let busy = false;
  let restoring = false;
  let requests = 0;

  /** Count application requests so restore can let already-accepted writes finish before taking the safety snapshot. */
  function enterRequest(): () => void {
    if (restoring) throw new HttpError(503, "A database restore is in progress. Try again shortly.");
    requests++;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      requests--;
    };
  }

  /** Stage uploaded and generated data outside the document root. */
  async function staging(prefix: string): Promise<string> {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    return mkdtemp(join(directory, "." + prefix + "-"));
  }

  /** List app ZIPs and preserved legacy archives, including when a destination directory does not yet exist. */
  async function files(folder: string, restorable: boolean): Promise<StoredBackup[]> {
    const records: StoredBackup[] = [];
    const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    for (const name of names) {
      if (!namePattern.test(name) || (restorable && !name.endsWith(".zip"))) continue;
      const archive = await archiveInfo(join(folder, name), name, restorable);
      if (archive) records.push(archive);
    }
    return records.sort((a, b) => b.created.localeCompare(a.created) || b.name.localeCompare(a.name));
  }

  /** Keep the newest 20 manual/safety and eight automatic SQLite archives. Legacy copies are never pruned here. */
  async function prune(): Promise<void> {
    const stored = await files(directory, true);
    const expired = [...stored.filter(file => file.automatic).slice(8), ...stored.filter(file => !file.automatic).slice(20)];
    for (const record of expired) {
      await rm(record.path, { force: true }).catch(error => log("error", "backup-prune-failed", { error: error.name }));
    }
  }

  /** Give a verified ZIP an unused public name without replacing a pre-existing archive. */
  async function publish(path: string, prefix: string, now: Date): Promise<StoredBackup> {
    const head = prefix + "-" + stamp(now);
    for (let n = 1; ; n++) {
      const name = head + (n === 1 ? "" : "-" + n) + ".zip";
      const target = join(directory, name);
      if (await archiveInfo(join(legacy, name), name, false)) continue;
      try {
        await link(path, target);
        return (await archiveInfo(target, name, true))!;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  }

  /** Snapshot the live WAL database and its companion assets, then publish the complete archive. */
  async function createUnlocked(prefix: string, now = new Date()): Promise<StoredBackup> {
    const stage = await staging("archive");
    try {
      const dbFile = join(stage, "snapshot.db");
      await backupDatabase(config.databaseFile, dbFile);
      const path = join(stage, "archive.zip");
      await writeBackupArchive(path, dbFile, await captureAssets(config, stage));
      const archive = await publish(path, prefix, now);
      await prune().catch(error => log("error", "backup-prune-failed", { error: error.name }));
      return archive;
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }

  /** Serialize browser and scheduled mutations in the web process. */
  async function exclusive<T>(job: () => Promise<T>): Promise<T> {
    if (busy) throw new HttpError(409, "Another database backup or restore is already running");
    busy = true;
    try { return await job(); } finally { busy = false; }
  }

  /** Validate and prepare an upload before closing the live routes to concurrent access. */
  async function restore(file: string, filename: string, legacyZones?: Partial<LegacyZones>) {
    return exclusive(async () => {
      if (!/\.(?:zip|sql|db|sqlite|sqlite3)$/i.test(filename)) throw new HttpError(400, "Select a Dart Scorator ZIP, SQL dump or SQLite backup file");
      const stage = await staging("restore");
      let companions: Awaited<ReturnType<typeof stageAssets>> | undefined;
      let cleanupAssets = true;
      try {
        const zip = /\.zip$/i.test(filename) ? await extractBackupArchive(file, stage) : undefined;
        if (zip) archiveAssets(zip);
        const validated = join(stage, "checked.db");
        const legacySql = zip?.legacySql ?? /\.sql$/i.test(filename);
        const zones = {
          applicationTimeZone: legacyZones?.applicationTimeZone || applicationTimeZone(),
          databaseTimeZone: legacyZones?.databaseTimeZone || "UTC",
        };
        if (legacySql) {
          await migrateLegacySql(zip?.database ?? file, validated, stage, zones);
        } else {
          try {
            await restoreDatabase(zip?.database ?? file, validated);
          } catch (error) {
            log("info", "backup-invalid-database", { error: error instanceof Error ? error.name : "Unknown" });
            throw new HttpError(400, "The backup does not contain a valid Dart Scorator SQLite database.");
          }
        }
        if (zip) companions = await stageAssets(config, zip);
        restoring = true;
        const deadline = Date.now() + 30_000;
        while (requests && Date.now() < deadline) await delay(50);
        if (requests) throw new HttpError(409, "Database requests are still running. Try the restore again shortly.");
        const safety = await createUnlocked("before-restore");
        let notices: string[] = [];
        try {
          publishDatabaseRestore(db, validated, () => { notices = companions?.publish() ?? []; });
        } catch (error) {
          cleanupAssets = companions?.rollback() ?? true;
          log("error", "backup-restore-rollback", {
            restored: cleanupAssets, error: error instanceof Error ? error.name : "Unknown",
            code: (error as NodeJS.ErrnoException)?.code,
          });
          throw new HttpError(500, cleanupAssets ? "Restore failed and the previous data was restored"
            : `Restore failed and some files could not be rolled back. Safety backup: ${safety.name}`);
        }
        if (legacySql) notices.unshift(`Migrated the legacy SQL backup to SQLite using ${zones.applicationTimeZone} for app dates and ${zones.databaseTimeZone} for database dates.`);
        return { success: true, safety_backup: safety.name, backups: await list(), notices };
      } finally {
        restoring = false;
        if (cleanupAssets) companions?.cleanup();
        await rm(stage, { recursive: true, force: true });
      }
    });
  }

  /** Look up the exact indexed filename in the private store or legacy archive directory. */
  async function get(name: string | undefined): Promise<StoredBackup> {
    if (!name || !namePattern.test(name)) throw new HttpError(400, "Invalid backup name");
    const native = await archiveInfo(join(directory, name), name, name.endsWith(".zip"));
    const record = native ?? await archiveInfo(join(legacy, name), name, false);
    if (!record) throw new HttpError(404, "Backup not found");
    return record;
  }

  /** Return stable public fields in newest-first order. */
  async function list() {
    const combined = [...await files(directory, true), ...await files(legacy, false)];
    return combined.sort((a, b) => b.created.localeCompare(a.created) || b.name.localeCompare(a.name)).map(publicBackup);
  }

  /** Check for today's native backup under the same lock as browser actions. */
  function automatic(now = new Date()) {
    return exclusive(async () => {
      const day = stamp(now).slice(0, 10);
      if ((await files(directory, true)).some(entry => entry.name.startsWith("automatic-" + day + "-"))) return null;
      return (await createUnlocked("automatic", now)).name;
    });
  }

  /** Create a user-requested backup with the legacy response fields. */
  function create() {
    return exclusive(async () => {
      const { name, size } = await createUnlocked("dartscorator");
      return { success: true, backup: { name, size } };
    });
  }

  return { automatic, create, enterRequest, get, list, restore, staging };
}

/** Run immediately and then hourly. The service itself enforces one archive per local calendar day. */
export function startBackupSchedule(service: ReturnType<typeof appBackups>): () => void {
  let running: Promise<unknown> | undefined;
  /** Let manual work take precedence and retry on the next scheduled check. */
  function tick() {
    if (running) return;
    running = service.automatic().catch(error => {
      if (!(error instanceof HttpError && error.status === 409)) log("error", "automatic-backup-failed", { error: error.name });
    }).finally(() => { running = undefined; });
  }
  tick();
  const timer = setInterval(tick, 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
