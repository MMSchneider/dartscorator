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

  const isLocalHost = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(location.hostname);

  async function hostInfo() {
    try {
      const response = await fetch("./php/host_info.php", { cache: "no-store" });
      if (response.ok) return await response.json();
    } catch (error) {
      // not on the Pi: fall back to the address of this page
    }
    return { hostname: "", ips: [] };
  }

  async function addresses() {
    const info = await hostInfo();
    const path = new URL("keypad.html", location.href).pathname;
    const port = location.port ? `:${location.port}` : "";
    const base = (host) => `${location.protocol}//${host}${port}${path}`;

    // IP addresses first: they work on every phone, the .local name needs mDNS
    const urls = (info.ips || []).map(base);
    if (info.hostname) urls.push(base(`${info.hostname}.local`));
    const own = new URL("keypad.html", location.href).href;
    if (!isLocalHost && !urls.includes(own)) urls.push(own);

    if (urls.length === 0) {
      return { urls: [own], warning: true };
    }
    return { urls, warning: false };
  }

  function drawQr(text) {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    qrBox.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 24, scalable: true });
  }

  async function build() {
    qrBox.innerHTML = '<div class="spinner-border text-primary" role="status"></div>';
    urlEl.textContent = "";
    altEl.textContent = "";
    noteEl.classList.add("d-none");

    const { urls, warning } = await addresses();
    const [primary, ...others] = urls;
    drawQr(primary);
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

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      // clipboard API needs https: use a temporary text field instead
      const field = document.createElement("textarea");
      field.value = text;
      document.body.appendChild(field);
      field.select();
      document.execCommand("copy");
      field.remove();
    }
  }

  copyBtn.addEventListener("click", async () => {
    await copy(urlEl.textContent);
    copyBtn.innerHTML = '<i class="fas fa-check me-1"></i>Copied';
    setTimeout(() => (copyBtn.innerHTML = '<i class="fas fa-copy me-1"></i>Copy'), 1500);
  });

  modalEl.addEventListener("show.bs.modal", build);
})();
