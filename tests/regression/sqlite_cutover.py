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

"""Verify installed SQLite, app archives, sound and launcher workflows on the public Compose port."""

import hashlib
import json
import subprocess
import zipfile
from io import BytesIO

from playwright.sync_api import expect

from integrations import silent_wav, verify_tournament, verify_vision_and_bridge
from node_web import sqlite_fixture_query, verify_tournament_mail
from support import eventually, json_request, php, post


BACKUPS = "/php/database_backup.php"
INSTALLED = "/var/lib/dartscorator-core/installed.db"
SCORE = "/php/audio/announceScoreAI.php"
SPEAKER = "/php/audio/announceScoreWAV.php"
POWER = "/php/power.php"


def automatic_names(api):
    """Wait for the embedded daily schedule to publish its verified archive."""
    result = eventually(
        lambda: php(api, "database_backup"),
        lambda value: any(row.get("restorable") and row["automatic"] for row in value["backups"]),
        "Scheduled SQLite app backup",
        timeout=30,
    )
    assert result["engine"] == "sqlite"
    return [row["name"] for row in result["backups"] if row.get("restorable") and row["automatic"]]


def open_installed(stack, api_factory, mode, database=INSTALLED):
    """Recreate only the disposable web service and connect to its new published port."""
    stack.env["DARTSCORATOR_SQLITE_MODE"] = mode
    stack.env["DARTSCORATOR_SQLITE_FILE"] = database
    stack.compose("up", "-d", "--no-deps", "--force-recreate", "--wait", "--wait-timeout", "45", "web")
    origin = stack.origin
    api = api_factory.new_context(base_url=origin)
    eventually(lambda: api.get("/api/health").status, lambda status: status == 200, "Bundled SQLite listener")
    return origin, api


def install_hardware_fixtures(stack):
    """Provide deterministic local actors inside the disposable container. Nothing calls a host power command."""
    stack.compose(
        "exec", "-T", "web", "sh", "-ec",
        """
        install -d -o www-data -g www-data /run/dartscorator-power/sessions /tmp/fixture-voices
        install -o www-data -g www-data -m 0660 /dev/null /run/dartscorator-power/request
        printf '%064d\n' 1 > /run/dartscorator-power/kiosk-token
        printf '%064d\n' 2 > /run/dartscorator-power/sessions/$(printf '%064d' 2)
        chown www-data:www-data /run/dartscorator-power/sessions/*
        chmod 0660 /run/dartscorator-power/sessions/*
        chmod 0644 /run/dartscorator-power/kiosk-token
        touch /tmp/fixture-voices/de_DE-thorsten-high.onnx /tmp/fixture-voices/de_DE-thorsten-high.onnx.json
        touch /tmp/fixture-voices/en_US-ryan-high.onnx /tmp/fixture-voices/en_US-ryan-high.onnx.json
        mkdir -p /tmp/fixture-kokoro/runtime/bin
        touch /tmp/fixture-kokoro/kokoro-v1.0.int8.onnx /tmp/fixture-kokoro/voices-v1.0.bin
        cat > /tmp/fixture-piper <<'SH'
#!/bin/sh
set -eu
test "$1" = -m && test "$3" = -f
cat > /tmp/fixture-piper-text
cp /var/www/html/audio/packs/classic/scores/0.wav "$4"
SH
        cat > /tmp/fixture-kokoro/runtime/bin/python <<'SH'
#!/bin/sh
set -eu
test "${1##*/}" = synthesize-kokoro.py && test "$4" = bm_george
printf '%s\n' "$5" > /tmp/fixture-kokoro-input
cat >> /tmp/fixture-kokoro-input
cp /var/www/html/audio/packs/classic/scores/0.wav "$6"
SH
        cat > /usr/local/bin/play <<'SH'
#!/bin/sh
set -eu
test -r "$1"
printf '%s\n' "$@" >> /tmp/fixture-play-args
case "$1" in */slow-fixture.wav) exec sleep 20 ;; esac
SH
        cat > /usr/local/bin/amixer <<'SH'
#!/bin/sh
set -eu
test "$2" = -c && test "$3" = 2
case "$4" in
    scontrols) printf "Simple mixer control 'PCM',0\nSimple mixer control 'Master',0\n" ;;
    get) printf 'Front Left: Playback 80 [%s%%]\n' "$(cat /tmp/fixture-mixer)" ;;
    set)
        test "$5" = Master && test "$7" = unmute
        printf '%s' "${6%?}" > /tmp/fixture-mixer
        printf 'Front Left: Playback 80 [%s]\n' "$6"
        ;;
esac
SH
        chmod 0755 /tmp/fixture-piper /tmp/fixture-kokoro/runtime/bin/python /usr/local/bin/play /usr/local/bin/amixer
        printf 80 > /tmp/fixture-mixer
        chmod 0666 /tmp/fixture-mixer
        """,
    )


