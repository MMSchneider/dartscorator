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

/**
 * Self-update for the Docker-free native installations. The running app compares its recorded source commit
 * with GitHub branches, downloads a newer commit's source archive, and hands it to that archive's own native
 * installer. The installer keeps the data folder, takes a verified database backup and restarts the app.
 *
 * Progress uses the same `status.txt` / `update.log` files that Settings already reads for the Linux host
 * updater, so one panel serves every installation type.
 */

import { execFile, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { GitHubSource, validBranchName, type GitHubCommit } from "./github-source.js";

const commitPattern = /^[0-9a-f]{40}$/;

/** Source commit and branch recorded by the installer in `BUILD_INFO.json`. Either may be unknown. */
export interface BuildInfo {
  commit: string | null;
  branch: string | null;
}

/** Read the installer's source record. A missing or malformed file means the source is unknown. */
export async function readBuildInfo(appRoot: string): Promise<BuildInfo> {
  try {
    const value = JSON.parse(await readFile(join(appRoot, "BUILD_INFO.json"), "utf8")) as Record<string, unknown>;
    return {
      commit: typeof value.commit === "string" && commitPattern.test(value.commit) ? value.commit : null,
      branch: typeof value.branch === "string" && validBranchName(value.branch) ? value.branch : null,
    };
  } catch {
    return { commit: null, branch: null };
  }
}

/** Start the downloaded installer detached from the app, so it can stop and replace the app. */
export type InstallerLauncher = (job: { sourceDirectory: string; installRoot: string; exitFile: string; logFile: string;
  commit: string; branch: string }) => Promise<void>;

/** Unpack a downloaded gzip tar archive into an empty directory, dropping its single top-level folder. */
export type ArchiveExtractor = (archive: string, destination: string) => Promise<void>;

/** Collaborators and installation paths for {@link NativeUpdater}. Tests replace the network and processes. */
export interface NativeUpdaterOptions {
  installRoot: string;
  appRoot: string;
  /** Folder that holds `status.txt`, `update.log` and temporary downloads. */
  updateDirectory: string;
  source?: GitHubSource;
  launch?: InstallerLauncher;
  extract?: ArchiveExtractor;
  platform?: NodeJS.Platform;
  now?: () => Date;
  /** Pause between the checks that follow an installation. Defaults to 5 seconds; tests use 0. */
  retryDelayMs?: number;
}

/** Remove names the installer must not inherit, because they describe the app that is about to be replaced. */
function installerEnvironment(platform: NodeJS.Platform, commit: string, branch: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  if (platform === "win32") {
    for (const [key, value] of Object.entries(process.env)) {
      if (!/^(?:DARTSCORATOR_|DARTS_|VISION_|KEYSERVER_|KEYPAD_|PIPER_|KOKORO_)/i.test(key)) environment[key] = value;
    }
  } else {
    // The app's PATH starts with its own Node.js, which the installer replaces. Use the system tools instead.
    for (const key of ["HOME", "USER", "LOGNAME", "LANG", "TZ", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR",
      "DBUS_SESSION_BUS_ADDRESS", "DISPLAY", "WAYLAND_DISPLAY"]) {
      if (process.env[key] !== undefined) environment[key] = process.env[key];
    }
    environment.PATH = "/usr/local/bin:/usr/bin:/bin";
  }
  environment.DARTSCORATOR_SOURCE_COMMIT = commit;
  environment.DARTSCORATOR_SOURCE_BRANCH = branch;
  return environment;
}

function defaultLauncher(platform: NodeJS.Platform): InstallerLauncher {
  return async job => {
    const log = openSync(job.logFile, "w");
    try {
      const [command, args] = platform === "win32"
        ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(job.sourceDirectory, "scripts", "windows", "native-update-run.ps1"),
            "-Source", job.sourceDirectory, "-Directory", job.installRoot, "-ExitFile", job.exitFile]]
        : ["bash", [join(job.sourceDirectory, "scripts", "linux", "native-update-run.sh"), job.sourceDirectory, job.installRoot, job.exitFile]];
      const child = spawn(command, args, {
        cwd: job.sourceDirectory, detached: true, windowsHide: true, stdio: ["ignore", log, log],
        env: installerEnvironment(platform, job.commit, job.branch),
      });
      await new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("spawn", () => resolve());
      });
      child.unref();
    } finally {
      closeSync(log);
    }
  };
}

function defaultExtractor(platform: NodeJS.Platform): ArchiveExtractor {
  const run = promisify(execFile);
  return async (archive, destination) => {
    // Windows 10 and later ship bsdtar in System32, which also handles gzip archives.
    const tar = platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    try {
      await run(tar, ["-xzf", archive, "--strip-components=1", "-C", destination], { timeout: 5 * 60 * 1000 });
    } catch (error) {
      throw new Error(`Could not unpack the source archive: ${error instanceof Error ? error.message.slice(0, 200) : "tar failed"}`);
    }
  };
}

