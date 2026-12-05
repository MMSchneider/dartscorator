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

"""Verify read-only legacy database import from a live stack and restored SQL dumps."""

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
    """Build the importer and check snapshot parity, preserved relationships and legacy schema defaults."""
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
    # Keep deletion and audio fixtures independent by using players from the scored knockout in these draws.
    root_sql(stack, """
        USE darts;
        SET @fixture_pin = (SELECT admin_pin_hash FROM tournaments ORDER BY id LIMIT 1);
        SET @fixture_alpha = (SELECT id FROM players WHERE name = 'ZZ Fixture Alpha');
        SET @fixture_bravo = (SELECT id FROM players WHERE name = 'ZZ Fixture Bravo');
        SET @fixture_guest_one = (SELECT id FROM players WHERE name = 'ZZ Fixture Guest One');
        SET @fixture_guest_two = (SELECT id FROM players WHERE name = 'ZZ Fixture Guest Two');
        INSERT INTO tournaments (id, name, format, status, boards, admin_pin_hash, settings, created_at)
          VALUES
            (1901, 'ZZ Swiss 🎯', 'swiss', 'running', 3, @fixture_pin, '{"format":"swiss","points_win":3,
              "match_settings":{"default":{"gameType":"501","gameFormat":"First to","numSets":1,"numLegs":3,
              "checkinRule":"Straight","checkoutRule":"Double"},"rounds":{"S2":{"gameType":"301","gameFormat":"First to",
              "numSets":1,"numLegs":1,"checkinRule":"Straight","checkoutRule":"Double"}}}}', '2025-01-15 20:30:00'),
            (1902, 'ZZ Newer league', 'round_robin', 'setup', 1, @fixture_pin, '{}', '2025-02-15 20:30:00'),
            (1903, 'ZZ Tied league', 'round_robin', 'setup', 1, @fixture_pin, '{}', '2025-02-15 20:30:00'),
            (1904, 'ZZ Older league', 'round_robin', 'aborted', 1, @fixture_pin, '{}', '2025-01-15 20:30:00'),
            (1905, 'ZZ Aborted cup', 'groups_ko', 'aborted', 2, @fixture_pin, '{}', '2025-03-15 20:30:00'),
            (1906, 'ZZ Double elimination', 'double_elim', 'setup', 2, @fixture_pin, '{}', '2025-01-20 20:30:00');
        INSERT INTO tournament_players (tournament_id, player_id, seed)
          VALUES
            (1901, @fixture_alpha, 1), (1901, @fixture_bravo, 2),
            (1904, @fixture_alpha, 1), (1904, @fixture_bravo, 2), (1904, @fixture_guest_one, 3), (1904, @fixture_guest_two, 4),
            (1905, @fixture_alpha, 1), (1905, @fixture_bravo, 2), (1905, @fixture_guest_one, 3), (1905, @fixture_guest_two, 4);
        INSERT INTO tournament_matches (id, tournament_id, stage, round, slot, status, settings, p1_id, p2_id, p2_ref, p2_from)
          VALUES
            (2911, 1901, 'S', 1, 1, 'finished', '{}', @fixture_alpha, @fixture_bravo, NULL, NULL),
            (2912, 1901, 'S', 1, 2, 'pending', '{}', NULL, NULL, NULL, NULL),
            (2913, 1901, 'S', 2, 1, 'running', '{}', @fixture_alpha, @fixture_bravo, 'S1', NULL),
            (2914, 1901, 'S', 2, 2, 'running', '{}', @fixture_bravo, @fixture_alpha, NULL, 2911),
            (2915, 1901, 'S', 2, 3, 'bye', '{}', @fixture_bravo, NULL, NULL, NULL);
        UPDATE tournament_matches SET winner_id = @fixture_alpha, p1_legs = 2, p2_legs = 1 WHERE id = 2911;
        UPDATE tournament_matches SET winner_id = @fixture_bravo WHERE id = 2915;
        UPDATE tournament_matches SET board = 1, claimed_by = 'fixture-active', claim_label = 'Fixture scorer',
          claim_expires = DATE_ADD(NOW(), INTERVAL 1 DAY) WHERE id = 2913;
        UPDATE tournament_matches SET board = 2, claimed_by = 'fixture-expired', claim_expires = '2025-01-01 00:00:00'
          WHERE id = 2914;
        UPDATE tournament_matches SET settings = JSON_EXTRACT(
          (SELECT settings FROM tournaments WHERE id = 1901), '$.match_settings.rounds.S2')
          WHERE id IN (2913, 2914);
        INSERT INTO tournament_board_clients (tournament_id, board_no, role, client_id, label, last_seen)
          VALUES
            (1901, 1, 'scorer', 'fixture-active', 'Fixture scorer', NOW()),
            (1901, 1, 'scorer', 'fixture-null', NULL, DATE_SUB(NOW(), INTERVAL 1 MINUTE)),
            (1901, 1, 'scorer', 'fixture-forgotten', 'Old scorer', '2000-01-01 00:00:00'),
            (1901, 2, 'keypad', 'fixture-offline', 'Offline keypad', '2000-01-01 00:00:00'),
            (1901, 2, 'keypad', 'fixture-accent', 'Éclair', NOW()),
            (1901, 2, 'keypad', 'fixture-alpha', 'Alpha keypad', NOW());
        -- Alpha and Bravo have identical totals. Bravo won their direct match.
        INSERT INTO tournament_matches (tournament_id, stage, round, slot, status, settings, p1_id, p2_id, winner_id, p1_legs, p2_legs)
          VALUES
            (1904, 'RR', 1, 1, 'finished', '{}', @fixture_bravo, @fixture_alpha, @fixture_bravo, 2, 1),
            (1904, 'RR', 1, 2, 'finished', '{}', @fixture_guest_one, @fixture_guest_two, @fixture_guest_one, 2, 1),
            (1904, 'RR', 2, 1, 'finished', '{}', @fixture_alpha, @fixture_guest_one, @fixture_alpha, 2, 1),
            (1904, 'RR', 2, 2, 'finished', '{}', @fixture_guest_two, @fixture_bravo, @fixture_guest_two, 2, 1),
            (1904, 'RR', 3, 1, 'finished', '{}', @fixture_alpha, @fixture_guest_two, @fixture_alpha, 2, 1),
            (1904, 'RR', 3, 2, 'finished', '{}', @fixture_bravo, @fixture_guest_one, @fixture_bravo, 2, 1),
            (1905, 'G2', 1, 1, 'pending', '{}', @fixture_guest_one, @fixture_guest_two, NULL, NULL, NULL),
            (1905, 'G1', 1, 1, 'finished', '{}', @fixture_bravo, @fixture_alpha, @fixture_bravo, 2, 1);
        INSERT INTO tournament_matches (tournament_id, stage, round, slot, settings, p1_ref, p2_ref)
          VALUES (1905, 'W', 1, 1, '{}', 'G1:1', 'G2:1'), (1905, '3', 1, 1, '{}', 'G1:2', 'G2:2');
        INSERT INTO tournament_matches (tournament_id, stage, round, slot, settings)
          VALUES
            (1906, 'W', 1, 1, '{}'), (1906, 'W', 2, 1, '{}'), (1906, 'L', 1, 1, '{}'),
            (1906, 'L', 2, 1, '{}'), (1906, 'F', 1, 1, '{}'), (1906, 'F', 2, 1, '{}');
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
            assert db.execute("SELECT COUNT(*) FROM tournament_matches WHERE scoring_claim IS NOT NULL").fetchone() == (0,)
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
