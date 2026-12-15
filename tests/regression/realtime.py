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
from contextlib import ExitStack, contextmanager
import json
from pathlib import Path
import re
import secrets
from statistics import median
import subprocess
from time import monotonic, sleep
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from integrations import verify_tournament
from node_web import verify_checkpoint_retry
from release_cutover import finish_game
from scoring import game
from support import (
    DOUBLE_TWO, KEYS, LEAVE_DOUBLE_TWO_FROM_121, THREE_MISSES, THREE_TRIPLE_TWENTIES,
    Scorer, create_player, eventually, php, post,
)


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
    """Recover a dropped score publication and stalled phone, display and home shortcut reads."""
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
            publication = "**/api/live-state*"
            scorer.page.route(publication, lambda route: route.abort("connectionreset"), times=1)
            with scorer.page.expect_event("requestfailed", predicate=lambda request: "/api/live-state" in request.url):
                scorer.keys("J")
            eventually(lambda: php(api, "live_state"), lambda state: state["players"][0]["score"] == 481,
                       "retry an interrupted score publication without another throw")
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
    print("  A dropped publication retried, phone and board status caught up, and the home shortcut resumed the score.",
          flush=True)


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


def start_load_tournament(api, board_count, number, *, sets=1, legs=1):
    """Start a knockout with one ready match per board and the given first-to rules."""
    endpoint = "/php/tournament.php"
    created = post(api, endpoint, {
        "action": "create", "name": f"ZZ Board Load Cup {number}", "format": "single_elim", "boards": board_count,
        "pin": "2468", "players": [{"guest": f"ZZ Board Guest {i}"} for i in range(1, 2 * board_count + 1)],
        "match_settings": {"default": {
            "gameType": "301", "gameFormat": "First to", "numSets": sets, "numLegs": legs,
            "checkinRule": "Straight", "checkoutRule": "Double",
        }},
    })
    tournament_id = created["tournament"]["id"]
    started = post(api, endpoint, {"action": "start", "id": tournament_id},
                   headers={"X-Admin-Token": created["token"]})
    ready = [match["id"] for match in started["matches"] if match["status"] == "ready"]
    assert len(ready) == board_count, ready
    return tournament_id, ready


def verify_reused_board_display(browser, origin, api):
    """Keep the live display and bracket tied to the new match when a running board is reused."""
    tournament, matches = start_load_tournament(api, 4, "live bracket", sets=2, legs=2)
    with ExitStack() as devices:
        first, second, viewer = [devices.enter_context(browser.new_context(base_url=origin)) for _ in range(3)]
        for context, board, match in zip((first, second), (1, 2), matches):
            page = context.new_page()
            page.goto(f"/game.html?t={tournament}&m={match}&board={board}")
            Scorer(page)
        display, bracket = viewer.new_page(), viewer.new_page()
        display.goto(f"/display.html?t={tournament}&view=boards")
        bracket.goto(f"/display.html?t={tournament}&view=bracket")
        tiles = display.locator("#tv-boards .tt")
        expect(tiles).to_have_count(2)
        old_box = bracket.locator(f".tb-match[data-match='{matches[1]}']")
        expect(old_box.locator("[data-live-score='1']")).to_have_text("Sets 0 · Legs 0")

        page.locator("#titleLogoLink").click()
        page.wait_for_url(f"**/board.html?t={tournament}&board=2")
        # The old match remains "running" and has a saved scoreboard. Delay the
        # replacement's first snapshot to exercise the waiting tile as well.
        publication = "**/api/live-state?*"
        page.route(publication, lambda route: route.abort() if route.request.method == "POST" else route.continue_())
        page.goto(f"/game.html?t={tournament}&m={matches[2]}&board=2")
        replacement = Scorer(page)
        expect(tiles.nth(1)).to_contain_text("Waiting for live score")
        expect(bracket.locator(f".tb-match.is-live[data-match='{matches[1]}']")).to_have_count(0)
        page.unroute(publication)
        page.evaluate("() => pushLiveState()")
        expect(tiles.nth(1).locator(".tt-score").first).to_have_text("301")
        expect(tiles).to_have_count(2)

        box = bracket.locator(f".tb-match.is-live[data-match='{matches[2]}']")
        count = box.locator("[data-live-score='1']")
        finish_leg = THREE_TRIPLE_TWENTIES + THREE_MISSES + LEAVE_DOUBLE_TWO_FROM_121 + DOUBLE_TWO
        replacement.keys(finish_leg)
        expect(count).to_have_text("Sets 0 · Legs 1")
        replacement.keys("R")
        if replacement.read("gameData.currentPlayerIndex") != 0:
            replacement.keys(THREE_MISSES)
        replacement.keys(finish_leg)
        expect(count).to_have_text("Sets 1 · Legs 0")
    print("  The reused board stayed visible and its bracket box updated after a leg and set win.", flush=True)


