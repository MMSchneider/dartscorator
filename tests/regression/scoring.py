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

"""Verify scoring, input and game recovery through the browser and the app's public routes."""

from contextlib import contextmanager

from playwright.sync_api import expect

from support import (
    DOUBLE_TWO, LEAVE_DOUBLE_TWO_FROM_121, THREE_MISSES, THREE_TRIPLE_TWENTIES,
    Scorer, create_player, eventually, php, post,
)


DEFAULTS = {
    "gameType": "501", "checkinRule": "Straight", "checkoutRule": "Straight",
    "sets": 1, "legs": 1, "gameFormat": "First To", "speechLanguage": "English",
    "speechType": "WAV", "email_summary": 0,
    "connect_config": {
        "rows": 4, "columns": 5, "singles": True, "doubles": False, "triples": False,
        "multipliersCountAsSingles": True, "multiStrike": False,
    },
    "cricket_config": {"variant": "standard"},
    "around_config": {"direction": "ascending", "bull": True, "announcements": "off"},
}


def profile(api, player_id):
    return next(row for row in php(api, "players") if row["id"] == player_id)


def select_players(api, players):
    assert post(api, "/php/save_selected_players.php", [{"id": player} for player in players]) == {"success": True}
    loaded = php(api, "load_players")
    assert [(row["id"], row["position"]) for row in loaded] == list(zip(players, range(len(players))))


@contextmanager
def game(browser, origin, api, players, mode, *, viewport=None, **settings):
    expected = {
        "gameType": mode, "gameFormat": "First to", "sets": 1, "legs": 1,
        "checkinRule": "Straight", "checkoutRule": "Straight", "emailSummary": False,
        "speechType": "WAV",
    } | settings
    assert post(api, "/php/save_settings.php", expected) == {"success": True}
    select_players(api, players)
    options = {"viewport": viewport} if viewport else {}
    context = browser.new_context(base_url=origin, **options)
    try:
        page = context.new_page()
        if mode == "connect4":
            page.add_init_script("""(() => {
                let state = 42;
                Math.random = () => {
                    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
                    return state / 4294967296;
                };
            })()""")
        page.goto("/")
        button = page.locator("#start-game-button")
        button.click()
        page.wait_for_url("**/game.html?new=1")
        scorer = Scorer(page)
        assert scorer.read("gameData.gameType") == mode
        assert scorer.read("gameData.players.map(p => p.id)") == players
        yield scorer
    finally:
        context.close()


def fresh_defaults(browser, origin, api, stack):
    assert php(api, "load_settings") == DEFAULTS
    assert php(api, "check_updates") == dict.fromkeys(
        ("playersUpdated", "selected_playersUpdated", "game_settingsUpdated", "active_gameUpdated"), 0,
    )
    assert php(api, "active_game") == {"exists": False}
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        page.goto("/")
        expect(page.locator("#c4-rows")).to_have_value("4")
        # A fresh response spells the format "First To". The browser must still submit a valid selection.
        expect(page.locator("#game-format")).to_have_value("First to")
        with page.expect_response(
            lambda response: response.url.endswith("/php/save_settings.php"),
        ) as changed:
            page.locator("#game-type").select_option("connect4")
        assert changed.value.ok and changed.value.json() == {"success": True}
        assert changed.value.request.post_data_json["gameFormat"] == "First to"
    assert php(api, "load_settings")["game_type"] == "connect4"
    assert post(api, "/php/save_settings.php", [], status=200) == {"success": True}
    assert php(api, "load_settings")["game_format"] == "First to"
    assert post(api, "/php/save_settings.php", {"sets": "bogus"}, status=400) == {"error": "Invalid input data"}
    assert php(api, "gameReportData", status=404) == {"error": "No games have been played yet."}
    assert "Unknown column" in php(api, "load_selected_players", status=500)["error"]
    # Keep the older row and remove columns introduced by lazy upgrades.
    stack.sql("""
        UPDATE game_settings SET game_type = '301', legs = 3;
        ALTER TABLE game_settings DROP COLUMN email_summary, DROP COLUMN connect_config,
            DROP COLUMN cricket_config, DROP COLUMN around_config;
        ALTER TABLE players DROP COLUMN is_guest;
        DROP TABLE active_games;
    """)
    upgraded = php(api, "load_settings")
    assert upgraded["game_type"] == "301" and upgraded["legs"] == 3
    for key in ("email_summary", "connect_config", "cricket_config", "around_config"):
        assert upgraded[key] == DEFAULTS[key]
    assert php(api, "active_game") == {"exists": False} and php(api, "players") == []
    assert stack.sql("SHOW COLUMNS FROM players LIKE 'is_guest'")[0][0] == "is_guest"
    print("  Fresh defaults, historical settings upgrade and legacy HTTP behavior passed", flush=True)


