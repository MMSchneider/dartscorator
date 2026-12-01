(() => {
  "use strict";

  const toggle = document.getElementById("desktop-autostart");
  if (!toggle) return;
  const status = document.getElementById("desktop-autostart-status");
  let enabled = false;

  async function request(options) {
    const response = await window.DartScoratorApi.request("desktop-autostart", { cache: "no-store", ...options });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The setting could not be saved.");
    return result;
  }

  request().then((result) => {
    toggle.checked = enabled = result.enabled;
    toggle.disabled = !result.available;
    status.textContent = result.available ? "" : "Available on Linux desktop installations with kiosk mode off.";
  }).catch(() => {
    status.textContent = "Could not load the desktop autostart setting.";
  });

  toggle.addEventListener("change", async () => {
    toggle.disabled = true;
    status.textContent = "Saving…";
    try {
      const result = await request({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: toggle.checked })
      });
      toggle.checked = enabled = result.enabled;
      status.textContent = enabled ? "Enabled for the next desktop sign-in." : "Desktop autostart is off.";
    } catch (error) {
      toggle.checked = enabled;
      status.textContent = error.message;
    } finally {
      toggle.disabled = false;
    }
  });
})();
