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

"""Verify the bundled Node service and compare SQLite preview workflows with PHP in disposable Docker stacks."""

import base64
import json
import shutil
import zipfile
from decimal import Decimal
from difflib import unified_diff
from io import BytesIO
from time import perf_counter, time

from playwright.sync_api import expect
from scoring import DEFAULTS, game, verify_x01_resume
from support import Scorer, THREE_MISSES, THREE_TRIPLE_TWENTIES, eventually, json_request, php, post


ROUTES = ("version", "runtime_config", "host_info", "display", "display_slides", "desktop_autostart", "update")


def verify_node_web(browser, origin, api, stack):
    """Exercise the routes already served by Node through the packaged web stack."""
    def legacy(name):
        return json.loads(stack.compose(
            "exec", "-T", "web", "php", "-r",
            '$_SERVER["REQUEST_METHOD"] = "GET"; require $argv[1];',
            f"php/{name}.php", capture_output=True,
        ).stdout)

    def get(name, **options):
        return json_request(api, f"/php/{name}.php", **options)

    def send(name, **options):
        return get(name, method="POST", **options)

    data = stack.path / "data"
    for name in ROUTES[2:]:
        assert get(name) == legacy(name), name
    for name in ROUTES:
        (stack.path / "php" / f"{name}.php").unlink()
    (stack.path / "php/live_state.php").unlink()
    assert get("version")["version"] == (stack.path / "VERSION").read_text().strip()
    for modern, classic in (
        ("version", "version"), ("host-info", "host_info"), ("display", "display"),
        ("display-slides", "display_slides"), ("desktop-autostart", "desktop_autostart"), ("update", "update"),
    ):
        assert json_request(api, f"/api/{modern}") == get(classic), modern
    assert get("display")["available"] is False
    assert send("display", form={"action": "save"}, status=409)["error"]
    assert send("desktop_autostart", data={"enabled": True}, status=409)["error"]
    assert send("update", form={"action": "check"}, status=409)["error"]

    display = data / "display"
    display.mkdir()
    (display / "host.txt").write_text("hostname=fixture-pi\nip=192.0.2.31\nip=999.0.0.1\n", encoding="utf-8")
    assert get("host_info") == {"hostname": "fixture-pi", "ips": ["192.0.2.31"]}
    (display / "xrandr.txt").write_text(
        "HDMI-1 connected primary 1920x1080+0+0 left (normal left inverted right)\n"
        "   1920x1080 60.00*+\n   1280x720 60.00\nHDMI-2 disconnected\n", encoding="utf-8",
    )
    screen_config = display / "display.conf"
    screen_config.write_text("output=auto\nmode=auto\nrotation=normal\n", encoding="utf-8")
    screen_config.chmod(0o666)
    screen_id = screen_config.stat().st_ino
    state = get("display")
    assert state["available"] and state["detected"]
    assert state["outputs"] == [{
        "name": "HDMI-1", "connected": True, "rotation": "left", "modes": ["1920x1080", "1280x720"],
        "current_mode": "1920x1080", "preferred_mode": "1920x1080",
    }]
    assert send("display", form={"action": "save", "mode": "1000x1000"}, status=400)["error"]
    change = {"action": "save", "output": "HDMI-1", "mode": "1280x720", "rotation": "right", "pointer": "idle"}
    assert send("display", multipart=change) == {"ok": True, "changed": True}
    assert send("display", form=change) == {"ok": True, "changed": False}
    assert screen_config.stat().st_ino == screen_id
    assert screen_config.read_text() == "output=HDMI-1\nmode=1280x720\nrotation=right\npointer=idle\n"

    update = data / "update"
    update.mkdir()
    autostart = update / "desktop-autostart"
    autostart.write_text("0", encoding="utf-8")
    autostart.chmod(0o666)
    assert get("desktop_autostart") == {"available": True, "enabled": False}
    assert send("desktop_autostart", data="{}", status=415)["error"] == "Send a JSON setting."
    assert send("desktop_autostart", data={"enabled": "1"}, status=400)["error"]
    assert send("desktop_autostart", data={"enabled": True}) == {"available": True, "enabled": True}
    assert autostart.read_bytes() == b"1"
    assert api.put("/php/desktop_autostart.php").headers["allow"] == "GET, POST"
    marker = update / "request"
    marker.touch()
    marker.chmod(0o666)
    status = update / "status.txt"
    status.write_text(
        "state=idle\nbehind=2\nrelease=v2.0.2|2026-12-01|Release|subject\nchannel=main|Main\n",
        encoding="utf-8",
    )
    status_json = get("update")
    assert status_json["available"] and status_json["behind"] == 2
    assert status_json["releases"] == [{"tag": "v2.0.2", "date": "2026-12-01", "subject": "Release|subject"}]
    assert send("update", multipart={"action": "install-release", "release": "../bad"}, status=400)["error"]
    assert send("update", multipart={"action": "install-release", "release": "v2.0.2"}) == {"ok": True}
    assert marker.read_bytes() == b"install-release:v2.0.2\n"
    status.write_text("state=checking\n", encoding="utf-8")
    assert send("update", form={"action": "check"}, status=409)["error"] == "Another check or update is still running"

    assert api.head("/php/display_slides.php").status == 405
    assert send("display_slides", data="{", status=400) == {"error": "Invalid JSON"}
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        page.goto("/settings.html")
        page.locator("#tab-display").click()
        assert page.locator("#pane-display > .panel > .panel-head > .panel-title").all_text_contents() == [
            "Display scale", "Fullscreen", "Beamer display"
        ]
        page.locator("#display-mode").select_option("1920x1080")
        page.locator("#display-apply").click()
        confirmation = page.get_by_role("dialog", name="Confirmation")
        confirmation.get_by_role("button", name="Cancel").click()
        assert "mode=1280x720" in screen_config.read_text()
        page.locator("#display-apply").click()
        with page.expect_response(lambda response: response.url.endswith("/api/display")
                                  and response.request.method == "POST") as applied:
            confirmation.get_by_role("button", name="Apply", exact=True).click()
        assert applied.value.json() == {"ok": True, "changed": True}
        assert "mode=1920x1080" in screen_config.read_text()
        page.locator("#tab-live-view").click()
        with page.expect_response(lambda response: response.url.endswith("/api/display-slides")
                                  and response.request.method == "POST") as saved:
            page.locator('#slide-settings .slide-row[data-key="live"] [data-on]').uncheck()
        assert saved.value.status == 200 and saved.value.json()["game"]["slides"]["live"]["on"] is False
    expected = get("display_slides")
    archive = send("database_backup", form={"action": "create"})["backup"]["name"]
    backup = api.get("/php/database_backup.php", params={"action": "download", "file": archive})
    with zipfile.ZipFile(BytesIO(backup.body())) as bundle:
        settings = json.loads(bundle.read("app-settings.json"))
        assert json.loads(settings["slides"]) == expected
        assert settings["desktop-autostart"] == "1"
    assert send("display_slides", data={"reset": True})["game"]["slides"]["live"]["on"] is True
    assert get("live_state", params={"channel": "invalid.channel"}, status=400) == {"error": "Invalid channel"}
    assert send("live_state", data={"text": "a" * 200001}, status=400) == {"error": "Invalid state"}
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        page.goto("/help.html")
        versions, state = page.evaluate("""async () => {
          const end = "/php/live_state.php?channel=concurrency-fixture";
          const poll = fetch(end + "&since=0").then(response => response.json());
          const writes = await Promise.all(Array.from({ length: 5 }, (_, i) =>
            fetch(end, { method: "POST", body: JSON.stringify({ fixture: i }) }).then(response => response.json())));
          return [writes.map(value => value.version).sort(), await poll];
        }""")
    assert versions == [1, 2, 3, 4, 5]
    assert state["version"] >= 1 and isinstance(state["server_time"], int)
    started = perf_counter()
    unchanged = json_request(api, "/api/live-state", params={"channel": "concurrency-fixture", "since": 5})
    assert unchanged["version"] == 5 and perf_counter() - started >= 10
    assert send("database_backup", form={"action": "restore_stored", "file": archive})["success"]
    assert get("display_slides") == expected
    assert send("display_slides", data={"reset": True})["game"]["slides"]["live"]["on"] is True
    for path in ("/src/api/metadata.ts", "/dist/core/src/server/main.js", "/package.json", "/tsconfig.json"):
        assert api.get(path).status == 403
    print("  Bundled Node routes work without PHP handlers, preserve the kiosk files and round-trip slide settings via ZIP",
          flush=True)


def verify_checkpoint_retry(browser, origin, api, players, *, stalled=False):
    """Drop or stall a committed reply and verify that the scorer saves both snapshots in order."""
    route_pattern = "**/php/active_game.php"
    with game(browser, origin, api, players, "501") as scorer:
        def checkpoint_at(score):
            """Read the real saved game for this scorer once its first player's score matches."""
            def read_score():
                """Return the version and score for diagnostics without dumping the undo history."""
                row = php(api, "active_game")
                if row.get("game_id") != game_id:
                    return {}
                return {"version": row["version"], "score": row["state"]["state"]["players"][0]["score"]}

            return eventually(
                read_score,
                lambda row: row.get("score") == score,
                f"checkpoint at {score}",
            )

        page = scorer.page
        game_id = scorer.game_id
        initial = checkpoint_at(501)
        writes = []
        held_routes = []

        def drop_reply(route):
            """Commit the first write and either drop its reply or wait for the scorer to abort."""
            if route.request.method == "POST" and route.request.post_data_json["action"] == "save":
                writes.append(route.request.post_data_json)
                if len(writes) == 1:
                    accepted = route.fetch()
                    assert accepted.json() == {"version": initial["version"] + 1}
                    if stalled:
                        held_routes.append(route)
                    else:
                        route.abort("connectionreset")
                    return
            route.continue_()

        page.route(route_pattern, drop_reply)
        try:
            with page.expect_event("requestfailed", predicate=lambda request: request.method == "POST"
                                   and request.url.endswith("/php/active_game.php")):
                scorer.keys("J")
                if stalled:
                    committed = checkpoint_at(481)
                    scorer.keys("J")
            if stalled:
                # Restore Chromium's network and require the retry before its regular ten-second delay.
                with page.expect_response(lambda response: response.url.endswith("/php/active_game.php")
                                          and response.request.method == "POST", timeout=5000) as response:
                    page.context.set_offline(True)
                    page.wait_for_function("() => !navigator.onLine", timeout=2000)
                    page.context.set_offline(False)
                assert response.value.json() == {"version": committed["version"]}
            else:
                committed = checkpoint_at(481)
                scorer.keys("J")
            assert scorer.scores == [461, 501]
            updated = checkpoint_at(461)
            page.wait_for_function("() => !localStorage.getItem('dartscorator.activeGame.unsent')")
        finally:
            # Clear Playwright's interception after Chromium has already timed out the request.
            for route in held_routes:
                route.abort()
            page.unroute(route_pattern)

        assert len(writes) == 3, [write["retry"] for write in writes]
        assert writes[1] == (writes[0] | {"retry": True, "force": False})
        assert writes[2]["base_version"] == committed["version"] and writes[2]["retry"] is False
        assert updated["version"] == initial["version"] + 2
        assert post(api, "/php/active_game.php", writes[1], status=409)["version"] == updated["version"]
        page.goto("/")
        page.locator('[data-bs-target="#newGameConfirmationModal"]').click()
        page.get_by_role("button", name="Discard only").click()
        eventually(lambda: php(api, "active_game"), lambda row: not row["exists"], "discarded retry fixture")
    if stalled:
        print("  Chromium timed out a stalled checkpoint and retried on reconnect before saving the newer dart", flush=True)
    else:
        print("  SQLite acknowledged a lost checkpoint reply once and then saved the newer dart", flush=True)


