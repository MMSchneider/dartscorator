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

/** Drive the Backup tab for both the legacy installation and the SQLite cutover. */
(function () {
  const API = "./php/database_backup.php";
  const message = document.getElementById("database-backup-message");
  const list = document.getElementById("database-backup-list");
  const createButton = document.getElementById("database-backup-create");
  const restoreButton = document.getElementById("database-backup-restore");
  const fileInput = document.getElementById("database-backup-file");
  const hint = document.getElementById("database-backup-hint");
  const zones = document.getElementById("database-backup-zones");
  let available = false;

  function showMessage(text, type = "success") {
    message.className = `alert alert-${type}`;
    message.textContent = text;
  }

  function formatSize(bytes) {
    return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  /** Render legacy downloads alongside archives the current database can restore. */
  function render(backups) {
    list.innerHTML = backups.length
      ? backups.map((backup) => `
          <div class="settings-row py-2">
            <div>
              <div class="settings-row-title">${backup.restorable === false ? "Legacy backup" : backup.safety ? "Safety backup" : backup.automatic ? "Automatic backup" : "App backup"}</div>
              <div class="panel-hint mb-0">${new Date(backup.created).toLocaleString()} · ${formatSize(backup.size)}</div>
            </div>
            <div class="d-flex gap-2">
              <a class="btn btn-outline-primary" href="${API}?action=download&file=${encodeURIComponent(backup.name)}">
                <i class="fas fa-download me-2"></i>Download
              </a>
              ${backup.restorable === false && !backup.convertible ? "" : `<button type="button" class="btn btn-outline-danger" data-restore-backup="${backup.name}">
                <i class="fas fa-rotate-left me-2"></i>Restore
              </button>`}
            </div>
          </div>`).join("")
      : '<div class="panel-hint">No backups have been created yet.</div>';
  }

  async function request(body) {
    const response = await fetch(API, { method: "POST", body });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.error) throw new Error(result.error || `Server error ${response.status}`);
    return result;
  }

  function confirmRestore(name) {
    const message = /\.zip$/i.test(name)
      ? "Restore {name}? This replaces the current database, sound library, and any settings included in the backup. A safety backup will be created first."
      : "Restore {name}? This replaces the current database. A safety backup will be created first.";
    return window.DartScoratorMessages.confirm(message, "Restore", { name });
  }

  function restored(result) {
    render(result.backups || []);
    window.dispatchEvent(new Event("dartscorator-backup-restored"));
    const notices = (result.notices || []).join(" ");
    showMessage(`Backup restored. Safety backup: ${result.safety_backup}. Reload the app on open devices. ${notices}`.trim());
  }

  /** Send optional clock overrides for an uploaded or stored legacy SQL backup. */
  function appendLegacyZones(data) {
    if (zones?.hidden !== false) return;
    data.append("application_time_zone", document.getElementById("database-backup-app-zone").value.trim());
    data.append("database_time_zone", document.getElementById("database-backup-db-zone").value.trim());
  }

  /** Load the list and offer the upload formats supported by the active database. */
  async function load() {
    try {
      const response = await fetch(`${API}?action=list`);
      const result = await response.json();
      if (!response.ok || result.error) throw new Error(result.error || `Server error ${response.status}`);
      if (result.engine === "sqlite") {
        fileInput.accept = ".zip,.sql,.db,.sqlite,.sqlite3,application/zip,application/sql";
        if (zones) {
          zones.hidden = false;
          document.getElementById("database-backup-app-zone").placeholder = result.legacy_time_zones?.applicationTimeZone || "Europe/Berlin";
        }
        if (hint) hint.textContent = "ZIP backups restore the database, sound library, and included settings. Supported older SQL backups migrate automatically. A standalone SQL or SQLite file restores the database. Finish any running game first.";
      }
      available = Boolean(result.available);
      createButton.disabled = !available;
      restoreButton.disabled = !available || fileInput.files.length === 0;
      if (!available) showMessage("Backup tools are unavailable on this server.", "warning");
      render(result.backups || []);
    } catch (error) {
      showMessage(`Could not load backups: ${error.message}`, "danger");
    }
  }

  createButton.addEventListener("click", async () => {
    createButton.disabled = true;
    try {
      const data = new FormData();
      data.append("action", "create");
      const result = await request(data);
      showMessage("Backup created. Your download should start now.");
      window.location.href = `${API}?action=download&file=${encodeURIComponent(result.backup.name)}`;
      await load();
    } catch (error) {
      showMessage(`Could not create backup: ${error.message}`, "danger");
    } finally {
      createButton.disabled = !available;
    }
  });

  fileInput.addEventListener("change", () => {
    restoreButton.disabled = !available || fileInput.files.length === 0;
    if (zones?.hidden === false && /\.sql$/i.test(fileInput.files[0]?.name || "")) zones.open = true;
  });

  restoreButton.addEventListener("click", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    if (!await confirmRestore(file.name)) return;
    restoreButton.disabled = true;
    try {
      const data = new FormData();
      data.append("action", "restore");
      data.append("backup", file);
      appendLegacyZones(data);
      const result = await request(data);
      fileInput.value = "";
      restored(result);
    } catch (error) {
      showMessage(error.message, "danger");
    } finally {
      restoreButton.disabled = !available || fileInput.files.length === 0;
    }
  });

  list.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-restore-backup]");
    if (!button) return;
    const name = button.dataset.restoreBackup;
    if (!await confirmRestore(name)) return;
    button.disabled = true;
    try {
      const data = new FormData();
      data.append("action", "restore_stored");
      data.append("file", name);
      appendLegacyZones(data);
      const result = await request(data);
      restored(result);
    } catch (error) {
      showMessage(error.message, "danger");
      button.disabled = false;
    }
  });

  load();
})();