def verify_commentary_synthesis(api, stack):
    """Generate both local providers and reuse a WAV under its legacy cache key."""
    config = json_request(api, "/commentary-api/config")
    voices = {voice["id"]: voice for voice in config["voices"]}
    assert len(voices) == 6 and all(voice["available"] for voice in voices.values()), voices
    german = "de_DE-thorsten-high"
    revision = stack.compose(
        "exec", "-T", "web", "stat", "-Lc", "%n:%Y:%s",
        "/tmp/fixture-piper", f"/tmp/fixture-voices/{german}.onnx", f"/tmp/fixture-voices/{german}.onnx.json",
        capture_output=True,
    ).stdout
    revision = "|".join(part.rsplit("/", 1)[-1] for part in revision.splitlines())
    assert voices[german]["revision"] == revision
    text = "Was fuer ein Wurf!"
    seed = json.dumps([text, "de", "piper", german, revision, german, "pcm-wav-v1"], separators=(",", ":"))
    key = hashlib.sha256(seed.encode()).hexdigest()
    stack.compose(
        "exec", "-T", "web", "runuser", "-u", "www-data", "--", "cp",
        "/var/www/html/audio/packs/classic/scores/0.wav", f"/var/www/html/data/commentary/{key}.wav",
    )
    cached = post(api, "/commentary-api/cached", {
        "texts": [text], "voice": german, "language": "de", "revision": config["revision"],
    })
    assert cached["cached"] and cached["url"] == f"commentary-api/audio/{key}.wav"
    for provider, voice in [("piper", "en_US-ryan-high"), ("kokoro", "bm_george")]:
        job = post(api, "/commentary-api/jobs", {
            "kind": "preview", "text": "Commentary fixture.", "voice": voice, "language": "en",
        }, status=202)
        done = eventually(
            lambda: json_request(api, "/commentary-api/jobs/" + job["id"]),
            lambda result: result["state"] in {"completed", "failed"},
            "Bundled commentary " + provider,
        )
        assert done["state"] == "completed" and done["provider"] == provider, done
        wav = api.get("/" + done["url"])
        assert wav.ok and wav.body()[:4] == b"RIFF"
        assert api.head("/" + done["url"]).headers["content-length"] == str(len(wav.body()))
    assert stack.compose("exec", "-T", "web", "cat", "/tmp/fixture-kokoro-input", capture_output=True
                         ).stdout.splitlines() == ["en-gb", "Commentary fixture."]
    print("  Node commentary generated Piper and Kokoro WAVs and reused the legacy cache key", flush=True)