def verify_sqlite_workflows(browser, origin, api, stack):
    """Route core gameplay to SQLite and exercise settings, roster replacement, and checkpoint recovery."""
    # These routes share state with workflows that still use MariaDB in a normal deployment.
    # Switch them together only in this disposable project after the full legacy gameplay run.
    settings_before = stack.sql("SELECT * FROM game_settings")
    checkpoints_before = stack.sql("SELECT game_key, version FROM active_games ORDER BY game_key")
    roster_before = stack.sql("SELECT player_id, position FROM selected_players ORDER BY position")
    legacy_directory = stack.path / "php" / "players.php"
    legacy_directory.rename(legacy_directory.with_name("fixture-players.php"))
    stack.compose(
        "exec", "-T", "web", "sh", "-ec",
        "cat > /etc/apache2/conf-enabled/dartscorator-sqlite-fixture.conf && apache2ctl graceful",
        input=r'ProxyPassMatch "^/php/(load_settings|save_settings|active_game|check_updates|load_players|'
              r'selected_players|save_selected_players|reset_selected_players|players|finishGame|emailGameStats|remote_keys)\.php$" '
              r'"http://127.0.0.1:3000/php/$1.php"' + "\n",
    )
    eventually(lambda: php(api, "load_settings"), lambda value: value == DEFAULTS, "SQLite defaults")
    assert php(api, "check_updates") == dict.fromkeys(
        ("playersUpdated", "selected_playersUpdated", "game_settingsUpdated", "active_gameUpdated"), 0,
    )
    assert php(api, "players") == []
    directory = "/php/players.php"
    for method in ("PUT", "HEAD"):
        response = api.fetch(directory, method=method)
        assert response.status == 405 and response.headers["allow"] == "GET, POST"
        assert response.text() == "" if method == "HEAD" else response.json() == {"error": "Use GET or POST."}
    assert post(api, directory, "{", status=400) == {"error": "Enter a player name of up to 255 characters."}
    assert post(api, "/php/save_settings.php", {
        "gameType": "cricket", "cricketConfig": {"variant": "No Score"},
        "connectConfig": {"rows": "6", "multiStrike": True},
        "aroundConfig": {"direction": "descending", "bull": False}, "emailSummary": "on",
    }) == {"success": True}
    assert post(api, "/php/save_settings.php", {"speechType": "WAV"}) == {"success": True}
    row = php(api, "load_settings")
    assert row["cricket_config"] == {
        "variant": "noscore", "numbers": "classic", "customNumbers": [20, 19, 18, 17, 16, 15], "bullLast": False,
    }
    assert row["connect_config"]["rows"] == 6 and row["connect_config"]["multipliersCountAsSingles"]
    assert row["around_config"] == {"direction": "descending", "bull": False, "announcements": "off"}
    assert row["email_summary"] == 1
    assert post(api, "/php/save_settings.php", {"aroundConfig": {"bull": "true"}}, status=400) == {
        "error": "Invalid Around the World settings",
    }
    assert php(api, "load_settings") == row and php(api, "check_updates")["game_settingsUpdated"] > 0
    for query in ("key=invalid.key", "key=more%20than%20one"):
        assert json_request(api, "/php/active_game.php?" + query, status=400) == {"error": "Invalid key"}
    assert post(api, "/php/active_game.php", {
        "action": "save", "client_id": "fixture-long-state", "state": {"large": "🎯" * 130000},
    }, status=413) == {"error": "The game state is too large"}
    fixtures = [
        (int(player_id), name, int(Decimal(average) * 100))
        for player_id, name, average in stack.sql(
            "SELECT id, name, allTimeAverage FROM players "
            "WHERE name IN ('ZZ Fixture Alpha', 'ZZ Fixture Bravo') ORDER BY id",
        )
    ]
    players = [player_id for player_id, _name, _average in fixtures]
    assert len(players) == 2, players
    stack.compose(
        "exec", "-T", "web", "runuser", "-u", "www-data", "--", "node", "-e", """
        const { readFileSync } = require("node:fs");
        const { openDatabase } = require("/opt/dartscorator/core/dist/core/src/database/database.js");
        const db = openDatabase(process.env.DARTSCORATOR_DB_PATH);
        const insert = db.prepare("INSERT INTO players (id, name, email, allTimeAverage) VALUES (?, ?, '', ?)");
        for (const player of JSON.parse(readFileSync(0, "utf8"))) insert.run(...player);
        db.close();
        """,
        input=json.dumps(fixtures),
    )
    assert post(api, "/php/save_selected_players.php", [{"id": players[1]}, {"id": players[0]}]) == {"success": True}
    loaded = php(api, "load_players")
    assert [(row["id"], row["position"]) for row in loaded] == [(players[1], 0), (players[0], 1)]
    assert loaded[0]["allTimeAverage"] == f"{Decimal(fixtures[1][2]) / 100:.2f}"
    assert post(api, "/php/save_selected_players.php", [{"id": players[0]}, {}], status=400) == {
        "error": "Invalid selected players",
    }
    assert php(api, "load_players") == loaded and php(api, "check_updates")["selected_playersUpdated"] > 0
    assert php(api, "reset_selected_players") == {"success": True}
    assert php(api, "selected_players") == []
    verify_checkpoint_retry(browser, origin, api, players)
    verify_checkpoint_retry(browser, origin, api, players, stalled=True)
    verify_x01_resume(browser, origin, api, players, stack, frontend=True, relay_recovery=True)
    assert stack.sql("SELECT * FROM game_settings") == settings_before
    assert stack.sql("SELECT game_key, version FROM active_games ORDER BY game_key") == checkpoints_before
    assert stack.sql("SELECT player_id, position FROM selected_players ORDER BY position") == roster_before
    print("  SQLite settings, roster and checkpoints passed the real scoring and two-device resume paths", flush=True)
    verify_sqlite_finish(browser, origin, api, stack, players)


def verify_sqlite_finish(browser, origin, api, stack, players):
    """Record a real browser finish in SQLite and compare the replay against PHP."""
    endpoint = "/php/finishGame.php"
    assert post(api, endpoint, {"gameInfo": {}, "players": []}, status=400) == {"error": "Missing game field: gameId"}
    legacy_count = stack.sql("SELECT COUNT(*) FROM game_history")
    with game(browser, origin, api, players, "301", emailSummary=True) as scorer:
        scorer.keys(THREE_TRIPLE_TWENTIES + THREE_MISSES + "OJOJ")
        assert scorer.scores == [1, 301]
        with scorer.page.expect_response(origin + "/php/emailGameStats.php") as automatic_mail:
            request, response = scorer.capture_finish(lambda: scorer.keys("1"))
        assert response == {"success": True, "status": "recorded", "players": 2}
        game_id = request["gameInfo"]["gameId"]
        assert automatic_mail.value.ok and automatic_mail.value.json()["recipients"] == 1
        assert automatic_mail.value.request.post_data_json == {"gameId": game_id}

    assert post(api, endpoint, request) == {"success": True, "status": "duplicate", "players": 0}
    assert stack.sql("SELECT COUNT(*) FROM game_history") == legacy_count
    # Replay the captured browser payload against the original PHP handler for field-by-field comparison.
    php_root = stack.path / "php"
    shutil.copyfile(php_root / "finishGame.php", php_root / "fixture-finish-reference.php")
    assert post(api, "/php/fixture-finish-reference.php", request) == response
    reference = stack.sql(f"""
        SELECT player_id, total_game_points, checkout_quote, game_average, game_throws, legs_won, sets_won
        FROM game_player_stats WHERE game_id = '{game_id}' ORDER BY player_id
    """)
    actual = json.loads(stack.compose(
        "exec", "-T", "web", "runuser", "-u", "www-data", "--", "node", "-e", """
        const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { readOnly: true });
        const id = process.argv[1];
        const stats = db.prepare(`
          SELECT player_id, total_game_points, checkout_quote, game_average, game_throws, legs_won, sets_won
          FROM game_player_stats WHERE game_id = ? ORDER BY player_id
        `).all(id).map(row => Object.values(row));
        const winner = db.prepare("SELECT winner_id FROM game_history WHERE game_id = ?").get(id).winner_id;
        const averages = db.prepare("SELECT COUNT(*) AS count FROM player_averages WHERE game_id = ?").get(id).count;
        console.log(JSON.stringify({ stats, winner, averages }));
        db.close();
        """, game_id, capture_output=True,
    ).stdout)
    assert actual["stats"] == [
        [int(player), int(points), int(Decimal(quote) * 100), int(Decimal(average) * 1_000_000),
         int(throws), int(legs), int(sets)]
        for player, points, quote, average, throws, legs, sets in reference
    ]
    assert (actual["winner"], actual["averages"]) == (players[0], 2)
    print("  SQLite recorded a real X01 finish once and matched PHP game statistics field for field", flush=True)


def verify_imported_history(browser, origin, api, stack, reference, with_tts):
    """Switch the fixture to imported data and compare historical reads and writes with MariaDB."""
    endpoint = "/php/gameHistory.php"
    delete_endpoint = "/php/deleteGame.php"
    report_endpoint = "/php/gameReportData.php"
    player_stats_endpoint = "/php/playerStatsData.php"
    name_audio_endpoint = "/php/player_name_audio.php"
    tournament_reference = php(api, "tournament", params={"action": "list"})
    detail_reference = {
        row["id"]: php(api, "tournament", params={"action": "get", "id": row["id"]})
        for row in tournament_reference["tournaments"]
    }
    # Route only the disposable stack to SQLite. Removing the fixture's PHP handler proves the proxy is in use.
    for route in ("gameHistory", "deleteGame", "gameReportData", "emailGameStats", "playerStatsData",
                  "emailPlayerStats", "emailOverallStats", "player_name_audio", "update_player", "delete_player"):
        legacy = stack.path / "php" / f"{route}.php"
        legacy.rename(legacy.with_name(f"fixture-{route}.php"))
    stack.compose(
        "exec", "-T", "web", "sh", "-ec",
        "cat > /etc/apache2/conf-enabled/dartscorator-history-fixture.conf && apache2ctl graceful",
        input="".join(f'ProxyPass "{path}" "http://127.0.0.1:3000{path}"\n'
                      for path in (endpoint, delete_endpoint, report_endpoint, player_stats_endpoint,
                                   "/php/emailPlayerStats.php", "/php/emailOverallStats.php", name_audio_endpoint,
                                   "/php/update_player.php", "/php/delete_player.php")),
    )
    eventually(lambda: api.get(endpoint).status, lambda status: status == 200, "SQLite game history route")
    fresh_history = php(api, "gameHistory")
    assert len(fresh_history["games"]) == 1
    assert fresh_history["totals"]["games"] == 1
    assert fresh_history["games"][0]["players"][0]["won"] is True
    assert not fresh_history["tournaments"]
    assert php(api, "gameReportData")["game"]["id"] == fresh_history["games"][0]["id"]

    # Keep a PHP reference for comparisons after routing tournament reads to SQLite in this fixture.
    shutil.copyfile(stack.path / "php/tournament.php", stack.path / "php/fixture-tournament.php")
    stack.compose(
        "exec", "-T", "web", "sh", "-ec",
        "cat > /etc/apache2/conf-enabled/dartscorator-tournament-fixture.conf && apache2ctl graceful",
        input=r"""SetEnvIfExpr "%{REQUEST_URI} == '/php/tournament.php' && %{REQUEST_METHOD} != 'GET'" no-proxy=1
ProxyPassMatch "^(/php/tournament\.php)$" "http://127.0.0.1:3000$1"
""",
    )
    tournament_url = "/php/tournament.php?action=list"
    eventually(lambda: api.get(tournament_url).json(), lambda data: data == {"tournaments": []}, "Empty SQLite tournament list")

    # Replace the preview's disposable rows with the same snapshot used for the PHP response.
    stack.compose("exec", "-T", "web", "node", "-e", """
        const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { timeout: 5000 });
        db.prepare("ATTACH DATABASE ? AS fixture").run("file:/var/www/html/private-migration/import.db?mode=ro");
        db.exec(`
          BEGIN IMMEDIATE;
          DELETE FROM game_history;
          DELETE FROM player_averages;
          DELETE FROM tournaments;
          DELETE FROM selected_players;
          DELETE FROM player_name_audio;
          DELETE FROM players;
          INSERT INTO players SELECT * FROM fixture.players;
          INSERT INTO player_name_audio SELECT * FROM fixture.player_name_audio;
          INSERT INTO selected_players SELECT * FROM fixture.selected_players;
          INSERT INTO player_averages SELECT * FROM fixture.player_averages;
          INSERT INTO game_history SELECT * FROM fixture.game_history;
          INSERT INTO game_player_stats SELECT * FROM fixture.game_player_stats;
          INSERT INTO cricket_player_stats SELECT * FROM fixture.cricket_player_stats;
          INSERT INTO tournaments SELECT * FROM fixture.tournaments;
          INSERT INTO tournament_players SELECT * FROM fixture.tournament_players;
          INSERT INTO tournament_matches SELECT * FROM fixture.tournament_matches;
          INSERT INTO tournament_board_clients SELECT * FROM fixture.tournament_board_clients;
          COMMIT;
        `);
        db.close();
    """)
    assert {"301", "cricket", "around"} <= {game["type"] for game in reference["games"]}
    assert any(game["tournament_id"] for game in reference["games"]) and reference["tournaments"]
    response = api.get(endpoint)
    assert response.ok and response.headers["cache-control"] == "no-store"
    actual = response.json()
    assert abs(actual.pop("server_time") - time()) < 15
    assert actual == {key: value for key, value in reference.items() if key != "server_time"}

    verify_imported_tournament_list(browser, origin, api, tournament_reference, actual["tournaments"])
    verify_imported_tournament_reports(browser, origin, api, detail_reference)
    verify_imported_tournament_match_and_boards(browser, origin, api, detail_reference)
    verify_imported_tournament_detail(browser, origin, api, stack, detail_reference)
    verify_imported_player_directory(browser, origin, api, stack)
    verify_imported_reports(browser, origin, api, stack, actual["games"])
    verify_imported_player_stats(browser, origin, api, stack, actual["games"])

    assert json_request(api, delete_endpoint, status=405) == {"error": "Use POST"}
    assert post(api, delete_endpoint, "{", status=400) == {"error": "Invalid JSON"}
    assert post(api, delete_endpoint, {}, status=400) == {"error": "game_id or tournament_id is required"}
    assert post(api, delete_endpoint, {"game_id": "fixture-missing"}, status=404) == {"error": "Game not found"}
    assert post(api, delete_endpoint, {"tournament_id": 0}, status=404) == {"error": "Tournament not found"}

    page = browser.new_page()
    try:
        with page.expect_response(origin + endpoint) as history:
            page.goto(origin + "/gameStats.html", wait_until="domcontentloaded")
        assert history.value.ok
        expect(page.locator("#result-count")).to_have_text(f"{len(actual['games'])} games")
        expect(page.locator("#standings-panel")).to_be_visible()
        expect(page.locator("#tournaments-panel")).to_be_visible()
        expect(page.locator("#history-error")).to_be_hidden()

        for game in (next(game for game in actual["games"] if game["type"] == "301" and not game["tournament_id"]),
                     next(game for game in actual["games"] if game["tournament_id"])):
            row = page.locator(f'#game-list .game[data-id="{game["id"]}"]')
            row.locator(".game-row").click()
            row.locator(".delete-game").click()
            expect(page.locator("#delete-title")).to_have_text(
                "Delete tournament?" if game["tournament_id"] else "Delete game?",
            )
            with page.expect_response(origin + delete_endpoint) as deletion:
                page.locator("#delete-confirm").click()
            assert deletion.value.ok
            assert deletion.value.json() == post(api, "/php/fixture-deleteGame.php", {"game_id": game["id"]})
            expect(row).to_have_count(0)
            updated = php(api, "gameHistory")
            legacy = php(api, "fixture-gameHistory")
            del updated["server_time"], legacy["server_time"]
            assert_matching_json(updated, legacy, f"History after deleting {game['type']} {game['id']}")
            options = {"status": 404, "params": {"gameId": game["id"]}}
            assert php(api, "gameReportData", **options) == php(api, "fixture-gameReportData", **options)
    finally:
        page.close()

    career_select = """
        SELECT id, allTimeGamesPlayed, allTimeTotalGamePoints, allTimeHighestTotal, allTimeThrows,
               allTimeAverage{scale}, allTimeCheckoutQuote{scale}
        FROM players ORDER BY id
    """
    legacy_careers = stack.sql(career_select.format(scale=" * 100"))
    sqlite_careers = json.loads(stack.compose(
        "exec", "-T", "web", "runuser", "-u", "www-data", "--", "node", "-e", """
        const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { readOnly: true });
        console.log(JSON.stringify(db.prepare(process.argv[1]).all().map(row => Object.values(row))));
        db.close();
        """, career_select.format(scale=""), capture_output=True,
    ).stdout)
    assert sqlite_careers == [[None if value == "NULL" else int(Decimal(value)) for value in row]
                              for row in legacy_careers]
    print("  Imported SQLite history matched PHP before and after browser deletion of a game and a tournament", flush=True)
    verify_imported_name_audio(browser, origin, api, stack)
    verify_name_audio_writes(browser, origin, api, stack, with_tts)
    verify_profile_writes(browser, origin, api, stack)
    verify_player_deletion(browser, origin, api, stack)
    verify_tournament_setup(browser, origin, api, stack)


