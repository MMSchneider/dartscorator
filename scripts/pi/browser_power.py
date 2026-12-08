#!/usr/bin/env python3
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

"""Pass local power credentials to a managed browser without putting them in its arguments."""

import html
import os
import re
import secrets
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

POWER_DIR = Path("/var/lib/dartscorator/power")
TOKEN_PATTERN = re.compile(r"[0-9a-f]{64}")


def launch_page(url, profile, token):
    parts = urlsplit(url)
    if (parts.scheme not in ("http", "https")
            or parts.hostname not in ("localhost", "127.0.0.1", "::1")
            or not TOKEN_PATTERN.fullmatch(token)):
        return url
    fragment = "&".join(filter(None, (parts.fragment, f"dartscorator-power={token}")))
    destination = html.escape(urlunsplit(parts._replace(fragment=fragment)), quote=True)
    launch_file = profile / ".dartscorator-launch.html"
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=profile,
                                     prefix=".dartscorator-launch-", delete=False) as tmp:
        tmp.write(f'<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url={destination}">')
    Path(tmp.name).replace(launch_file)
    return launch_file.as_uri()


def kiosk_page(url, profile):
    try:
        token = (POWER_DIR / "kiosk-token").read_text(encoding="ascii").strip()
        return launch_page(url, profile, token)
    except (OSError, ValueError):
        return url


def run_desktop(command, profile):
    token = secrets.token_hex(32)
    request = POWER_DIR / "sessions" / token
    try:
        request.touch(mode=0o660, exist_ok=False)
    except OSError:
        return subprocess.call(command)

    try:
        try:
            request.chmod(0o660)
            command[-1] = launch_page(command[-1], profile, token)
        except (OSError, ValueError):
            return subprocess.call(command)

        # Signal only the browser process group created for this app profile.
        browser = subprocess.Popen(command, start_new_session=True)
        refresh_at = time.monotonic()
        while browser.poll() is None:
            if request.read_text(encoding="ascii").strip() == "close":
                try:
                    os.killpg(browser.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                return browser.wait()
            if time.monotonic() >= refresh_at:
                os.utime(request, None)
                refresh_at = time.monotonic() + 5
            time.sleep(0.25)
        return browser.returncode
    finally:
        request.unlink(missing_ok=True)


if __name__ == "__main__":
    print(kiosk_page(sys.argv[2], Path(sys.argv[1])))
