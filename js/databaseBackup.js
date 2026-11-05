(function () {
  const API = "./php/database_backup.php";
  const message = document.getElementById("database-backup-message");
  const list = document.getElementById("database-backup-list");
  const createButton = document.getElementById("database-backup-create");
  const restoreButton = document.getElementById("database-backup-restore");
  const fileInput = document.getElementById("database-backup-file");
  let available = false;

  function showMessage(text, type = "success") {
    message.className = `alert alert-${type}`;
    message.textContent = text;
  }

  function formatSize(bytes) {
    return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function render(backups) {
    list.innerHTML = backups.length
      ? backups.map((backup) => `
          <div class="settings-row py-2">
            <div>
              <div class="settings-row-title">${backup.safety ? "Safety backup" : backup.automatic ? "Automatic backup" : "Database backup"}</div>
              <div class="panel-hint mb-0">${new Date(backup.created).toLocaleString()} · ${formatSize(backup.size)}</div>
            </div>
            <div class="d-flex gap-2">
              <a class="btn btn-outline-primary" href="${API}?action=download&file=${encodeURIComponent(backup.name)}">
                <i class="fas fa-download me-2"></i>Download
              </a>
              <button type="button" class="btn btn-outline-danger" data-restore-backup="${backup.name}">
                <i class="fas fa-rotate-left me-2"></i>Restore
              </button>
            </div>
          </div>`).join("")
      : '<div class="panel-hint">No database backups have been created yet.</div>';
  }

  async function request(body) {
    const response = await fetch(API, { method: "POST", body });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.error) throw new Error(result.error || `Server error ${response.status}`);
    return result;
  }

  async function load() {
    try {
      const response = await fetch(`${API}?action=list`);
      const result = await response.json();
      if (!response.ok || result.error) throw new Error(result.error || `Server error ${response.status}`);
      available = Boolean(result.available);
      createButton.disabled = !available;
      restoreButton.disabled = !available || fileInput.files.length === 0;
      if (!available) showMessage("Database backup tools are not installed on this server.", "warning");
      render(result.backups || []);
    } catch (error) {
      showMessage(`Could not load database backups: ${error.message}`, "danger");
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
  });

  restoreButton.addEventListener("click", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    if (!confirm(`Restore ${file.name}? This replaces the current players, games, statistics and settings. A safety backup will be created first.`)) return;
    restoreButton.disabled = true;
    try {
      const data = new FormData();
      data.append("action", "restore");
      data.append("backup", file);
      const result = await request(data);
      fileInput.value = "";
      render(result.backups || []);
      showMessage(`Database restored. Safety backup: ${result.safety_backup}. Reload the app on other open devices.`);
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
    if (!confirm(`Restore ${name}? This replaces the current players, games, statistics and settings. A safety backup will be created first.`)) return;
    button.disabled = true;
    try {
      const data = new FormData();
      data.append("action", "restore_stored");
      data.append("file", name);
      const result = await request(data);
      render(result.backups || []);
      showMessage(`Database restored. Safety backup: ${result.safety_backup}. Reload the app on other open devices.`);
    } catch (error) {
      showMessage(error.message, "danger");
      button.disabled = false;
    }
  });

  load();
})();
