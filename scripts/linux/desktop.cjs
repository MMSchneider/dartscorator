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

/** Register and run the native Linux app's per-user desktop launchers. */
const { spawn, spawnSync, execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { dirname, join, resolve } = require("node:path");

const [action, root] = process.argv.slice(2);
const runtime = join(root, "runtime");
const settings = join(root, "data", "update");
const home = homedir();
const dataHome = process.env.XDG_DATA_HOME || join(home, ".local/share");
const configHome = process.env.XDG_CONFIG_HOME || join(home, ".config");
const standard = resolve(dataHome, "dartscorator-native");
const identifier = "dartscorator-native" + (root === standard ? "" :
  "-" + createHash("sha256").update(root).digest("hex").slice(0, 12));
const marker = "X-DartScorator-Launcher=" + identifier;

/** Escape a desktop entry's string value before the separate Exec quoting rules. */
function entryValue(value) {
  const escapes = { "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t" };
  return value.replace(/[\\\n\r\t]/g, character => escapes[character]);
}

/** Encode an argument literally, including spaces, shell metacharacters and field codes. */
function execArgument(value) {
  return '"' + entryValue(value.replace(/%/g, "%%").replace(/["$\\\x60]/g, "\\$&")) + '"';
}

/** Locate the desktop without using the home directory as a desktop shortcut target. */
function desktopDirectory() {
  const result = spawnSync("xdg-user-dir", ["DESKTOP"], { encoding: "utf8" });
  const directory = result.stdout?.trim() || join(home, "Desktop");
  return directory === home ? null : directory;
}

/** Register the three launch locations; remove only shortcuts created by this installation. */
function configure(remove) {
  const name = identifier + ".desktop";
  const applications = join(dataHome, "applications", name);
  const startup = join(configHome, "autostart", name);
  const desktop = desktopDirectory();
  const icon = join(runtime, "app", "images", "dartscorator_icon.png");
  const entries = [applications, startup];
  if (desktop && (existsSync(desktop) || process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) entries.push(join(desktop, name));
  if (!remove) {
    mkdirSync(settings, { recursive: true, mode: 0o700 });
    for (const flag of ["desktop-autostart", "desktop-fullscreen"]) {
      try { writeFileSync(join(settings, flag), "0", { flag: "wx", mode: 0o600 }); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
    }
  }
  for (const entry of entries) {
    const stat = lstatSync(entry, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || !readFileSync(entry, "utf8").split("\n").includes(marker))) continue;
    if (remove) {
      if (stat) unlinkSync(entry);
      continue;
    }
    const args = [process.execPath, __filename, entry === startup ? "login" : "launch", root];
    mkdirSync(dirname(entry), { recursive: true });
    writeFileSync(entry, [
      "[Desktop Entry]", "Type=Application", "Name=DartScorator Native", "Comment=Open DartScorator",
      "Exec=" + args.map(execArgument).join(" "), "Icon=" + entryValue(icon),
      "Terminal=false", "Categories=Game;", marker, "",
    ].join("\n"));
    if (dirname(entry) === desktop) {
      chmodSync(entry, 0o755);
      spawnSync("gio", ["set", "-t", "string", entry, "metadata::trusted", "true"], { stdio: "ignore" });
    }
  }
}

/** Read the same single-byte flags as the host settings API. */
function flag(name) {
  try { return readFileSync(join(settings, name), "ascii").startsWith("1"); }
  catch { return false; }
}

/** Start a visible browser process without tying it to the lifetime of the launcher. */
function browser(command, args) {
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", error => { console.error(error.message); process.exitCode = 1; });
  child.unref();
}

/** Use a separate profile so an existing browser cannot discard the kiosk options. */
function launch() {
  execFileSync("/bin/bash", [join(runtime, "native.sh"), "open", "--directory", root], { stdio: "inherit" });
  const port = readFileSync(join(runtime, "listener"), "ascii").trim().split(/\s+/)[1];
  const url = "http://127.0.0.1:" + port + "/";
  if (flag("desktop-fullscreen")) {
    for (const command of ["chromium", "chromium-browser", "google-chrome", "microsoft-edge", "brave-browser", "firefox"]) {
      const snapName = command === "chromium-browser" ? "chromium" : command;
      const snap = join("/snap/bin", snapName);
      const confined = existsSync(snap);
      if (!confined && spawnSync("/bin/sh", ["-c", 'command -v "$1"', "browser", command]).status !== 0) continue;
      // Snap browsers may be unable to use a profile under the app's hidden installation directory.
      const profile = confined ? join(home, "snap", snapName, "common", identifier) : join(root, "browser", command);
      mkdirSync(profile, { recursive: true, mode: 0o700 });
      browser(confined ? snap : command, command === "firefox" ? ["--no-remote", "--profile", profile, "--kiosk", url] :
        ["--user-data-dir=" + profile, "--disable-background-mode", "--no-first-run", "--kiosk", url]);
      return;
    }
  }
  browser("xdg-open", [url]);
}

if (action === "install" || action === "remove") configure(action === "remove");
if (action === "launch" || (action === "login" && flag("desktop-autostart"))) launch();
