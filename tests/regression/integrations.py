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

"""Verify scoring and service integrations through the public pages and endpoints."""

import base64
import io
import json
import time
import wave
import zipfile

from playwright.sync_api import expect

from support import (
    DOUBLE_TWO, LEAVE_DOUBLE_TWO_FROM_121, THREE_MISSES, THREE_TRIPLE_TWENTIES,
    Scorer, create_player, eventually, json_request, php, post,
)


def take_over_scoring(api, replacement, board1, board2, tournament_id, match_id, key_id):
    """Reopen and transfer one board while preserving its checkpoint, input cursor and cue order."""
    key = f"t{tournament_id}-m{match_id}"
    channel = f"t{tournament_id}-b1"
    checkpoint = eventually(
        lambda: php(api, "active_game", params={"key": key}),
        lambda saved: saved.get("state", {}).get("state", {}).get("players", [{}])[0].get("score") == 281,
        "board 1 checkpoint after the phone dart",
    )
    retired_page = board1.page
    before_reload = retired_page.evaluate("() => DartScoratorMatchMode.finishRequest().extra")
    page = retired_page.context.new_page()
    page.goto(retired_page.url)
    reconnected = Scorer(page)
    assert reconnected.scores == [281, 301]
    saved_locally = page.evaluate("() => DartScoratorActiveGame.read()")
    expect(retired_page.get_by_role("heading", name="Match taken over")).to_be_visible(timeout=5000)
    assert retired_page.evaluate("() => DartScoratorActiveGame.save(gameData)") is False
    retired_page.evaluate("() => DartScoratorActiveGame.clear()")
    assert page.evaluate("() => DartScoratorActiveGame.read()") == saved_locally
    retired_page.close()
    page.reload()
    reconnected = Scorer(page)
    page.wait_for_function("(id) => remoteKeysLast === id", arg=key_id, polling=100)
    assert reconnected.scores == [281, 301]
    assert php(api, "remote_keys", params={"channel": channel, "after": key_id}) == {"last": key_id, "keys": []}

    after_reload = page.evaluate("() => DartScoratorMatchMode.finishRequest().extra")
    assert before_reload["client_id"] == after_reload["client_id"]
    assert before_reload["display_claim"] != after_reload["display_claim"]
    current = php(api, "active_game", params={"key": key})
    stale = {"key": key, "client_id": before_reload["client_id"], "display_claim": before_reload["display_claim"]}
    replaced = {"error": "This scoring claim has been replaced"}
    for action in ({"action": "save", "base_version": current["version"], "state": checkpoint["state"]},
                   {"action": "delete"}):
        assert post(api, "/php/active_game.php", stale | action, status=409) == replaced
    for action in ("heartbeat", "release"):
        assert post(api, "/php/tournament.php", before_reload | {"action": action}, status=409) == replaced
    assert post(api, "/php/tournament.php", before_reload | {"gameInfo": {}, "players": []}, status=409) == replaced
    assert post(api, "/php/tournament.php", after_reload | {"action": "heartbeat"}) == {"lease": 45}
    assert php(api, "active_game", params={"key": key}) == current
    print("  Tournament reload retired checkpoint, heartbeat, release and finish requests from the same device", flush=True)

    display = replacement.new_page()
    overview = replacement.new_page()
    cues = ["audio/packs/classic/scores/" + file + ".wav" for file in ("99", "97")]
    for screen in (display, overview):
        # Observe calls made by the real display queue without relying on host audio or autoplay.
        screen.add_init_script("""
            window.fixtureCues = [];
            HTMLMediaElement.prototype.play = function () {
                window.fixtureCues.push(new URL(this.src).pathname.slice(1));
                return Promise.resolve();
            };
        """)
    display.goto(f"/display.html?t={tournament_id}&board=1")
    overview.goto(f"/display.html?t={tournament_id}&view=boards")
    score = display.locator('.dc-score [data-f="score"]').first
    expect(score).to_have_text("281")
    expect(overview.locator(".tt-score").filter(has_text="281").first).to_be_visible()
    page.evaluate('(path) => addLiveEvent("sound", path)', cues[0])
    for screen in (display, overview):
        screen.wait_for_function("(path) => window.fixtureCues.includes(path)", arg=cues[0])

    next_page = replacement.new_page()
    next_page.add_init_script("Date.now = ((now) => () => now() - 60000)(Date.now)")
    next_page.goto(page.url)
    dialog = next_page.get_by_role("alertdialog")
    dialog.get_by_label("Admin PIN").fill("2468")
    dialog.get_by_role("button", name="Take over").click()
    resumed = Scorer(next_page)
    assert resumed.game_id == reconnected.game_id and resumed.scores == [281, 301]
    assert board2.scores == [301, 301]

    next_page.evaluate('(path) => addLiveEvent("sound", path)', cues[1])
    for screen in (display, overview):
        screen.wait_for_function("(path) => window.fixtureCues.includes(path)", arg=cues[1])
    updates = "**/api/live-state?*"
    # Hold a real snapshot until a newer one has reached both the server and the display.
    next_page.route(updates, lambda route: route.abort("connectionreset"))
    try:
        with next_page.expect_event("requestfailed", predicate=lambda request: request.method == "POST"
                                    and "/api/live-state?" in request.url) as held:
            next_page.evaluate("() => pushLiveState()")
    finally:
        next_page.unroute(updates)
    delayed = held.value
    assert delayed.post_data_json["players"][0]["score"] == 281
    resumed.keys("J")
    expect(score).to_have_text("261")
    assert post(api, delayed.url, delayed.post_data_json, status=409) == {
        "error": "This display update has already been applied or superseded",
    }
    stale_snapshot = page.evaluate("() => buildLiveState(false)")
    for path in ("/api/live-state", "/php/live_state.php"):
        assert post(api, path, stale_snapshot, params={"channel": channel, "scorer": checkpoint["client_id"]},
                    status=409) == {"error": "This match is no longer held by this device"}
    expect(score).to_have_text("261")
    assert php(api, "live_state", params={"channel": f"t{tournament_id}-b2"})["players"][0]["score"] == 301
    resumed.keys("Q")
    expect(score).to_have_text("281")
    expect(overview.locator(".tt-score").filter(has_text="281").first).to_be_visible()
    for screen in (display, overview):
        assert screen.evaluate("(paths) => window.fixtureCues.filter(path => paths.includes(path))", cues) == cues
    display.close()
    overview.close()

    # A prior scorer may have a current version while its heartbeat has yet to see the takeover.
    current = php(api, "active_game", params={"key": key})
    stale = {"key": key, "client_id": checkpoint["client_id"]}
    for action in ({"action": "save", "base_version": current["version"], "state": checkpoint["state"]},
                   {"action": "delete"}):
        assert post(api, "/php/active_game.php", stale | action, status=409) == {
            "error": "This match is no longer held by this device",
        }
    expect(page.get_by_role("heading", name="Match taken over")).to_be_visible(timeout=20000)
    reconnected.keys("J")
    assert reconnected.scores == [281, 301]
    page.close()
    print("  Tournament takeover preserved the score and played each cue once despite skewed scorer clocks", flush=True)
    return resumed


