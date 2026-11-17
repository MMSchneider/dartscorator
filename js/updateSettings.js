// Software update panel of the settings page (General tab): check GitHub for a newer version and install it.
// The backend is php/update.php; the work is done on the Raspberry Pi host (scripts/pi/update-service.sh).
(function () {
  const API = "./php/update.php";
  const NO_ANSWER_MS = 60000;
  const FRESH_MESSAGE_MS = 10 * 60000;
  const root = document.getElementById("update-controls");
  let state = null;
  let waitingSince = null; // status time before a request; the answer is the first status with another time
  let waitingStarted = 0;
  let pollTimer = null;
  let localError = "";

  const escapeHtml = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
          c
        ])
    );

  async function request(action) {
    const options = {};
    if (action) {
      const data = new FormData();
      data.append("action", action);
      options.method = "POST";
      options.body = data;
    }
    const response = await fetch(`${API}${action ? "" : "?action=status"}`, options);
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error(`Unexpected answer from the server (${response.status})`);
    }
    if (!response.ok || json.error) {
      throw new Error(json.error || `Server error ${response.status}`);
    }
    return json;
  }

  const busy = () =>
    waitingSince !== null || (state && (state.state === "checking" || state.state === "updating"));

  // "abc1234 2026-11-01 Subject"
  function versionLine(text) {
    const [hash, date, ...subject] = text.split(" ");
    return `<code>${escapeHtml(hash)}</code> ${escapeHtml(date || "")} ${escapeHtml(subject.join(" "))}`;
  }

  const isFresh = (time) => time && Date.now() - new Date(time).getTime() < FRESH_MESSAGE_MS;

  function render() {
    if (!state) return;
    if (!state.available) {
      root.innerHTML = `<p class="panel-hint mb-0">Updates can be checked here when the app runs on the
        Raspberry Pi installation. On the Pi you can also run <code>dartscorator-update</code>.</p>`;
      return;
    }

    const isBusy = busy();
    let status = localError ? `<div class="alert alert-danger">${escapeHtml(localError)}</div>` : "";
    if (state.current) {
      status += `<div class="settings-row-title">Installed version</div>
        <div class="panel-hint">${versionLine(state.current)}</div>`;
    }
    if (isBusy) {
      const message = waitingSince !== null && state.state !== "updating" ? "" : state.message;
      status += `<div class="alert alert-info">
        <span class="spinner-border spinner-border-sm me-2"></span>${escapeHtml(
          message || (state.state === "updating" ? "Updating..." : "Checking GitHub...")
        )}</div>`;
    } else if (state.state === "error") {
      status += `<div class="alert alert-danger">${escapeHtml(state.message)}${
        state.log_tail ? `<pre class="small mb-0 mt-2">${escapeHtml(state.log_tail)}</pre>` : ""
      }</div>`;
    } else if (state.state === "idle") {
      if (state.message && isFresh(state.time)) {
        status += `<div class="alert alert-success">${escapeHtml(state.message)}</div>`;
      }
      if (state.behind > 0) {
        status += `<div class="alert alert-warning">
          <strong>${state.behind} new change${state.behind > 1 ? "s" : ""}</strong> available:
          <ul class="mb-0 mt-2">${state.commits.map((c) => `<li>${versionLine(c)}</li>`).join("")}</ul>
        </div>`;
      } else {
        status += `<div class="alert alert-success">Up to date${
          state.time ? ` (checked ${escapeHtml(new Date(state.time).toLocaleString())})` : ""
        }.</div>`;
      }
    } else {
      status += `<p class="panel-hint">Not checked yet.</p>`;
    }

    const install =
      state.state === "idle" && state.behind > 0 && !isBusy
        ? `<button type="button" class="btn btn-primary ms-2" id="update-install">
             <i class="fas fa-download me-2"></i>Install update</button>`
        : "";
    const releases = (state.releases || []).filter((release) => release.tag).map((release) => {
      const prefix = `${release.tag}:`;
      const subject = release.subject.startsWith(prefix) ? release.subject.slice(prefix.length).trim() : release.subject;
      const version = release.tag.startsWith("v") ? release.tag.slice(1) : release.tag;
      return `<option value="${escapeHtml(release.tag)}">Version ${escapeHtml(version)} · ${escapeHtml(subject || "Release")} · ${escapeHtml(release.date)}</option>`;
    }).join("");
    const releaseControls = releases ? `<div class="settings-row mt-3"><div><div class="settings-row-title">Install a tagged release</div><div class="panel-hint">Immutable versions for normal use and reliable rollback.</div></div><select class="form-select" id="release-select" style="max-width: 30rem">${releases}</select><button type="button" class="btn btn-outline-primary" id="release-install" ${isBusy ? "disabled" : ""}><i class="fas fa-tag me-2"></i>Install release</button></div>` : "";
    const channels = (state.channels || []).filter((channel) => channel.branch).map((channel) => {
      const selected = state.branch === channel.branch ? " selected" : "";
      return `<option value="${escapeHtml(channel.branch)}"${selected}>${escapeHtml(channel.label)} · ${escapeHtml(channel.branch)}</option>`;
    }).join("");
    const channelControls = channels ? `<div class="settings-row mt-3"><div><div class="settings-row-title">Update channel</div><div class="panel-hint">Stable follows main. Vision preview provides the camera feature before it becomes a release.</div></div><select class="form-select" id="channel-select" style="max-width: 30rem">${channels}</select><button type="button" class="btn btn-outline-warning" id="channel-install" ${isBusy ? "disabled" : ""}><i class="fas fa-code-branch me-2"></i>Switch channel</button></div>` : "";
    root.innerHTML = `${status}${releaseControls}${channelControls}
      <button type="button" class="btn btn-outline-primary" id="update-check" ${isBusy ? "disabled" : ""}>
        <i class="fas fa-rotate me-2"></i>Check for updates</button>${install}`;
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, 3000);
  }

  async function poll() {
    try {
      const fresh = await request();
      if (waitingSince === null || fresh.time !== waitingSince) {
        waitingSince = null;
        state = fresh;
      } else if (Date.now() - waitingStarted > NO_ANSWER_MS) {
        waitingSince = null;
        localError =
          "The Pi did not react to the request. On the Pi check: systemctl status dartscorator-update.path";
        state = fresh;
      }
    } catch (error) {
      // During an update the web container is restarted: keep waiting
      if (!busy()) {
        root.innerHTML = `<div class="alert alert-danger mb-0">${escapeHtml(error.message)}</div>`;
        return;
      }
    }
    render();
    if (busy()) schedulePoll();
  }

  async function start(action) {
    localError = "";
    try {
      await request(action);
      waitingSince = state ? state.time : "";
      waitingStarted = Date.now();
      render();
      schedulePoll();
    } catch (error) {
      localError = error.message;
      render();
    }
  }

  async function startRelease() {
    const release = document.getElementById("release-select")?.value;
    if (!release || !confirm(`Install ${release}? The app restarts and will use this release until another release is selected.`)) return;
    localError = "";
    try {
      const data = new FormData();
      data.append("target", "app");
      data.append("action", "install-release");
      data.append("release", release);
      const response = await fetch(API, { method: "POST", body: data });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      waitingSince = state ? state.time : "";
      waitingStarted = Date.now();
      render();
      schedulePoll();
    } catch (error) { localError = error.message; render(); }
  }

  async function startChannel() {
    const branch = document.getElementById("channel-select")?.value;
    if (!branch || !confirm(`Switch to ${branch}? Preview channels can contain unfinished features. The app will restart.`)) return;
    localError = "";
    try {
      const data = new FormData();
      data.append("target", "app");
      data.append("action", "install-branch");
      data.append("branch", branch);
      const response = await fetch(API, { method: "POST", body: data });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      waitingSince = state ? state.time : "";
      waitingStarted = Date.now();
      render();
      schedulePoll();
    } catch (error) { localError = error.message; render(); }
  }

  root.addEventListener("click", (event) => {
    if (event.target.closest("#update-check")) {
      start("check");
    } else if (event.target.closest("#update-install")) {
      if (
        confirm(
          "Install the update now? The app restarts and is not available for a while. Do not switch the Linux system off."
        )
      ) {
        start("install");
      }
    } else if (event.target.closest("#release-install")) {
      startRelease();
    } else if (event.target.closest("#channel-install")) {
      startChannel();
    }
  });

  poll();
})();
