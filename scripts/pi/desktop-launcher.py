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

"""Install or open the DartScorator launcher for a Linux desktop session."""

import configparser
import fcntl
import os
import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.error import URLError
from urllib.request import build_opener, ProxyHandler
from browser_power import run_desktop


ROOT = Path(__file__).resolve().parents[2]
HOME = Path.home()
DATA_HOME = Path(os.environ.get("XDG_DATA_HOME") or HOME / ".local/share")
CONFIG_HOME = Path(os.environ.get("XDG_CONFIG_HOME") or HOME / ".config")
FILENAME = "dartscorator.desktop"
MANAGED = "X-DartScorator-Launcher=true"
AUTOSTART_STATE = Path("/var/lib/dartscorator/update/desktop-autostart")
FULLSCREEN_STATE = AUTOSTART_STATE.with_name("desktop-fullscreen")


def flag_enabled(path):
    """Read the flag shared with the web process, including older files with a trailing newline."""
    try:
        return path.read_text(encoding="ascii").startswith("1")
    except OSError:
        return False


def desktop_directory():
    if shutil.which("xdg-user-dir"):
        desktop = subprocess.check_output(["xdg-user-dir", "DESKTOP"], text=True).strip()
        if desktop:
            return Path(desktop)
    return HOME / "Desktop"


def desktop_argument(value):
    value = str(value).replace("%", "%%")
    value = re.sub(r'([\\"$`])', r'\\\1', value)
    return '"' + value.replace("\\", "\\\\") + '"'


def configure_launcher(remove=False):
    desktop = desktop_directory()
    has_desktop = desktop != HOME and desktop.is_dir()
    desktop_installed = has_desktop or any(
        any(Path("/usr/share", session_dir).glob("*.desktop"))
        for session_dir in ("xsessions", "wayland-sessions")
    )
    if not desktop_installed and not remove:
        return
    data = (
        "[Desktop Entry]\n"
        "Type=Application\n"
        "Name=DartScorator\n"
        "Comment=Open DartScorator\n"
        f"Exec={desktop_argument(sys.executable)} {desktop_argument(Path(__file__).resolve())}\n"
        f"Icon={ROOT / 'images/dartscorator_icon.png'}\n"
        "Terminal=false\n"
        "Categories=Game;\n"
        f"{MANAGED}\n"
    )
    entries = [DATA_HOME / "applications" / FILENAME]
    if has_desktop:
        entries.append(desktop / FILENAME)
    startup_entry = CONFIG_HOME / "autostart" / FILENAME
    if remove:
        for flag in (AUTOSTART_STATE, FULLSCREEN_STATE):
            flag.unlink(missing_ok=True)
    if remove or AUTOSTART_STATE.parent.is_dir():
        entries.append(startup_entry)
    for entry in entries:
        if entry.exists() and MANAGED not in entry.read_text(encoding="utf-8"):
            print(f"Keeping existing launcher at {entry}")
            continue
        if remove:
            entry.unlink(missing_ok=True)
            continue
        entry.parent.mkdir(parents=True, exist_ok=True)
        contents = data
        if entry == startup_entry:
            contents = data.replace("\nIcon=", " --autostart\nIcon=", 1)
            # An existing launcher always opened fullscreen before the setting was separated.
            was_installed = AUTOSTART_STATE.is_file()
            for flag, default in ((AUTOSTART_STATE, "0"), (FULLSCREEN_STATE, "1" if was_installed else "0")):
                try:
                    with flag.open("x", encoding="ascii") as state:
                        state.write(default)
                except FileExistsError:
                    pass
                flag.chmod(0o664)
        entry.write_text(contents, encoding="utf-8")
        if entry.parent == desktop:
            entry.chmod(0o755)
            # GNOME desktop icons require launchers to be marked trusted in the user's session.
            bus = Path(f"/run/user/{os.getuid()}/bus")
            if shutil.which("gio") and bus.is_socket():
                subprocess.run(["gio", "set", "-t", "string", str(entry), "metadata::trusted", "true"],
                               env={**os.environ, "DBUS_SESSION_BUS_ADDRESS": f"unix:path={bus}"},
                               stderr=subprocess.DEVNULL, check=False)
    if not remove:
        print(f"DartScorator launcher installed in {desktop}" if has_desktop else
              "DartScorator launcher installed in the applications menu.")


