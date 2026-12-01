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

    def capture_finish(self, last_dart, route="finishGame"):
        with self.page.expect_response(
            lambda response: response.url.endswith(f"/php/{route}.php")
            and response.request.method == "POST"
            and (
                route != "tournament"
                or response.request.post_data_json.get("action") == "finish_match"
            ),
        ) as captured:
            last_dart()
        response = captured.value
        assert response.status == 200 and response.json()["status"] == "recorded", response.text()
        self.page.wait_for_function("() => !DartScoratorFinish.hasPending()")
        return response.request.post_data_json, response.json()
