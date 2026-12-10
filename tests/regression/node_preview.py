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

import json
from decimal import Decimal

from support import json_request


def php_reference(stack, endpoint):
    return stack.compose("exec", "-T", "web", "php", "php/" + endpoint, capture_output=True).stdout


def verify_node_preview(browser, origin, api, stack):
    assert json_request(api, "/api/health") == {"service": "dartscorator-core", "status": "ok"}
    version_path = "/php/version.php"
    runtime_path = "/php/runtime_config.php"
    version_reference = php_reference(stack, "version.php")
    runtime_reference = php_reference(stack, "runtime_config.php")
    for path, content_type, reference in (
        (version_path, "application/json", version_reference),
        (runtime_path, "application/javascript; charset=utf-8", runtime_reference),
    ):
        response = api.get(path)
        assert response.status == 200 and response.headers["content-type"] == content_type, response.text()
        assert response.text() == reference, (path, response.text(), reference)
        head = api.head(path)
        assert head.status == 200 and head.body() == b""

    version = json.loads(version_reference)["version"]
    prefix = "window.DartScoratorConfig = Object.freeze("
    runtime_config = json.loads(runtime_reference.removeprefix(prefix).removesuffix(");"))
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        for path in ("/", "/settings.html"):
            page.goto(path)
            page.wait_for_function(
                "version => document.querySelector('[data-app-version]')?.textContent === version",
                arg="v" + version,
            )
            config = page.evaluate("() => [window.DartScoratorConfig, Object.isFrozen(window.DartScoratorConfig)]")
            assert config == [runtime_config, True], config

    assert json_request(api, "/api/x01/checkout", params={"score": 161, "rule": "Double"}) == {
        "route": ["T20", "T17", "Bull"], "oneDartFinish": False,
    }
    assert json_request(api, "/api/x01/checkout", params={"score": "bad"}, status=400) == {
        "error": "score must be an integer from 0 to 701",
    }
    print("  Node preview matches PHP metadata, browser startup and shared checkout expectations", flush=True)


def verify_sqlite_preview(api, stack):
    columns = stack.sql("""
        SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
    """)
    rows = stack.sql("""
        SELECT s.game_id, s.player_id, s.checkout_quote, s.game_average, s.game_throws
        FROM game_player_stats s JOIN game_history h ON h.game_id = s.game_id
        WHERE h.game_type = '301' AND h.tournament_id IS NULL
        ORDER BY s.player_id
    """)
    assert len(rows) == 2, rows
    stats = [
        [game, int(player), int(Decimal(quote) * 100), int(Decimal(average) * 1_000_000), int(throws)]
        for game, player, quote, average, throws in rows
    ]
    # This project has a disposable volume initialized by the preview listener.
    output = stack.compose(
        "exec", "-T", "node-core", "node", "-e", """
        const { readFileSync } = require("node:fs");
        const { openDatabase } = require("./dist/core/src/database/database.js");
        const fixture = JSON.parse(readFileSync(0, "utf8"));
        const db = openDatabase(process.env.DARTSCORATOR_DB_PATH);
        try {
          const columns = db.prepare(`
            SELECT s.name AS table_name, c.name AS column_name
            FROM sqlite_schema s JOIN pragma_table_info(s.name) c
            WHERE s.type = 'table' AND s.name NOT LIKE 'sqlite_%'
          `).all().map(row => [row.table_name, row.column_name]);
          db.prepare(`
            INSERT INTO game_history (game_id, game_type, game_format, checkin_rule, checkout_rule,
              num_sets, num_legs, game_start_datetime, game_end_datetime, game_duration)
            VALUES (?, '301', 'First to', 'Straight', 'Double', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 60)
          `).run(fixture[0][0]);
          for (const [game, player, quote, average, throws] of fixture) {
            db.prepare("INSERT INTO players (id, name, email) VALUES (?, ?, '')").run(player, "Fixture " + player);
            db.prepare(`
              INSERT INTO game_player_stats (
                game_id, player_id, checkout_quote, game_average, game_throws,
                total_game_points, highest_total, checkout_opportunities, successful_checkouts,
                legs_played, sets_played, legs_lost, sets_lost, legs_won, sets_won,
                game_won, game_lost, num_180s, num_140s, num_100plus, num_60plus
              ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
            `).run(game, player, quote, average, throws);
          }
          const stats = db.prepare(`
            SELECT game_id, player_id, checkout_quote, game_average, game_throws
            FROM game_player_stats ORDER BY player_id
          `).all().map(row => Object.values(row));
          console.log(JSON.stringify({ columns, stats }));
        } finally {
          db.close();
        }
        """,
        input=json.dumps(stats), capture_output=True,
    )
    result = json.loads(output.stdout)
    # SQLite owns its signing key, queues and keypad receipts independently of PHP's legacy files.
    sqlite_private = [["tournament_token_key", "singleton"], ["tournament_token_key", "signing_key"],
                      ["remote_key_queues", "channel"], ["remote_key_queues", "last"], ["remote_key_queues", "keys"]]
    sqlite_private += [["remote_key_receipts", name] for name in ("channel", "press_id", "key", "event_id", "expires_at")]
    sqlite_private += [["tournament_board_publishers", name]
                       for name in ("tournament_id", "board", "match_id", "client_id", "display_claim")]
    sqlite_private.append(["tournament_matches", "scoring_claim"])
    assert sorted(result["columns"]) == sorted([*map(list, columns), *sqlite_private])
    assert result["stats"] == stats

    assert api.get("/dartscorator.db").status == 404
    stack.compose("up", "-d", "--force-recreate", "--no-deps", "--wait", "--wait-timeout", "35", "node-core")
    for args in (
        ("check",),
        ("backup", "/tmp/regression-snapshot.db"),
        ("restore", "/tmp/regression-snapshot.db", "/tmp/regression-restored.db"),
    ):
        output = stack.compose(
            "exec", "-T", "node-core", "node", "dist/core/src/database/cli.js", *args, capture_output=True,
        )
        assert json.loads(output.stdout) == {"ok": True, "schemaVersion": 10}

    output = stack.compose(
        "exec", "-T", "node-core", "node", "-e", """
        const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync("/tmp/regression-restored.db", { readOnly: true });
        const rows = db.prepare(`
          SELECT game_id, player_id, checkout_quote, game_average, game_throws
          FROM game_player_stats ORDER BY player_id
        `).all().map(row => Object.values(row));
        db.close();
        console.log(JSON.stringify(rows));
        """,
        capture_output=True,
    )
    assert json.loads(output.stdout) == stats
    print("  SQLite schema and fixture stats match MariaDB and survive container replacement, backup and restore", flush=True)
