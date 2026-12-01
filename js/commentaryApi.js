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

(function () {
  "use strict";

  async function request(path, { method = "GET", data, signal } = {}) {
    const response = await fetch("/commentary-api/" + path, {
      method, signal, cache: "no-store",
      ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error || "Commentary service unavailable (" + response.status + ").");
    return json;
  }

  async function generate(data, { signal, update = () => {} } = {}) {
    let job = await request("jobs", { method: "POST", data, signal });
    update(job);
    while (["waiting", "generating"].includes(job.state)) {
      await new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, 900);
        if (signal?.aborted) abort();
        else signal?.addEventListener("abort", abort, { once: true });
      });
      job = await request("jobs/" + job.id, { signal });
      update(job);
    }
    if (job.state !== "completed" || !job.url) throw new Error(job.error || "Audio job " + job.state + ".");
    return job;
  }

  function takeOverride() {
    try {
      const value = JSON.parse(sessionStorage.getItem("dartscorator.commentary.override")) || {};
      sessionStorage.removeItem("dartscorator.commentary.override");
      return value;
    }
    catch (_) { return {}; }
  }
  window.CommentaryApi = { request, generate, takeOverride };
})();
