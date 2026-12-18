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

"""Back up, restore to a new path or export a local Vision 3 gameplay archive without web access."""

import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3


def copy_archive(source, destination):
    """Use SQLite's online backup API, including committed WAL data, without replacing an existing file."""
    with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("SELECT id FROM visits LIMIT 1")
        destination.touch(mode=0o600, exist_ok=False)
        with closing(sqlite3.connect(destination)) as output:
            db.backup(output, pages=128)
            if output.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise ValueError("Backup failed verification")


def export(source, folder):
    """Write a private, version-independent dataset from the same consistent database snapshot."""
    folder.mkdir(mode=0o700)
    snapshot = folder / "gameplay.sqlite3"
    copy_archive(source, snapshot)
    with (
        closing(sqlite3.connect(snapshot)) as db,
        (folder / "samples.jsonl").open("x", encoding="utf-8") as manifest,
    ):
        db.row_factory = sqlite3.Row
        for row in db.execute(
            "SELECT id,game,turn,player,kind,captured,image,metadata,original,labels,reason,split,revision,trained FROM visits"
        ):
            sample = dict(row)
            for field in ("metadata", "original", "labels"):
                sample[field] = json.loads(sample[field])
            manifest.write(json.dumps(sample) + "\n")
        for digest, raw in db.execute("SELECT hash,jpeg FROM images"):
            if hashlib.sha256(raw).hexdigest() != digest:
                raise ValueError("Invalid image digest")
            (folder / (digest + ".jpg")).write_bytes(raw)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("backup", "restore", "export"))
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    (export if args.action == "export" else copy_archive)(args.source, args.destination)
