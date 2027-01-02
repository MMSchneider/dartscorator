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

/** Host-only management. The web server never launches Git or receives private keys. */
import * as fs from "node:fs";
import { join, resolve, relative, isAbsolute, dirname, sep } from "node:path";
import { homedir } from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomInt } from "node:crypto";
import assert from "node:assert/strict";
import { id, capabilities, exact } from "./protocol.js";

const sha = /^[a-f0-9]{40}$/;
const random = () => randomBytes(32).toString("hex");
const pin = "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n";
/** Validate a slug before it can become a remote argument. */
export function remote(slug: string) {
  assert(
    /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$/.test(slug) &&
      !slug.includes("..") &&
      !slug.endsWith(".git"),
  );
  return "git@github.com:" + slug + ".git";
}
/** Only fixed regular blobs are ever materialized. Other tree entries are never checked out. */
export function manifest(raw: string) {
  const m = JSON.parse(raw);
  assert(
    exact(m, "id version protocolVersion entry capabilities") &&
      m.protocolVersion === 1 &&
      id(m.id) &&
      id(m.version) &&
      m.entry === "provider.mjs" &&
      Array.isArray(m.capabilities) &&
      m.capabilities.every((c: string) => capabilities.includes(c)) &&
      ["segments", "takeout"].every((c) => m.capabilities.includes(c)),
  );
  return m;
}
/** Use a fresh bare store with no inherited Git, SSH agent, hooks or URL rewrite settings. */
export class Installer {
  constructor(readonly root: string) {
    assert(isAbsolute(root));
    // Also reject nested worktrees when invoked from a packaged application.
    for (let parent = root; parent !== dirname(parent); parent = dirname(parent))
      assert(!fs.existsSync(join(parent, ".git")));
    const created = fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    assert(fs.realpathSync(root) === root);
    if (process.platform === "win32" && created) {
      // Only change ACLs on a newly provisioned directory, never an existing parent.
      const user = this.tool("whoami.exe", []).trim();
      this.tool("icacls.exe", [root, "/inheritance:r", "/grant:r", user + ":(OI)(CI)F"]);
    }
    if (process.platform !== "win32")
      assert(!(fs.statSync(root).mode & 0o077) && fs.statSync(root).uid === process.getuid?.());
  }
  path = (name: string) => join(this.root, name);
  read = (name: string) => fs.readFileSync(this.path(name), "utf8").trim();
  /** Atomic protected file replacement. */
  put(name: string, data: string) {
    const temp = this.path(random());
    fs.writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, this.path(name));
  }
  /** Generate local administrator and scorer access independently of a provider. */
  init() {
    for (const role of ["admin", "host"]) if (!fs.existsSync(this.path(role))) this.put(role, random());
  }
  /** Opt in or rotate as the installation owner. Keep the PIN in the same
   * private directory as the administrator code and out of command history. */
  adminPin(enable: boolean) {
    if (enable) {
      this.init();
      this.put("admin-pin", String(randomInt(1000000)).padStart(6, "0") + "\n");
    } else fs.rmSync(this.path("admin-pin"), { force: true });
    fs.rmSync(this.path("pin-attempts"), { force: true });
  }
  /** Explicit provisioning creates separate roles and a revocable board token. */
  pair(providerId: string, boardId: string, port = 3000) {
    assert(id(providerId) && id(boardId) && Number.isInteger(port) && port > 0 && port < 65536);
    this.init();
    fs.rmSync(this.path("enabled"), { force: true });
    const token = random();
    this.put(
      "pair.json",
      JSON.stringify({ providerId, boardId, hash: createHash("sha256").update(token).digest("hex") }),
    );
    this.put("client.json", JSON.stringify({ providerId, boardId, token, port }));
  }
  /** No secrets from the invoking developer environment pass to child processes. */
  tool(cmd: string, args: string[], cwd = this.root) {
    return execFileSync(cmd, args, {
      cwd,
      timeout: 30000,
      maxBuffer: 1048576,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: this.root,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
        GIT_TERMINAL_PROMPT: "0",
        GIT_SSH_VARIANT: "ssh",
        GIT_SSH_COMMAND:
          "ssh -F none -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519 -o UserKnownHostsFile=../known_hosts -o GlobalKnownHostsFile=none -o IdentitiesOnly=yes -o IdentityAgent=none -o IdentityFile=none -o BatchMode=yes -o PreferredAuthentications=publickey -o UpdateHostKeys=no -i ../identity",
      },
    });
  }
  /** Rotation is explicit. Retain the old key until the operator revokes it. */
  key(rotate = false) {
    if (fs.existsSync(this.path("identity"))) {
      assert(rotate);
      const archive = "retired-" + random();
      for (const suffix of ["", ".pub"])
        fs.renameSync(this.path("identity" + suffix), this.path(archive + suffix));
    }
    assert(!fs.existsSync(this.path("identity.pub")));
    this.tool("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "recognition", "-f", "identity"]);
    const publicKey = this.read("identity.pub"),
      fingerprint = this.tool("ssh-keygen", ["-lf", "identity.pub"]).trim();
    this.put("public.json", JSON.stringify({ publicKey, fingerprint }));
    console.log(publicKey, fingerprint);
  }
  /** Fetch only with a dedicated identity. A failed check leaves the active pointer untouched. */
  fetch(slug: string, digest?: string) {
    const url = remote(slug);
    if (digest !== undefined) assert(sha.test(digest));
    const key = fs.lstatSync(this.path("identity"));
    assert(key.isFile() && (process.platform === "win32" || !(key.mode & 0o077)));
    if (fs.existsSync(this.path("repository"))) assert(this.read("repository") === slug);

    this.put("known_hosts", pin);
    const stage = fs.mkdtempSync(this.path("fetch-"));
    const git = (...args: string[]) => this.tool("git", ["-c", "core.hooksPath=disabled-hooks", ...args], stage);
    try {
      git("init", "--bare", "--template=", ".");
      git("ls-remote", "--exit-code", url, "HEAD");
      this.put("repository", slug);
      if (!digest) return;
      git("fetch", "--no-tags", "--depth=1", url, digest);
      assert(git("rev-parse", "FETCH_HEAD^{commit}").trim() === digest);
      this.install(digest, (file) => {
        assert(git("ls-tree", digest, "--", file).startsWith("100644 blob "));
        return git("cat-file", "blob", digest + ":" + file);
      });
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
  /** Stage reviewed source with no package installation or lifecycle scripts. */
  install(digest: string, blob: (name: string) => string) {
    assert(sha.test(digest));
    const meta = blob("manifest.json"),
      m = manifest(meta);
    if (fs.existsSync(this.path("pair.json"))) assert(m.id === JSON.parse(this.read("pair.json")).providerId);
    const stage = fs.mkdtempSync(this.path("release-"));
    try {
      fs.writeFileSync(join(stage, "manifest.json"), meta);
      fs.writeFileSync(join(stage, "provider.mjs"), blob("provider.mjs"));
      this.activate(stage.slice(this.root.length + 1), digest);
    } catch (e) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw e;
    }
  }
  /** Smoke-test before an atomic switch, including on rollback. */
  activate(folder: string, digest: string) {
    assert(/^release-[a-zA-Z0-9]{6}$/.test(folder) && sha.test(digest));
    const path = this.path(folder);
    manifest(this.read(folder + "/manifest.json"));
    this.tool(process.execPath, ["--permission", "--allow-fs-read=.", "provider.mjs", "--health"], path);
    const previous = fs.existsSync(this.path("active")) ? JSON.parse(this.read("active")).current : null;
    this.put("active", JSON.stringify({ current: { folder, digest }, previous }));
  }
  /** Keep lifecycle changes local. The web process can request a restart but never supplies a path. */
  async start() {
    for (;;) {
      fs.rmSync(this.path("restart"), { force: true });
      const { current } = JSON.parse(this.read("active"));
      assert(/^release-[a-zA-Z0-9]{6}$/.test(current.folder));
      const cwd = this.path(current.folder);
      assert(fs.realpathSync(cwd) === cwd);
      for (const file of ["manifest.json", "provider.mjs"]) assert(fs.lstatSync(join(cwd, file)).isFile());
      const child = this.launch(cwd);
      let restart = false;
      const stop = () => {
        child.kill();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      const watch = setInterval(() => {
        if (!fs.existsSync(this.path("pair.json")) || !fs.existsSync(this.path("active"))) stop();
        else if (fs.existsSync(this.path("restart"))) {
          restart = true;
          stop();
        }
      }, 500);
      try {
        const code = await new Promise<number | null>((resolve, reject) => {
          child.once("error", reject);
          child.once("exit", resolve);
        });
        if (!restart) {
          assert(code === 0 || child.killed);
          return;
        }
      } finally {
        clearInterval(watch);
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
      }
    }
  }
  /** Start only an activated provider with read access to its own release and pairing. */
  private launch(cwd: string) {
    const client = this.path("client.json"),
      config = this.path("board.json");
    const live = fs.existsSync(config);
    return spawn(
      process.execPath,
      [
        "--permission",
        "--allow-fs-read=.",
        "--allow-fs-read=" + client,
        ...(live ? ["--allow-fs-read=" + config] : []),
        "provider.mjs",
      ],
      {
        cwd,
        stdio: ["ignore", "inherit", "inherit"],
        env: {
          SystemRoot: process.env.SystemRoot,
          PROVIDER_PAIR: client,
          ...(live ? { BOARD_CONFIG: config } : {}),
        },
      },
    );
  }
  /** Only remove releases recorded in the managed pointer, never arbitrary paths. */
  uninstall() {
    const { current, previous } = JSON.parse(this.read("active"));
    fs.unlinkSync(this.path("active"));
    for (const r of [current, previous])
      if (r && /^release-[a-zA-Z0-9]{6}$/.test(r.folder))
        fs.rmSync(this.path(r.folder), { recursive: true, force: true });
  }
}

/** Fixed commands only. Run locally as the installation owner. */
async function cli([action, a, b, c]: string[]) {
  const root = resolve(process.env.DARTSCORATOR_PROVIDER_DIR || join(homedir(), ".dartscorator-providers"));
  for (const dir of [process.cwd(), resolve(__dirname, "../../../..")]) {
    const rel = relative(dir, root);
    assert(isAbsolute(rel) || rel.startsWith(".." + sep));
  }
  const app = new Installer(root);
  switch (action) {
    case "init":
      return app.init();
    case "pin":
      return app.adminPin(true);
    case "pin-off":
      return app.adminPin(false);
    case "pair":
      return app.pair(a, b, Number(c || 3000));
    case "key":
    case "rotate":
      return app.key(action === "rotate");
    case "check":
      return app.fetch(a);
    case "install":
    case "update":
      assert(b);
      return app.fetch(a, b);
    case "rollback": {
      const { previous } = JSON.parse(app.read("active"));
      return app.activate(previous.folder, previous.digest);
    }
    case "disable":
      fs.rmSync(app.path("enabled"), { force: true });
      return;
    case "uninstall":
      app.uninstall();
      fs.rmSync(app.path("pair.json"), { force: true });
      fs.rmSync(app.path("enabled"), { force: true });
      return;
    case "start":
      return app.start();
    default:
      throw Error();
  }
}
if (require.main === module)
  cli(process.argv.slice(2))
    .then(() => console.log("OK"))
    .catch(() => {
      console.error(
        "Management failed. Check command, protected directory, identity, repository access, reviewed revision and health.",
      );
      process.exitCode = 1;
    });