const describe = (commit: GitHubCommit) => `${commit.sha.slice(0, 7)} ${commit.date} ${commit.subject}`;

/** Checks GitHub for newer source and installs it through the native installer of the downloaded commit. */
export class NativeUpdater {
  private readonly source: GitHubSource;
  private readonly launch: InstallerLauncher;
  private readonly extract: ArchiveExtractor;
  private readonly platform: NodeJS.Platform;
  private readonly now: () => Date;
  private running: Promise<void> | undefined;
  private finalizing = false;

  constructor(private readonly options: NativeUpdaterOptions) {
    this.platform = options.platform ?? process.platform;
    this.source = options.source ?? new GitHubSource();
    this.launch = options.launch ?? defaultLauncher(this.platform);
    this.extract = options.extract ?? defaultExtractor(this.platform);
    this.now = options.now ?? (() => new Date());
  }

  private get statusFile() { return join(this.options.updateDirectory, "status.txt"); }
  private get logFile() { return join(this.options.updateDirectory, "update.log"); }
  private get exitFile() { return join(this.options.updateDirectory, "update.exit"); }
  private get workDirectory() { return join(this.options.updateDirectory, "work"); }

  /** Replace status.txt atomically, so the web page never reads half a file. */
  private async writeStatus(state: string, message: string, extra: string[] = []): Promise<void> {
    await mkdir(this.options.updateDirectory, { recursive: true });
    const lines = [`state=${state}`, `message=${message.replace(/[\r\n]+/g, " ").slice(0, 300)}`, `time=${this.now().toISOString()}`,
      "source=github", ...extra.map(line => line.replace(/[\r\n]+/g, " ").slice(0, 300))];
    const temporary = `${this.statusFile}.tmp`;
    await writeFile(temporary, lines.join("\n") + "\n", { mode: 0o644 });
    await rename(temporary, this.statusFile);
  }

  private async appendLog(message: string): Promise<void> {
    await mkdir(this.options.updateDirectory, { recursive: true });
    await appendFile(this.logFile, `${message}\n`);
  }

  /**
   * Accept a command from Settings and run it in the background. The initial status is written before this
   * returns, so the page sees "checking" or "updating" on its next poll.
   * Commands: `check`, `install` (newest commit of the installed branch) and `install-branch:NAME`.
   */
  async begin(command: string): Promise<void> {
    if (this.running) throw new Error("Another check or update is still running");
    const isCheck = command === "check";
    if (!isCheck) await writeFile(this.logFile, "").catch(() => undefined);
    await this.writeStatus(isCheck ? "checking" : "updating", isCheck ? "Checking GitHub..." : "Preparing the update...");
    const task = (isCheck ? this.check() : this.install(command)).catch(async error => {
      const message = error instanceof Error ? error.message : "The update failed";
      await this.appendLog(message).catch(() => undefined);
      await this.writeStatus("error", message).catch(() => undefined);
    }).finally(() => { this.running = undefined; });
    this.running = task;
  }

  /** Wait for the running command. Used by tests and graceful shutdown. */
  async idle(): Promise<void> {
    await this.running;
  }

  /**
   * Turn the installer's exit code into a final status once it has finished. The restarted app calls this
   * from every status request, because the installer outlives the app that started it.
   */
  async finalize(): Promise<void> {
    if (this.running || this.finalizing) return;
    this.finalizing = true;
    try {
      await this.finalizeFinishedInstaller();
    } finally {
      this.finalizing = false;
    }
  }

  private async finalizeFinishedInstaller(): Promise<void> {
    let code: string;
    try {
      code = (await readFile(this.exitFile, "utf8")).trim();
    } catch {
      return;
    }
    await rm(this.exitFile, { force: true });
    await rm(this.workDirectory, { recursive: true, force: true }).catch(() => undefined);
    if (code === "0") {
      this.running = this.checkAfterInstall().finally(() => { this.running = undefined; });
    } else {
      await this.writeStatus("error", "The update failed, see the log below");
    }
  }