def verify_tournament(browser, origin, api, stack, *, query=None):
    """Run the same two-board browser tournament against PHP or the routed SQLite fixture."""
    sqlite = query is not None
    sql = query if sqlite else stack.sql
    endpoint = "/php/tournament.php"
    players = php(api, "players")
    if sqlite:
        players = [player for player in players if player["name"] in ("ZZ Fixture Alpha", "ZZ Fixture Bravo")]
    assert len(players) == 2, players
    name = "ZZ Fixture SQLite Cup" if sqlite else "ZZ Fixture Cup"
    data = {
        "name": name, "format": "single_elim", "boards": 2, "keypad_pairing": "qr",
        "players": [{"id": player["id"]} for player in players] + [
            {"guest": "ZZ Fixture Guest One", "email": "tournament-recipient@example.test" if sqlite else ""},
            {"guest": "ZZ Fixture Guest Two"},
        ],
        "match_settings": {"default": {
            "gameType": "301", "gameFormat": "First to", "numSets": 1, "numLegs": 1,
            "checkinRule": "Straight", "checkoutRule": "Double",
        }},
    }

    def tournament(action, **params):
        return php(api, "tournament", params={"action": action} | params)

    before = tournament("list")
    if not sqlite:
        assert before == {"tournaments": []}
    regular_count = len(php(api, "players"))
    [(guests,)] = sql("SELECT COUNT(*) FROM players WHERE is_guest = 1")
    preview = post(api, endpoint, data | {"action": "preview"})
    assert len(preview["matches"]) == 3 and tournament("list") == before
    created = post(api, endpoint, data | {"action": "create", "pin": "2468"})
    tid = created["tournament"]["id"]
    assert created["tournament"]["status"] == "setup"
    assert len(created["players"]) == 4 and len(php(api, "players")) == regular_count
    assert sql("SELECT COUNT(*) FROM players WHERE is_guest = 1") == [(str(int(guests) + 2),)]

    def action(name, status=200, token=None, **body):
        headers = {"X-Admin-Token": token} if token else {}
        return post(api, endpoint, {"action": name, "id": tid} | body, status=status, headers=headers)

    assert action("start", status=401) == {"error": "Enter the admin PIN first"}
    assert action("unlock", status=403, pin="0000") == {"error": "Wrong PIN"}
    unlock = action("unlock", pin="2468")
    assert unlock["expires_in"] == 1800 and unlock["token"]
    assert sql(f"SELECT admin_pin_hash = '2468', pin_failures FROM tournaments WHERE id = {tid}") == [("0", "0")]
    started = action("start", token=unlock["token"])
    ready = [match for match in started["matches"] if match["status"] == "ready"]
    assert len(ready) == 2
    guarded = php(api, "delete_player", params={"id": players[0]["id"]})
    if sqlite:
        # A player can also belong to a different imported draft in this fixture.
        assert "This player takes part in the tournament " in guarded["error"]
    else:
        assert guarded == {"error": 'This player takes part in the tournament "ZZ Fixture Cup"'}

    def open_match(context, board, match):
        """Open a ready match from its board and check the initialized scorer."""
        page = context.new_page()
        if sqlite:
            page.goto(f"/board.html?t={tid}&board={board}")
            if board == 1:
                expect(page.locator("#b-hw")).to_be_checked()
            else:
                expect(page.locator("#b-hw")).to_have_count(0)
            page.locator(f'#b-matches a[href*="&m={match["id"]}&"]').click()
        else:
            page.goto(f"/game.html?t={tid}&m={match['id']}&board={board}")
        scorer = Scorer(page)
        assert scorer.scores == [301, 301]
        assert scorer.game_id == f"T{tid}M{match['id']}"
        assert scorer.read("gameData.players.map(p => p.id)") == [match["p1_id"], match["p2_id"]]
        return scorer

    def finish_match(scorer, match):
        winner = match["p1_id"]
        scorer.keys(THREE_TRIPLE_TWENTIES + THREE_MISSES + LEAVE_DOUBLE_TWO_FROM_121)
        request, response = scorer.capture_finish(lambda: scorer.keys(DOUBLE_TWO), "tournament")
        assert response["winner_id"] == winner and request["gameInfo"]["winnerId"] == winner
        assert post(api, endpoint, request) == {"success": True, "status": "duplicate", "winner_id": winner}
        assert sql(
            f"SELECT winner_id, tournament_id, tournament_match_id FROM game_history WHERE game_id = '{scorer.game_id}'",
        ) == [(str(winner), str(tid), str(match["id"]))]
        scorer.page.close()

    with (
        browser.new_context(base_url=origin) as one,
        browser.new_context(base_url=origin) as two,
        browser.new_context(base_url=origin) as replacement,
        browser.new_context(base_url=origin) as viewer,
    ):
        if sqlite:
            display = viewer.new_page()
            display.goto(f"/display.html?t={tid}&view=boards")

        def expect_live_boards(*boards):
            """Check the board order and empty state on the current Node frontend."""
            if not sqlite:
                return
            tiles = display.locator("#tv-boards .tt")
            expect(tiles).to_have_count(len(boards))
            for index, board in enumerate(boards):
                expect(tiles.nth(index)).to_have_attribute("data-board", str(board))
            if not boards:
                expect(display.locator("#tv-boards")).to_have_text("No game running")

        expect_live_boards()
        board1 = open_match(one, 1, ready[0])
        expect_live_boards(1)
        board2 = open_match(two, 2, ready[1])
        expect_live_boards(1, 2)
        assert action("claim", status=409, match_id=ready[0]["id"], client_id="fixture-other", board=1)["error"]
        live = eventually(
            lambda: php(api, "live_state", params={"tournament": tid}),
            lambda body: set(body["boards"]) == {"1", "2"},
            "live snapshots from two simultaneous scorers",
        )
        assert [live["boards"][str(board)]["tournament"]["board"] for board in (1, 2)] == [1, 2]
        action("board_join", status=403, board=1, role="keypad", via="chooser", client_id="fixture-keypad")
        joined = action("board_join", board=1, role="keypad", via="qr", client_id="fixture-keypad")
        assert joined["board"] == 1 and joined["role"] == "keypad" and joined["token"]
        headers = {"X-Keypad-Token": joined["token"]}
        for board, status in ((2, 403), (1, 200)):
            result = php(api, "remote_keys", method="POST", params={"channel": f"t{tid}-b{board}"},
                         form={"action": "press", "key": "J"}, headers=headers, status=status)
            assert result.get("ok", False) is (board == 1)
        board1.page.wait_for_function("() => gameData.players[0].score === 281")
        assert board2.scores == [301, 301]
        if sqlite:
            board1 = take_over_scoring(api, replacement, board1, board2, tid, ready[0]["id"], result["id"])
        board1.keys("Q")
        finish_match(board1, ready[0])
        expect_live_boards(2)
        finish_match(board2, ready[1])
        expect_live_boards()
        final = next(match for match in tournament("get", id=tid)["matches"] if match["status"] == "ready")
        assert {final["p1_id"], final["p2_id"]} == {match["p1_id"] for match in ready}
        finish_match(open_match(one, 1, final), final)

    finished = tournament("get", id=tid)
    champion = final["p1_id"]
    assert finished["tournament"]["status"] == "finished" and finished["tournament"]["winner_id"] == champion
    assert sorted(row[0] for row in sql(
        f"SELECT final_rank FROM tournament_players WHERE tournament_id = {tid}",
    )) == ["1", "2", "3", "3"]
    assert tournament("get", id=tid, since=finished["tournament"]["version"]) == {
        "unchanged": True, "version": finished["tournament"]["version"],
    }
    stats = tournament("stats", id=tid)
    assert len(stats["players"]) == 4 and stats["games_recorded"] == len(stats["match_stats"]) == 3
    hall = tournament("hall")
    entry = next(row for row in hall["tournaments"] if row["id"] == tid)
    assert entry["podium"][0]["id"] == champion
    print(f"  {'SQLite' if sqlite else 'PHP'} tournament PIN, guests, two browser boards, pairing, finals, rankings and stats passed", flush=True)
    return tid, unlock["token"]


