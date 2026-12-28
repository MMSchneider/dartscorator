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

"""Exercise a Docker release upgrade and listener rollback on the same disposable project."""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
import zipfile

from playwright.sync_api import sync_playwright

from integrations import silent_wav
from scoring import game
from support import (
    DOUBLE_TWO, LEAVE_DOUBLE_TWO_FROM_121, THREE_MISSES, THREE_TRIPLE_TWENTIES,
    create_player, eventually, php, post,
)


BACKUPS = "/php/database_backup.php"
CORE = "/opt/dartscorator/core/dist/core/src"
DESTINATION = "/var/lib/dartscorator-core/installed.db"


def compose_command(directory, project, manifest, env, *args, **options):
    """Run a packaged Compose command with the fixture's explicit project and files."""
    return subprocess.run(
        ["docker", "compose", "-p", project, "-f", manifest, "-f", "speech-fixture.yaml", *args],
        cwd=directory, env=env, check=True, **options,
    )


def verify_live_clients(browser, origin, api, scorer):
    """Stall a committed multiplier reply and deliver one doubled dart after the scorer reconnects."""
    before = eventually(
        lambda: php(api, "active_game"),
        lambda current: current.get("state", {}).get("state", {}).get("currentPlayerIndex") == 1,
        "checkpoint at the start of the second player's visit",
    )
    with browser.new_context(base_url=origin) as remote:
        phone = remote.new_page()
        phone.add_init_script("""(() => {
            const fetchFromServer = window.fetch.bind(window);
            const fixture = window.fixturePress = { attempts: [], probes: 0, aborted: false };
            window.fetch = async (input, options) => {
                const url = new URL(input instanceof Request ? input.url : input, location.href);
                if (!url.pathname.endsWith("/php/remote_keys.php")) return fetchFromServer(input, options);
                if (options?.method === "HEAD") fixture.probes++;
                if (options?.method !== "POST") return fetchFromServer(input, options);

                const first = fixture.attempts.length === 0;
                const attempt = { key: options.body.get("key"), id: options.body.get("press_id") };
                fixture.attempts.push(attempt);
                const response = await fetchFromServer(input, options);
                attempt.status = response.status;
                if (!first) return response;

                // The relay has already committed the multiplier. Withhold its real reply until the keypad aborts.
                return new Promise((_resolve, reject) => {
                    const signal = options.signal;
                    const abort = () => {
                        fixture.aborted = true;
                        reject(signal.reason);
                    };
                    if (signal.aborted) abort();
                    else signal.addEventListener("abort", abort, { once: true });
                });
            };
        })()""")
        phone.goto("/keypad.html")
        scorer.page.wait_for_function("() => remoteKeysLast !== null", polling=100)
        cursor = scorer.read("remoteKeysLast")
        polls = "**/php/remote_keys.php?action=poll&*"
        # Drop the scorer's relay requests while the independent keypad can still reach the server.
        try:
            with scorer.page.expect_event(
                "requestfailed", predicate=lambda request: "/php/remote_keys.php?action=poll" in request.url,
            ):
                scorer.page.route(polls, lambda route: route.abort("internetdisconnected"))
            phone.locator('[data-key="N"]').click()
            phone.wait_for_function("() => fixturePress.attempts[0]?.status === 200")
            phone.locator('[data-key="J"]').click()
            assert phone.evaluate("() => fixturePress.attempts.length") == 1
            phone.wait_for_function("() => fixturePress.attempts[2]?.status === 200")
            fixture = phone.evaluate("() => fixturePress")
            first, retry, dart = fixture["attempts"]
            assert fixture["aborted"] and fixture["probes"] == 1
            assert first == retry and first["key"] == "N" and len(first["id"]) == 32
            assert dart["key"] == "J" and dart["id"] != first["id"]
            # Inspect the durable queue independently of Chromium's paused request stream.
            multiplier, key = php(api, "remote_keys", params={"after": cursor})["keys"]
            assert (multiplier["key"], key["key"]) == ("N", "J")
            assert key["id"] == multiplier["id"] + 1
        finally:
            scorer.page.unroute(polls)
        scorer.page.wait_for_function("() => gameData.players[1].score === 261", polling=100)
        assert php(api, "remote_keys", params={"after": key["id"]}) == {"keys": [], "last": key["id"]}
        scorer.keys("MM")
        assert scorer.scores == [121, 261] and scorer.read("gameData.currentPlayerIndex") == 0
        after = eventually(
            lambda: php(api, "active_game"),
            lambda current: current.get("version", 0) > before["version"]
            and current.get("state", {}).get("state", {}).get("currentPlayerIndex") == 0,
            "new checkpoint after the queued dart and two misses",
        )
        rejected = post(api, "/php/active_game.php", {
            "action": "save", "client_id": "fixture-stale-device", "base_version": before["version"],
            "state": before["state"],
        }, status=409)
        assert rejected["version"] == after["version"] and rejected["status"] == "conflict"
        assert php(api, "active_game")["state"] == after["state"]
    print("Phase 8 stalled keypad press, ordered multiplier delivery, reconnect and stale checkpoint passed.", flush=True)