def sqlite_fixture_query(stack, query):
    """Query the disposable web volume with the same string-row shape as the MariaDB fixture."""
    result = stack.compose(
        "exec", "-T", "web", "runuser", "-u", "www-data", "--", "node", "-e", """
        const { DatabaseSync } = require("node:sqlite");
        const path = process.env.DARTSCORATOR_SQLITE_FILE || process.env.DARTSCORATOR_DB_PATH;
        const db = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
        console.log(JSON.stringify(db.prepare(process.argv[1]).all().map(row => Object.values(row))));
        db.close();
        """, query, capture_output=True,
    )
    return [tuple("NULL" if field is None else str(field) for field in row) for row in json.loads(result.stdout)]


def normalize_created_draw(detail):
    """Compare two saved draws by seed and match order, independent of database-generated IDs and time."""
    tournament = detail["tournament"]
    for field in ("id", "created_at", "started_at", "finished_at"):
        del tournament[field]
    del detail["token"]
    seeds = {row["id"]: row["seed"] for row in detail["players"]}
    matches = {row["id"]: index for index, row in enumerate(detail["matches"], 1)}
    for row in detail["players"]:
        row["id"] = seeds[row["id"]]
    if tournament["winner_id"] is not None:
        tournament["winner_id"] = seeds[tournament["winner_id"]]
    for row in detail["matches"]:
        row["id"] = matches[row["id"]]
        for field in ("p1_id", "p2_id", "winner_id"):
            if row[field] is not None:
                row[field] = seeds[row[field]]
        for field in ("p1_from", "p2_from"):
            if row[field] is not None:
                row[field] = matches[row[field]]
    for row in detail.get("standings", []):
        row["player_id"] = seeds[row["player_id"]]
    for group in detail.get("groups", []):
        group["player_ids"] = [seeds[player] for player in group["player_ids"]]
        for row in group["standings"]:
            row["player_id"] = seeds[row["player_id"]]
    return detail


def compare_tournament_play(api, endpoint, reference, setup):
    """Replay the same manual results on both backends and compare every advancement and final rank."""
    create = {"action": "create", "pin": "02468", **setup}
    draws = [post(api, url, create) for url in (endpoint, reference)]
    # Keep one copy with live IDs to drive the next request.
    for stage in ("create", "start", "result"):
        if stage == "start":
            draws = [post(api, url, {"action": "start", "id": draw["tournament"]["id"]},
                          headers={"X-Admin-Token": draw["token"]})
                     for url, draw in zip((endpoint, reference), draws, strict=True)]
        if stage != "result":
            actual, expected = (normalize_created_draw(json.loads(json.dumps(draw))) for draw in draws)
            assert_matching_json(actual, expected, f'{stage} {setup["format"]}')
            continue
        while draws[0]["tournament"]["status"] == "running":
            i = next(i for i, match in enumerate(draws[0]["matches"]) if match["status"] == "ready")
            updated = []
            for url, draw in zip((endpoint, reference), draws, strict=True):
                match = draw["matches"][i]
                # The losers-bracket finalist wins the first final to exercise a played reset.
                away = match["stage"] == "F" and match["round"] == 1
                updated.append(post(api, url, {
                    "action": "set_result", "id": draw["tournament"]["id"], "match_id": match["id"],
                    "winner_id": match["p2_id" if away else "p1_id"], "p1_legs": 0 if away else 1, "p2_legs": 1 if away else 0,
                }, headers={"X-Admin-Token": draw["token"]}))
            draws = updated
            actual, expected = (normalize_created_draw(json.loads(json.dumps(draw))) for draw in draws)
            assert_matching_json(actual, expected, f'Played {setup["format"]} match {i + 1}')
        assert draws[0]["tournament"]["status"] == "finished"


def verify_tournament_setup(browser, origin, api, stack):
    """Compare the setup and advancement of each format, then exercise the draft editor in Chromium."""
    endpoint = "/php/tournament.php"
    reference = "/php/fixture-tournament.php"
    # Earlier pairing and scoring checks need PHP mutations. Route wizard POSTs to SQLite now.
    stack.compose(
        "exec", "-T", "web", "sh", "-ec",
        "cat > /etc/apache2/conf-enabled/dartscorator-tournament-fixture.conf && apache2ctl graceful",
        input=r'ProxyPassMatch "^(/php/(?:tournament|remote_keys)\.php)$" "http://127.0.0.1:3000$1"' + "\n",
    )
    eventually(lambda: api.post(endpoint, data={"action": "start"}).headers.get("cache-control"),
               lambda cache: cache == "no-store", "SQLite tournament POST route")
    # Give both backends the same roster entry after the preceding tests rename and delete players.
    player_id = 930001
    stack.sql(f"INSERT INTO players (id, name, email, allTimeAverage) VALUES ({player_id}, 'Setup fixture player', '', 33.33)")
    stack.compose(
        "exec", "-T", "web", "runuser", "-u", "www-data", "--", "node", "-e", """
        const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { timeout: 5000 });
        db.prepare("INSERT INTO players (id, name, email, allTimeAverage) VALUES (?, 'Setup fixture player', '', 3333)")
          .run(Number(process.argv[1]));
        db.close();
        """, str(player_id),
    )
    participants = [{"id": player_id}, *[{"guest": f"Fixture guest {i}", "email": ""} for i in range(1, 32)]]
    formats = (
        ("single_elim", 7, {"third_place": True}, ("1", "3")),
        ("round_robin", 5, {"double_round": True}, ("2",)),
        ("double_elim", 9, {"grand_final_reset": True}, ("L2", "F1")),
        ("groups_ko", 13, {"groups": 3, "advance": 2, "third_place": True}, ("G", "W2")),
        ("swiss", 7, {"swiss_rounds": 4}, ("S2", "S4")),
    )
    for format_name, count, options, rounds in formats:
        setup = {
            "name": f"Fixture setup {format_name}", "format": format_name, "boards": 2,
            "keypad_pairing": "chooser", "seeding": "average", "points_win": 3,
            "players": participants[:count], **options,
            "match_settings": {
                "default": {"gameType": 301, "numSets": 3, "checkoutRule": "Straight"},
                "rounds": {key: {"gameFormat": "Best of", "numLegs": 5} for key in rounds},
            },
        }
        request = {"action": "preview", **setup}
        assert_matching_json(post(api, endpoint, request), post(api, reference, request), f"Preview {format_name}")
        compare_tournament_play(api, endpoint, reference, setup)

    basic = {"action": "preview", "name": "Fixture setup rejection", "format": "single_elim", "players": participants[:2]}
    for request, status in (
        ("{", 400),
        ({**basic, "action": "create", "pin": "short"}, 400),
        ({**basic, "players": [{"id": 987654}, participants[1]]}, 404),
        ({**basic, "players": [participants[0]] * 2}, 400),
        ({**basic, "players": [{"guest": " GÜEST "}, {"guest": "güest"}]}, 400),
        ({**basic, "format": "groups_ko"}, 400),
        ({**basic, "format": "swiss", "players": participants[:4], "swiss_rounds": 4}, 400),
        ({**basic, "match_settings": {"default": {"gameFormat": "Best of", "numLegs": 4}}}, 400),
        ({**basic, "match_settings": {"rounds": {"unknown": {}}}}, 400),
    ):
        assert post(api, endpoint, request, status=status) == post(api, reference, request, status=status)

    name = "Fixture browser cup"
    guest = "Fixture browser guest"
    page = browser.new_page()
    try:
        page.goto(origin + "/index.html", wait_until="domcontentloaded")
        page.locator("#tab-tournament").click()
        page.locator("#tt-new").click()
        page.locator("#tw-name").fill(name)
        for field in ("#tw-pin", "#tw-pin2"):
            page.locator(field).fill("02468")
        page.locator("#tw-next").click()
        page.locator(f'.tw-pick-item[data-toggle="p{player_id}"]').click()
        page.locator("#tw-guest").fill(guest)
        page.locator("[data-add-guest]").click()
        for _ in range(2):
            with page.expect_response(lambda response: response.url == origin + endpoint and response.request.method == "POST") as preview:
                page.locator("#tw-next").click()
            assert preview.value.ok and any(row["name"] == guest for row in preview.value.json()["players"])
        expect(page.locator("#tw-preview")).to_contain_text(guest)
        with page.expect_response(lambda response: response.url == origin + endpoint and response.request.method == "POST") as created:
            page.locator("#tw-next").click()
        assert created.value.ok
        # Chromium can discard the response body as soon as the wizard navigates. Check the persisted draft.
        destination = origin + "/tournament.html?id="
        page.wait_for_url(lambda url: url.startswith(destination))
        tid = int(page.url.removeprefix(destination))
        expect(page.locator("#t-root")).to_contain_text(name)
        token = page.evaluate("key => JSON.parse(sessionStorage.getItem(key))", f"dartscorator.tournament.{tid}.token")
        assert token["expires"] > time() * 1000
        payload = token["token"].split(".")[0]
        assert json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["t"] == tid
        detail = php(api, "tournament", params={"action": "get", "id": tid})
        assert detail["tournament"]["name"] == name and "token" not in detail
        assert [row["name"] for row in detail["players"] if row["guest"]] == [guest]
        assert stack.sql("SELECT id FROM tournaments WHERE name = 'Fixture browser cup'") == []

        page.locator('[data-action="lock"]').click()
        page.locator('[data-action="unlock"]').click()
        page.locator("#pin-input").fill("02468")
        page.locator('#pin-form button[type="submit"]').click()
        expect(page.locator('[data-action="lock"]')).to_be_visible()
        page.locator(f'a[href="index.html?edit={tid}#tournament"]').click()
        edited = name + " edited"
        page.locator("#tw-name").fill(edited)
        for field in ("#tw-pin", "#tw-pin2"):
            page.locator(field).fill("01357")
        for _ in range(3):
            page.locator("#tw-next").click()
        expect(page.locator("#tw-preview")).to_contain_text(guest)
        page.locator("#tw-next").click()
        page.wait_for_url(destination + str(tid))
        expect(page.locator("#t-root")).to_contain_text(edited)
        changed = php(api, "tournament", params={"action": "get", "id": tid})
        assert changed["tournament"]["version"] == detail["tournament"]["version"] + 1
        assert changed["players"] == detail["players"]
        assert post(api, endpoint, {"action": "unlock", "id": tid, "pin": "02468"}, status=403) == {"error": "Wrong PIN"}
        new_token = post(api, endpoint, {"action": "unlock", "id": tid, "pin": "01357"})["token"]
        aborted = post(api, endpoint, {"action": "abort", "id": tid}, headers={"X-Admin-Token": new_token})
        assert aborted["tournament"]["status"] == "aborted"
        assert post(api, endpoint, {"action": "delete", "id": tid}, headers={"X-Admin-Token": new_token}) == {"deleted": True}
    finally:
        page.close()
    print("  All five SQLite tournaments matched PHP from setup through final ranks, and Chromium unlocked and edited a draft", flush=True)