def verify_hardware_routes(browser, origin, api, stack):
    """Drive the normal Sound tab and confirm that the HTTP adapters speak both host protocols."""
    install_hardware_fixtures(stack)
    verify_commentary_synthesis(api, stack)
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        page.goto("/settings.html", wait_until="domcontentloaded")
        page.locator("#tab-sounds").click()
        expect(page.locator("#sound-name-tts")).to_have_value("piper")
        with page.expect_response(lambda response: response.url == origin + "/php/sounds.php"
                                  and response.request.method == "POST") as uploaded:
            page.locator("#sound-library-upload").set_input_files({
                "name": "slow-fixture.wav", "mimeType": "audio/wav", "buffer": silent_wav(),
            })
        assert uploaded.value.ok, uploaded.value.text()
        assert uploaded.value.json()["saved"] == ["slow-fixture.wav"]
        with page.expect_response(lambda response: response.url == origin + "/php/sounds.php"
                                  and response.request.method == "POST") as changed:
            page.locator('input[name="sound-output"][value="server"]').check()
        assert changed.value.ok and changed.value.json()["output"] == "server"
        assert changed.value.json()["mixer"] == {"available": True, "card": 2, "control": "Master", "volume": 80}
        mixer = php(api, "sounds", method="POST", form={"action": "mixer_volume", "volume": "42"})
        assert mixer["mixer"]["volume"] == 42
        x01 = php(api, "sounds", method="POST", form={
            "action": "x01_sound", "events[bust]": "0", "player_names": "1", "score_mode": "AI", "volume": "50",
        })
        assert x01["x01_sound"] == {"score_mode": "AI", "player_names": True, "muted_events": ["bust"]}
        assert x01["volume"] == 50 and x01["caller"]["id"] == "classic"
        assert next(row for row in x01["events"] if row["id"] == "bust")["selected"] == "library:legacy-bust-fixture.wav"
        invalid = php(api, "sounds", method="POST", status=400, multipart={
            "action": "upload", "sound": {"name": "invalid.wav", "mimeType": "audio/wav", "buffer": b"invalid"},
        })
        assert "not a wav file" in invalid["error"]
        assert php(api, "sounds", method="POST", status=400, form={
            "action": "score_tts_voice", "voice": "af_heart",
        })["error"] == "Choose a voice from the selected engine."
        configured = php(api, "sounds", method="POST", form={"action": "score_tts_voice", "voice": "de_DE-thorsten-high"})
        assert configured["score_tts_voice"] == "de_DE-thorsten-high"

        assert api.post(SCORE, form={"text": "bad\x01text"}).status == 400
        assert api.get(SCORE, params={"clip": "../invalid"}).status == 404
        zero = php(api, "audio/announceScoreAI", method="POST", form={"text": " 0 "})
        assert zero["text"] == "Keine Punkte!" and zero["engine"] == "Piper"
        assert zero["voice"] == "Thorsten · German" and zero["generation_ms"] >= 0
        clip = api.get("/" + zero["file"])
        head = api.head("/" + zero["file"])
        assert clip.ok and clip.body().startswith(b"RIFF")
        assert head.ok and not head.body()
        assert head.headers["content-length"] == str(len(clip.body()))
        assert php(api, "audio/announceScoreWAV", method="POST", form={"file": zero["file"]}) == {
            "success": "Audio played successfully",
        }
        assert stack.compose("exec", "-T", "web", "cat", "/tmp/fixture-piper-text", capture_output=True).stdout.strip() == "Keine Punkte!"

        name = "SQLite speaker fixture"
        voice = "en_US-ryan-high"
        preview = post(api, "/php/player_name_audio.php", {"action": "preview", "name": name, "voice": voice})
        player = post(api, "/php/players.php", {"name": name, "voice": voice, "preview": preview["preview"]})["id"]
        player_clip = f"php/player_name_audio.php?id={player}&wav=1"
        assert api.post(SPEAKER, form={"file": player_clip}).json()["success"]
        assert api.post(SPEAKER, form={"file": player_clip.replace(str(player), "999999999")}).status == 404
        assert api.post(SPEAKER, form={"file": "audio/../LICENSE"}).json() == {"error": "File not found"}

        playback = "a" * 32
        page.evaluate(
            """({ route, id }) => {
                window.fixturePlayback = fetch(route, {
                    method: "POST",
                    body: new URLSearchParams({ file: "audio/events/library/slow-fixture.wav", playback_id: id }),
                }).then(response => response.json());
            }""",
            {"route": SPEAKER, "id": playback},
        )
        stack.compose("exec", "-T", "web", "timeout", "8", "sh", "-c",
                      "until grep -q slow-fixture.wav /tmp/fixture-play-args; do sleep .1; done")
        assert api.post(SPEAKER, form={"action": "stop", "playback_id": playback}).json() == {"cancelled": True}
        assert page.evaluate("window.fixturePlayback") == {"cancelled": True}
        assert api.post(SPEAKER, form={"file": zero["file"], "playback_id": playback}).json() == {"cancelled": True}
        args = stack.compose("exec", "-T", "web", "cat", "/tmp/fixture-play-args", capture_output=True).stdout
        assert "vol\n0.2500" in args

    kiosk = "1".zfill(64)
    desktop = "2".zfill(64)
    headers = {"Origin": origin, "X-DartScorator-Power": kiosk}
    assert api.get(POWER).status == 405
    assert api.post(POWER, data={"action": "status"}, headers=headers | {"Origin": "http://example.test"}).status == 403
    assert api.post(POWER, data={"action": "status"}, headers=headers | {"X-DartScorator-Power": "b" * 64}).status == 403
    assert api.post(POWER, data={"action": "status"}, headers=headers).json() == {"managed": True, "poweroff": True}
    stack.compose("exec", "-T", "web", "touch", "/run/dartscorator-power/sessions/" + desktop)
    assert api.post(POWER, data={"action": "close"}, headers=headers | {"X-DartScorator-Power": desktop}).json() == {"success": True}
    assert stack.compose("exec", "-T", "web", "cat", "/run/dartscorator-power/sessions/" + desktop,
                         capture_output=True).stdout == "close\n"
    assert api.post(POWER, data={"action": "close"}, headers=headers).json() == {"success": True}
    assert api.post(POWER, data={"action": "poweroff"}, headers=headers).status == 409
    request = stack.compose("exec", "-T", "web", "cat", "/run/dartscorator-power/request", capture_output=True).stdout
    assert request.strip().split()[1] == "close-kiosk"
    print("  SQLite Sound tab, legacy WAV migration, local TTS, speaker stop, ALSA and launcher file adapters passed", flush=True)