def finish_game(browser, origin, api, players, *, check_reconnect=False):
    """Score one 301 with the browser's real keypad handler and verify result retry."""
    with game(browser, origin, api, players, "301", checkoutRule="Double") as scorer:
        scorer.keys(THREE_TRIPLE_TWENTIES)
        if check_reconnect:
            verify_live_clients(browser, origin, api, scorer)
        else:
            scorer.keys(THREE_MISSES)
        scorer.keys(LEAVE_DOUBLE_TWO_FROM_121)
        assert scorer.scores[0] == 4
        game_id = scorer.game_id
        result, _ = scorer.capture_finish(lambda: scorer.keys(DOUBLE_TWO))
        assert post(api, "/php/finishGame.php", result) == {"success": True, "status": "duplicate", "players": 0}
        return game_id


def history_entry(api, game_id):
    """Read the recorded game by its browser-generated ID, independent of list order."""
    return next(row for row in php(api, "gameHistory")["games"] if row["id"] == game_id)


def download_backup(api):
    """Create and download an app ZIP through the same endpoint used by Advanced settings."""
    name = php(api, "database_backup", method="POST", form={"action": "create"})["backup"]["name"]
    response = api.get(BACKUPS, params={"action": "download", "file": name})
    assert response.ok and response.headers["content-type"] == "application/zip"
    return response.body()


def import_database(legacy, root, project, image):
    """Export the frozen fixture through a read-only account on its private Compose network."""
    password = secrets.token_hex(24)
    legacy("exec", "-T", "db", "sh", "-ec",
           'MYSQL_PWD="$(cat /run/dart-root/password)" exec mariadb -uroot',
           input=(f"CREATE USER 'fixture_reader'@'%' IDENTIFIED BY '{password}';\n"
                  "GRANT SELECT ON darts.* TO 'fixture_reader'@'%';\n").encode())
    env = os.environ | {
        "DARTSCORATOR_MIGRATION_USER": "fixture_reader",
        "DARTSCORATOR_MIGRATION_PASSWORD": password,
    }
    user = [] if os.name == "nt" else ["--user", f"{os.getuid()}:{os.getgid()}"]
    report = json.loads(subprocess.check_output(
        ["docker", "run", "--rm", *user, "--network", project + "_default",
         "--mount", f"type=bind,source={root},target=/migration",
         "-e", "DARTSCORATOR_MIGRATION_USER", "-e", "DARTSCORATOR_MIGRATION_PASSWORD",
         image, "migrate", "--host", "db", "--allow-plaintext",
         "--application-time-zone", "Europe/Berlin", "--database-time-zone", "UTC",
         "--backup", "/migration/source.jsonl", "--destination", "/migration/import.db"],
        env=env,
    ))
    assert report["promoted"] and report["integrity"] == {"sqlite": "ok", "foreignKeys": "ok"}
    assert report["tables"]["game_history"]["sourceRows"] == 1
    assert report["tables"]["tournaments"]["sourceRows"] == 1
    assert all(table["sourceRows"] == table["targetRows"] for table in report["tables"].values())