  /**
   * Refresh the status after a successful install. The network often drops while the app restarts, so retry a few
   * times. If GitHub stays unreachable, still report the installed update as done and say why the check is missing,
   * instead of showing an error that makes a working update look failed.
   */
  private async checkAfterInstall(): Promise<void> {
    const message = "Update installed. Reload this page to use the new version.";
    const attempts = 4;
    let reason = "";
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        await this.check(message);
        return;
      } catch (error) {
        reason = error instanceof Error ? error.message : "The check failed";
        if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, this.options.retryDelayMs ?? 5000));
      }
    }
    const build = await readBuildInfo(this.options.appRoot);
    const version = (await readFile(join(this.options.appRoot, "VERSION"), "utf8").catch(() => "")).trim();
    await this.writeStatus("idle", `${message} The follow-up check could not reach GitHub (${reason}). Check again later.`,
      [`branch=${build.branch ?? "detached"}`, `current=${build.commit?.slice(0, 7) ?? "unknown"}`, `app_version=${version}`]);
  }

  /** Compare the installed commit with GitHub and publish the result in `status.txt`. */
  async check(successMessage = ""): Promise<void> {
    const build = await readBuildInfo(this.options.appRoot);
    const version = (await readFile(join(this.options.appRoot, "VERSION"), "utf8").catch(() => "")).trim();
    const branches = await this.source.branches();
    const channels = branches
      .sort((a, b) => (a.name === "main" ? -1 : b.name === "main" ? 1 : a.name.localeCompare(b.name)))
      .map(branch => `channel=${branch.name}|${branch.name === "main" ? "Latest changes (preview)" : "Preview branch"}`);
    const main = branches.find(branch => branch.name === "main");
    if (!build.commit) {
      await this.writeStatus("idle", successMessage || "The installed commit is unknown. Choose a branch below to install its newest changes.",
        ["branch=detached", `app_version=${version}`, "current=unknown", ...channels]);
      return;
    }
    const current = await this.source.commit(build.commit).then(describe, () => build.commit!.slice(0, 7));
    const target = branches.find(branch => branch.name === build.branch);
    const mainBehind = main && main.name !== target?.name ? (await this.source.compare(build.commit, main.sha)).ahead : 0;
    if (!target) {
      await this.writeStatus("idle", successMessage, ["branch=detached", `current=${current}`, `app_version=${version}`,
        `main_behind=${mainBehind}`, ...channels]);
      return;
    }
    const comparison = await this.source.compare(build.commit, target.sha);
    const remote = comparison.commits[0] ? describe(comparison.commits[0]) : current;
    await this.writeStatus("idle", successMessage, [`branch=${target.name}`, `current=${current}`, `app_version=${version}`,
      `remote=${remote}`, `behind=${comparison.ahead}`, `ahead=${comparison.behind}`, `main_behind=${mainBehind}`,
      ...channels, ...comparison.commits.slice(0, 15).map(commit => `commit=${describe(commit)}`)]);
  }

  private async install(command: string): Promise<void> {
    const build = await readBuildInfo(this.options.appRoot);
    const requested = command.startsWith("install-branch:") ? command.slice("install-branch:".length) : undefined;
    if (requested !== undefined && !validBranchName(requested)) throw new Error(`Invalid update channel '${requested}'`);
    const name = requested ?? build.branch;
    if (!name) throw new Error("Choose a branch to install. The installed branch is unknown.");
    const target = (await this.source.branches()).find(branch => branch.name === name);
    if (!target) throw new Error(`Update channel '${name}' does not exist on GitHub`);
    if (target.name === build.branch && target.sha === build.commit) throw new Error("This installation is already up to date");

    const label = `${target.name} (${target.sha.slice(0, 7)})`;
    await this.writeStatus("updating", `Downloading ${label}...`);
    await rm(this.workDirectory, { recursive: true, force: true });
    await mkdir(join(this.workDirectory, "source"), { recursive: true });
    const archive = join(this.workDirectory, "source.tar.gz");
    await this.source.downloadArchive(target.sha, archive);
    const sourceDirectory = join(this.workDirectory, "source");
    await this.extract(archive, sourceDirectory);
    await rm(archive, { force: true });

    const script = this.platform === "win32" ? ["scripts", "windows", "native-update-run.ps1"] : ["scripts", "linux", "native-update-run.sh"];
    const installer = this.platform === "win32" ? ["scripts", "windows", "native.ps1"] : ["scripts", "linux", "native.sh"];
    for (const file of [script, installer]) {
      const present = await readFile(join(sourceDirectory, ...file)).then(() => true, () => false);
      if (!present) throw new Error(`${target.name} has no native installer for this system yet, so it cannot be installed here`);
    }

    await rm(this.exitFile, { force: true });
    await this.writeStatus("updating", `Installing ${label}. The app restarts; this can take several minutes. Do not switch the computer off.`);
    await this.launch({ sourceDirectory, installRoot: this.options.installRoot, exitFile: this.exitFile, logFile: this.logFile,
      commit: target.sha, branch: target.name });
  }
}