def verify_tournament_mail(browser, origin, api, stack, tid, token):
    """Send a completed SQLite tournament result from the browser and inspect Mailpit delivery."""
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        page.goto(f"/tournament.html?id={tid}", wait_until="domcontentloaded")
        page.evaluate("([key, value]) => sessionStorage.setItem(key, JSON.stringify(value))", [
            f"dartscorator.tournament.{tid}.token", {"token": token, "expires": time() * 1000 + 30000},
        ])
        page.reload(wait_until="domcontentloaded")
        with page.expect_response(lambda response: response.url == origin + "/php/tournament.php"
                                  and response.request.method == "POST"
                                  and response.request.post_data_json.get("action") == "email_result") as sent:
            page.locator('[data-action="email"]').click()
        assert sent.value.ok and sent.value.json()["recipients"] >= 2
        expect(page.get_by_role("alert")).to_contain_text("Result sent")
    message = latest_mail(stack)
    assert message["Subject"].startswith("Tournament ZZ Fixture SQLite Cup:")
    assert "tournament-recipient@example.test" in [entry["Address"] for entry in message["Bcc"]]
    assert "Final ranking" in message["HTML"] and "Tournament average" in message["HTML"]
    assert "Highlights" in message["Text"]
    print("  SQLite tournament result reached Mailpit from the tournament page", flush=True)


def verify_imported_tournament_list(browser, origin, api, reference, history_tournaments):
    """Check imported summaries and their normal browser entry points on the same origin."""
    endpoint = "/php/tournament.php"
    for path in (endpoint, endpoint + "?action=list"):
        response = api.get(path)
        assert response.ok and response.headers["cache-control"] == "no-store"
        assert_matching_json(response.json(), reference, "Imported tournament list")
    assert history_tournaments == reference["tournaments"]
    tournaments = reference["tournaments"]
    assert [row["status"] for row in tournaments] == ["running", "setup", "setup", "setup", "finished", "aborted", "aborted"]
    assert [row["id"] for row in tournaments[1:4]] == [1903, 1902, 1906]
    running = tournaments[0]
    assert (running["players"], running["done"], running["total"], running["winner"]) == (2, 1, 3, None)
    assert tournaments[4]["winner"]
    assert post(api, endpoint, {"action": "start", "id": running["id"]}, status=401) == {
        "error": "Enter the admin PIN first",
    }

    page = browser.new_page()
    try:
        with page.expect_response(origin + endpoint + "?action=list") as response:
            page.goto(origin + "/index.html", wait_until="domcontentloaded")
        assert response.value.json() == reference
        expect(page.locator("#running-tournaments .active-game-player-name")).to_have_text(running["name"])
        expect(page.locator("#running-tournaments .active-game-player-score")).to_have_text("1/3")
        page.locator("#nav-display").click()
        expect(page.locator(f'#display-options [data-open="display.html?t={running["id"]}&board=3"]')).to_be_visible()
        page.locator("#displayModal .btn-close").click()

        page.locator("#tab-tournament").click()
        expect(page.locator("#tt-list .tt-item strong")).to_have_text([row["name"] for row in tournaments])
        finished = tournaments[4]
        row = page.locator(f'#tt-list .tt-item[href="tournament.html?id={finished["id"]}"]')
        expect(row).to_contain_text(finished["winner"])
        detail = f"{origin}{endpoint}?action=get&id={finished['id']}"
        with page.expect_response(lambda response: response.url == detail) as loaded:
            row.click()
        assert loaded.value.json()["tournament"]["id"] == finished["id"]

        page.goto(origin + "/display.html", wait_until="domcontentloaded")
        with page.expect_response(origin + endpoint + "?action=list") as response:
            # The TV remote uses this bridge while the idle display hides its toolbar.
            page.evaluate("window.DartScoratorDisplayMenu.ok()")
        assert response.value.json() == reference
        expect(page.get_by_role("button", name=f'{running["name"]} · Board 3')).to_be_visible()
    finally:
        page.close()
    print("  The imported tournament list matched PHP on the home screen and in both display pickers", flush=True)


def verify_imported_tournament_detail(browser, origin, api, stack, reference):
    """Compare every format and drive the detail read from the tournament, board and display pages."""
    endpoint = "/php/tournament.php?action=get"
    formats = set()
    for tid, expected in reference.items():
        response = api.get(f"{endpoint}&id={tid}")
        assert response.ok and response.headers["cache-control"] == "no-store"
        assert_matching_json(response.json(), expected, f"Tournament detail for {tid}")
        formats.add(expected["tournament"]["format"])
    assert formats == {"single_elim", "double_elim", "groups_ko", "round_robin", "swiss"}
    assert json_request(api, endpoint, status=404) == {"error": "Tournament not found"}
    assert json_request(api, endpoint + "&id=99999&since=1", status=404) == {"error": "Tournament not found"}

    swiss = reference[1901]
    assert [(row["points"], row["buchholz"], row["byes"]) for row in swiss["standings"]] == [(3, 3, 0), (3, 3, 1)]
    assert [row["claim_active"] for row in swiss["matches"]] == [False, False, True, False, False]
    assert [row["player_id"] for row in reference[1904]["standings"][:2]] == [
        row["id"] for row in reversed(reference[1904]["players"][:2])
    ]
    assert [group["name"] for group in reference[1905]["groups"]] == ["Group A", "Group B"]
    assert reference[1905]["matches"][-1]["round_name"] == "Third place"
    assert [row["name"] for row in reference[1906]["rounds"]] == [
        "Winners · Semi finals", "Winners final", "Losers round 1", "Losers final", "Grand final", "Grand final (reset)",
    ]

    version = swiss["tournament"]["version"]
    url = f"{origin}{endpoint}&id=1901"
    polled_url = f"{url}&since={version}"
    page = browser.new_page()
    try:
        with page.expect_response(url) as first:
            page.goto(origin + "/tournament.html?id=1901", wait_until="domcontentloaded")
        assert first.value.json() == swiss
        expect(page.locator("#t-standings")).to_contain_text("ZZ Fixture Alpha")
        with page.expect_response(polled_url) as poll:
            pass
        assert poll.value.json() == {"unchanged": True, "version": version}

        # A version bump in SQLite alone demonstrates that the existing client's next poll uses the preview.
        with page.expect_response(polled_url) as refreshed:
            stack.compose("exec", "-T", "web", "node", "-e", """
                const { DatabaseSync } = require("node:sqlite");
                const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { timeout: 5000 });
                db.exec("UPDATE tournaments SET version = version + 1 WHERE id = 1901");
                db.close();
            """)
        updated = refreshed.value.json()
        assert updated == swiss | {"tournament": swiss["tournament"] | {"version": version + 1}}

        with page.expect_response(url) as board:
            page.goto(origin + "/board.html?t=1901&board=1", wait_until="domcontentloaded")
        assert board.value.json() == updated
        expect(page.get_by_role("link", name="Take over from Fixture scorer")).to_be_visible()
        with page.expect_response(url) as display:
            page.goto(origin + "/display.html?t=1901", wait_until="domcontentloaded")
        assert display.value.json() == updated
        expect(page.locator("#t-info")).to_contain_text(swiss["tournament"]["name"])
    finally:
        page.close()
    print("  Imported tournament detail matched PHP for five formats and polled through the browser", flush=True)


def verify_imported_tournament_match_and_boards(browser, origin, api, details):
    """Compare match setup and device presence with PHP, then open a match through the real scoring flow."""
    endpoint = "/php/tournament.php"
    knockout = next(data for data in details.values() if data["tournament"]["format"] == "single_elim")
    finished_id = knockout["tournament"]["id"]
    finished_match = knockout["matches"][0]["id"]
    for tid, match_id, status in (
        (1901, 2912, 200), (1901, 2914, 200), (1901, 2915, 200),
        (finished_id, finished_match, 200), (1901, finished_match, 404), (99999, 2914, 404),
    ):
        params = {"action": "match", "id": tid, "match_id": match_id}
        assert_matching_json(
            php(api, "tournament", params=params, status=status),
            php(api, "fixture-tournament", params=params, status=status),
            f"Tournament match {tid}/{match_id}",
        )
    match = php(api, "tournament", params={"action": "match", "id": 1901, "match_id": 2914})
    assert match["settings"]["gameType"] == "301" and match["lease"] == 45
    assert match["game_id"] == "T1901M2914"
    assert [player["position"] for player in match["players"]] == [1, 2]
    assert post(api, endpoint, {
        "action": "claim", "id": 1901, "match_id": 2912, "client_id": "fixture-pending", "board": 2,
    }, status=409) == {"error": "This match cannot be played now"}

    boards_url = f"{origin}{endpoint}?action=boards&id=1901"
    reference = php(api, "fixture-tournament", params={"action": "boards", "id": 1901})
    response = api.get(boards_url)
    assert response.ok and response.headers["cache-control"] == "no-store"
    boards = response.json()["boards"]
    assert [(b["match_id"], b["scorer"]) for b in boards] == [
        (2913, "Fixture scorer"), (2914, None), (None, None),
    ]
    assert [row["label"] for row in boards[0]["scorers"]] == [None, "Fixture scorer"]
    assert [row["label"] for row in boards[1]["keypads"]] == ["Alpha keypad", "Éclair", "Offline keypad"]
    assert boards[1]["keypads"][-1]["online"] is False
    for board, expected in zip(boards, reference["boards"], strict=True):
        for role in ("scorers", "keypads"):
            for device, source in zip(board[role], expected[role], strict=True):
                # The requests arrive independently. Check each online flag against its own clock reading.
                assert abs(device["seen_ago"] - source["seen_ago"]) <= 3
                assert device["online"] is (device["seen_ago"] <= 25)
                assert source["online"] is (source["seen_ago"] <= 25)
                source.update(seen_ago=device["seen_ago"], online=device["online"])
        assert_matching_json(board, expected, f"Tournament board {board['board']}")
    assert php(api, "tournament", params={"action": "boards", "id": 99999}, status=404) == {
        "error": "Tournament not found",
    }

    page = browser.new_page()
    try:
        with page.expect_response(boards_url) as presence:
            page.goto(origin + "/keypad.html?t=1901&via=chooser", wait_until="domcontentloaded")
        assert presence.value.ok
        expect(page.locator("#gate-title")).to_have_text("Which board?")
        expect(page.locator("#gate-actions")).to_contain_text("3 keypads")

        with page.expect_response(boards_url) as presence:
            page.goto(origin + "/board.html?t=1901&board=2", wait_until="domcontentloaded")
        assert presence.value.ok
        expect(page.locator("#b-devices")).to_contain_text("Offline keypad")
        resume = page.locator('#b-matches a[href="game.html?t=1901&m=2914&board=2"]')
        expect(resume).to_contain_text("Resume")
        with page.expect_response(lambda response: response.url == origin + endpoint
                                  and response.request.method == "POST"
                                  and response.request.post_data_json["action"] == "claim") as claim:
            resume.click()
        assert claim.value.ok
        scoring = claim.value.json()
        for key in ("tournament", "round_name", "settings", "players", "game_id", "lease"):
            assert_matching_json(scoring[key], match[key], f"Scorer match {key}")
        scorer = Scorer(page)
        assert scorer.scores == [301, 301] and scorer.game_id == match["game_id"]
        assert scorer.read("gameData.players.map(player => player.id)") == [player["id"] for player in match["players"]]
    finally:
        page.close()
    print("  Imported match rules and board presence matched PHP and opened the scorer and keypad chooser", flush=True)


