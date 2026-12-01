#!/usr/bin/env python3
"""Add the GPL-3.0-or-later notice to every first-party source file.

Usage:
    python scripts/add-license-headers.py            # add missing headers
    python scripts/add-license-headers.py --check    # list files without header, exit 1 if any
    python scripts/add-license-headers.py --dry-run  # show what would change

Files come from `git ls-files` (tracked plus untracked, not ignored), so build output,
node_modules and other ignored paths are never touched. Run it from anywhere inside the repository.
"""
import argparse
import os
import re
import subprocess
import sys

NOTICE_LINES = [
    "Dart Scorator - Your darts night, on the big screen.",
    "Copyright (C) 2026 Mike Schneider",
    "",
    "This program is free software: you can redistribute it and/or modify",
    "it under the terms of the GNU General Public License as published by",
    "the Free Software Foundation, either version 3 of the License, or",
    "(at your option) any later version.",
    "",
    "This program is distributed in the hope that it will be useful,",
    "but WITHOUT ANY WARRANTY; without even the implied warranty of",
    "MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the",
    "GNU General Public License for more details.",
    "",
    "You should have received a copy of the GNU General Public License",
    "along with this program.  If not, see <https://www.gnu.org/licenses/>.",
]
SPDX = "SPDX-License-Identifier: GPL-3.0-or-later"

# Directories (path prefixes) and files that are third-party, generated, data or documentation.
IGNORE_DIRS = {
    ".git", ".github", ".vscode", "vendor", "node_modules", "__pycache__", "dist", "logs",
    "data", "audio", "images", "docs", "trainingImages", "public/images",
    "js/lib",  # bundled third-party libraries
    "FireTV/gradle", "FireTV/dist",  # Gradle wrapper (Apache-2.0) and build output
}
IGNORE_NAMES = {"gradlew", "gradlew.bat"}

C_EXTS = {".js", ".cjs", ".mjs", ".ts", ".css", ".java", ".kt", ".c", ".cpp", ".h", ".ino", ".gradle"}
HASH_EXTS = {".py", ".sh", ".ps1", ".yml", ".yaml", ".conf", ".service", ".timer", ".properties",
             ".pro", ".in"}
HASH_NAMES = {".htaccess"}
HTML_EXTS = {".html", ".htm", ".xml"}
SQL_EXTS = {".sql"}
BAT_EXTS = {".bat", ".cmd"}
PHP_EXTS = {".php"}


def style_for(path):
    name = os.path.basename(path)
    lower = name.lower()
    ext = os.path.splitext(lower)[1]
    if lower.endswith(".min.js") or lower.endswith(".min.css"):
        return None
    if name in IGNORE_NAMES:
        return None
    if ext in PHP_EXTS or ext in C_EXTS:
        return "c"
    if ext in HASH_EXTS or lower in HASH_NAMES or lower.startswith("dockerfile"):
        return "hash"
    if ext in HTML_EXTS:
        return "html"
    if ext in SQL_EXTS:
        return "sql"
    if ext in BAT_EXTS:
        return "bat"
    return None


def block(prefix, start=None, end=None, nl="\n"):
    lines = [start] if start else []
    lines += [(prefix + line).rstrip() for line in NOTICE_LINES]
    if end:
        lines.append(end)
    return nl.join(lines) + nl + nl


def header_for(style, nl):
    if style == "c":
        return block(" * ", "/*", " */", nl)
    if style == "hash":
        return block("# ", nl=nl)
    if style == "sql":
        return block("-- ", nl=nl)
    if style == "bat":
        return block("REM ", nl=nl)
    return "<!-- " + SPDX + " -->" + nl


# Lines that must stay first in the file; the header goes right after them.
def keep_first(style, lines):
    count = 0
    if lines and lines[0].startswith("#!"):
        count = 1
    if style == "hash":
        while count < len(lines) and re.match(r"#\s*(syntax|escape)\s*=", lines[count]):
            count += 1
        if count and count < len(lines) and re.match(r"#.*coding[:=]\s*[-\w.]+", lines[count]):
            count += 1
    elif style == "c":
        if count < len(lines) and lines[count].lstrip().startswith("<?php"):
            count += 1
        elif count < len(lines) and lines[count].lstrip().lower().startswith("@charset"):
            count += 1
    elif style == "html":
        if count < len(lines) and re.match(r"\s*<\?xml", lines[count]):
            count += 1
        if count < len(lines) and re.match(r"\s*<!doctype", lines[count], re.I):
            count += 1
    elif style == "bat":
        if count < len(lines) and re.match(r"\s*@echo\s+off", lines[count], re.I):
            count += 1
    return count


def has_notice(text):
    head = "\n".join(text.splitlines()[:40])
    return "GNU General Public License" in head or "SPDX-License-Identifier" in head


def process(path, style, write):
    with open(path, "rb") as f:
        raw = f.read()
    bom = b"\xef\xbb\xbf" if raw.startswith(b"\xef\xbb\xbf") else b""
    try:
        text = raw[len(bom):].decode("utf-8")
    except UnicodeDecodeError:
        return False
    if not text.strip() or has_notice(text):
        return False

    nl = "\r\n" if "\r\n" in text else "\n"
    lines = text.splitlines(keepends=True)
    n = keep_first(style, [line.rstrip("\r\n") for line in lines])
    head = "".join(lines[:n])
    if head and not head.endswith("\n"):
        head += nl
    if path.lower().endswith(".php") and not any(l.lstrip().startswith("<?php") for l in lines[:n]):
        return False  # a header before the open tag would be sent to the browser
    header = header_for(style, nl)
    new_text = head + header + "".join(lines[n:])
    if write:
        with open(path, "wb") as f:
            f.write(bom + new_text.encode("utf-8"))
    return True


def repo_files():
    root = subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip()
    out = subprocess.check_output(
        ["git", "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], text=True)
    for rel in sorted(set(filter(None, out.split("\0")))):
        yield root, rel


def ignored(rel):
    return any(rel == d or rel.startswith(d + "/") for d in IGNORE_DIRS)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="only report files without a header; exit 1 if any")
    parser.add_argument("--dry-run", action="store_true", help="report what would change without writing")
    args = parser.parse_args()

    changed = []
    for root, rel in repo_files():
        path = os.path.join(root, rel)
        style = style_for(rel)
        if style is None or ignored(rel) or not os.path.isfile(path):
            continue
        if process(path, style, write=not (args.check or args.dry_run)):
            changed.append(rel)
            print(("Missing header: " if args.check else "Added header: ") + rel)

    print("\n%d file(s) %s." % (len(changed), "without header" if args.check else "updated"))
    return 1 if args.check and changed else 0


if __name__ == "__main__":
    sys.exit(main())