def verify_upgrade(browser, api, origin, root, project, importer_image, legacy, node, env):
    """Import a played legacy game and companion files, then verify restart, ZIPs and rollback."""
    players = [create_player(api, name) for name in ("Élodie 张 🎯", "Release scorer")]
    old_game = finish_game(browser, origin, api, players)
    historical = history_entry(api, old_game)
    tournament = post(api, "/php/tournament.php", {
        "action": "create", "name": "Packaged Upgrade Cup", "format": "single_elim",
        "boards": 1, "players": [{"id": player} for player in players], "pin": "2468",
    })["tournament"]["id"]
    slides = post(api, "/php/display_slides.php", {"slides": {"bracket": {"on": False, "seconds": 11}}})
    settings = php(api, "load_settings")
    wav = silent_wav()
    [sound] = php(api, "sounds", method="POST", multipart={
        "action": "upload", "sound": {"name": "release-cutover.wav", "mimeType": "audio/wav", "buffer": wav},
    })["saved"]
    asset = "/audio/events/library/" + sound
    (root / "legacy.zip").write_bytes(download_backup(api))
    with zipfile.ZipFile(root / "legacy.zip") as archive:
        assert "database.sql" in archive.namelist()
        assert archive.read("sound-library/" + sound) == wav
    import_database(legacy, root, project, importer_image)

    # Validate and publish the file as the unprivileged user in the shared application volume.
    legacy("cp", str(root / "import.db"), "web:/tmp/import.db")
    legacy("exec", "-T", "web", "sh", "-ec",
           "chmod 0600 /tmp/import.db && chown www-data:www-data /tmp/import.db")
    legacy("exec", "-T", "web", "runuser", "-u", "www-data", "--", "node",
           CORE + "/database/cli.js", "restore", "/tmp/import.db", DESTINATION)
    legacy("exec", "-T", "web", "rm", "/tmp/import.db")
    legacy("stop", "backup", "web", "db")
    env["DARTSCORATOR_SQLITE_MODE"] = "imported"
    node("up", "-d", "--wait", "--wait-timeout", "180", "--pull", "never")
    assert not legacy("ps", "-q", "db", capture_output=True).stdout.strip()
    node("exec", "-T", "web", "sh", "-ec", "! command -v php && ! command -v apache2 && ! command -v mariadb")
    assert history_entry(api, old_game) == historical
    assert php(api, "display_slides") == slides and api.get(asset).body() == wav
    assert php(api, "load_settings") == settings
    assert {row["id"]: row["name"] for row in php(api, "players")}[players[0]] == "Élodie 张 🎯"
    assert post(api, "/php/tournament.php", {
        "action": "unlock", "id": tournament, "pin": "2468",
    })["token"]
    print("Packaged cutover preserved scores, profiles, tournament PIN, settings and WAVs.", flush=True)

    node("cp", str(root / "legacy.zip"), "web:/tmp/legacy.zip")
    node("cp", str(root / "import.db"), "web:/tmp/import.db")
    node("exec", "-T", "web", "node", CORE + "/backup/cli.js", "convert-zip",
         "/tmp/legacy.zip", "/tmp/import.db", "/tmp/converted.zip")
    node("cp", "web:/tmp/converted.zip", str(root / "converted.zip"))
    php(api, "sounds", method="POST", form={"action": "delete", "file": sound})
    assert post(api, "/php/display_slides.php", {"reset": True}) != slides
    assert api.get(asset).status == 404
    assert php(api, "database_backup", method="POST", multipart={
        "action": "restore", "backup": {"name": "converted.zip", "mimeType": "application/zip",
                                        "buffer": (root / "converted.zip").read_bytes()},
    })["safety_backup"].startswith("before-restore-")
    assert api.get(asset).body() == wav and history_entry(api, old_game) == historical
    assert php(api, "display_slides") == slides

    new_game = finish_game(browser, origin, api, players, check_reconnect=True)
    recent = history_entry(api, new_game)
    receipt_scope = {"channel": "release-receipt"}
    receipt_press = {"action": "press", "key": "J", "press_id": "3" * 32}
    receipt = php(api, "remote_keys", method="POST", params=receipt_scope, form=receipt_press)
    assert receipt == {"ok": True, "id": 1}
    node("up", "-d", "--wait", "--wait-timeout", "180", "--force-recreate", "--no-deps", "web")
    assert history_entry(api, new_game) == recent
    assert php(api, "remote_keys", method="POST", params=receipt_scope, form=receipt_press) == receipt
    eventually(lambda: php(api, "database_backup"),
               lambda listing: listing["engine"] == "sqlite"
               and any(row["automatic"] and row["restorable"] for row in listing["backups"]),
               "automatic SQLite backup")
    (root / "post-cutover.zip").write_bytes(download_backup(api))
    with zipfile.ZipFile(root / "post-cutover.zip") as archive:
        database = archive.extract("database.sqlite3", root)
    with closing(sqlite3.connect(database)) as snapshot:
        assert {row[0] for row in snapshot.execute("SELECT game_id FROM game_history")} == {old_game, new_game}
    print("Converted ZIP restore, restart, scheduled backup and post-cutover backup passed.", flush=True)

    # Roll back only the listener. Imported mode keeps all reads and writes on the same SQLite file.
    legacy("up", "-d", "--wait", "--wait-timeout", "180", "--pull", "never", "--no-deps", "web")
    legacy("exec", "-T", "web", "sh", "-ec", "command -v apache2")
    assert not legacy("ps", "-q", "db", capture_output=True).stdout.strip()
    assert history_entry(api, new_game) == recent
    node("up", "-d", "--wait", "--wait-timeout", "180", "--pull", "never")
    assert history_entry(api, new_game) == recent
    print("Listener rollback and re-upgrade preserved the post-cutover game on the same port.", flush=True)