def verify_x01_resume(browser, origin, api, players, stack, frontend=False, *, relay_recovery=False):
    """Resume a saved game on a second device and check the phone keypad, optionally with a stalled poll."""
    before = stack.sql("SELECT COUNT(*) FROM game_history")
    # Reverse the roster to exercise the selection of the first player.
    viewport = {"width": 390, "height": 844} if frontend else None
    with game(browser, origin, api, players[::-1], "501", viewport=viewport,
              checkinRule="Double", checkoutRule="Double") as scorer:
        assert scorer.scores == [501, 501]
        assert scorer.read("gameData.currentPlayerIndex") == 0
        scorer.keys("J")  # Manual Double In is displayed, and a single still counts.
        assert scorer.scores == [481, 501]
        scorer.keys("QOJ")  # Replace the single with a triple using the real undo path.
        assert scorer.scores == [441, 501]
        scorer.keys("Q")
        assert scorer.scores == [501, 501]
        scorer.keys("R")
        assert scorer.scores == [441, 501]
        scorer.keys("KNK")  # Bull and double bull finish the opening visit.
        assert scorer.scores == [366, 501]
        assert scorer.read("gameData.currentPlayerIndex") == 1
        assert scorer.read("gameData.previousThrows[0].throwListText") == ["T20", 25, "D25"]
        current = eventually(
            lambda: php(api, "active_game"),
            lambda answer: answer.get("state", {}).get("state", {}).get("currentPlayerIndex") == 1,
            "server checkpoint after the first visit",
        )
        game_id = scorer.game_id
        rejected = post(api, "/php/active_game.php", {
            "action": "save", "client_id": "fixture-stale-device", "base_version": 0,
            "state": current["state"],
        }, status=409)
        assert rejected == {
            "error": "The game was changed on another device", "status": "conflict",
            "version": current["version"], "client_id": current["client_id"],
        }
        # Leave the scoring screen before another device takes over the checkpoint.
        if frontend:
            logo = scorer.page.locator("#titleLogoLink")
            logo.click()
            dialog = scorer.page.get_by_role("dialog", name="Confirmation")
            dialog.get_by_role("button", name="Cancel").click()
            assert scorer.scores == [366, 501]
            assert logo.evaluate("(element) => document.activeElement === element")
            logo.click()
            dialog.get_by_role("button", name="Return to main screen").click()
            scorer.page.wait_for_url("**/index.html")
        else:
            scorer.page.goto("/help.html")

    options = {"viewport": {"width": 768, "height": 1024}} if frontend else {}
    with browser.new_context(base_url=origin, **options) as remote:
        display = remote.new_page()
        display.goto("/display.html")
        display.get_by_text("ZZ Fixture Alpha", exact=False).first.wait_for()
        phone = remote.new_page()
        phone.goto("/keypad.html")
        page = remote.new_page()
        if relay_recovery:
            # Keep the first real reply after cursor initialization from reaching the scorer.
            page.add_init_script("""(() => {
                const fetchFromServer = window.fetch.bind(window);
                const relay = window.fixtureRelay = {after: null, retriedAfter: null, reply: null, aborted: false};
                window.fetch = async (input, options) => {
                    const url = new URL(input instanceof Request ? input.url : input, location.href);
                    const after = url.searchParams.get("after");
                    if (!url.pathname.endsWith("/php/remote_keys.php") || after === null) {
                        return fetchFromServer(input, options);
                    }
                    if (relay.after !== null) {
                        relay.retriedAfter ??= after;
                        return fetchFromServer(input, options);
                    }
                    relay.after = after;
                    const response = await fetchFromServer(input, options);
                    relay.reply = await response.json();
                    return new Promise((_resolve, reject) => {
                        const signal = options?.signal;
                        const abort = () => {
                            relay.aborted = true;
                            reject(signal.reason);
                        };
                        if (signal?.aborted) abort();
                        else signal?.addEventListener("abort", abort, {once: true});
                    });
                };
            })()""")
        page.goto("/")
        page.get_by_role("link", name="Resume Game").press("Enter")
        page.wait_for_url("**/game.html?resume=1")
        resumed = Scorer(page)
        assert resumed.game_id == game_id and resumed.scores == [366, 501]
        if relay_recovery:
            page.wait_for_function("() => fixtureRelay.after !== null")
        with phone.expect_response(
            lambda response: "/php/remote_keys.php" in response.url and response.request.method == "POST",
        ) as pressed:
            phone.locator('[data-key="J"]').click()
        assert pressed.value.ok
        if relay_recovery:
            page.wait_for_function("() => fixtureRelay.reply !== null")
            relay = resumed.read("fixtureRelay")
            [key] = relay["reply"]["keys"]
            assert key["key"] == "J"
            assert resumed.scores == [366, 501]
        page.wait_for_function("() => gameData.players[1].score === 481")
        if relay_recovery:
            relay = resumed.read("fixtureRelay")
            assert relay["aborted"] and relay["after"] == relay["retriedAfter"]
            assert resumed.read("remoteKeysLast") == key["id"]
            assert php(api, "remote_keys", params={"after": key["id"]}) == {"keys": [], "last": key["id"]}
            print("  The resumed scorer timed out a stalled keypad poll and applied exactly one queued dart", flush=True)
        page.goto("/")
        page.get_by_role("link", name="Resume Game").wait_for()
        page.locator('[data-bs-target="#newGameConfirmationModal"]').click()
        page.locator("#newGameConfirmationModal button").filter(has_text="Discard only").click()
        eventually(lambda: php(api, "active_game"), lambda answer: answer == {"exists": False}, "discarded game")
        live = eventually(lambda: php(api, "live_state"), lambda answer: answer.get("active") is False, "inactive display")
        assert live["players"] == []
        assert stack.sql("SELECT COUNT(*) FROM game_history") == before
        assert post(api, "/php/active_game.php", {
            "action": "save", "client_id": "fixture-stale-device", "base_version": current["version"],
            "state": current["state"],
        }, status=409)["status"] == "gone"
    print("  501 roster ordering, keypad correction, rotation, cross-device resume and cancel passed", flush=True)