def verify_board_load(browser, origin, api, board_count, visits):
    """Measure visit-to-display and checkpoint time across independent browser devices.

    Keep the four-board tournament limit by running additional tournaments side by side.
    Submit one scoring dart and two misses per visit so the players alternate without finishing the match.
    """
    tournaments = [start_load_tournament(api, min(4, board_count - first), first + 1)
                   for first in range(0, board_count, 4)]

    def board_scores():
        """Read both players' scores for each board through the tournament display endpoint."""
        scores = {}
        for tournament_id, _ in tournaments:
            state = php(api, "live_state", params={"tournament": tournament_id})
            scores.update({(tournament_id, int(board)): [player["score"] for player in snapshot["players"]]
                           for board, snapshot in state["boards"].items()})
        return scores

    with ExitStack() as devices:
        scorers = []
        expected = {}
        rejected_publications = []

        def capture_rejection(response):
            """Keep recent display or checkpoint failures to distinguish routing loss from wrong scores."""
            if response.status >= 400 and response.request.method == "POST" and any(
                    path in response.url for path in ("/api/live-state", "/php/live_state.php", "/php/active_game.php")):
                rejected_publications.append((response.url.split("?", 1)[0], response.status))

        def capture_disconnect(request):
            """Record network failures that did not produce an HTTP response."""
            if request.method == "POST" and "/api/live-state" in request.url:
                rejected_publications.append((request.url.split("?", 1)[0], request.failure))

        for tournament_id, matches in tournaments:
            for board, match_id in enumerate(matches, 1):
                context = devices.enter_context(browser.new_context(base_url=origin))
                page = context.new_page()
                page.on("response", capture_rejection)
                page.on("requestfailed", capture_disconnect)
                page.goto(f"/game.html?t={tournament_id}&m={match_id}&board={board}")
                scorer = Scorer(page)
                assert scorer.game_id == f"T{tournament_id}M{match_id}"
                scorers.append((tournament_id, board, match_id, scorer, len(scorers) % 14 + 1))
                expected[tournament_id, board] = [301, 301]
        eventually(board_scores, lambda scores: scores == expected, f"{board_count} live boards")

        timings = []
        backup_page = scorers[0][3].page
        for visit in range(visits):
            started_at = monotonic()
            if visit == visits // 2:
                # Exercise a separate browser request while boards are scoring and publishing state.
                backup_page.evaluate("""() => {
                  fetch('/php/database_backup.php', {method: 'POST', body: new URLSearchParams({action: 'create'})})
                    .then(async response => window.loadBackup = {ok: response.ok, body: await response.json()})
                    .catch(error => window.loadBackup = {ok: false, error: String(error)});
                }""")
            for tournament_id, board, _, scorer, points in scorers:
                scorer.keys(KEYS[points] + "MM")
                expected[tournament_id, board][visit % 2] -= points
            try:
                eventually(board_scores, lambda scores: scores == expected,
                           f"{board_count} live boards after visit {visit + 1}")
            except AssertionError as error:
                local = {(tid, board): scorer.scores for tid, board, _, scorer, _ in scorers}
                raise AssertionError(f"{error}\nExpected {expected}, browser scores {local}, "
                                     f"recent rejected writes {rejected_publications[-12:]}") from error
            for tournament_id, board, match_id, _, _ in scorers:
                key = f"t{tournament_id}-m{match_id}"
                target = expected[tournament_id, board]
                eventually(lambda: php(api, "active_game", params={"key": key}),
                           lambda row: row.get("game_id") == f"T{tournament_id}M{match_id}"
                           and [player["score"] for player in row["state"]["state"]["players"]] == target,
                           f"tournament {tournament_id} board {board} checkpoint after visit {visit + 1}")
            timings.append(monotonic() - started_at)
        backup_page.wait_for_function("() => window.loadBackup !== undefined")
        backup = backup_page.evaluate("() => window.loadBackup")
        assert backup["ok"] and backup["body"]["backup"]["name"].endswith(".zip"), backup
    print(f"  {board_count} boards in {len(tournaments)} tournaments, {visits} visits per board. "
          f"Median visit batch {median(timings):.2f}s, max {max(timings):.2f}s through display and checkpoint. "
          "Backup completed during the session.", flush=True)


def main():
    """Exercise shared poll recovery and existing keypad and scorer-handoff workflows in the same container."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", help="Reuse a locally built SQLite web image")
    parser.add_argument("--boards", type=int, nargs="+", choices=(1, 4, 8, 16, 32), default=[4],
                        help="Concurrent board counts, with up to four boards per tournament")
    parser.add_argument("--visits", type=int, default=2, help="Visits per board (1–40)")
    parser.add_argument("--board-load-only", action="store_true", help="Skip the reconnect and handoff scenarios")
    options = parser.parse_args()
    if not 1 <= options.visits <= 40:
        parser.error("--visits must be between 1 and 40")
    started = monotonic()
    with packaged_app(options.image) as (origin, name), sync_playwright() as playwright:
        api = playwright.request.new_context(base_url=origin)
        with playwright.chromium.launch() as browser:
            if not options.board_load_only:
                players = [create_player(api, label) for label in ("ZZ Fixture Alpha", "ZZ Fixture Bravo")]
                verify_live_read_recovery(browser, origin, api, players)
                verify_checkpoint_retry(browser, origin, api, players, stalled=True)
                finish_game(browser, origin, api, players, check_reconnect=True)
                tournament_id, _ = verify_tournament(browser, origin, api, None, query=lambda sql: sqlite_query(name, sql))
                verify_draw_recovery(browser, origin, tournament_id)
                verify_reused_board_display(browser, origin, api)
            for count in options.boards:
                verify_board_load(browser, origin, api, count, options.visits)
    print(f"DartScorator real-time regression passed in {monotonic() - started:.0f} seconds.")


if __name__ == "__main__":
    main()