def verify_imported_tournament_reports(browser, origin, api, details):
    """Compare imported statistics and podiums with PHP, then open the reports through the existing screens."""
    endpoint = "/php/tournament.php"
    stats_for = {}
    for tid in details:
        params = {"action": "stats", "id": tid}
        response = api.get(endpoint, params=params)
        assert response.ok and response.headers["cache-control"] == "no-store"
        stats_for[tid] = response.json()
        assert_matching_json(stats_for[tid], php(api, "fixture-tournament", params=params), f"Tournament stats {tid}")
    assert php(api, "tournament", params={"action": "stats", "id": 99999}, status=404) == {
        "error": "Tournament not found",
    }

    finished_id, stats = next((tid, data) for tid, data in stats_for.items() if data["tournament"]["status"] == "finished")
    assert stats["games_recorded"] == len(stats["match_stats"]) == 3
    assert stats["players"][0]["final_rank"] == 1
    # The browser's short 301 games contribute 180s and totals. Nine-dart records are covered in the core suite.
    assert "Most 180s" in {row["title"] for row in stats["highlights"]}
    manual = next(data for data in stats_for.values() if data["tournament"]["name"] == "ZZ Older league")
    assert manual["games_recorded"] == 0 and manual["match_stats"] == {}
    assert any(row["wins"] > 0 and row["average"] is None for row in manual["players"])
    assert any(row["title"] == "Biggest upset" for row in manual["highlights"])

    hall_url = f"{origin}{endpoint}?action=hall"
    response = api.get(hall_url)
    assert response.ok and response.headers["cache-control"] == "no-store"
    hall = response.json()
    assert_matching_json(hall, php(api, "fixture-tournament", params={"action": "hall"}), "Tournament hall of fame")
    assert [row["id"] for row in hall["tournaments"]] == [finished_id]
    podium = hall["tournaments"][0]["podium"]
    assert [row["rank"] for row in podium] == [1, 2, 3, 3]
    guest_ids = {row["id"] for row in stats["players"] if row["guest"]}
    assert guest_ids & {row["id"] for row in podium}
    assert not guest_ids & {row["id"] for row in hall["players"]}
    assert post(api, endpoint, {"action": "email_result", "id": finished_id}, status=401) == {
        "error": "Enter the admin PIN first",
    }

    page = browser.new_page()
    try:
        stats_url = f"{origin}{endpoint}?action=stats&id={finished_id}"
        with page.expect_response(stats_url) as report:
            page.goto(f"{origin}/tournament.html?id={finished_id}", wait_until="domcontentloaded")
        assert report.value.json() == stats
        expect(page.locator(".ts-table .ts-player")).to_have_text([row["name"] for row in stats["players"]])
        winner = stats["players"][0]
        path = page.locator(f'.t-path[data-path="{winner["id"]}"]')
        path.locator("summary").click()
        expect(path.locator(".tp-round")).to_have_text([step["round_name"] for step in stats["path"][str(winner["id"])]])

        for view, content in (("stats", winner["name"]), ("highlights", "Most 180s")):
            with page.expect_response(stats_url) as report:
                page.goto(f"{origin}/display.html?t={finished_id}&view={view}", wait_until="domcontentloaded")
            assert report.value.json() == stats
            expect(page.locator(f"#tv-{view}").get_by_text(content, exact=True).first).to_be_visible()

        page.goto(origin + "/index.html", wait_until="domcontentloaded")
        with page.expect_response(hall_url) as report:
            page.locator("#tab-tournament").click()
        assert report.value.json() == hall
        expect(page.locator("#tt-hall .hf-item strong")).to_have_text(podium[0]["name"])
        expect(page.locator("#tt-hall .hf-table tbody td:nth-child(2)")).to_have_text(
            [row["name"] for row in hall["players"]],
        )
    finally:
        page.close()
    print("  Imported tournament statistics and hall of fame matched PHP and rendered on the tournament, display and home pages",
          flush=True)


def assert_matching_json(actual, reference, description):
    """Compare decoded payloads and show a readable PHP-to-SQLite diff on failure."""
    assert actual == reference, description + "\n" + "\n".join(unified_diff(
        json.dumps(reference, indent=2, sort_keys=True).splitlines(),
        json.dumps(actual, indent=2, sort_keys=True).splitlines(),
        fromfile="PHP", tofile="SQLite", lineterm="",
    ))


def verify_imported_player_directory(browser, origin, api, stack):
    """Compare directory rows and exercise the browser screens that load regular profiles."""
    endpoint = "/php/players.php"
    response = api.get(endpoint)
    assert response.ok and response.headers["cache-control"] == "no-store"
    assert response.headers["content-type"].startswith("application/json")
    players = response.json()
    assert_matching_json(players, php(api, "fixture-players"), "Imported player directory")
    ids = [row["id"] for row in players]
    assert ids == sorted(ids)
    guest_ids = {int(row[0]) for row in stack.sql("SELECT id FROM players WHERE is_guest = 1")}
    assert guest_ids and guest_ids.isdisjoint(ids)
    [imported] = [row for row in players if row["id"] == 941]
    assert imported["name"] == "Élodie 张 🎯" and imported["allTimeAverage"] == "33.33"
    assert imported["allTimeCheckoutQuote"] is None and imported["updated_at"] is None
    assert imported["created_at"] == "2025-01-15 20:30:00"

    page = browser.new_page()
    try:
        with page.expect_response(origin + endpoint) as loaded:
            page.goto(origin + "/index.html", wait_until="domcontentloaded")
            page.locator('[data-bs-target="#playersModal"]').click()
        assert loaded.value.json() == players
        page.locator("#players-search").fill("éLO")
        expect(page.locator("#players-list .player-row-info strong")).to_have_text([imported["name"]])
        with page.expect_response(origin + endpoint) as loaded:
            page.locator('#playersModal [data-bs-target="#statsMailModal"]').click()
        assert loaded.value.json() == players
        address_count = sum(bool(player["email"].strip()) for player in players)
        expect(page.locator("#stats-mail-count")).to_have_text(
            f"{address_count} of {len(players)} players have an e-mail address",
        )

        page.goto(origin + "/index.html", wait_until="domcontentloaded")
        page.locator("#tab-tournament").click()
        page.locator("#tt-new").click()
        page.locator("#tw-name").fill("Directory fixture")
        for field in ("#tw-pin", "#tw-pin2"):
            page.locator(field).fill("1234")
        with page.expect_response(origin + endpoint) as loaded:
            page.locator("#tw-next").click()
        assert loaded.value.json() == players
        expect(page.locator(".tw-pick-item strong")).to_have_text([row["name"] for row in players])
        page.locator("#tw-search").fill("张")
        expect(page.locator(".tw-pick-item strong")).to_have_text([imported["name"]])

        with page.expect_response(origin + endpoint) as loaded:
            page.goto(origin + "/commentary.html", wait_until="domcontentloaded")
        assert loaded.value.json() == players
        expect(page.locator("#commentary-players label")).to_have_text([row["name"] for row in players])
    finally:
        page.close()
    print("  The SQLite player directory matched PHP and served player management, mail, tournaments and commentary",
          flush=True)


def verify_imported_name_audio(browser, origin, api, stack):
    """Compare pronunciation metadata and WAVs with PHP, including playback in browser scoring."""
    endpoint = "/php/player_name_audio.php"
    legacy = "fixture-player_name_audio"
    [guest] = stack.sql("SELECT id FROM players WHERE is_guest = 1 ORDER BY id LIMIT 1")[0]
    for params, status, message in (
        ({}, 400, "Invalid player."),
        ({"id": "0941"}, 400, "Invalid player."),
        ({"id[]": "941"}, 400, "Invalid player."),
        ({"id": "9223372036854775808"}, 400, "Invalid player."),
        ({"id": "9223372036854775807"}, 404, "Player not found."),
        ({"id": guest, "wav": 1}, 404, "Player not found."),
        ({"id": 942, "wav": 1}, 404, "Name audio is not available."),
        ({"id": 943, "wav": 1}, 404, "Name audio is not available."),
    ):
        expected = {"error": message}
        assert php(api, legacy, status=status, params=params) == expected
        assert json_request(api, endpoint, status=status, params=params) == expected
        assert api.head(endpoint, params=params).status == status
    unsupported = api.put(endpoint)
    assert unsupported.status == 405 and unsupported.headers["allow"] == "GET, HEAD, POST"

    for engine in ("piper", "kokoro"):
        php(api, "sounds", method="POST", form={"action": "name_tts_engine", "engine": engine})
        config = {"config": 1, "id": "invalid"}
        tts = json_request(api, endpoint, params=config)
        assert tts == php(api, legacy, params=config) and tts["tts"]["engine"] == engine
        for player, available in ((941, True), (942, False), (943, False)):
            params = {"id": player}
            actual = json_request(api, endpoint, params=params)
            assert_matching_json(actual, php(api, legacy, params=params), f"Name audio metadata for {player}")
            assert actual["has_audio"] is available
        assert actual["voice"] == next(iter(tts["tts"]["voices"])) and actual["revision"] is None

    params = {"id": "+941", "wav": ""}
    reference = api.get(f"/php/{legacy}.php", params=params)
    wav = api.get(endpoint, params=params)
    assert wav.ok and reference.ok and wav.body() == reference.body() and wav.body().startswith(b"RIFF")
    assert wav.headers["content-length"] == str(len(wav.body()))
    for response in (wav, api.head(endpoint, params=params)):
        assert response.ok and response.headers["cache-control"] == "no-store"
        assert response.headers["content-type"] == "audio/wav"
        assert response.headers["content-disposition"] == 'inline; filename="player-941-fixture.wav"'
    assert api.head(endpoint, params=params).body() == b""

    page = browser.new_page()
    try:
        page.goto(origin + "/index.html", wait_until="domcontentloaded")
        page.locator('[data-bs-target="#playersModal"]').click()
        row = page.locator("#players-list .list-group-item").filter(has_text="Élodie 张 🎯")
        with page.expect_response(origin + endpoint + "?id=941") as loaded:
            row.get_by_title("Edit", exact=True).click()
        assert loaded.value.json()["has_audio"]
        pronunciation = page.locator("#edit-player-pronunciation")
        expect(pronunciation.locator("[data-saved]")).to_contain_text("Saved recording · Kokoro · Heart")
        expect(pronunciation.locator("select")).to_have_value("af_heart")
        expect(pronunciation.locator("[data-save]")).to_have_text("Update name audio")
    finally:
        page.close()

    php(api, "sounds", method="POST", form={"action": "output", "output": "browser"})
    php(api, "sounds", method="POST", form={"action": "x01_sound", "score_mode": "Hybrid", "player_names": "1"})
    with game(browser, origin, api, [941], "501") as scorer:
        with scorer.page.expect_response(
            lambda response: response.url == origin + endpoint + "?id=941&wav=1" and response.request.method == "GET",
        ) as playback:
            scorer.page.locator("#status-card").click()
            scorer.keys(THREE_TRIPLE_TWENTIES)
        assert scorer.scores == [321]
        assert playback.value.ok and playback.value.body() == wav.body()
    print("  Imported name audio matched PHP and worked in player management and browser scoring", flush=True)


