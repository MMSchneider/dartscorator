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
import os
import secrets
import sqlite3
import subprocess
import wave
from contextlib import closing
from decimal import Decimal
from io import BytesIO


def root_sql(stack, script):
    try:
        stack.compose(
            "exec", "-T", "db", "sh", "-ec",
            'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --default-character-set=utf8mb4 --binary-mode -uroot',
            input=script, capture_output=True,
        )
    except subprocess.CalledProcessError as error:
        raise AssertionError(error.stderr) from error


def legacy_dump(stack):
    return stack.compose(
        "exec", "-T", "db", "sh", "-ec",
        'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb-dump -uroot --single-transaction '
        "--hex-blob --skip-dump-date darts",
        capture_output=True,
    ).stdout


def verify_mariadb_import(stack, root):
    migration_directory = stack.path / "private-migration"
    migration_directory.mkdir(mode=0o700)
    password = secrets.token_hex(24)
    image = stack.project + "-import"
    source_args = [
        "--host", "db", "--allow-plaintext",
        "--application-time-zone", "Europe/Berlin", "--database-time-zone", "UTC",
    ]
    env = stack.env | {
        "DARTSCORATOR_MIGRATION_USER": "fixture_migration",
        "DARTSCORATOR_MIGRATION_PASSWORD": password,
    }

    def run(*args, expected=0):
        user = ["--user", f"{os.getuid()}:{os.getgid()}"] if os.name != "nt" else []
        result = subprocess.run(
            ["docker", "run", "--rm", *user, "--network", stack.project + "_default",
             "--mount", f"type=bind,source={migration_directory},target=/migration",
             "-e", "DARTSCORATOR_MIGRATION_USER", "-e", "DARTSCORATOR_MIGRATION_PASSWORD",
             image, *args], env=env, text=True, encoding="utf-8", capture_output=True,
        )
        report = json.loads(result.stdout)
        assert result.returncode == expected and report["ok"] == (expected == 0), (report, result.stderr)
        return report

    # Put test data through the real legacy SQL backup and restore path while preserving the original fixture.
    recording = BytesIO()
    with wave.open(recording, "wb") as wav:
        wav.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        wav.writeframes(b"\0\xff\0\x01" * 400)
    name_wav = recording.getvalue()
    root_sql(stack, f"""
        USE darts;
        INSERT INTO players (id, name, email, allTimeAverage, allTimeCheckoutQuote, created_at)
          VALUES (941, 'Élodie 张 🎯', '', 33.33, NULL, '2025-01-15 20:30:00');
        INSERT INTO players (id, name, email) VALUES (942, 'Fixture renamed', ''), (943, 'Fixture unrecorded', '');
        INSERT INTO player_name_audio VALUES
          (941, 'Élodie 张 🎯', 'af_heart', 'fixture', X'{name_wav.hex()}'),
          (942, 'Previous name', 'test-voice', 'old', X'{name_wav.hex()}');
        INSERT INTO active_games (game_key, state, updated_at)
          VALUES ('import-fixture', '{{"throws":[20,60],"legs":1,"sets":2}}', '2025-01-15 20:30:00');
    """)
    original = legacy_dump(stack)
    root_sql(stack, "CREATE DATABASE migration_clone; USE migration_clone;\n" + original)
    # The checked-in roster artifact repeats a primary key and has an invalid comment marker.
    roster_sql = (root / "sql/tables.sql").read_text(encoding="utf-8").replace("--MODIFY", "-- MODIFY")
    roster_sql = roster_sql.replace(
        "-- Indexes for table `players`\n--\nALTER TABLE `players`\n  ADD PRIMARY KEY (`id`);", "",
    )
    root_sql(stack, "CREATE DATABASE migration_roster; USE migration_roster;\n" + roster_sql)
    root_sql(stack, (root / "sql.txt.txt").read_text(encoding="utf-8").replace("`darts`", "`migration_history`"))
    root_sql(stack, f"CREATE USER 'fixture_migration'@'%' IDENTIFIED BY '{password}';\n" + "\n".join(
        f"GRANT SELECT ON `{name}`.* TO 'fixture_migration'@'%';"
        for name in ("darts", "migration_clone", "migration_roster", "migration_history")
    ))
    subprocess.run(
        ["docker", "build", "--quiet", "-f", "tools/mariadb-import/Dockerfile", "-t", image, "."],
        cwd=root, env=env, check=True,
    )
    try:
        report = run("migrate", "--backup", "/migration/source.jsonl", "--destination", "/migration/import.db",
                     *source_args)
        assert report["source"]["layout"] == "current" and report["promoted"]
        assert report["integrity"] == {"sqlite": "ok", "foreignKeys": "ok"}
        assert all(table["sourceRows"] == table["targetRows"] for table in report["tables"].values())
        assert len(report["tables"]) == 13 and report["tables"]["game_history"]["sourceRows"] > 5
        assert report["tournamentPinHashes"] and report["legacySessionsImported"] is False
        original_sqlite = (migration_directory / "import.db").read_bytes()
        dry_run = run("import", "--source", "/migration/source.jsonl", "--dry-run")
        assert dry_run["backupSha256"] == report["backupSha256"] and not dry_run["promoted"]
        failure = run("import", "--source", "/migration/source.jsonl", "--destination", "/migration/import.db",
                      expected=1)
        assert not failure["promoted"] and (migration_directory / "import.db").read_bytes() == original_sqlite
        clone = run("migrate", "--database", "migration_clone", "--backup", "/migration/clone.jsonl",
                    "--dry-run", *source_args)
        assert clone["backupSha256"] == report["backupSha256"]
        for database, layout in (("migration_roster", "legacy-profiles"), ("migration_history", "legacy-history")):
            older = run("migrate", "--database", database, "--backup", f"/migration/{database}.jsonl",
                        "--destination", f"/migration/{database}.db", *source_args)
            assert older["source"]["layout"] == layout and older["promoted"]
            assert "is_guest" in older["tables"]["players"]["defaultedColumns"]
            assert older["tables"]["game_settings"]["targetRows"] == 1
            assert older["tables"]["active_games"]["presentInSource"] is False

        source_stats = stack.sql("""
            SELECT s.game_id, s.player_id, s.game_average, s.checkout_quote, s.legs_won, s.sets_won
            FROM game_player_stats s ORDER BY s.id
        """)
        source_keys = stack.sql("SELECT game_id, tournament_id, tournament_match_id FROM game_history")
        hash_row = stack.sql("SELECT id, admin_pin_hash FROM tournaments ORDER BY id LIMIT 1")[0]
        with closing(sqlite3.connect((migration_directory / "import.db").as_uri() + "?mode=ro", uri=True)) as db:
            assert db.execute("SELECT id, name, email, allTimeAverage FROM players WHERE id = 941").fetchone() == (
                941, "Élodie 张 🎯", "", 3333,
            )
            assert db.execute("SELECT wav FROM player_name_audio WHERE player_id = 941").fetchone()[0] == name_wav
            state, updated = db.execute(
                "SELECT state, updated_at FROM active_games WHERE game_key = 'import-fixture'",
            ).fetchone()
            assert json.loads(state) == {"throws": [20, 60], "legs": 1, "sets": 2}
            assert updated == "2025-01-15 20:30:00"
            assert db.execute("""
                SELECT game_id, player_id, game_average, checkout_quote, legs_won, sets_won
                FROM game_player_stats ORDER BY id
            """).fetchall() == [
                (game, int(player), int(Decimal(average) * 1_000_000), int(Decimal(quote) * 100),
                 int(legs), int(sets))
                for game, player, average, quote, legs, sets in source_stats
            ]
            assert sorted(db.execute("SELECT game_id, tournament_id, tournament_match_id FROM game_history")) == sorted(
                (game, None if tournament == "NULL" else int(tournament), None if match == "NULL" else int(match))
                for game, tournament, match in source_keys
            )
            (imported_hash,) = db.execute(
                "SELECT admin_pin_hash FROM tournaments WHERE id = ?", (int(hash_row[0]),),
            ).fetchone()
            assert imported_hash == hash_row[1]
        stack.compose(
            "exec", "-T", "web", "php", "-r",
            "exit(password_verify('2468', stream_get_contents(STDIN)) ? 0 : 1);",
            input=imported_hash, capture_output=True,
        )
        assert legacy_dump(stack) == original, "The original database changed during import"
    finally:
        subprocess.run(["docker", "image", "rm", image], check=True, env=env)
    print("  Read-only migration preserved scored games and restored a SQL dump and two older schemas", flush=True)
