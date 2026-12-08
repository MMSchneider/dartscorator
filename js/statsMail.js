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

// "E-mail Statistics" dialog of the All Players section (start page): sends the overall statistics report.
// The backend is php/emailOverallStats.php; the content is built in php/mail_reports.php.
(function () {
  const modalEl = document.getElementById("statsMailModal");
  if (!modalEl) return;
  const sendBtn = document.getElementById("stats-mail-send");
  const resultEl = document.getElementById("stats-mail-result");
  const warningEl = document.getElementById("stats-mail-warning");
  const countEl = document.getElementById("stats-mail-count");
  const allRadio = document.getElementById("stats-mail-all");
  const sendLabel = sendBtn.innerHTML;

  const escapeHtml = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // Show how many players have an address and whether the mail server is set up
  async function prepare() {
    resultEl.innerHTML = "";
    sendBtn.disabled = false;
    sendBtn.innerHTML = sendLabel;
    try {
      const [players, mail] = await Promise.all([
        fetch("./php/players.php").then((r) => r.json()),
        fetch("./php/mail_settings.php?action=get").then((r) => r.json()),
      ]);
      const withMail = players.filter((p) => p.email && String(p.email).trim() !== "").length;
      countEl.textContent = `${withMail} of ${players.length} players have an e-mail address`;
      allRadio.disabled = withMail === 0;
      if (withMail === 0) document.getElementById("stats-mail-admin").checked = true;
      warningEl.classList.toggle("d-none", mail.source !== "none");
    } catch (error) {
      countEl.textContent = "";
    }
  }

  sendBtn.addEventListener("click", async () => {
    const toPlayers = allRadio.checked;
    sendBtn.disabled = true;
    sendBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Sending...';
    resultEl.innerHTML = "";
    try {
      const response = await fetch("./php/emailOverallStats.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ period: document.getElementById("stats-mail-period").value, to_players: toPlayers }),
      });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
      resultEl.innerHTML = `<div class="alert alert-success mb-0"><i class="fas fa-circle-check me-2"></i>Sent to ${json.recipients} recipient${json.recipients === 1 ? "" : "s"}.</div>`;
      sendBtn.innerHTML = sendLabel;
      sendBtn.disabled = false;
    } catch (error) {
      resultEl.innerHTML = `<div class="alert alert-danger mb-0"><strong>Not sent:</strong> ${escapeHtml(error.message)}</div>`;
      sendBtn.innerHTML = sendLabel;
      sendBtn.disabled = false;
    }
  });

  modalEl.addEventListener("show.bs.modal", prepare);
})();
