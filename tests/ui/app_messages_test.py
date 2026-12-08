# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Verify the frontend message and compatibility API helpers across browser engines."""

import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
ORIGIN = "http://darts.test"
APP = ORIGIN + "/app"
FIXTURE = """
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="css/appMessages.css">
<script src="js/appMessages.js"></script><script src="js/appApi.js"></script></head>
<body><button id="trigger" type="button">Action</button>
<script src="js/locales/de.js"></script><script src="js/appLanguage.js"></script>
</body></html>
"""


def open_fixture(browser, viewport, language="en", fallback_dialog=False):
    page = browser.new_page(viewport=viewport)
    if language == "de":
        page.add_init_script("localStorage.setItem('dartscorator-ui-language', 'de')")
    if fallback_dialog:
        page.add_init_script("HTMLDialogElement.prototype.showModal = undefined")
    page.route(APP + "/index.html", lambda route: route.fulfill(content_type="text/html", body=FIXTURE))
    def asset(route):
        route.fulfill(path=ROOT / route.request.url.removeprefix(APP + "/"))

    for path in ("css/appMessages.css", "js/appMessages.js", "js/appApi.js", "js/locales/de.js", "js/appLanguage.js"):
        page.route(APP + "/" + path, asset)
    page.goto(APP + "/index.html")
    return page


def messages(browser, viewport, english=True, fallback=False):
    page = open_fixture(browser, viewport, "en" if english else "de", fallback_dialog=fallback)
    native = []
    page.on("dialog", lambda dialog: (native.append(dialog.type), dialog.dismiss()))
    trigger = page.locator("#trigger")
    page.eval_on_selector("#trigger", """button => button.addEventListener('click', async () => {
      button.dataset.accepted = await DartScoratorMessages.confirm("Delete {file}?", "Delete", {file: "<test>.wav"});
    })""")
    trigger.press("Enter")
    dialog = page.get_by_role("dialog", name="Confirmation" if english else "Bestätigung")
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("Delete <test>.wav?" if english else "<test>.wav löschen?")
    assert dialog.locator("test").count() == 0
    bounds = dialog.bounding_box()
    assert 0 < bounds["x"] and bounds["x"] + bounds["width"] < viewport["width"], bounds
    cancel = dialog.get_by_role("button", name="Cancel" if english else "Abbrechen")
    expect(cancel).to_be_focused()
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(trigger).to_be_focused()
    expect(trigger).to_have_attribute("data-accepted", "false")
    trigger.click()
    dialog.locator(".app-message-primary").click()
    expect(trigger).to_have_attribute("data-accepted", "true")
    page.evaluate("""() => { DartScoratorMessages.notice("Player is already selected!"); }""")
    message = page.get_by_role("dialog", name="Message" if english else "Meldung")
    expect(message).to_contain_text("Player is already selected!" if english else "Dieser Spieler ist bereits ausgewählt.")
    message.get_by_role("button", name="OK").click()
    expect(message).to_have_count(0)
    assert not native
    page.close()


def api_paths(browser):
    page = open_fixture(browser, {"width": 1280, "height": 720})
    requests = []
    page.on("request", lambda request: requests.append((request.method, request.url)))
    assert page.evaluate("DartScoratorApi.beaconUrl('live-state?channel=board').pathname") == "/app/php/live_state.php"
    page.route(APP + "/api/live-state?*", lambda route: route.fulfill(status=200, json={"version": 1}))
    assert page.evaluate("DartScoratorApi.request('live-state?channel=board').then(r => r.json())") == {"version": 1}
    assert page.evaluate("DartScoratorApi.beaconUrl('live-state?channel=board').href") == APP + "/api/live-state?channel=board"
    page.route(APP + "/api/update?*", lambda route: route.fulfill(status=404, content_type="text/html", body="missing endpoint"))
    page.route(APP + "/php/update.php?*", lambda route: route.fulfill(
        json={"body": route.request.post_data, "query": route.request.url.split("?")[-1]},
    ))
    for _ in range(2):
        body = page.evaluate("""DartScoratorApi.request('update?target=app', { method: 'POST', body: 'action=check' })
            .then(r => r.json())""")
        assert body == {"body": "action=check", "query": "target=app"}
    assert requests.count(("POST", APP + "/api/update?target=app")) == 1
    assert requests.count(("POST", APP + "/php/update.php?target=app")) == 2
    page.route(APP + "/api/display", lambda route: route.fulfill(status=404, json={"error": "API response"}))
    assert page.evaluate("DartScoratorApi.request('display').then(r => r.status)") == 404
    page.route(APP + "/api/desktop-autostart", lambda route: route.abort())
    assert page.evaluate("DartScoratorApi.request('desktop-autostart', { method: 'POST' }).then(() => false, () => true)")
    assert all(url not in (APP + "/php/display.php", APP + "/php/desktop_autostart.php") for _, url in requests)
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "firefox", "webkit"), default="chromium")
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = getattr(playwright, args.browser).launch()
        try:
            messages(browser, {"width": 390, "height": 700})
            messages(browser, {"width": 768, "height": 1024}, english=False)
            messages(browser, {"width": 390, "height": 700}, fallback=True)
            api_paths(browser)
        finally:
            browser.close()
    print(f"Frontend dialogs and API fallbacks passed in {args.browser}.")