def verify_name_audio_writes(browser, origin, api, stack, with_tts):
    """Check preview reuse, session isolation, synthesis failures, and recording revision conflicts."""
    endpoint = "/php/player_name_audio.php"
    legacy = "/php/fixture-player_name_audio.php"
    voice = "en_US-ryan-high"
    conflict = {"error": "The player or pronunciation changed. Reopen the form and try again."}
    php(api, "sounds", method="POST", form={"action": "name_tts_engine", "engine": "piper"})
    assert post(api, endpoint, "{", status=400) == {"error": "Invalid request."}
    for data, status in (
        ({"action": "unknown"}, 400),
        ({"action": "preview", "name": "Fixture", "voice": "af_heart"}, 400),
        ({"action": "preview", "name": "Fixture\nname"}, 400),
        ({"action": "save", "name": "Wrong name", "id": 941, "revision": "fixture"}, 409),
        ({"action": "save", "name": "Missing", "id": 999999}, 404),
    ):
        assert post(api, endpoint, data, status=status) == post(api, legacy, data, status=status)
    if not with_tts:
        body = {"action": "preview", "name": "Fixture", "voice": voice}
        assert post(api, endpoint, body, status=503) == post(api, legacy, body, status=503)
        request = {"name": "ZZ Fixture without synthesis", "email": "without-audio@example.test", "voice": voice}
        fallback = post(api, "/php/players.php", request)
        legacy_fallback = post(api, "/php/fixture-players.php", request)
        warning = "Player saved. Retry name audio from Add / Edit Players."
        assert fallback["success"] and fallback["name_audio_warning"] == legacy_fallback["name_audio_warning"] == warning
        profile_id = fallback["id"]
        record = json_request(api, endpoint, params={"id": profile_id})
        assert record["voice"] == voice and record["revision"] and not record["has_audio"]
        assert post(api, "/php/update_player.php", request | {
            "id": profile_id, "name": "ZZ Renamed without synthesis",
        }) == {"success": True, "name_audio_warning": warning}
        [player] = [row for row in php(api, "players") if row["id"] == profile_id]
        assert player["name"] == "ZZ Renamed without synthesis" and player["email"] == request["email"]
        assert not json_request(api, endpoint, params={"id": profile_id})["has_audio"]
        # Supply a real WAV through the Piper CLI boundary even in the regression without speech models.
        stack.compose("run", "--rm", "-T", "--no-deps", "--entrypoint", "sh", "tts-init",
                      "-ec", r"tr -d '\r' | sh -s", input=r"""
            set -eu
            root=/opt/dartscorator/tts
            mkdir -p "$root/models"
            for voice in en_US-ryan-high de_DE-thorsten-high; do
              touch "$root/models/$voice.onnx" "$root/models/$voice.onnx.json"
            done
            cat > "$root/piper" <<'PY'
#!/usr/bin/env python3
import secrets
import sys
import time
import wave
from pathlib import Path

name = sys.stdin.buffer.read().strip()
assert name
if name == b"Fixture renamed":
    Path("/tmp/fixture-name-generating").touch()
    resume = Path("/tmp/fixture-name-resume")
    for _ in range(400):
        if resume.exists():
            break
        time.sleep(0.05)
with wave.open(sys.argv[sys.argv.index("-f") + 1], "wb") as wav:
    wav.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
    tone = b"\xa0\x0f\x60\xf0" * 200
    wav.writeframes(tone + secrets.token_bytes(32) + tone)
PY
            chmod 755 "$root/piper"
        """)

    page = browser.new_page()
    try:
        page.goto(origin + "/index.html", wait_until="domcontentloaded")
        page.locator('[data-bs-target="#playersModal"]').click()
        row = page.locator("#players-list .list-group-item").filter(has_text="Fixture unrecorded")
        row.get_by_title("Edit", exact=True).click()
        pronunciation = page.locator("#edit-player-pronunciation")
        expect(pronunciation.locator("[data-saved]")).to_have_text("Name audio not generated")
        with page.expect_response(origin + endpoint) as generated:
            pronunciation.locator("[data-preview]").click()
        assert generated.value.ok, generated.value.text()
        preview = generated.value.json()
        cookie = generated.value.header_value("set-cookie").lower()
        assert "httponly" in cookie and "samesite=strict" in cookie
        preview_bytes = base64.b64decode(preview["audio"])
        assert preview_bytes[:4] == b"RIFF"
        with page.expect_response(origin + endpoint) as saved:
            pronunciation.locator("[data-save]").click()
        assert saved.value.ok, saved.value.text()
        saved_record = saved.value.json()
        assert saved_record["has_audio"] and saved_record["revision"] and saved_record["voice"] == voice
        expect(pronunciation.locator("[data-saved]")).to_contain_text("Saved recording · Piper · Ryan")
        params = {"id": 943, "wav": 1}
        assert api.get(endpoint, params=params).body() == preview_bytes
        assert api.get(legacy, params=params).status == 404

        payload = saved.value.request.post_data_json | {"revision": saved_record["revision"]}
        # Two requests with the same revision race. Exactly one can write a new recording.
        results = page.evaluate("""
          async ({ endpoint, payload }) => Promise.all([0, 1].map(async () => {
            const response = await fetch(endpoint, { method: "POST",
              headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
            return { status: response.status, body: await response.json() };
          }))
        """, {"endpoint": endpoint, "payload": payload})
        assert sorted(result["status"] for result in results) == [200, 409]
        assert next(result["body"] for result in results if result["status"] == 409) == conflict
        assert post(api, endpoint, payload, status=409) == conflict
        assert api.get(endpoint, params=params).body() == preview_bytes

        current = json_request(api, endpoint, params={"id": 943})
        # This API client has no cookie from the browser preview. A valid save synthesizes a new WAV.
        refreshed = post(api, endpoint, payload | {"revision": current["revision"]})
        assert refreshed["revision"] != current["revision"] and refreshed["has_audio"]
        if not with_tts:
            assert api.get(endpoint, params=params).body() != preview_bytes
            page.evaluate("""
              (endpoint) => {
                window.pendingNameSave = fetch(endpoint, { method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "save", id: 942, name: "Fixture renamed", revision: "old" })
                }).then(async response => ({ status: response.status, body: await response.json() }));
              }
            """, endpoint)
            eventually(lambda: stack.compose(
                "exec", "-T", "web", "sh", "-c", "test ! -f /tmp/fixture-name-generating || echo ready",
                capture_output=True,
            ).stdout.strip(), lambda value: value == "ready", "name generation started")
            stack.compose("exec", "-T", "web", "node", "-e", """
                const { DatabaseSync } = require("node:sqlite");
                const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { timeout: 5000 });
                db.prepare("UPDATE players SET name = ? WHERE id = 942").run("Renamed during synthesis");
                db.close();
            """)
            stack.compose("exec", "-T", "web", "touch", "/tmp/fixture-name-resume")
            assert page.evaluate("window.pendingNameSave") == {"status": 409, "body": conflict}
            current = json_request(api, endpoint, params={"id": 942})
            assert current["name"] == "Renamed during synthesis" and current["revision"] == "old"
    finally:
        page.close()

    if with_tts:
        php(api, "sounds", method="POST", form={"action": "name_tts_engine", "engine": "kokoro"})
        generated = post(api, endpoint, {"action": "preview", "name": "Fixture name", "voice": "af_heart"})
        assert base64.b64decode(generated["audio"]).startswith(b"RIFF")
    print("  SQLite name-audio preview and save preserved session reuse, revisions and the stored WAV", flush=True)


def open_player_dialog(page, modal_id, trigger):
    """Wait for Bootstrap to finish opening the dialog and assigning its initial focus."""
    page.evaluate("""(id) => {
      const dialog = document.getElementById(id);
      delete dialog.dataset.fixtureReady;
      dialog.addEventListener("shown.bs.modal", (event) => {
        event.target.dataset.fixtureReady = "true";
      }, { once: true });
    }""", modal_id)
    trigger.click()
    expect(page.locator(f"#{modal_id}")).to_have_attribute("data-fixture-ready", "true")


def open_player_list(page):
    """Open the player directory from the home page and wait for its transition."""
    open_player_dialog(page, "playersModal", page.locator('[data-bs-target="#playersModal"]'))


def verify_profile_writes(browser, origin, api, stack):
    """Create and edit profiles through the browser and verify recording changes and PHP validation parity."""
    directory = "/php/players.php"
    update = "/php/update_player.php"
    audio = "/php/player_name_audio.php"
    php(api, "sounds", method="POST", form={"action": "name_tts_engine", "engine": "piper"})
    assert json_request(api, update, status=405) == {"error": "Use POST."}
    guest = int(stack.sql("SELECT id FROM players WHERE is_guest = 1 ORDER BY id LIMIT 1")[0][0])
    for endpoint, body, status in (
        (directory, {"name": "\u0001"}, 400),
        (directory, {"name": "Fixture", "voice": "af_heart"}, 400),
        (directory, {"name": "Fixture", "email": "x" * 256}, 500),
        (update, {"id": "0941", "name": "Fixture"}, 400),
        (update, {"id": -1, "name": "Fixture"}, 400),
        (update, {"id": guest, "name": "Guest"}, 404),
        (update, {"id": 999999, "name": "Missing"}, 404),
    ):
        legacy = endpoint.replace("/php/", "/php/fixture-")
        assert post(api, endpoint, body, status=status) == post(api, legacy, body, status=status)

    def profile(player_id):
        return next(row for row in php(api, "players") if row["id"] == player_id)

    page = browser.new_page()
    try:
        page.goto(origin + "/index.html", wait_until="domcontentloaded")
        open_player_list(page)
        open_player_dialog(page, "addPlayerModal", page.locator("#players-add-button"))
        name = "ZZ Fixture Profile"
        email = "profile@example.test"
        page.locator("#player-name-input").fill(name)
        page.locator("#player-email-input").fill(email)
        with page.expect_response(origin + audio) as preview:
            page.locator("#new-player-pronunciation [data-preview]").click()
        assert preview.value.ok, preview.value.text()
        with page.expect_response(lambda response: response.url == origin + directory and response.request.method == "POST") as created:
            page.locator("#save-player-button").click()
        assert created.value.ok, created.value.text()
        result = created.value.json()
        assert result["success"] and result["name_audio_warning"] is None
        player_id = result["id"]
        params = {"id": player_id}
        created_profile = profile(player_id)
        assert (created_profile["name"], created_profile["email"], created_profile["updated_at"]) == (name, email, None), created_profile
        first_record = json_request(api, audio, params=params)
        assert first_record["has_audio"]
        assert api.get(audio, params=params | {"wav": 1}).body() == base64.b64decode(preview.value.json()["audio"])
        assert all(row["name"] != name for row in php(api, "fixture-players"))

        renamed = "ZZ Renamed Profile"
        page.reload(wait_until="domcontentloaded")
        open_player_list(page)
        row = page.locator("#players-list .list-group-item").filter(has_text=name)
        open_player_dialog(page, "editPlayerModal", row.get_by_title("Edit", exact=True))
        page.locator("#edit-player-name").fill(renamed)
        with page.expect_response(origin + audio) as preview:
            page.locator("#edit-player-pronunciation [data-preview]").click()
        assert preview.value.ok, preview.value.text()
        with page.expect_response(origin + update) as changed:
            page.locator("#update-player-button").click()
        assert changed.value.ok and changed.value.json() == {"success": True, "name_audio_warning": None}
        assert int(changed.value.request.post_data_json["id"]) == player_id
        assert profile(player_id)["name"] == renamed and profile(player_id)["updated_at"]
        renamed_record = json_request(api, audio, params=params)
        assert renamed_record["revision"] != first_record["revision"] and renamed_record["has_audio"]
        assert api.get(audio, params=params | {"wav": 1}).body() == base64.b64decode(preview.value.json()["audio"])

        edited_email = "edited-profile@example.test"
        assert post(api, update, params | {"name": renamed, "email": edited_email}) == {
            "success": True, "name_audio_warning": None,
        }
        assert profile(player_id)["email"] == edited_email
        assert json_request(api, audio, params=params) == renamed_record
        assert post(api, update, params | {
            "name": renamed, "email": edited_email, "voice": "de_DE-thorsten-high", "update_voice": True,
        }) == {"success": True, "name_audio_warning": None}
        new_voice = json_request(api, audio, params=params)
        assert new_voice["voice"] == "de_DE-thorsten-high" and new_voice["has_audio"]
        assert new_voice["revision"] != renamed_record["revision"]
    finally:
        page.close()
    print("  Browser profile creation and editing saved to SQLite and reused name previews", flush=True)


