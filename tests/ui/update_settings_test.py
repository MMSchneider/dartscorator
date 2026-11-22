"""Exercise the update choices shown for a release and for a preview branch."""

import json
from pathlib import Path
from playwright.sync_api import sync_playwright


SCRIPT = Path(__file__).resolve().parents[2] / "js" / "updateSettings.js"
RELEASES = [
    {"tag": "v1.1.0", "date": "2026-11-22", "subject": "First release"},
    {"tag": "v1.2.0", "date": "2026-11-23", "subject": "New features"},
]


def check_case(browser, state, expected_button, expected_action):
    page = browser.new_page()
    requests = []
    page.on("dialog", lambda dialog: dialog.accept())
    page.route("http://app.test/settings.html", lambda route: route.fulfill(body='<div id="update-controls"></div>'))

    def api(route):
        if route.request.method == "POST":
            requests.append(route.request.post_data)
            route.fulfill(status=200, content_type="application/json", body='{"ok":true}')
        else:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(state))

    page.route("**/php/update.php*", api)
    page.goto("http://app.test/settings.html")
    page.add_script_tag(path=str(SCRIPT))
    page.get_by_role("button", name=expected_button).click()
    assert requests and f'\r\n\r\n{expected_action}\r\n' in requests[0], requests
    if expected_action == "install-release":
        assert "v1.2.0" in requests[0], requests
    page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    base = {
        "available": 1, "state": "idle", "time": "", "message": "",
        "app_version": "1.1.0", "behind": 0, "main_behind": 2,
        "releases": RELEASES,
        "channels": [{"branch": "main", "label": "Latest changes (preview)"}],
    }

    release = dict(base, current_release="v1.1.0", branch="detached")
    check_case(browser, release, "Install version 1.2.0", "install-release")

    preview = dict(base, current_release="", branch="main", behind=3)
    check_case(browser, preview, "Install latest changes", "install")

    page = browser.new_page()
    page.route("http://app.test/settings.html", lambda route: route.fulfill(body='<div id="update-controls"></div>'))
    current = dict(base, current_release="v1.2.0", branch="detached")
    page.route("**/php/update.php*", lambda route: route.fulfill(content_type="application/json", body=json.dumps(current)))
    page.goto("http://app.test/settings.html")
    page.add_script_tag(path=str(SCRIPT))
    assert page.get_by_text("You have the newest published version.").count() == 1
    assert page.get_by_role("button", name="Install version 1.2.0").count() == 0
    page.get_by_text("Other versions and preview changes").click()
    assert page.get_by_text("2 newer changes are available on main", exact=False).count() == 1
    page.close()
    browser.close()