def replay_finish(api, stack, scorer, last_dart, mode, winner, players, *, restart=False):
    """Verify final history and navigation for both numbered choices."""
    game_id = scorer.game_id
    request, response = scorer.capture_finish(last_dart, choice="1" if restart else "2")
    assert request.keys() == {"gameInfo", "players"}
    game_info = request["gameInfo"]
    assert (game_info["gameId"], game_info["gameType"], game_info["winnerId"]) == (game_id, mode, winner)
    assert response == {"success": True, "status": "recorded", "players": len(players)}
    assert post(api, "/php/finishGame.php", request) == {"success": True, "status": "duplicate", "players": 0}
    assert stack.sql(f"SELECT game_type, winner_id FROM game_history WHERE game_id = '{game_id}'") == [
        (mode, str(winner)),
    ]
    assert stack.sql(f"SELECT COUNT(*) FROM game_player_stats WHERE game_id = '{game_id}'") == [(str(len(players)),)]
    if restart:
        assert scorer.game_id != game_id and scorer.scores == [int(mode)] * len(players)
        assert scorer.read("gameData.pendingWin") is None
        scorer.page.goto("/")
        scorer.page.locator('[data-bs-target="#newGameConfirmationModal"]').click()
        scorer.page.get_by_role("button", name="Discard only", exact=False).click()
    eventually(lambda: php(api, "active_game"), lambda answer: answer == {"exists": False}, "closed game")
    return game_id