def verify_player_deletion(browser, origin, api, stack):
    """Compare player deletion and the legacy relationship rules on both disposable databases."""
    endpoint = "/php/delete_player.php"
    legacy = "/php/fixture-delete_player.php"
    target = {"id": 941}

    def mirrored_sql(sql):
        """Apply fixture setup to both the imported SQLite database and its MariaDB reference."""
        stack.sql(sql)
        stack.compose("exec", "-T", "web", "node", "-e", """
            const { readFileSync } = require("node:fs");
            const { DatabaseSync } = require("node:sqlite");
            const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { timeout: 5000 });
            db.exec(readFileSync(0, "utf8"));
            db.close();
        """, input=sql)

    def state():
        """Check exact retained and cascaded rows, including the soft roster and winner links."""
        query = """
            SELECT
              (SELECT COUNT(*) FROM players WHERE id = 941),
              (SELECT COUNT(*) FROM selected_players WHERE player_id = 941),
              (SELECT COUNT(*) FROM player_name_audio WHERE player_id = 941),
              (SELECT COUNT(*) FROM player_averages WHERE player_id = 941),
              (SELECT COUNT(*) FROM game_player_stats WHERE player_id = 941),
              (SELECT COUNT(*) FROM cricket_player_stats WHERE player_id = 941),
              (SELECT COUNT(*) FROM tournament_players WHERE player_id = 941),
              (SELECT COUNT(*) FROM game_history WHERE game_id = 'fixture-player-deletion' AND winner_id = 941)
        """
        actual = json.loads(stack.compose("exec", "-T", "web", "node", "-e", """
            const { DatabaseSync } = require("node:sqlite");
            const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { readOnly: true });
            const rows = db.prepare(process.argv[1]);
            rows.setReturnArrays(true);
            console.log(JSON.stringify(rows.get()));
            db.close();
        """, query, capture_output=True).stdout)
        [reference] = stack.sql(query)
        assert actual == list(map(int, reference))
        return actual

    mirrored_sql("""
        DELETE FROM selected_players;
        INSERT INTO selected_players (game_id, player_id, position) VALUES (1, 941, 0), (1, 942, 1);
        INSERT INTO tournaments (id, name, format, admin_pin_hash, settings)
          VALUES (1941, 'ZZ Deletion Fixture Cup', 'single_elim', '', '{}');
        INSERT INTO tournament_players (tournament_id, player_id, seed) VALUES (1941, 941, 1);
        INSERT INTO game_history (game_id, game_type, game_format, checkin_rule, checkout_rule,
                                  num_sets, num_legs, game_start_datetime, game_end_datetime, game_duration, winner_id)
          VALUES ('fixture-player-deletion', 'cricket', 'Best Of', 'Straight', 'Straight',
                  1, 1, '2025-01-15 20:30:00', '2025-01-15 20:31:00', 60, 941);
        INSERT INTO game_player_stats (game_id, player_id, total_game_points, highest_total, checkout_opportunities,
                                       checkout_quote, successful_checkouts, game_average, game_throws, legs_played,
                                       sets_played, legs_lost, sets_lost, legs_won, sets_won, game_won, game_lost,
                                       num_180s, num_140s, num_100plus, num_60plus)
          VALUES ('fixture-player-deletion', 941, 15, 15, 0, 0, 0, 0, 21, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0);
        INSERT INTO cricket_player_stats VALUES ('fixture-player-deletion', 941, 21, '{"20":3}');
        INSERT INTO player_averages (player_id, player_name, game_id, date_time, game_average)
          SELECT id, name, 'fixture-old-average', '2025-01-14 20:30:00', 33 FROM players WHERE id = 941;
    """)
    initial = [1] * 8
    expected_guard = {"error": 'This player takes part in the tournament "ZZ Deletion Fixture Cup"'}
    assert state() == initial
    for status in ("setup", "running"):
        mirrored_sql(f"UPDATE tournaments SET status = '{status}' WHERE id = 1941;")
        assert json_request(api, endpoint, params=target) == json_request(api, legacy, params=target) == expected_guard
        assert state() == initial

    mirrored_sql("UPDATE tournaments SET status = 'finished' WHERE id = 1941;")
    blocked = api.get(legacy, params=target)
    assert blocked.status in (200, 500)
    if blocked.ok:
        # PHP can emit its displayed mysqli exception after committing the response headers.
        body = blocked.text().strip()
        assert "foreign key constraint fails" in body.lower() or body == '{"error":"Failed to delete player."}', body
    assert json_request(api, endpoint, params=target, status=500) == {"error": "Failed to delete player."}
    assert state() == initial
    mirrored_sql("DELETE FROM player_averages WHERE player_id = 941 AND game_id = 'fixture-old-average';")
    success = {"success": True}
    assert json_request(api, endpoint, params=target) == json_request(api, legacy, params=target) == success
    # Only the soft roster reference and historical winner ID remain.
    assert state() == [0, 1, 0, 0, 0, 0, 0, 1]
    assert [row["id"] for row in php(api, "selected_players")] == [942]
    roster = api.get("/php/load_players.php").json()
    assert [(row["id"], row["position"]) for row in roster] == [(942, 1)]
    for params in (target, {}, {"id": "missing"}):
        assert json_request(api, endpoint, params=params) == json_request(api, legacy, params=params) == success

    page = browser.new_page()
    try:
        page.goto(origin + "/index.html", wait_until="domcontentloaded")
        open_player_list(page)
        row = page.locator("#players-list .list-group-item").filter(has_text="Fixture unrecorded")
        row.get_by_title("Delete", exact=True).click()
        with page.expect_response(origin + endpoint + "?id=943") as removed:
            page.locator("#confirmDeleteButton").click()
        assert removed.value.ok and removed.value.json() == json_request(api, legacy, params={"id": 943}) == success
        expect(row).to_have_count(0)
        assert all(player["id"] != 943 for player in php(api, "players"))
        assert php(api, "player_name_audio", params={"id": 943}, status=404) == {"error": "Player not found."}
    finally:
        page.close()
    print("  Player deletion matched PHP tournament guards, roster visibility and historical data behavior", flush=True)


def latest_mail(stack):
    """Read the newest message from the fixture's Mailpit inbox."""
    def get(path):
        return json.loads(stack.compose(
            "exec", "-T", "web", "node", "--input-type=module", "-e", """
            const response = await fetch("http://mailpit:8025/api/v1/" + process.argv[1]);
            if (!response.ok) throw new Error(`Mailpit returned HTTP ${response.status}`);
            console.log(await response.text());
            """, path, capture_output=True,
        ).stdout)

    return get("message/" + get("messages")["messages"][0]["ID"])


def verify_bundled_mail_settings(browser, origin, api, stack):
    """Check bundled SMTP settings through the browser and the legacy backup format."""
    endpoint = "/php/mail_settings.php"
    legacy = "fixture-mail_settings"
    handler = stack.path / "php/mail_settings.php"
    handler.rename(handler.with_name(legacy + ".php"))
    default = php(api, legacy)
    assert php(api, "mail_settings") == default
    assert default["source"] == "default" and not default["saved"]
    assert php(api, "mail_settings", params={"action": "save"}, status=405) == {"error": "Use POST"}

    secret = "synthetic-mail-password"
    fields = {"action": "save", "host": "mailpit", "port": "1025", "secure": "none",
              "username": "fixture-mailer", "password": secret, "from_email": "fixture@example.test",
              "from_name": "Fixture Mail", "admin_email": "fixture-admin@example.test"}
    legacy_saved = php(api, legacy, method="POST", form=fields)
    assert php(api, "mail_settings") == {key: value for key, value in legacy_saved.items() if key != "ok"}
    assert api.get("/data/mail_settings.json").status == 403
    for update in ({"host": "bad host"}, {"port": "65536"}, {"secure": "unknown"},
                   {"username": "name\nline"}, {"from_name": "名" * 34}, {"from_email": "bad"}):
        invalid = fields | update
        assert php(api, "mail_settings", method="POST", form=invalid, status=400) == php(
            api, legacy, method="POST", form=invalid, status=400,
        )

    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        page.goto("/settings.html")
        page.locator("#tab-mail").click()
        expect(page.locator("#mail-username")).to_have_value(fields["username"])
        expect(page.locator("#mail-password")).to_have_value("")
        page.locator("#mail-from-name").fill("Node saved sender")
        with page.expect_response(origin + endpoint) as save:
            page.locator("#mail-save").click()
        assert save.value.ok and save.value.json()["settings"]["password_set"]
        assert secret not in save.value.text()
        stored = php(api, legacy)
        assert stored["settings"]["from_name"] == "Node saved sender"
        assert stored == php(api, "mail_settings")
        expect(page.locator("#mail-password")).to_have_value("")

        page.locator("#mail-username").fill("")
        page.locator("#mail-from-name").fill("Unsaved test sender")
        page.locator("#mail-test-to").fill("mail-tab-recipient@example.test")
        with page.expect_response(origin + endpoint) as sent:
            page.locator("#mail-test").click()
        assert sent.value.ok and sent.value.json() == {"ok": True}
        expect(page.locator("#mail-test-result")).to_contain_text("Sent. Check the inbox")
        message = latest_mail(stack)
        assert message["Subject"] == "Dart Scorator - test e-mail"
        assert message["From"]["Name"] == "Unsaved test sender"
        assert [recipient["Address"] for recipient in message["To"]] == ["mail-tab-recipient@example.test"]
        assert php(api, "mail_settings") == stored

        failed = fields | {"action": "test", "host": "127.0.0.1", "port": "1", "to": "test@example.test"}
        assert php(api, "mail_settings", method="POST", form=failed, status=502) == {
            "error": "Could not connect to the SMTP server. Check the host, port and encryption.",
        }
        untouched = php(api, "mail_settings")
        assert untouched == stored

        backup = php(api, "database_backup", method="POST", form={"action": "create"})["backup"]["name"]
        zipped = api.get("/php/database_backup.php", params={"action": "download", "file": backup})
        with zipfile.ZipFile(BytesIO(zipped.body())) as bundle:
            mailed = json.loads(json.loads(bundle.read("app-settings.json"))["mail"])
            assert mailed["smtp_password"] == secret and mailed["from_name"] == "Node saved sender"
        changed = php(api, "mail_settings", method="POST", form=fields | {"username": "new-user", "password": ""})
        assert changed["settings"]["password_set"] is False
        assert php(api, "database_backup", method="POST", form={"action": "restore_stored", "file": backup})["success"]
        assert php(api, "mail_settings") == stored

        page.locator("#mail-reset").click()
        dialog = page.get_by_role("dialog", name="Confirmation")
        with page.expect_response(origin + endpoint) as reset:
            dialog.get_by_role("button", name="Reset", exact=True).click()
        assert reset.value.ok and reset.value.json() == {"ok": True, **default}
        expect(page.locator("#mail-reset")).to_have_count(0)
        assert php(api, legacy) == default == php(api, "mail_settings")
    print("  Bundled Mail settings matched PHP and passed browser save, test, reset and ZIP restore", flush=True)


