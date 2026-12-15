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
 * Read branches and commits of the public Dart Scorator repository and download a commit's source archive.
 * Installations without a Git checkout use this to find changes that have not been released yet.
 */

import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";

/** Public repository that native and desktop installations update from. */
export const defaultRepository = "MMSchneider/dartscorator";

/** A branch name and the commit it currently points to. */
export interface GitHubBranch {
  name: string;
  sha: string;
}

/** The commit facts shown in the update panel. `date` is `YYYY-MM-DD` in the committer's time zone. */
export interface GitHubCommit {
  sha: string;
  date: string;
  subject: string;
}

/**
 * Result of comparing an installed commit with a branch head.
 * `ahead` counts commits only on the head, `behind` commits only on the installed commit.
 * `commits` lists up to the newest 100 head-only commits, newest first.
 */
export interface GitHubComparison {
  ahead: number;
  behind: number;
  commits: GitHubCommit[];
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const maximumArchiveBytes = 300 * 1024 * 1024;
const commitPattern = /^[0-9a-f]{40}$/;

/** Accept only branch names that are safe to pass to Git, URLs and installer environments. */
export function validBranchName(name: string): boolean {
  return /^[0-9A-Za-z][0-9A-Za-z._/-]{0,99}$/.test(name) && !name.includes("..") && !name.includes("//") &&
    !name.endsWith("/") && !name.endsWith(".lock");
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Unexpected answer from GitHub");
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("Unexpected answer from GitHub");
  return value;
}

function commitFrom(value: unknown): GitHubCommit {
  const entry = record(value);
  const sha = text(entry.sha);
  if (!commitPattern.test(sha)) throw new Error("Unexpected commit id from GitHub");
  const details = record(entry.commit);
  const committer = record(details.committer ?? details.author);
  return {
    sha,
    date: text(committer.date).slice(0, 10),
    subject: text(details.message).split(/\r?\n/, 1)[0].slice(0, 200),
  };
}

/** Client for the GitHub REST API and archive host. Network access is injectable for tests. */
export class GitHubSource {
  constructor(
    readonly repository = defaultRepository,
    private readonly fetcher: Fetcher = globalThis.fetch,
    private readonly apiBase = "https://api.github.com",
    private readonly archiveBase = "https://codeload.github.com",
  ) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error("Invalid GitHub repository");
  }

  private async send(url: string, timeout: number): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetcher(url, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "dartscorator-updater" },
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      // Node reports every network failure as "fetch failed". The code in its cause (ENETUNREACH, ETIMEDOUT...) says why.
      const code = (error as { cause?: { code?: unknown } })?.cause?.code;
      const reason = error instanceof Error ? error.message : "network error";
      throw new Error(`Cannot reach GitHub: ${reason}${typeof code === "string" ? ` (${code})` : ""}`);
    }
    if (response.ok) return response;
    if ((response.status === 403 || response.status === 429) && response.headers.get("x-ratelimit-remaining") === "0") {
      throw new Error("GitHub temporarily limits requests from this network. Try again in a few minutes.");
    }
    throw new Error(`GitHub answered ${response.status} for ${new URL(url).pathname}`);
  }

  private async json(path: string): Promise<unknown> {
    return (await this.send(`${this.apiBase}/repos/${this.repository}${path}`, 20000)).json();
  }

  /** List up to 300 branches with their head commits. */
  async branches(): Promise<GitHubBranch[]> {
    const branches: GitHubBranch[] = [];
    for (let page = 1; page <= 3; page++) {
      const entries = await this.json(`/branches?per_page=100&page=${page}`);
      if (!Array.isArray(entries)) throw new Error("Unexpected answer from GitHub");
      for (const entry of entries) {
        const item = record(entry);
        const sha = text(record(item.commit).sha);
        const name = text(item.name);
        if (commitPattern.test(sha) && validBranchName(name)) branches.push({ name, sha });
      }
      if (entries.length < 100) break;
    }
    return branches;
  }

  /** Read the date and subject of one commit. */
  async commit(sha: string): Promise<GitHubCommit> {
    if (!commitPattern.test(sha)) throw new Error("Invalid commit id");
    return commitFrom(await this.json(`/commits/${sha}`));
  }

  /** Compare an installed commit with a branch head commit. */
  async compare(base: string, head: string): Promise<GitHubComparison> {
    if (!commitPattern.test(base) || !commitPattern.test(head)) throw new Error("Invalid commit id");
    if (base === head) return { ahead: 0, behind: 0, commits: [] };
    const first = record(await this.json(`/compare/${base}...${head}?per_page=100`));
    const ahead = Number(first.ahead_by);
    const behind = Number(first.behind_by);
    if (!Number.isInteger(ahead) || !Number.isInteger(behind)) throw new Error("Unexpected answer from GitHub");
    // Commits are listed oldest first, so a long history needs its last page to show the newest changes.
    const lastPage = Math.ceil(ahead / 100);
    const page = lastPage > 1 ? record(await this.json(`/compare/${base}...${head}?per_page=100&page=${lastPage}`)) : first;
    const commits = Array.isArray(page.commits) ? page.commits.map(commitFrom).reverse() : [];
    return { ahead, behind, commits };
  }

  /** Download the gzip tar archive of one commit to a file, refusing archives over 300 MB. */
  async downloadArchive(sha: string, destination: string): Promise<void> {
    if (!commitPattern.test(sha)) throw new Error("Invalid commit id");
    const response = await this.send(`${this.archiveBase}/${this.repository}/tar.gz/${sha}`, 10 * 60 * 1000);
    if (!response.body) throw new Error("GitHub sent an empty archive");
    let received = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        callback(received > maximumArchiveBytes ? new Error("The source archive is larger than expected") : null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(response.body as WebReadableStream), limit, createWriteStream(destination));
    } catch (error) {
      await rm(destination, { force: true });
      throw error;
    }
  }
}