def app_url():
    settings = (ROOT / ".env").read_text(encoding="utf-8") if (ROOT / ".env").is_file() else ""
    ports = re.findall(r"^WEB_PORT=([0-9]+)\s*$", settings, re.MULTILINE)
    port = ports[-1] if ports else "80"
    return f"http://localhost{':' + port if port != '80' else ''}/"


def fullscreen_command(desktop_id, command_line):
    browser_id = desktop_id.lower()
    command = shlex.split(command_line)
    if not command:
        return None
    if re.search(r"firefox|librewolf|waterfox", browser_id):
        family = "firefox"
    elif re.search(r"chromium|chrome|msedge|microsoft-edge|brave|vivaldi", browser_id):
        family = "chromium"
    else:
        return None

    # Use an app-specific profile so a running browser does not ignore the fullscreen flags.
    profile = DATA_HOME / "dartscorator" / "browser" / browser_id.removesuffix(".desktop")
    snap = next((arg for arg in command if arg.startswith("/snap/bin/")), None)
    if snap:
        profile = HOME / "snap" / Path(snap).name.split(".")[0] / "common" / "dartscorator"
    elif Path(command[0]).name == "flatpak":
        profile = HOME / ".var/app" / desktop_id.removesuffix(".desktop") / "data/dartscorator"
    profile.mkdir(parents=True, exist_ok=True, mode=0o700)
    command = [arg for arg in command if arg not in {"%u", "%U", "%f", "%F", "%i", "%c", "%k", "@@", "@@u", "--file-forwarding"}]
    if family == "firefox":
        return [*command, "--no-remote", "--profile", str(profile), "--kiosk", app_url()], profile
    return ([*command, f"--user-data-dir={profile}", "--disable-background-mode", "--no-first-run",
             "--start-fullscreen", "--new-window", app_url()], profile)


def default_browser():
    try:
        from gi.repository import Gio
    except ImportError:
        Gio = None
    app = Gio.AppInfo.get_default_for_uri_scheme("http") if Gio else None
    if app:
        return app.get_id() or "", app.get_commandline() or ""
    if shutil.which("xdg-mime"):
        result = subprocess.run(["xdg-mime", "query", "default", "x-scheme-handler/http"],
                                capture_output=True, text=True, check=False)
        desktop_id = result.stdout.strip()
        if desktop_id and Path(desktop_id).name == desktop_id:
            data_dirs = (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":")
            for directory in (DATA_HOME, *map(Path, data_dirs), Path("/var/lib/snapd/desktop")):
                entry = directory / "applications" / desktop_id
                if entry.is_file():
                    desktop_file = configparser.ConfigParser(interpolation=None, strict=False)
                    desktop_file.read(entry, encoding="utf-8")
                    return desktop_id, desktop_file.get("Desktop Entry", "Exec", fallback="")
    return "", ""


def open_app():
    """Open the selected desktop browser mode, retaining the dedicated browser profile in fullscreen."""
    opener = build_opener(ProxyHandler({}))
    try:
        with opener.open(app_url(), timeout=3):
            pass
    except (OSError, URLError):
        subprocess.run(["bash", "-c", '''
            for ((attempt=0; attempt<30; attempt++)); do
                if docker info >/dev/null 2>&1; then break; fi
                sleep 1
            done
            source "$1"
            pi_start_compose docker
        ''', "desktop-launcher",
                        str(Path(__file__).with_name("compose-lifecycle.sh"))], cwd=ROOT, check=True)
    launch = fullscreen_command(*default_browser()) if flag_enabled(FULLSCREEN_STATE) else None
    if not launch:
        os.execlp("xdg-open", "xdg-open", app_url())
    command, profile = launch
    # A second invocation must not replace the live session's browser grant.
    with (profile / ".dartscorator-launch.lock").open("a", encoding="ascii") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        sys.exit(run_desktop(command, profile))


def desktop_autostart():
    """Start and open the desktop app only when the login flag is enabled."""
    if flag_enabled(AUTOSTART_STATE):
        open_app()


if __name__ == "__main__":
    if sys.argv[1:] in (["--install"], ["--remove"]):
        configure_launcher(remove=sys.argv[1] == "--remove")
    elif sys.argv[1:] == ["--autostart"]:
        desktop_autostart()
    else:
        open_app()
