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

"""Create a versioned Compose ZIP and optionally include a prebuilt image archive."""

import argparse
import hashlib
from pathlib import Path
import re
import zipfile


ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", default=(ROOT / "VERSION").read_text().strip())
    parser.add_argument("--image", default="ghcr.io/mmschneider/dartscorator")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--offline-images", type=Path, metavar="TAR")
    parser.add_argument("--architecture", choices=("amd64", "arm64"), default="amd64")
    args = parser.parse_args()

    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?", args.version):
        parser.error("expected a version such as 1.3.0 or 1.3.0-rc.1")
    if not re.fullmatch(r"ghcr\.io/[a-z0-9][a-z0-9.-]*/[a-z0-9][a-z0-9._-]*", args.image):
        parser.error("expected a lowercase GHCR path such as ghcr.io/owner/repository")
    if args.offline_images and not args.offline_images.is_file():
        parser.error("the offline image archive must be an existing file")

    source = ROOT / "docker" / "release"
    manifests = ("compose.yaml", "compose.legacy.yaml")
    readme = (ROOT / "docs" / "docker-install.md").read_text(encoding="utf-8")
    args.output.mkdir(parents=True, exist_ok=True)
    suffix = f"-offline-linux-{args.architecture}" if args.offline_images else ""
    archive = args.output / f"dartscorator-docker-{args.version}{suffix}.zip"

    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as package:
        for manifest in manifests:
            template = (source / (manifest + ".in")).read_text(encoding="utf-8")
            package.writestr(manifest, template.replace("@IMAGE@", args.image).replace("@VERSION@", args.version))
        package.writestr("README.md", readme)
        if args.offline_images:
            package.write(args.offline_images, "images.tar", compress_type=zipfile.ZIP_STORED)

    digest = hashlib.sha256()
    with archive.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    archive.with_suffix(".zip.sha256").write_text(
        f"{digest.hexdigest()}  {archive.name}\n", encoding="ascii", newline="\n"
    )
    print(archive)


if __name__ == "__main__":
    main()