def verify_public_web(browser, origin, api, stack, records_reference):
    """Check assets, display records and the proxied hardware services on the Node listener."""
    stack.compose("exec", "-T", "web", "sh", "-ec",
                  "! command -v php && ! command -v apache2 && ! command -v mariadb")
    root = api.get("/")
    assert root.ok and "text/html" in root.headers["content-type"]
    asset = api.get("/js/game.js")
    assert asset.ok and asset.headers["cache-control"] == "no-cache" and asset.headers["etag"]
    assert api.get("/js/game.js", headers={"If-None-Match": asset.headers["etag"]}).status == 304
    wav = api.get("/audio/packs/classic/scores/0.wav", headers={"Range": "bytes=0-11"})
    assert wav.status == 206 and wav.body()[:4] == b"RIFF"
    assert wav.headers["content-range"].startswith("bytes 0-11/")
    assert api.get("/api/health").headers["cache-control"] == "no-store"
    for path in ("/.env", "/data/mail_settings.json", "/data/commentary_settings.json",
                 "/data/database_backups/", "/data/commentary/", "/src/server/app.ts", "/sql/schema.sql",
                 "/private-migration/import.db", "/package.json", "/commentary/server.js", "/php/lib/db.php",
                 "/audio/events/library/.restore-sounds-test/private.wav"):
        assert api.get(path).status == 403, path
    assert api.get("/php/getAllGames.php").status == 410
    assert api.get("/php/game_settings_schema.php").status == 404
    for params, reference in records_reference:
        actual = php(api, "display_records", params=params)
        del actual["server_time"]
        assert actual == reference, (params, actual, reference)
    with browser.new_context(base_url=origin) as context:
        page = context.new_page()
        with page.expect_response(lambda response: "/php/display_records.php" in response.url) as records:
            page.goto("/display.html?view=records", wait_until="domcontentloaded")
        assert records.value.ok and records.value.json()["club"]["games"]
    verify_vision_and_bridge(browser, origin, api, stack, public_keyserver=True)
    print("  Node public listener served and revalidated assets, protected private files and matched PHP display records", flush=True)


