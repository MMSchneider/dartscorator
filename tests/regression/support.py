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

"""Shared API and browser helpers for isolated scoring regressions."""

import re
import time


KEYS = "M1234567890ABCDEFGHIJ"
THREE_MISSES = "MMM"
THREE_TRIPLE_TWENTIES = "OJ" * 3
LEAVE_DOUBLE_TWO_FROM_121 = "OJOI"  # T20, T19
DOUBLE_TWO = "N2"


def json_request(api, path, *, method="GET", status=200, **options):
    response = api.fetch(path, method=method, **options)
    assert response.status == status, (method, path, response.status, response.text())
    return response.json()


def post(api, path, data, **options):
    return json_request(api, path, method="POST", data=data, **options)


def php(api, name, **options):
    return json_request(api, f"/php/{name}.php", **options)


def eventually(read, matches, description, timeout=12):
    deadline = time.monotonic() + timeout
    while True:
        value = read()
        if matches(value):
            return value
        if time.monotonic() >= deadline:
            raise AssertionError(f"{description}: last result was {value!r}")
        time.sleep(0.12)


def create_player(api, name, email=""):
    result = post(api, "/php/players.php", {"name": name, "email": email})
    assert result.keys() == {"success", "id", "name_audio_warning"} and result["success"], result
    assert isinstance(result["id"], int) and result["id"] > 0, result
    return result["id"]


class Scorer:
    def __init__(self, page):
        self.page = page
        self.page.wait_for_function(
            "() => typeof gameData !== 'undefined' && gameData && gameData.gameId && gameData.players.length",
        )

    def read(self, expression):
        return self.page.evaluate(f"() => {expression}")

    def keys(self, keys):
        self.page.evaluate("keys => { for (const key of keys) processKeypadData(key); }", keys)

    def dart(self, number, multiplier=1):
        key = "K" if number == 25 else KEYS[number]
        self.keys({1: "", 2: "N", 3: "O"}[multiplier] + key)

    @property
    def game_id(self):
        value = self.read("gameData.gameId")
        assert re.fullmatch(r"[a-z0-9]+|T\d+M\d+", value), value
        return value

    @property
    def scores(self):
        return self.read("gameData.players.map(player => player.score)")

    def capture_finish(self, last_dart, route="finishGame", choice="2"):
        """Confirm the provisional result and capture its single server submission."""
        last_dart()
        assert self.read("gameData.pendingWin") == "game"
        assert not self.read("gameData.gameFinished || DartScoratorFinish.hasPending()")
        if route != "tournament":
            self.keys("R")
            assert self.read("gameData.pendingWin === 'game' && !gameData.gameFinished")
            self.keys(choice)
            assert self.read("gameData.finishChoice") == choice
        # Navigation can release Chrome's response body immediately. Read the actual server
        # response before delivering it to the scorer, including for automatic menu returns.
        endpoint = f"**/php/{route}.php"
        captured = {}

        def record(request_route):
            """Pass unrelated board heartbeats through unchanged."""
            request = request_route.request
            if request.method != "POST" or (route == "tournament" and
                    request.post_data_json.get("action") != "finish_match"):
                request_route.continue_()
                return
            response = request_route.fetch()
            captured.update(payload=request.post_data_json, result=response.json(), status=response.status)
            request_route.fulfill(response=response)

        self.page.route(endpoint, record)
        self.keys("R")
        self.page.wait_for_function("() => !window.DartScoratorFinish?.hasPending()")
        self.page.unroute(endpoint, record)
        assert captured["status"] == 200 and captured["result"]["status"] == "recorded", captured
        if route == "tournament":
            self.page.wait_for_url("**/board.html*")
        elif choice == "2":
            self.page.wait_for_url("**/index.html")
        else:
            self.page.wait_for_function("() => !gameData.pendingWin && !DartScoratorFinish.hasPending()")
        return captured["payload"], captured["result"]
