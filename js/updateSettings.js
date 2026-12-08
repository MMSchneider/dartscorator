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

// Software update panel of the settings page (General tab): install published versions or preview changes.
// The backend is php/update.php; the work is done on the Linux host (scripts/pi/update-service.sh).
(function () {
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
    const response = await window.DartScoratorApi.request(`update${action ? "" : "?action=status"}`, options);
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

  function showWindowsUpdates() {
    const repository = "MMSchneider/dartscorator";
    const releases = `https://github.com/${repository}/releases`;
    const t = (source, values = {}) =>
      window.DartScoratorLanguage?.text(source, values) ??
      source.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);

    root.innerHTML = `
      <p class="panel-hint">On the Windows PC running DartScorator, extract the installer ZIP and run Install-DartScorator.cmd. The installer keeps your app data.</p>
      <p class="panel-hint" id="windows-update-status" role="status"></p>
      <div class="update-main-actions">
        <button type="button" class="btn btn-outline-primary" id="windows-update-check"><i class="fas fa-rotate me-2"></i>Check for updates</button>
        <a class="btn btn-primary" id="windows-update-download" hidden>Download Windows installer ZIP</a>
        <a class="btn btn-outline-secondary" href="${releases}/latest" target="_blank" rel="noopener">View latest release</a>
      </div>`;
    window.DartScoratorLanguage?.localizeMarkup(root);
    const button = root.querySelector("#windows-update-check");
    const status = root.querySelector("#windows-update-status");
    const download = root.querySelector("#windows-update-download");
    const readJson = async (url) => {
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    };

    button.addEventListener("click", async () => {
      button.disabled = true;
      download.hidden = true;
      download.removeAttribute("href");
      status.textContent = t("Checking for updates...");
      try {
        const [release, installed] = await Promise.all([
          readJson(`https://api.github.com/repos/${repository}/releases/latest`),
          window.DartScoratorApi.request("version", { signal: AbortSignal.timeout(10000) })
            .then((response) => response.ok ? response.json() : {}).catch(() => ({})),
        ]);
        const latestVersion = versionOf(release.tag_name);
        const currentVersion = versionOf(`v${installed.version}`);
        if (!latestVersion) throw new Error("Unrecognized release tag");

        if (currentVersion && compareVersions(currentVersion, latestVersion) >= 0) {
          status.textContent = t("No newer published version. Installed version: {version}.", { version: currentVersion });
          return;
        }

        const packageName = `dartscorator-installers-${latestVersion}.zip`;
        if (release.assets?.some((asset) => asset.name === packageName && asset.state === "uploaded")) {
          download.href = `${releases}/download/${release.tag_name}/${packageName}`;
          download.hidden = false;
          status.textContent = currentVersion
            ? t("Version {version} is ready to install.", { version: latestVersion })
            : t("Latest published version: {version}. The installed version could not be determined.", { version: latestVersion });
        } else {
          status.textContent = t("Version {version} was published. See the release page for downloads.", { version: latestVersion });
        }
      } catch (_) {
        status.textContent = t("Could not check for updates. Try again or open the release page.");
      } finally {
        button.disabled = false;
      }
    });
  }

  function latestRelease() {
    return (state.releases || []).filter((release) => versionOf(release.tag))
      .sort((a, b) => compareVersions(versionOf(b.tag), versionOf(a.tag)))[0];
  }

  function installedLabel() {
    if (state.source === "github") return escapeHtml(state.current && state.current !== "unknown" ? state.current : "Unknown commit");
    if (state.current_release) return `Version ${escapeHtml(versionOf(state.current_release) || state.current_release)}`;
    if (state.branch && state.branch !== "detached") return `Preview (${escapeHtml(state.branch)})`;
    return state.app_version ? `Version ${escapeHtml(state.app_version)}` : "Unknown version";
  }

  function render() {
    if (!state) return;
    if (!state.available) {
      // Windows installations without a built-in updater point to the manual installer download.
      if (window.DartScoratorConfig?.desktopPlatform === "windows") {
        showWindowsUpdates();
        return;
      }
      root.innerHTML = `<p class="panel-hint mb-0">Use the installer or Docker instructions for your installation to update DartScorator.</p>`;
      window.DartScoratorLanguage?.localizeMarkup(root);
      return;
    }

    const github = state.source === "github";
    const isBusy = busy();
    const latest = latestRelease();
    const latestVersion = latest && versionOf(latest.tag);
    const currentVersion = versionOf(state.current_release);
    const onBranch = state.branch && state.branch !== "detached";
    const newerRelease = latestVersion && !onBranch && (!currentVersion || compareVersions(latestVersion, currentVersion) > 0);
    let status = localError ? `<div class="alert alert-danger">${escapeHtml(localError)}</div>` : "";
    status += `<div class="update-version-grid">
      <div><div class="panel-hint mb-0">Installed</div><div class="settings-row-title">${installedLabel()}</div></div>
      <div><div class="panel-hint mb-0">${github ? "Newest change on this branch" : "Newest published version"}</div><div class="settings-row-title">${
        github ? escapeHtml(state.remote || "Check for updates") : latestVersion ? `Version ${escapeHtml(latestVersion)}` : "Check for updates"
      }</div></div>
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
      if (onBranch) status += `<p class="panel-hint">${github
        ? `This installation follows the ${escapeHtml(state.branch)} branch on GitHub. It may contain unfinished changes.`
        : `This installation follows new changes on ${escapeHtml(state.branch)}. Published versions are recommended for normal use.`}</p>`;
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
    const channelControls = !channels ? "" : github
      ? `<div class="update-advanced-option"><label for="channel-select" class="settings-row-title">Install another branch</label><p class="panel-hint mb-2">Choose any branch on GitHub to install its newest changes. They may be unfinished. Your data is kept and a database backup is saved first.</p><div class="update-advanced-actions"><select class="form-select" id="channel-select">${channels}</select><button type="button" class="btn btn-outline-warning" id="channel-install" ${canInstall ? "" : "disabled"}>Install selected branch</button></div></div>`
      : `<div class="update-advanced-option"><label for="channel-select" class="settings-row-title">Try the latest changes (preview)</label><p class="panel-hint mb-2">Changes on main can be used before the next version is published.${previewCount} They may be unfinished. To return, install a published version above.</p><div class="update-advanced-actions"><select class="form-select" id="channel-select">${channels}</select><button type="button" class="btn btn-outline-warning" id="channel-install" ${canInstall ? "" : "disabled"}>Use selected preview</button></div></div>`;
    root.innerHTML = `${status}<div class="update-main-actions"><button type="button" class="btn btn-outline-primary" id="update-check" ${isBusy ? "disabled" : ""}><i class="fas fa-rotate me-2"></i>Check for updates</button>${primary}</div>
      <p class="panel-hint mt-2 mb-0">${github ? "Updates come straight from GitHub, so they are available before a version is published." : "Only published versions appear above. New code becomes available here after a release."}</p>
      <details class="update-advanced mt-3" ${advancedOpen || github ? "open" : ""}><summary>${github ? "Other branches" : "Other versions and preview changes"}</summary>${releaseControls}${channelControls}</details>`;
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
    if (!release || !await window.DartScoratorMessages.confirm("Install {release} now? The app will restart. Keep the Linux system switched on during the update.", "Install", { release })) return;
    localError = "";
    try {
      const data = new FormData();
      data.append("target", "app");
      data.append("action", "install-release");
      data.append("release", release);
      const response = await window.DartScoratorApi.request("update", { method: "POST", body: data });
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
    if (!branch || !await window.DartScoratorMessages.confirm("Use the latest changes from {branch}? Preview changes can be unfinished. The app will restart.", "Install", { branch })) return;
    localError = "";
    try {
      const data = new FormData();
      data.append("target", "app");
      data.append("action", "install-branch");
      data.append("branch", branch);
      const response = await window.DartScoratorApi.request("update", { method: "POST", body: data });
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

  root.addEventListener("click", async (event) => {
    if (event.target.closest("#update-check")) {
      start("check");
    } else if (event.target.closest("#update-install")) {
      if (
        await window.DartScoratorMessages.confirm(
          "Install the update now? The app restarts and is not available for a while. Do not switch the Linux system off.", "Install"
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
