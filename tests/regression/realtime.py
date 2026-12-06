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

"""Run real-time browser checks together in one disposable Node/SQLite package."""

import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import re
import secrets
import subprocess
from time import monotonic, sleep
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from integrations import verify_tournament
from node_web import verify_checkpoint_retry
from release_cutover import finish_game
from scoring import game
from support import Scorer, create_player, eventually, php


ROOT = Path(__file__).resolve().parents[2]


@contextmanager
def packaged_app(image=None):
    """Start an isolated fresh database on a Docker-assigned loopback port and clean up its resources."""
    name = "dartscorator-realtime-" + secrets.token_hex(5)
    if image is None:
        subprocess.run(["docker", "build", "--quiet", "-f", "docker/Dockerfile", "--target", "sqlite",
                        "-t", name, "."], cwd=ROOT, check=True)
    try:
        subprocess.run(["docker", "run", "--pull", "never", "-d", "--name", name, "-p", "127.0.0.1::80",
                        "-e", "DARTSCORATOR_SQLITE_MODE=fresh", image or name], check=True)
        try:
            binding = subprocess.check_output(["docker", "port", name, "80"], text=True).strip()
            if not re.fullmatch(r"127\.0\.0\.1:[1-9][0-9]{0,4}", binding):
                raise RuntimeError(f"Unexpected test binding {binding!r}")
            origin = "http://" + binding
            deadline = monotonic() + 40
            while True:
                try:
                    with urlopen(origin + "/api/health", timeout=1) as response:
                        if response.status == 200:
                            break
                except OSError:
                    if monotonic() >= deadline:
                        raise
                    sleep(0.25)
            yield origin, name
        finally:
            subprocess.run(["docker", "rm", "-f", "-v", name], check=True)
    finally:
        if image is None:
            subprocess.run(["docker", "image", "rm", name], check=True)


def sqlite_query(name, query):
    """Read fixture rows from the packaged database without changing the app's state."""
    script = """
        const {DatabaseSync} = require("node:sqlite");
        const db = new DatabaseSync("/var/lib/dartscorator-core/installed.db", {readOnly: true, timeout: 5000});
        console.log(JSON.stringify(db.prepare(process.argv[1]).all().map(row => Object.values(row))));
    """
    rows = json.loads(subprocess.check_output(["docker", "exec", name, "node", "-e", script, query], text=True))
    return [tuple("NULL" if value is None else str(value) for value in row) for row in rows]


def hold_poll(page, path, cursor=None):
    """Withhold the first matching real reply and let the test advance the browser's deadline."""
    args = json.dumps({"path": path, "cursor": cursor})
    page.add_init_script(f"""((target) => {{
        const original = window.fetch.bind(window);
        const poll = window.fixturePoll = {{url: null, ready: false, aborted: false, retry: null}};
        window.fetch = async (input, options) => {{
            const url = new URL(input instanceof Request ? input.url : input, location.href);
            const cursor = target.cursor ? url.searchParams.get(target.cursor) : null;
            if (url.pathname !== target.path || (target.cursor && (cursor === null || Number(cursor) < 0))
                || (!target.cursor && url.searchParams.get("action") !== "get")) return original(input, options);
            if (poll.url !== null) {{
                poll.retry ??= url.href;
                if (target.cursor === "after") sessionStorage.setItem("fixtureHomePoll", JSON.stringify(poll));
                return original(input, options);
            }}
            poll.url = url.href;
            await original(input, options);
            poll.ready = true;
            // The server answers normally. Hold its response at the browser transport boundary.
            return new Promise((_resolve, reject) => {{
                const signal = options?.signal;
                const abort = () => {{ poll.aborted = true; reject(signal.reason); }};
                if (signal?.aborted) abort();
                else signal?.addEventListener("abort", abort, {{once: true}});
            }});
        }};
    }})({args});""")


def advance_poll_deadline(page, timeout_ms):
    """Advance the clock only after the backend has returned a real response."""
    page.wait_for_function("() => fixturePoll.ready", polling=100)
    page.clock.fast_forward(timeout_ms)


