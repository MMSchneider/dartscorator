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