def verify_x01_results(browser, origin, api, players, stack):
    first, second = players
    with game(browser, origin, api, players, "301", sets=2, legs=2, checkoutRule="Double") as scorer:
        assert scorer.scores == [301, 301]
        scorer.keys(THREE_TRIPLE_TWENTIES + THREE_MISSES)
        scorer.keys(LEAVE_DOUBLE_TWO_FROM_121 + "3")  # Leaves one with Double Out and busts.
        assert scorer.scores == [121, 301] and scorer.read("gameData.currentPlayerIndex") == 1
        scorer.keys(THREE_MISSES + LEAVE_DOUBLE_TWO_FROM_121)
        assert scorer.scores == [4, 301]
        assert scorer.read("DartFinishes.route(4, 1, 'Double')") == ["D2"]
        scorer.keys(DOUBLE_TWO)
        assert scorer.read("gameData.pendingWin") == "leg"
        scorer.keys("R")
        assert scorer.read("gameData.currentPlayerIndex") == 1
        for expected in ("set", "leg"):
            if scorer.read("gameData.currentPlayerIndex") == 1:
                scorer.keys(THREE_MISSES)
            scorer.keys(THREE_TRIPLE_TWENTIES + THREE_MISSES + LEAVE_DOUBLE_TWO_FROM_121 + DOUBLE_TWO)
            assert scorer.read("gameData.pendingWin") == expected
            scorer.keys("R")
        if scorer.read("gameData.currentPlayerIndex") == 1:
            scorer.keys(THREE_MISSES)
        scorer.keys(THREE_TRIPLE_TWENTIES + THREE_MISSES + LEAVE_DOUBLE_TWO_FROM_121)
        game_id = replay_finish(api, stack, scorer, lambda: scorer.keys(DOUBLE_TWO), "301", first, players, restart=True)
        report = php(api, "gameReportData", params={"gameId": game_id})
        assert {k: report["game"][k] for k in ("type", "sets", "legs", "winner_id")} == {
            "type": "301", "sets": 2, "legs": 2, "winner_id": first,
        }
        winner = report["players"][0]
        assert (winner["id"], winner["points"], winner["co_hits"], winner["legs_won"], winner["sets_won"]) == (
            first, 1204, 4, 4, 2,
        ), winner
        row = stack.sql(f"""
            SELECT total_game_points, successful_checkouts, checkout_quote, game_average
              FROM game_player_stats WHERE game_id = '{game_id}' AND player_id = {first}
        """)[0]
        assert row[:2] == ("1204", "4")
        assert round(float(row[2]), 1) == winner["co_rate"]
        assert round(float(row[3]), 2) == winner["average"]
        assert profile(api, first)["allTimeGamesPlayed"] == 1
        assert profile(api, second)["allTimeGamesLost"] == 1

    with game(browser, origin, api, [first], "701", gameFormat="Best of", checkoutRule="Double") as scorer:
        assert scorer.scores == [701]
        scorer.keys("OJ" * 9 + "OJOG")
        assert scorer.scores == [50]
        scorer.keys("NK1")
        expect(scorer.page.locator("#rv-save")).to_contain_text("cannot undo")
        scorer.page.reload()
        expect(scorer.page.locator("#rv-ok")).to_be_disabled()
        scorer.keys("Q")
        assert scorer.scores == [50]
        scorer.keys("R")
        expect(scorer.page.locator("#rv-ok")).to_be_disabled()
        scorer.keys("Q")
        assert stack.sql(f"SELECT COUNT(*) FROM game_history WHERE game_id = '{scorer.game_id}'") == [("0",)]
        replay_finish(api, stack, scorer, lambda: scorer.keys("NK"), "701", first, [first])

    with game(browser, origin, api, [first], "501") as scorer:
        scorer.keys("OJ" * 8 + "J")
        assert scorer.scores == [1]
        # Confirm the resumable checkpoint before testing that a retried finish removes it.
        game_id = scorer.game_id
        eventually(lambda: php(api, "active_game"), lambda row: row.get("game_id") == game_id
                   and row["state"]["state"]["players"][0]["score"] == 1, "checkpoint before result retry")
        # Fail both initial delivery attempts and let the existing browser queue deliver the same finish.
        route = "**/php/finishGame.php"
        scorer.page.route(route, lambda request: request.fulfill(status=503, json={"error": "fixture"}), times=2)
        with scorer.page.expect_response(lambda response: response.url.endswith("/php/finishGame.php")) as failed:
            scorer.keys("12R")
        assert failed.value.status == 503
        expect(scorer.page.locator("#rv-undo")).to_be_disabled()
        expect(scorer.page.locator("#rv-ok")).to_be_enabled()
        assert scorer.read("DartScoratorFinish.hasPending()")
        scorer.page.evaluate("dispatchEvent(new Event('online'))")
        scorer.page.wait_for_function("() => !DartScoratorFinish.hasPending()")
        scorer.keys("R")
        scorer.page.wait_for_url("**/index.html")
        assert stack.sql(f"SELECT COUNT(*) FROM game_history WHERE game_id = '{game_id}'") == [("1",)]
    print("  301 sets and double-out bust, 701 bull finish, 501 retry and career stats passed", flush=True)