def main():
    """Extract the release ZIP, allocate an isolated project and always tear it down."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Local ZIP from scripts/package-docker-release.py")
    parser.add_argument("--importer-image", required=True, help="Locally built MariaDB import CLI image")
    args = parser.parse_args()
    project = "dartscorator-release-cutover-" + secrets.token_hex(5)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    env = {key: value for key, value in os.environ.items() if not key.startswith("COMPOSE_")}
    env.update(WEB_BIND="127.0.0.1", WEB_PORT=str(port),
               DARTSCORATOR_SQLITE_MODE="legacy", DARTSCORATOR_SQLITE_FILE="")
    origin = f"http://127.0.0.1:{port}"
    with TemporaryDirectory(prefix=project + "-") as directory, sync_playwright() as playwright:
        root = Path(directory)
        with zipfile.ZipFile(args.archive) as archive:
            for name in ("compose.yaml", "compose.legacy.yaml"):
                (root / name).write_bytes(archive.read(name))
        # Release smoke tests cover speech downloads. Use an offline initializer during data transfer.
        (root / "speech-fixture.yaml").write_text(
            'services:\n  tts-init:\n    entrypoint: ["sh", "-ec", "test -r /var/www/html/docker/install-tts.sh"]\n',
            encoding="utf-8",
        )

        def legacy(*command, **options):
            """Use the packaged MariaDB manifest for this fixture."""
            return compose_command(root, project, "compose.legacy.yaml", env, *command, **options)

        def node(*command, **options):
            """Use the packaged Node and SQLite manifest for this fixture."""
            return compose_command(root, project, "compose.yaml", env, *command, **options)

        browser = playwright.chromium.launch()
        api = playwright.request.new_context(base_url=origin)
        try:
            legacy("up", "-d", "--wait", "--wait-timeout", "180", "--pull", "never")
            verify_upgrade(browser, api, origin, root, project, args.importer_image, legacy, node, env)
        except Exception:
            for manifest in (legacy, node):
                manifest("logs", "--tail", "50")
            raise
        finally:
            browser.close()
            # Each manifest owns volumes the other may omit. Scope both removals to this project.
            legacy("down", "--volumes", "--remove-orphans")
            node("down", "--volumes", "--remove-orphans")


if __name__ == "__main__":
    main()
