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

"""Exercise the update choices shown for a release and for a preview branch."""

import json
from pathlib import Path
from playwright.sync_api import sync_playwright


SCRIPTS = Path(__file__).resolve().parents[2] / "js"
RELEASES = [
    {"tag": "v1.1.0", "date": "2026-11-22", "subject": "First release"},
    {"tag": "v1.2.0", "date": "2026-11-23", "subject": "New features"},
]


def check_case(browser, state, expected_button, expected_action):
    page = browser.new_page()
    requests = []
    page.route("http://app.test/settings.html", lambda route: route.fulfill(body='<div id="update-controls"></div>'))

    def api(route):
        if route.request.method == "POST":
            requests.append(route.request.post_data)
            route.fulfill(status=200, content_type="application/json", body='{"ok":true}')
        else:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(state))

    page.route("**/api/update*", api)
    page.goto("http://app.test/settings.html")
    for script in ("appApi.js", "appMessages.js", "updateSettings.js"):
        page.add_script_tag(path=str(SCRIPTS / script))
    page.get_by_role("button", name=expected_button).click()
    confirmation = page.get_by_role("dialog", name="Confirmation")
    confirmation.get_by_role("button", name="Cancel").click()
    assert not requests
    page.get_by_role("button", name=expected_button).click()
    with page.expect_response(lambda response: response.request.method == "POST" and "/api/update" in response.url):
        confirmation.get_by_role("button", name="Install", exact=True).click()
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
    page.route("**/api/update*", lambda route: route.fulfill(content_type="application/json", body=json.dumps(current)))
    page.goto("http://app.test/settings.html")
    for script in ("appApi.js", "appMessages.js", "updateSettings.js"):
        page.add_script_tag(path=str(SCRIPTS / script))
    assert page.get_by_text("You have the newest published version.").count() == 1
    assert page.get_by_role("button", name="Install version 1.2.0").count() == 0
    page.get_by_text("Other versions and preview changes").click()
    assert page.get_by_text("2 newer changes are available on main", exact=False).count() == 1
    page.close()
    browser.close()