def receive_socket(page, url, send=None):
    return page.evaluate("""({url, send}) => new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        const messages = [];
        const deadline = setTimeout(() => { ws.close(); reject(new Error("WebSocket timed out")); }, 7000);
        ws.onerror = () => { clearTimeout(deadline); reject(new Error("WebSocket failed")); };
        ws.onmessage = event => {
          messages.push(JSON.parse(event.data));
          if (messages.length === 1 && send) ws.send(JSON.stringify(send));
          else { clearTimeout(deadline); ws.close(); resolve(messages); }
        };
    })""", {"url": url, "send": send})


def verify_vision_and_bridge(browser, origin, api, stack, *, public_keyserver=False):
    """Verify Vision HTTP and WebSocket traffic and the direct or same-origin keypad bridge."""
    prefix = "/vision-api"
    health = json_request(api, prefix + "/health")
    assert health["service"] == "dartscorator-vision" and health["simulation"] is True
    assert json_request(api, prefix + "/cameras", status=503)["detail"]
    assert json_request(api, prefix + "/vision", method="PUT", data={"enabled": True})["enabled"]
    assert post(api, prefix + "/board/score", {"x_mm": 0, "y_mm": -103})["code"] == "T20"
    eventually(
        lambda: json_request(api, prefix + "/cameras"),
        lambda data: data["cameras"][0]["connected"],
        "first simulated camera connected",
    )
    capture = post(api, prefix + "/cameras/1/calibration/capture", {})
    assert capture["frame_id"] and base64.b64decode(capture["original"]).startswith(b"\xff\xd8")
    exact = json_request(api, prefix + "/cameras/1/calibration")
    assert exact["camera_id"] == 1 and len(exact["calibration"]["points"]) == 4
    json_request(api, prefix + "/cameras/1/calibration", method="PUT", data=exact["calibration"], status=422)
    started = post(api, prefix + "/detection/start", {})
    assert started["running"]
    assert post(api, prefix + "/detection/test/miss", {"turn_id": "stale", "dart_ids": []}, status=409)["detail"]
    miss_request = {"turn_id": started["turn_id"], "dart_ids": []}
    [miss] = post(api, prefix + "/detection/test/miss", miss_request)["test_darts"]
    assert {k: miss[k] for k in ("code", "score", "manual")} == {"code": "Miss", "score": 0, "manual": True}
    assert post(api, prefix + "/detection/test/miss", miss_request, status=409)["detail"]
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        page.goto("/help.html")
        vision_socket = origin.replace("http://", "ws://", 1) + prefix + "/detection/ws"
        for _ in range(2):
            [message] = receive_socket(page, vision_socket)
            assert message["type"] == "status" and message["data"]["running"]
            assert message["data"]["turn_id"] == started["turn_id"] and message["data"]["test_darts"] == [miss]
        bridge = origin.replace("http://", "ws://", 1) + "/keyserver-ws" if public_keyserver else stack.keyserver_url
        status_messages = receive_socket(page, bridge, {"type": "keypad-control", "action": "refresh"})
        for status in status_messages:
            assert status["type"] == "keypad-status"
            assert status["bridge"] is True and status["connected"] is False
            assert status["baudRate"] == 115200 and status["ports"] == []
    assert post(api, prefix + "/detection/stop", {})["running"] is False
    assert json_request(api, prefix + "/vision", method="PUT", data={"enabled": False})["enabled"] is False
    print("  Vision simulation, reconnect and preview retry guard, and real WebSocket bridge discovery passed", flush=True)


