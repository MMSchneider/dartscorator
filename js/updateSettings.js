// Software update panel of the settings page (General tab): install published versions or preview changes.
// The backend is php/update.php; the work is done on the Linux host (scripts/pi/update-service.sh).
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
  let advancedOpen = false;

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

  const isFresh = (time) => time && Date.now() - new Date(time).getTime() < FRESH_MESSAGE_MS;
  const versionOf = (tag) => /^v\d+\.\d+\.\d+$/.test(tag || "") ? tag.slice(1) : "";
  const compareVersions = (a, b) => {
    const left = a.split(".").map(Number);
    const right = b.split(".").map(Number);
    for (let index = 0; index < 3; index++) {
      if (left[index] !== right[index]) return left[index] - right[index];
    }
    return 0;
  };

  function latestRelease() {
    return (state.releases || []).filter((release) => versionOf(release.tag))
      .sort((a, b) => compareVersions(versionOf(b.tag), versionOf(a.tag)))[0];
  }

  function installedLabel() {
    if (state.current_release) return `Version ${escapeHtml(versionOf(state.current_release) || state.current_release)}`;
    if (state.branch && state.branch !== "detached") return `Preview (${escapeHtml(state.branch)})`;
    return state.app_version ? `Version ${escapeHtml(state.app_version)}` : "Unknown version";
  }

  function render() {
    if (!state) return;
    if (!state.available) {
      root.innerHTML = `<p class="panel-hint mb-0">Updates are available on configured Linux installations.</p>`;
      window.DartScoratorLanguage?.localizeMarkup(root);
      return;
    }

    const isBusy = busy();
    const latest = latestRelease();
    const latestVersion = latest && versionOf(latest.tag);
    const currentVersion = versionOf(state.current_release);
    const onBranch = state.branch && state.branch !== "detached";
    const newerRelease = latestVersion && !onBranch && (!currentVersion || compareVersions(latestVersion, currentVersion) > 0);
    let status = localError ? `<div class="alert alert-danger">${escapeHtml(localError)}</div>` : "";
    status += `<div class="update-version-grid">
      <div><div class="panel-hint mb-0">Installed</div><div class="settings-row-title">${installedLabel()}</div></div>
      <div><div class="panel-hint mb-0">Newest published version</div><div class="settings-row-title">${latestVersion ? `Version ${escapeHtml(latestVersion)}` : "Check for updates"}</div></div>
    </div>`;
    if (isBusy) {
      const message = waitingSince !== null && state.state !== "updating" ? "" : state.message;
      status += `<div class="alert alert-info">
        <span class="spinner-border spinner-border-sm me-2"></span>${escapeHtml(
          message || (state.state === "updating" ? "Installing update..." : "Checking for updates...")
        )}</div>`;
    } else if (state.state === "error") {
      status += `<div class="alert alert-danger">${escapeHtml(state.message)}${
        state.log_tail ? `<pre class="small mb-0 mt-2">${escapeHtml(state.log_tail)}</pre>` : ""
      }</div>`;
    } else if (state.state === "idle") {
      if (state.message && isFresh(state.time)) {
        status += `<div class="alert alert-success">${escapeHtml(state.message)}</div>`;
      }
      if (onBranch) status += `<p class="panel-hint">This installation follows new changes on ${escapeHtml(state.branch)}. Published versions are recommended for normal use.</p>`;
      if (newerRelease) status += `<div class="alert alert-info">Version ${escapeHtml(latestVersion)} is ready to install.</div>`;
      else if (latestVersion && currentVersion === latestVersion) status += `<div class="alert alert-success">You have the newest published version.</div>`;
      else if (onBranch && state.behind > 0) status += `<div class="alert alert-info">${state.behind} new change${state.behind === 1 ? "" : "s"} available for this branch.</div>`;
      else if (onBranch) status += `<div class="alert alert-success">This branch is up to date.</div>`;
    } else {
      status += `<p class="panel-hint">Check for the newest published version.</p>`;
    }

    let primary = "";
    if (state.state === "idle" && !isBusy) {
      if (newerRelease) primary = `<button type="button" class="btn btn-primary" id="update-latest-release" data-release="${escapeHtml(latest.tag)}"><i class="fas fa-download me-2"></i>Install version ${escapeHtml(latestVersion)}</button>`;
      else if (onBranch && state.behind > 0) primary = `<button type="button" class="btn btn-primary" id="update-install"><i class="fas fa-download me-2"></i>Install latest changes</button>`;
    }
    const releases = (state.releases || []).filter((release) => release.tag).sort((a, b) =>
      compareVersions(versionOf(b.tag) || "0.0.0", versionOf(a.tag) || "0.0.0")
    ).map((release) => {
      const prefix = `${release.tag}:`;
      const subject = release.subject.startsWith(prefix) ? release.subject.slice(prefix.length).trim() : release.subject;
      const version = release.tag.startsWith("v") ? release.tag.slice(1) : release.tag;
      return `<option value="${escapeHtml(release.tag)}">Version ${escapeHtml(version)} · ${escapeHtml(subject || "Release")} · ${escapeHtml(release.date)}</option>`;
    }).join("");
    const canInstall = state.state === "idle" && !isBusy;
    const releaseControls = releases ? `<div class="update-advanced-option"><label for="release-select" class="settings-row-title">Install another published version</label><p class="panel-hint mb-2">Choose an older version if you need to go back.</p><div class="update-advanced-actions"><select class="form-select" id="release-select">${releases}</select><button type="button" class="btn btn-outline-primary" id="release-install" ${canInstall ? "" : "disabled"}>Install selected version</button></div></div>` : "";
    const channels = (state.channels || []).filter((channel) => channel.branch).map((channel) => {
      const selected = state.branch === channel.branch ? " selected" : "";
      return `<option value="${escapeHtml(channel.branch)}"${selected}>${escapeHtml(channel.label)} · ${escapeHtml(channel.branch)}</option>`;
    }).join("");
    const previewCount = !onBranch && state.main_behind > 0 ? ` ${state.main_behind} newer change${state.main_behind === 1 ? " is" : "s are"} available on main.` : "";
    const channelControls = channels ? `<div class="update-advanced-option"><label for="channel-select" class="settings-row-title">Try the latest changes (preview)</label><p class="panel-hint mb-2">Changes on main can be used before the next version is published.${previewCount} They may be unfinished. To return, install a published version above.</p><div class="update-advanced-actions"><select class="form-select" id="channel-select">${channels}</select><button type="button" class="btn btn-outline-warning" id="channel-install" ${canInstall ? "" : "disabled"}>Use selected preview</button></div></div>` : "";
    root.innerHTML = `${status}<div class="update-main-actions"><button type="button" class="btn btn-outline-primary" id="update-check" ${isBusy ? "disabled" : ""}><i class="fas fa-rotate me-2"></i>Check for updates</button>${primary}</div>
      <p class="panel-hint mt-2 mb-0">Only published versions appear above. New code becomes available here after a release.</p>
      <details class="update-advanced mt-3" ${advancedOpen ? "open" : ""}><summary>Other versions and preview changes</summary>${releaseControls}${channelControls}</details>`;
    window.DartScoratorLanguage?.localizeMarkup(root);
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
          "The host did not respond. On the host, run systemctl status dartscorator-update.path";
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

  async function startRelease(release) {
    if (!release || !confirm(`Install ${release} now? The app will restart. Keep the Linux system switched on during the update.`)) return;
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
    if (!branch || !confirm(`Use the latest changes from ${branch}? Preview changes can be unfinished. The app will restart.`)) return;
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

  root.addEventListener("toggle", (event) => {
    if (event.target.matches(".update-advanced")) advancedOpen = event.target.open;
  }, true);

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
    } else if (event.target.closest("#update-latest-release")) {
      startRelease(event.target.closest("#update-latest-release").dataset.release);
    } else if (event.target.closest("#release-install")) {
      startRelease(document.getElementById("release-select")?.value);
    } else if (event.target.closest("#channel-install")) {
      startChannel();
    }
  });

  poll();
})();
