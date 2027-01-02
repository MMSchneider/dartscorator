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

/** Pre-installation help, authenticated settings and diagnostics. Render all service strings as text. */
(() => {
  const $ = (id) => document.getElementById(id),
    t = (s) => window.DartScoratorLanguage?.text(s) ?? s;
  let usePin = false, localAccess = false;
  /** Switch the touch keyboard and validation together. Never retain a previous entry. */
  function selectPin(enabled) {
    usePin = enabled;
    const field = $("code");
    field.value = "";
    field.inputMode = enabled ? "numeric" : "text";
    field.pattern = enabled ? "[0-9]{6}" : "[a-f0-9]{64}";
    field.maxLength = enabled ? 6 : 64;
    $("codeLabel").textContent = t(enabled ? "Six-digit administrator PIN" : "Administrator access code");
    $("switchCode").textContent = t(enabled ? "Use full access code" : "Use PIN");
    $("switchCode").hidden = false;
    $("error").textContent = "";
  }
  /** Keep the built-in guide usable without a configured service, credentials or network access. */
  async function showPrerequisite() {
    try {
      const response = await fetch("/api/recognition/help", { headers: { "X-Recognition": "1" } });
      if (!response.ok) return;
      const { boardApp, pinEnabled, localAccess: installed } = await response.json();
      localAccess = installed === true;
      $("logout").hidden = localAccess;
      if (pinEnabled && !localAccess) {
        selectPin(true);
        $("switchCode").onclick = () => { selectPin(!usePin); $("code").focus(); };
      }
      if (boardApp) $("boardRequirement").textContent = t(
        "For live scoring, install and start {app}. Keep it running while you play."
      ).replace("{app}", boardApp);
    } catch { /* The generic instructions remain visible when the local service is unavailable. */ }
    finally {
      $("login").hidden = $("loginLink").hidden = localAccess;
      if (localAccess) refresh();
    }
  }
  if (location.hash === "#pluginHelp") $("pluginHelp").open = true;
  // Match the server's loopback restriction before collecting a credential.
  // A LAN page still offers the guide, even on a manual-only installation.
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
    const port = location.port ? ":" + location.port : "";
    $("error").textContent = t("On the scoring computer, open {url} to sign in as administrator.")
      .replace("{url}", "http://localhost" + port + "/plugins.html");
    return;
  }
  if (!window.DartScoratorConfig?.recognition) {
    $("error").textContent = t("Plugin administration is not configured. Follow step 1 in Plugin help, then reload this page.");
    return;
  }
  showPrerequisite();
  let token = "",
    paused = false,
    key = "",
    busy = false;
  /** Generate suggestions from an allowlist. Commands are only executed by a local operator. */
  function commands() {
    const repo = $("repo").value,
      hash = $("digest").value,
      ids = [$("provider").value, $("board").value];
    const lines = [];
    if (/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(repo) && !repo.includes("..")) {
      lines.push("check " + repo);
      if (/^[a-f0-9]{40}$/.test(hash))
        for (const a of ["install", "update"]) lines.push([a, repo, hash].join(" "));
    }
    // The local provider connects to this core, including native installs on non-default ports.
    const port = Number(location.port || 80);
    if (Number.isInteger(port) && port > 0 && port <= 65535 &&
        ids.every((i) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(i))) {
      lines.push("pair " + ids.join(" ") + " " + port);
    }
    lines.push("start", "rollback", "disable", "uninstall");
    $("commands").textContent = lines.map((l) => "npm run provider -- " + l).join("\n");
  }
  $("setup").oninput = commands;
  commands();
  $("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(key);
    } catch {
      $("error").textContent = t("Copy the displayed public key manually.");
    }
  };
  /** Clockwise standard board, 20 centred at the top. Radius is 170 mm. */
  function draw(slots) {
    const ctx = $("diagnosticBoard").getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 360, 360);
    ctx.clearRect(-360, -360, 720, 720);
    const circle = (r, color, x = 0, y = 0) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    };
    circle(355, "#070b13");
    ctx.font = "bold 26px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5].forEach((n, i) => {
      const a = (i * Math.PI) / 10 - Math.PI / 2;
      for (const r of [170, 162, 107, 99]) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, (300 * r) / 170, a - Math.PI / 20, a + Math.PI / 20);
        ctx.closePath();
        ctx.fillStyle = r === 170 || r === 107 ? (i % 2 ? "#087b5a" : "#be303e") : i % 2 ? "#f6dfb6" : "#18191d";
        ctx.fill();
        ctx.strokeStyle = "#b9b9ba";
        ctx.stroke();
      }
      ctx.fillStyle = "white";
      ctx.fillText(n, 326 * Math.cos(a), 326 * Math.sin(a));
    });
    circle(28, "#087b5a");
    circle(11, "#be303e");
    for (const { slot, position: p } of slots)
      if (p && Math.hypot(p.x, p.y) < 1.17) {
        circle(20, "#092033", 300 * p.x, -300 * p.y);
        circle(17, "#6df4ff", 300 * p.x, -300 * p.y);
        ctx.fillStyle = "#101926";
        ctx.fillText(slot, 300 * p.x, -300 * p.y);
      }
  }
  /** Switch between selection and the isolated diagnostics display. */
  function view() {
    const diagnostics = location.hash === "#diagnostics";
    $("diagnostics").hidden = !diagnostics;
    $("selection").hidden = diagnostics;
  }
  window.onhashchange = view;
  view();
  /** A bounded display pause never pauses or writes a game. */
  async function refresh(action = "status") {
    if ((!localAccess && !token) || (busy && action === "status")) return;
    busy = true;
    try {
      const r = await fetch("/api/recognition", {
        method: "POST",
        headers: { "X-Recognition": "1", "Content-Type": "application/json", ...(localAccess ? {} : { authorization: "Bearer " + token }) },
        body: JSON.stringify({ action }),
        signal: AbortSignal.timeout(3000),
      });
      if (!r.ok) throw Error();
      if (action === "remove") { location.reload(); return; }
      if (action !== "status") {
        busy = false;
        return refresh();
      }
      const d = await r.json();
      if (!d.history) throw Error();
      $("setup").hidden = $("controls").hidden = false;
      $("login").hidden = true;
      $("error").textContent = "";
      key = d.key?.publicKey || "";
      $("key").textContent = [key, d.key?.fingerprint].join(" ");
      $("copy").hidden = !key;
      $("choice").hidden = !d.name;
      $("choice").textContent = t("Enable") + " " + d.name;
      $("choice").disabled = d.enabled || !d.online;
      const info = [
        d.name,
        d.version,
        d.installedVersion ? t("Installed version") + " " + d.installedVersion : "",
        d.name ? "API v1" : "",
        d.simulation ? t("Simulation") : "",
        t(d.enabled ? "Enabled" : "Manual input"),
        t(d.online ? "Connected" : "Offline"),
        t(d.state),
        d.removing ? t("Takeout") : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const last = d.history.find((e) => e.type.startsWith("dart."));
      $("info").textContent =
        info + (last ? " · " + t("Last dart") + " " + new Date(last.at).toLocaleTimeString() : "");
      $("recovery").textContent = d.error
        ? t("Review the score and clear the board before reconnecting.")
        : !d.online
          ? t("Check pairing and start the local service.")
          : "";
      document.querySelector('[data-action="clear"]').disabled = d.game;
      if (paused) return;
      $("health").textContent = info;
      draw(d.slots);
      $("slots").textContent = [0, 1, 2]
        .map((i) => {
          const hit = d.slots[i],
            s = hit?.segment,
            p = hit?.position;
          return (
            i +
            1 +
            "   " +
            (s
              ? (s.number ? ["", "S", "D", "T"][s.multiplier] + s.number : t("Miss")) +
                (p ? "  (" + p.x.toFixed(2) + ", " + p.y.toFixed(2) + ")" : "")
              : "—")
          );
        })
        .join("\n");
      $("events").replaceChildren(
        ...d.history.map((e) => {
          const li = document.createElement("li");
          li.textContent = new Date(e.at).toLocaleTimeString() + " · " + e.type + " · " + e.ms + " ms";
          return li;
        }),
      );
    } catch {
      $("error").textContent = t("Check local setup and administrator access.");
      $("login").hidden = localAccess;
      $("setup").hidden = $("controls").hidden = true;
      token = "";
    } finally {
      busy = false;
    }
  }
  /** Exchange the local PIN once. Poll with the temporary session bearer only. */
  $("login").onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const code = $("code").value.trim();
    $("code").value = "";
    if (!usePin) {
      token = code;
      return refresh();
    }
    busy = $("connect").disabled = $("switchCode").disabled = true;
    try {
      const response = await fetch("/api/recognition", {
        method: "POST",
        headers: { "X-Recognition": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pin", pin: code }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        $("error").textContent = t(response.status === 429
          ? "Too many attempts. Wait up to 15 minutes or use the full access code."
          : "PIN not accepted. Try again or use the full access code.");
        return;
      }
      token = (await response.json()).token;
    } catch {
      $("error").textContent = t("Check local setup and administrator access.");
      return;
    } finally {
      busy = $("connect").disabled = $("switchCode").disabled = false;
    }
    refresh();
  };
  /** Discard page state and revoke a PIN bearer even when the page navigates away. */
  $("logout").onclick = () => {
    if (usePin && token) fetch("/api/recognition", {
      method: "POST", keepalive: true,
      headers: { "X-Recognition": "1", "Content-Type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ action: "logout" }),
    }).catch(() => {});
    token = "";
    location.reload();
  };
  $("freeze").onclick = () => {
    paused = !paused;
    $("freeze").textContent = t(paused ? "Resume" : "Pause");
  };
  document.querySelectorAll("[data-action]").forEach(
    (b) =>
      (b.onclick = () => {
        if (b.dataset.action !== "remove" || confirm(t("Remove pairing"))) refresh(b.dataset.action);
      }),
  );
  setInterval(() => {
    if (!document.hidden) refresh();
  }, 800);
})();