def silent_wav():
    file = io.BytesIO()
    with wave.open(file, "wb") as wav:
        wav.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(8000))
    return file.getvalue()


def verify_backup_and_mail(api, stack):
    game_id = stack.sql("SELECT game_id FROM game_history WHERE game_type = '301' AND tournament_id IS NULL")[0][0]
    sent = post(api, "/php/emailGameStats.php", {"gameId": game_id})
    assert sent["success"] and sent["recipients"] == 3, sent
    mailbox = json.loads(stack.compose(
        "exec", "-T", "web", "php", "-r", 'echo file_get_contents("http://mailpit:8025/api/v1/messages");',
        capture_output=True,
    ).stdout)
    assert mailbox["total"] == 1
    message = mailbox["messages"][0]
    assert [entry["Address"] for entry in message["To"]] == ["dev@dartscorator.test"] and not message["Cc"]
    bad_email = post(api, "/php/emailGameStats.php", {"gameId": "fixture-missing"}, status=404)
    assert bad_email == {"error": "Game not found: fixture-missing"}

    wav = silent_wav()
    uploaded = php(api, "sounds", method="POST", multipart={
        "action": "upload", "sound": {"name": "fixture.wav", "mimeType": "audio/wav", "buffer": wav},
    })
    [sound] = uploaded["saved"]
    asset = "/audio/events/library/" + sound
    assert api.get(asset).body() == wav
    before = php(api, "load_settings")
    target = "/php/database_backup.php"
    archive = php(api, "database_backup", method="POST", form={"action": "create"})["backup"]["name"]
    download = api.get(target, params={"action": "download", "file": archive})
    assert download.status == 200 and download.headers["content-type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(download.body())) as bundle:
        assert bundle.testzip() is None
        assert {"database.sql", "app-settings.json", "sound-settings.json"} <= set(bundle.namelist())
        assert bundle.read("sound-library/" + sound) == wav
        database_dump = bundle.read("database.sql")
    assert api.get("/data/database_backups/" + archive).status == 403
    assert post(api, "/php/save_settings.php", {"gameType": "701"})["success"]
    php(api, "sounds", method="POST", form={"action": "delete", "file": sound})
    assert api.get(asset).status == 404
    bad_restore = php(api, "database_backup", method="POST", status=400, multipart={
        "action": "restore", "backup": {"name": "fixture.zip", "mimeType": "application/zip", "buffer": b"not a zip"},
    })
    assert bad_restore["error"] and php(api, "load_settings")["game_type"] == "701"
    rollback = php(api, "database_backup", method="POST", status=500, multipart={
        "action": "restore",
        "backup": {"name": "fixture.sql", "mimeType": "text/plain", "buffer": database_dump + b"\nINVALID FIXTURE SQL;\n"},
    })
    assert rollback["error"].startswith("Restore failed and the previous data was restored")
    assert php(api, "load_settings")["game_type"] == "701" and api.get(asset).status == 404
    restore = php(api, "database_backup", method="POST", form={"action": "restore_stored", "file": archive})
    assert restore["success"] and restore["safety_backup"].startswith("before-restore-")
    assert php(api, "load_settings") == before and api.get(asset).body() == wav

    def automatic():
        return json.loads(stack.compose(
            "exec", "-T", "web", "runuser", "-u", "www-data", "--", "php", "scripts/database-auto-backup.php",
            capture_output=True,
        ).stdout)

    assert automatic()["created"].startswith("automatic-")
    assert automatic() == {"success": True, "created": None}
    print("  SMTP report, sound upload, ZIP restore, SQL rollback and daily backup passed", flush=True)


def verify_speech(api, with_tts):
    configuration = json_request(api, "/commentary-api/config")
    revision = configuration["revision"]
    assert json_request(api, "/commentary-api/revision")["revision"] == revision
    assert json_request(api, "/commentary-api/config", method="PUT", data={"revision": "stale"}, status=409)["error"]
    assert post(api, "/commentary-api/jobs", {"kind": "dynamic", "text": "Good darts."}, status=409) == {
        "error": "Commentary is disabled.",
    }
    preview_body = {"action": "preview", "name": "Fixture name", "voice": "en_US-ryan-high"}
    if not with_tts:
        assert post(api, "/php/player_name_audio.php", preview_body, status=503)["error"]
        print("  Commentary revision, disabled jobs and optional speech fallback passed", flush=True)
        return
    response = api.post("/php/player_name_audio.php", data=preview_body)
    assert response.status == 200, response.text()
    cookie = response.headers.get("set-cookie", "").lower()
    assert "httponly" in cookie and "samesite=strict" in cookie, cookie
    preview = response.json()
    assert base64.b64decode(preview["audio"]).startswith(b"RIFF")
    created = post(api, "/php/players.php", {
        "name": preview_body["name"], "voice": preview_body["voice"], "preview": preview["preview"],
    })
    assert created["success"] and created["name_audio_warning"] is None
    wav = api.get("/php/player_name_audio.php", params={"id": created["id"], "wav": 1})
    assert wav.status == 200 and wav.body() == base64.b64decode(preview["audio"])
    score = php(api, "audio/announceScoreAI", method="POST", form={"text": "One hundred and eighty."})
    assert api.get("/" + score["file"]).body().startswith(b"RIFF")
    assert score["engine"] == "Piper"
    php(api, "sounds", method="POST", form={"action": "name_tts_engine", "engine": "kokoro"})
    kokoro = php(api, "audio/announceScoreAI", method="POST", form={"text": "Good darts."})
    assert kokoro["engine"] == "Kokoro" and api.get("/" + kokoro["file"]).body().startswith(b"RIFF")
    enabled = json_request(api, "/commentary-api/config", method="PUT", data={
        "revision": revision, "settings": configuration["settings"] | {"enabled": True},
    })
    job = post(api, "/commentary-api/jobs", {
        "kind": "dynamic", "text": "Good darts.", "revision": enabled["revision"], "match": "fixture-match",
        "expiresAt": int(time.time() * 1000) + 60_000,
    }, status=202)
    complete = eventually(
        lambda: json_request(api, "/commentary-api/jobs/" + job["id"]),
        lambda state: state["state"] in {"completed", "failed"},
        "commentary audio generation",
        timeout=60,
    )
    assert complete["state"] == "completed" and api.get("/" + complete["url"]).body().startswith(b"RIFF"), complete
    print("  Name preview/session, saved WAV, score synthesis and commentary generation passed", flush=True)


def verify_integrations(browser, origin, api, stack, with_tts):
    assert api.get("/sql/schema.sql").status == 403
    assert api.get("/commentary/").status == 403
    assert "no-cache" in api.get("/index.html").headers["cache-control"]
    assert post(api, "/php/power.php", {"action": "status"}, status=403)["error"]
    verify_vision_and_bridge(browser, origin, api, stack)
    verify_backup_and_mail(api, stack)
    verify_speech(api, with_tts)
    player = create_player(api, "ZZ Disposable Player")
    assert post(api, "/php/update_player.php", {"id": player, "name": "ZZ Renamed Player", "email": ""})["success"]
    assert php(api, "delete_player", params={"id": player}) == {"success": True}
    assert all(row["id"] != player for row in php(api, "players"))
    with browser.new_context(base_url=origin) as preferences:
        page = preferences.new_page()
        page.goto("/settings.html")
        page.locator("#app-language").select_option("de")
        page.wait_for_function("() => document.documentElement.lang === 'de'")
        page.reload()
        assert page.locator("#app-language").input_value() == "de"
    print("  Player profile editing and browser language persistence passed", flush=True)