def verify_other_modes(browser, origin, api, players, stack):
    winner = players[0]
    careers = [profile(api, player)["allTimeGamesPlayed"] for player in players]
    for variant, points in (("standard", [20, 0]), ("cutthroat", [0, 20]), ("noscore", [0, 0])):
        with game(browser, origin, api, players, "cricket", cricketConfig={"variant": variant}) as scorer:
            scorer.keys("JNJ")
            assert scorer.read("gameData.cricket.marks[0][0]") == 3
            scorer.keys("J")
            assert scorer.read("gameData.cricket.points") == points
            if variant == "standard":
                eventually(
                    lambda: php(api, "live_state"),
                    lambda state: any(event["type"] == "cricket_open" for event in state.get("events", [])),
                    "Cricket opening announcement",
                )
            scorer.keys("OJMM")
            if variant == "standard":
                eventually(
                    lambda: php(api, "live_state"),
                    lambda state: any(event["type"] == "cricket_closed" for event in state.get("events", [])),
                    "Cricket closing announcement",
                )
            scorer.keys("OIOHOGMMMOFOENKMMM")
            # Cut-throat is won by the closer too, since the closer has the lowest score.
            game_id = replay_finish(api, stack, scorer, lambda: scorer.keys("K"), "cricket", winner, players)
            report = php(api, "gameReportData", params={"gameId": game_id})
            assert report["players"][0]["target_hits_available"] is True
            assert report["players"][0]["target_hits"]["25"] == 2  # One double-bull dart and one single.
            assert stack.sql(f"SELECT marks FROM cricket_player_stats WHERE game_id = '{game_id}' AND player_id = {winner}") == [
                ("22",),
            ]

    with game(browser, origin, api, players, "connect4") as scorer:
        cells = scorer.read("gameData.connect.cells.slice(0, 4)")

        def claim(index):
            cell = cells[index]
            scorer.dart(cell["n"], {"S": 1, "D": 2, "T": 3}[cell["m"]])
            pending = scorer.read("gameData.connect.pending")
            if pending:
                scorer.dart(pending["numbers"][pending["candidates"].index(index)])

        claim(0)
        scorer.keys("Q")
        assert scorer.read("gameData.connect.owners[0]") is None
        scorer.keys("R")
        assert scorer.read("gameData.connect.owners[0]") == 0
        claim(1)
        claim(2)
        scorer.keys("MMM")
        replay_finish(api, stack, scorer, lambda: claim(3), "connect4", winner, players)

    with game(browser, origin, api, players, "around", aroundConfig={"direction": "ascending", "bull": True}) as scorer:
        scorer.keys("J1Q")
        assert scorer.read("gameData.around.progress") == [0, 0]
        scorer.keys("R2MMM")
        for number in range(3, 21):
            scorer.dart(number)
            if scorer.read("gameData.around.current") == 1:
                scorer.keys("MMM")
        game_id = replay_finish(api, stack, scorer, lambda: scorer.keys("K"), "around", winner, players)
        report = php(api, "gameReportData", params={"gameId": game_id})
        assert report["game"]["type"] == "around"
        assert {k: report["players"][0][k] for k in ("id", "won", "hits", "darts")} == {
            "id": winner, "won": True, "hits": 21, "darts": 22,
        }

    assert [profile(api, player)["allTimeGamesPlayed"] for player in players] == careers
    print("  Cricket variants, Connect Four and Around the World finish paths passed", flush=True)


def verify_scoring(browser, origin, api, stack, frontend=False):
    fresh_defaults(browser, origin, api, stack)
    players = [create_player(api, "ZZ Fixture " + name, f"{name.lower()}@example.test") for name in ("Alpha", "Bravo")]
    verify_x01_resume(browser, origin, api, players, stack, frontend=frontend)
    verify_x01_results(browser, origin, api, players, stack)
    verify_other_modes(browser, origin, api, players, stack)
    stats = php(api, "playerStatsData", params={"players": ",".join(map(str, players)), "period": "all"})
    assert stats["period"] == "all" and stats["selected"] == players
    assert stack.sql("SELECT game_type, COUNT(*) FROM game_history GROUP BY game_type ORDER BY game_type") == [
        ("301", "1"), ("501", "1"), ("701", "1"), ("around", "1"), ("connect4", "1"), ("cricket", "3"),
    ]
