// The logo of the display page leads back: to the page that opened the display (the running game or the start
// page) by closing this window; when it was opened on its own, to the start page.
(function () {
  const links = document.querySelectorAll("#logo-home, #logo-home-idle");
  links.forEach((link) =>
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const opener = window.opener;
      if (opener && !opener.closed) {
        try {
          opener.focus();
        } catch (error) {
          // focusing may be refused; closing this window shows the other one anyway
        }
        window.close();
        // A window that was not opened by a script cannot close itself
        setTimeout(() => (location.href = "index.html"), 300);
        return;
      }
      location.href = "index.html";
    })
  );
})();