def verify_live_read_recovery(browser, origin, api, players):
    """Stall phone status and display reads together, then resume the game via a stalled home shortcut."""
    with browser.new_context(base_url=origin) as views:
        phone = views.new_page()
        phone.clock.install()
        display = views.new_page()
        for page in (phone, display):
            hold_poll(page, "/api/live-state", "since")
        with game(browser, origin, api, players, "501") as scorer:
            eventually(lambda: php(api, "live_state"), lambda state: state.get("active") is True
                       and state["players"][0]["score"] == 501, "initial live score before observers connect")
            phone.goto("/keypad.html?alone=1")
            display.goto("/display.html")
            phone_score = phone.locator("#score")
            display_score = display.locator('.dc-score [data-f="score"]').first
            expect(phone_score).to_have_text("501")
            expect(display_score).to_have_text("501")
            for page in (phone, display):
                page.wait_for_function("() => fixturePoll.url !== null", polling=100)
            scorer.keys("J")
            for page in (phone, display):
                page.wait_for_function("() => fixturePoll.ready", polling=100)
            # The two pages share a browser clock, so one advance releases both stalled reads.
            phone.clock.fast_forward(20000)
            for page, score in ((phone, phone_score), (display, display_score)):
                expect(score).to_have_text("481", timeout=27000)
                assert page.evaluate("() => fixturePoll.aborted && fixturePoll.url === fixturePoll.retry")
            game_id = scorer.game_id
            eventually(lambda: php(api, "active_game"), lambda row: row.get("game_id") == game_id
                       and row["state"]["state"]["players"][0]["score"] == 481, "checkpoint for home shortcut")
            scorer.page.goto("/help.html")

        home = views.new_page()
        hold_poll(home, "/php/remote_keys.php", "after")
        home.goto("/")
        resume = home.get_by_role("link", name=re.compile("Resume Game"))
        expect(resume).to_be_visible()
        home.wait_for_function("() => fixturePoll.url !== null", polling=100)
        key = resume.get_attribute("data-home-quick-key")
        assert key and key in "123456789"
        phone.locator(f'[data-key="{key}"]').click()
        home.bring_to_front()
        advance_poll_deadline(home, 20000)
        home.wait_for_url("**/game.html?resume=1", timeout=27000)
        resumed = Scorer(home)
        assert resumed.game_id == game_id and resumed.scores == [481, 501]
        recovered_poll = resumed.read("JSON.parse(sessionStorage.getItem('fixtureHomePoll'))")
        assert recovered_poll["aborted"] and recovered_poll["url"] == recovered_poll["retry"]
        home.goto("/")
        home.locator('[data-bs-target="#newGameConfirmationModal"]').click()
        home.get_by_role("button", name="Discard only").click()
        eventually(lambda: php(api, "active_game"), lambda row: not row["exists"], "discarded live-read fixture")
    print("  Phone and board status caught up together, and the home shortcut resumed the saved score.", flush=True)


def verify_draw_recovery(browser, origin, tournament_id):
    """Open the overview when its first draw response stalls and verify the retried draw renders."""
    with browser.new_context(base_url=origin) as context:
        overview = context.new_page()
        overview.clock.install()
        hold_poll(overview, "/php/tournament.php")
        overview.goto(f"/display.html?t={tournament_id}&view=bracket")
        advance_poll_deadline(overview, 10000)
        expect(overview.get_by_text("ZZ Fixture SQLite Cup", exact=True).first).to_be_visible(timeout=18000)
        assert overview.evaluate("() => fixturePoll.aborted && fixturePoll.url === fixturePoll.retry")
    print("  Tournament overview recovered its draw after the first response stalled.", flush=True)


def main():
    """Exercise shared poll recovery and existing keypad and scorer-handoff workflows in the same container."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", help="Reuse a locally built SQLite web image")
    options = parser.parse_args()
    started = monotonic()
    with packaged_app(options.image) as (origin, name), sync_playwright() as playwright:
        api = playwright.request.new_context(base_url=origin)
        with playwright.chromium.launch() as browser:
            players = [create_player(api, label) for label in ("ZZ Fixture Alpha", "ZZ Fixture Bravo")]
            verify_live_read_recovery(browser, origin, api, players)
            verify_checkpoint_retry(browser, origin, api, players, stalled=True)
            finish_game(browser, origin, api, players, check_reconnect=True)
            tournament_id, _ = verify_tournament(browser, origin, api, None, query=lambda sql: sqlite_query(name, sql))
            verify_draw_recovery(browser, origin, tournament_id)
    print(f"DartScorator real-time regression passed in {monotonic() - started:.0f} seconds.")


if __name__ == "__main__":
    main()