def verify_imported_reports(browser, origin, api, stack, games):
    """Compare historical game reports and their email messages on both backends."""
    [connect_four] = stack.sql("SELECT game_id FROM game_history WHERE game_type = 'connect4'")[0]
    cases = [("", 200), ("fixture-missing", 404), (connect_four, 404)]
    cases.extend((game["id"], 200) for game in games)
    for game_id, status in cases:
        params = {"gameId": game_id} if game_id else {}
        reference = php(api, "fixture-gameReportData", status=status, params=params)
        response = api.get("/php/gameReportData.php", params=params)
        assert response.status == status and response.headers["cache-control"] == "no-store"
        assert_matching_json(response.json(), reference, f"Report for {game_id or 'the latest game'}")

    address = "/php/emailGameStats.php"
    assert post(api, address, {}, status=400) == {"error": "No game ID provided"}
    for options, missing in (({"params": {"gameId": "fixture-query"}}, "fixture-query"),
                             ({"form": {"gameId": "fixture-form"}, "method": "POST"}, "fixture-form"),
                             ({"params": {"gameId": "fixture-query"}, "data": {"gameId": "fixture-json"},
                               "method": "POST"}, "fixture-json")):
        reference = php(api, "fixture-emailGameStats", status=404, **options)
        assert php(api, "emailGameStats", status=404, **options) == reference == {"error": f"Game not found: {missing}"}

    page = browser.new_page()
    try:
        for mode in ("301", "cricket", "around"):
            game = next(game for game in games if game["type"] == mode and not game["tournament_id"]
                        and (mode != "301" or game["sets"] == 2))
            request = {"gameId": game["id"]}
            legacy = post(api, "/php/fixture-emailGameStats.php", request)
            reference = latest_mail(stack)
            page.goto(origin + "/gameStats.html", wait_until="domcontentloaded")
            row = page.locator(f'#game-list .game[data-id="{game["id"]}"]')
            row.locator(".game-row").click()
            with page.expect_response(lambda response: "/php/gameReportData.php?" in response.url) as report:
                row.locator('a[href^="gameCompletionStats.html"]').click()
            assert report.value.ok and report.value.json()["game"]["id"] == game["id"]
            expect(page.locator("#content")).to_be_visible()
            expect(page.locator("#gr-error")).to_be_hidden()
            nav = report.value.json()["nav"]
            expect(page.locator("#nav-pos")).to_have_text(f"Game {nav['number']} of {nav['total']}")

            if mode == "around":
                page.goto(origin + "/gameStats.html", wait_until="domcontentloaded")
                row.locator(".game-row").click()
                send_button, sent_status = row.locator(".send-mail"), row.locator(".send-result")
            else:
                send_button, sent_status = page.locator("#gr-mail"), page.locator("#gr-mail-status .alert-success")
            # The disposable stack routes SMTP to Mailpit and uses synthetic addresses.
            with page.expect_response(origin + address) as sent:
                send_button.click()
            assert sent.value.ok, sent.value.text()
            assert sent.value.json() == legacy and sent.value.request.post_data_json == request
            expect(sent_status).to_contain_text("Sent to 3 recipients")
            actual = latest_mail(stack)
            assert actual["ID"] != reference["ID"] and actual["Subject"] == reference["Subject"]
            assert [entry["Address"] for entry in actual["To"]] == ["dev@dartscorator.test"] and not actual["Cc"]
            assert {entry["Address"] for entry in actual["Bcc"]} == {entry["Address"] for entry in reference["Bcc"]} == {
                "alpha@example.test", "bravo@example.test",
            }
            assert_matching_json(actual["Text"].split(), reference["Text"].split(), f"Plain-text message for {mode}")
            sections = ("Result", "The game in numbers", "Highlights", "Head to head", "Average comparison",
                        "Average over the last games", "Standing after this game", "Game details") if mode == "301" else (
                ("The game in numbers", "Player statistics", "Bull hits") if mode == "cricket" else ("Player statistics", "Targets hit")
            )
            for name in sections:
                assert name in actual["HTML"] and name in reference["HTML"]
            if mode == "301":
                assert 'src="cid:trend"' in actual["HTML"]
                [attachment] = actual["Inline"]
                assert attachment["ContentType"] == "image/png" and attachment["FileName"] == "trend.png"

        verify_saved_mail_settings(api, stack, address, request)
    finally:
        page.close()
    print("  SQLite game reports and Mailpit deliveries matched PHP for X01, Cricket and Around the World",
          flush=True)


def verify_saved_mail_settings(api, stack, address, request):
    """Check that saved settings control delivery and that a transport failure returns the public error."""
    settings = {"action": "save", "host": "mailpit", "port": "1025", "secure": "none",
                "from_email": "fixture-sender@example.test", "from_name": "Fixture sender", "admin_email": "alpha@example.test"}
    try:
        assert php(api, "mail_settings", method="POST", form=settings)["saved"]
        assert api.get("/data/mail_settings.json").status == 403
        assert post(api, address, request)["recipients"] == 2
        latest = latest_mail(stack)
        assert latest["From"]["Address"] == settings["from_email"]
        assert [entry["Address"] for entry in latest["To"]] == [settings["admin_email"]]
        assert [entry["Address"] for entry in latest["Bcc"]] == ["bravo@example.test"]
        assert php(api, "mail_settings", method="POST", form=settings | {"host": "127.0.0.1", "port": "1"})["saved"]
        assert post(api, address, request, status=500) == {"error": "The report email could not be sent. Check the SMTP settings."}
    finally:
        assert php(api, "mail_settings", method="POST", form={"action": "reset"})["saved"] is False


def verify_imported_player_stats(browser, origin, api, stack, games):
    """Check player-statistics filters, browser views, email delivery, and empty states on imported data."""
    game = next(game for game in games if game["type"] == "301" and not game["tournament_id"])
    ids = [player["id"] for player in game["players"]]
    selected = ",".join(map(str, ids))

    def compare(params):
        reference = php(api, "fixture-playerStatsData", params=params)
        response = api.get("/php/playerStatsData.php", params=params)
        assert response.ok and response.headers["cache-control"] == "no-store"
        actual = response.json()
        assert abs(actual.pop("server_time") - reference.pop("server_time")) < 15
        assert_matching_json(actual, reference, f"Player statistics for {params}")
        return actual

    assert compare({})["source"] == "selected"
    for period in ("all", "12m", "30d"):
        compared = compare({"players": selected, "period": period})
        assert compared["source"] == "url" and compared["selected"] == ids
        if period == "all":
            assert compared["pairs"] and any(record["played"] for record in compared["tournaments"].values())
    assert compare({"players": selected + f",{ids[0]},missing", "period": "unknown"})["selected"] == ids
    assert compare({"players": "missing,0"})["source"] == "selected"
    assert compare({"players": "999999"})["selected"] == []
    idle = compare({"players": "941"})
    assert idle["selected"] == [941] and idle["profiles"] == [] and idle["tournaments"] == {}
    assert any(player["name"] == "Élodie 张 🎯" and player["games"] == 0 for player in idle["all_players"])

    page = browser.new_page()
    player_mail, overall_mail = "/php/emailPlayerStats.php", "/php/emailOverallStats.php"
    try:
        page.goto(origin + "/gameCompletionStats.html?gameId=" + game["id"], wait_until="domcontentloaded")
        with page.expect_response(lambda response: "/php/playerStatsData.php?" in response.url) as first:
            page.get_by_role("link", name="Compare these players in detail").click()
        assert first.value.ok and set(first.value.json()["selected"]) == set(ids)
        expect(page.locator("#heroes .hero")).to_have_count(len(ids))
        expect(page.locator("#recent .recent-row").first).to_be_visible()
        expect(page.locator("#tournaments-panel")).to_be_visible()
        with page.expect_response(lambda response: "/php/playerStatsData.php?" in response.url) as filtered:
            page.locator("#period").select_option("30d")
        assert filtered.value.ok and filtered.value.json()["period"] == "30d"
        expect(page.locator("#ps-error")).to_be_hidden()

        body = {"players": filtered.value.json()["selected"], "period": "30d"}
        legacy = post(api, "/php/fixture-emailPlayerStats.php", body)
        reference = latest_mail(stack)
        with page.expect_response(origin + player_mail) as mail:
            page.locator("#ps-mail").click()
        assert mail.value.ok and mail.value.json() == legacy
        assert mail.value.request.post_data_json == body
        expect(page.locator("#ps-mail-status .alert-success")).to_be_visible()
        compare_statistics_mail(page, latest_mail(stack), reference, {"alpha@example.test", "bravo@example.test"})

        page.goto(origin + "/playerStats.html?playerId=941", wait_until="domcontentloaded")
        expect(page.locator("#empty-title")).to_have_text("No games to show")
        expect(page.locator('#player-chips [data-id="941"]')).to_have_attribute("aria-pressed", "true")

        page.goto(origin + "/index.html", wait_until="domcontentloaded")
        page.locator('[data-bs-target="#playersModal"]').click()
        page.locator('#playersModal [data-bs-target="#statsMailModal"]').click()
        expect(page.locator("#stats-mail-count")).to_contain_text("players have an e-mail address")
        for period, with_players in (("12m", False), ("all", True)):
            body = {"period": period, "to_players": with_players}
            legacy = post(api, "/php/fixture-emailOverallStats.php", body)
            reference = latest_mail(stack)
            page.locator("#stats-mail-period").select_option(period)
            if with_players:
                page.locator("#stats-mail-all").check()
            with page.expect_response(origin + overall_mail) as mail:
                page.locator("#stats-mail-send").click()
            assert mail.value.ok and mail.value.json() == legacy
            assert mail.value.request.post_data_json == body
            expect(page.locator("#stats-mail-result .alert-success")).to_be_visible()
            compare_statistics_mail(page, latest_mail(stack), reference, {
                "alpha@example.test", "bravo@example.test",
            } if with_players else set())

        # Idle players still receive player mail. Overall mail only copies players represented in its report.
        stack.sql("UPDATE players SET email = 'idle@example.test' WHERE id = 941")
        stack.compose("exec", "-T", "web", "node", "-e", """
            const { DatabaseSync } = require("node:sqlite");
            const db = new DatabaseSync(process.env.DARTSCORATOR_DB_PATH, { timeout: 5000 });
            db.prepare("UPDATE players SET email = ? WHERE id = 941").run("idle@example.test");
            db.close();
        """)
        cases = (
            (player_mail, {}, {"alpha@example.test", "bravo@example.test"}, "Overall statistics"),
            (player_mail, {"params": {"playerId": ids[0], "period": "unknown"}},
             {f"{game['players'][0]['name'].split()[-1].lower()}@example.test"}, "Against the others"),
            (player_mail, {"method": "POST", "params": {"playerId": ids[0]}, "data": {"players": [941], "period": "30d"}},
             {"idle@example.test"}, "No games yet"),
            (overall_mail, {"method": "POST", "params": {"period": "30d"},
                            "form": {"players[0]": 941, "to_players": "on", "period": "all"}},
             set(), "No games yet"),
        )
        for endpoint, options, blind_copies, section in cases:
            response = json_request(api, endpoint.replace("/php/", "/php/fixture-"), **options)
            reference = latest_mail(stack)
            assert json_request(api, endpoint, **options) == response
            actual = latest_mail(stack)
            assert section in actual["HTML"]
            compare_statistics_mail(page, actual, reference, blind_copies)
    finally:
        page.close()

    stack.sql("DELETE FROM selected_players")
    assert php(api, "reset_selected_players") == {"success": True}
    fallback = compare({})
    assert fallback["source"] == "active" and fallback["profiles"]
    error = {"error": "No players found"}
    assert json_request(api, player_mail, status=404) == error
    assert php(api, "fixture-emailPlayerStats", status=404) == error
    print("  SQLite player profiles and both statistics email workflows matched PHP on imported results",
          flush=True)


def compare_statistics_mail(page, actual, reference, blind_copies):
    """Compare statistics mail content, recipients, and embedded charts across the two backends."""
    assert actual["ID"] != reference["ID"] and actual["Subject"] == reference["Subject"]
    assert [entry["Address"] for entry in actual["To"]] == [entry["Address"] for entry in reference["To"]] == [
        "dev@dartscorator.test",
    ]
    assert not actual["Cc"] and not reference["Cc"]
    actual_copies = {entry["Address"] for entry in actual["Bcc"]}
    reference_copies = {entry["Address"] for entry in reference["Bcc"]}
    assert actual_copies == reference_copies == blind_copies, (actual["Subject"], actual_copies, reference_copies, blind_copies)
    assert_matching_json(actual["Text"].split(), reference["Text"].split(), actual["Subject"])
    extract = r"""(html) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const headings = ["No games yet", "At a glance", "Results", "Leaderboard", "Average over time",
        "Scoring and checkouts", "Records", "Against the others", "Head to head", "Activity", "Recent games"];
      const sections = [...doc.querySelectorAll("div")].filter(div => headings.includes(div.textContent.trim()));
      return sections.map(div => {
        const heading = div.textContent.trim();
        const table = div.parentElement.querySelector("table");
        const rows = table && heading !== "At a glance" ? [...table.rows].map(row =>
          [...row.cells].map(cell => cell.textContent.trim().replace(/\s+/g, " "))) : [];
        return [heading, rows];
      });
    }"""
    assert_matching_json(page.evaluate(extract, actual["HTML"]), page.evaluate(extract, reference["HTML"]),
                         f"{actual['Subject']} HTML sections and tables")
    for message in (actual, reference):
        if "No games in this period." in message["Text"]:
            assert not message["Inline"]
        else:
            [attachment] = message["Inline"]
            assert 'src="cid:trend"' in message["HTML"]
            assert (attachment["ContentType"], attachment["FileName"]) == ("image/png", "trend.png")