def display_records_reference(api):
    """Capture the PHP display responses before the parity tests change the disposable source rows."""
    records_reference = []
    for params in ({}, {"players": "1,2,2,999999"}, {"names": "éLODIE 张 🎯"}):
        reference = php(api, "display_records", params=params)
        del reference["server_time"]
        records_reference.append((params, reference))
    return records_reference


def verify_sqlite_cutover(browser, api_factory, stack, records_reference):
    """Run both installed modes through the same Compose project and preserve the original source database."""
    try:
        stack.compose("exec", "-T", "web", "env", "DARTSCORATOR_SQLITE_MODE=imported",
                      "DARTSCORATOR_SQLITE_FILE=/var/lib/dartscorator-core/absent.db",
                      "/usr/local/bin/dartscorator-web", capture_output=True)
    except subprocess.CalledProcessError as error:
        assert "Install the validated SQLite import" in error.stderr
    else:
        raise AssertionError("Imported mode started with a missing SQLite file")
    stack.compose(
        "exec", "-T", "web", "sh", "-ec",
        """
        umask 077
        staged=$(mktemp /var/lib/dartscorator-core/.import-test.XXXXXX)
        trap 'rm -f -- "$staged"' EXIT
        install -o www-data -g www-data -m 0600 /var/www/html/private-migration/import.db "$staged"
        runuser -u www-data -- node /opt/dartscorator/core/dist/core/src/database/cli.js restore "$staged" "$1"
        """, "cutover-fixture", INSTALLED,
    )
    stack.compose(
        "exec", "-T", "web", "sh", "-ec",
        """
        install -d -o www-data -g www-data /var/www/html/audio/events/bust
        install -o www-data -g www-data /var/www/html/audio/packs/classic/scores/0.wav \
            /var/www/html/audio/events/bust/legacy-bust-fixture.wav
        runuser -u www-data -- node -e '
            const fs = require("node:fs");
            const path = "/var/www/html/data/sound_settings.json";
            const sound = JSON.parse(fs.readFileSync(path));
            delete sound._library_migrated;
            sound.bust = "legacy-bust-fixture.wav";
            sound._caller = "classic";
            sound._name_tts_engine = "piper";
            sound._output = "auto";
            fs.writeFileSync(path, JSON.stringify(sound));
        '
        """,
    )
    stack.env["REGRESSION_PIPER_BIN"] = "/tmp/fixture-piper"
    stack.env["REGRESSION_PIPER_MODEL_DIR"] = "/tmp/fixture-voices"
    stack.env["REGRESSION_KOKORO_TTS_DIR"] = "/tmp/fixture-kokoro"
    origin, api = open_installed(stack, api_factory, "imported")
    names = automatic_names(api)
    assert len(names) == 1
    stack.build_node_listener()
    origin, api = open_installed(stack, api_factory, "imported")
    assert automatic_names(api) == names
    verify_public_web(browser, origin, api, stack, records_reference)
    assert api.get("/php/getAllGames.php").status == 410
    assert api.get("/data/database_backups/" + names[0]).status == 403
    assert any(row["name"] == "Élodie 张 🎯" for row in php(api, "players"))
    assert php(api, "gameHistory")["games"]
    assert post(api, "/php/tournament.php", {"action": "unlock", "id": 1901, "pin": "2468"})["expires_in"] == 1800
    assert php(api, "remote_keys", method="POST", params={"channel": "installed-fixture"},
               form={"action": "press", "key": "J"}) == {"ok": True, "id": 1}
    old_sql = next((row for row in php(api, "database_backup")["backups"] if not row["restorable"]), None)
    assert old_sql and old_sql["convertible"] and api.get(BACKUPS, params={"action": "download", "file": old_sql["name"]}).ok
    migrated = php(api, "database_backup", method="POST", form={"action": "restore_stored", "file": old_sql["name"]})
    assert any("Migrated the legacy SQL backup to SQLite" in notice for notice in migrated["notices"])
    assert php(api, "database_backup", method="POST",
               form={"action": "restore_stored", "file": migrated["safety_backup"]})["success"]
    verify_hardware_routes(browser, origin, api, stack)

    player = post(api, "/php/players.php", {"name": "SQLite backup fixture", "email": ""})["id"]
    sound = silent_wav()
    [sound_name] = php(api, "sounds", method="POST", multipart={
        "action": "upload", "sound": {"name": "sqlite-backup-tone.wav", "mimeType": "audio/wav", "buffer": sound},
    })["saved"]
    saved_slides = post(api, "/php/display_slides.php", {"slides": {"bracket": {"on": False, "seconds": 11}}})
    asset = "/audio/events/library/" + sound_name
    with browser.new_context(base_url=origin, accept_downloads=True) as context:
        page = context.new_page()
        page.goto("/settings.html", wait_until="domcontentloaded")
        page.locator("#database-backup-create").wait_for(state="attached")
        # The Backup tab is driven by the existing settings view on the installed public origin.
        page.locator("#tab-advanced").click()
        with page.expect_download() as downloaded:
            page.locator("#database-backup-create").click()
        name = downloaded.value.suggested_filename
        content = downloaded.value.path().read_bytes()
        with zipfile.ZipFile(BytesIO(content)) as archive:
            assert archive.testzip() is None
            assert {"database.sqlite3", "manifest.json", "sound-settings.json", "app-settings.json"} <= set(archive.namelist())
            assert archive.read("sound-library/" + sound_name) == sound
        post(api, "/php/update_player.php", {"id": player, "name": "Changed backup fixture", "email": ""})
        php(api, "sounds", method="POST", form={"action": "delete", "file": sound_name})
        assert api.get(asset).status == 404
        post(api, "/php/display_slides.php", {"reset": True})
        with page.expect_response(lambda response: response.url == origin + BACKUPS
                                  and response.request.method == "POST") as restored:
            page.locator(f'[data-restore-backup="{name}"]').click()
            page.get_by_role("dialog").get_by_role("button", name="Restore", exact=True).click()
        assert restored.value.ok
        assert restored.value.json()["safety_backup"].startswith("before-restore-")
        expect(page.locator("#database-backup-message")).to_contain_text("Backup restored")
        assert api.get(asset).body() == sound
        assert php(api, "display_slides") == saved_slides
        assert next(row for row in php(api, "players") if row["id"] == player)["name"] == "SQLite backup fixture"
        uploaded = php(api, "database_backup", method="POST", multipart={
            "action": "restore", "backup": {"name": name, "mimeType": "application/zip", "buffer": content},
        })
        assert uploaded["success"]
    assert stack.sql("SELECT id FROM players WHERE name IN ('SQLite backup fixture', 'Changed backup fixture')") == []

    # The installed API is independent of the legacy server. Recreate it once per mode with MariaDB stopped.
    stack.compose("stop", "db")
    reopened_origin, reopened = open_installed(stack, api_factory, "imported")
    assert automatic_names(reopened) == names
    assert any(row["id"] == player for row in php(reopened, "players"))
    # Scoring loads the commentary catalog. Run the board scenarios after the local voice fixtures.
    tid, token = verify_tournament(browser, reopened_origin, reopened, stack, query=lambda sql: sqlite_fixture_query(stack, sql))
    verify_tournament_mail(browser, reopened_origin, reopened, stack, tid, token)
    _, fresh = open_installed(stack, api_factory, "fresh", "/var/lib/dartscorator-core/fresh.db")
    assert len(automatic_names(fresh)) == 1
    assert php(fresh, "players") == []
    assert post(fresh, "/php/players.php", {"name": "Fresh SQLite player", "email": ""})["success"]
    assert php(fresh, "tournament", params={"action": "list"}) == {"tournaments": []}
    print("  Installed SQLite passed imported and fresh startup, daily backups, browser download and restore, and operation with MariaDB stopped", flush=True)
