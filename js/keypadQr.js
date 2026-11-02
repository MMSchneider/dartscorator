// "Phone Keypad" dialog of the start page: QR code and address of keypad.html for phones and tablets.
// The kiosk browser on the Pi opens the app as http://localhost, which a phone cannot use, so the LAN address
// of the Pi is taken from php/host_info.php (published by the kiosk session, see scripts/pi/kiosk-session.sh).
(function () {
  const modalEl = document.getElementById("keypadModal");
  if (!modalEl) return;
  const qrBox = document.getElementById("keypad-qr");
  const urlEl = document.getElementById("keypad-url");
  const altEl = document.getElementById("keypad-alt");
  const noteEl = document.getElementById("keypad-note");
  const openEl = document.getElementById("keypad-open");
  const copyBtn = document.getElementById("keypad-copy");

  const host = window.DartScoratorHost;

  async function build() {
    qrBox.innerHTML = '<div class="spinner-border text-primary" role="status"></div>';
    urlEl.textContent = "";
    altEl.textContent = "";
    noteEl.classList.add("d-none");

    const { urls, warning } = await host.addresses("keypad.html");
    const [primary, ...others] = urls;
    host.drawQr(qrBox, primary);
    urlEl.textContent = primary;
    openEl.href = primary;
    if (others.length) {
      altEl.innerHTML = "Other addresses of this device: " + others.map((u) => `<code>${u}</code>`).join(" ");
    }
    if (warning) {
      noteEl.textContent =
        "This address only works on this device. Open the app through the network address of the computer " +
        "(for example http://192.168.1.20) to get a code that phones can use.";
      noteEl.classList.remove("d-none");
    }
  }

  copyBtn.addEventListener("click", async () => {
    await host.copy(urlEl.textContent);
    copyBtn.innerHTML = '<i class="fas fa-check me-1"></i>Copied';
    setTimeout(() => (copyBtn.innerHTML = '<i class="fas fa-copy me-1"></i>Copy'), 1500);
  });

  modalEl.addEventListener("show.bs.modal", build);
})();
