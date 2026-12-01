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

"""Read-only USB inventory and standard V4L2 camera controls."""
from __future__ import annotations

import re
import subprocess
import uuid
from pathlib import Path


def v4l2(device: str, *args: str) -> str:
    try:
        result = subprocess.run(
            ["v4l2-ctl", "--device", device, *args], capture_output=True, text=True, timeout=3, check=True,
        )
    except subprocess.CalledProcessError as exc:
        raise ValueError(exc.stderr.strip() or "V4L2 rejected the request") from exc
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError("Unable to communicate with the V4L2 camera") from exc
    return result.stdout


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


USB_FIELDS = {
    "vid": "idVendor", "pid": "idProduct", "manufacturer": "manufacturer",
    "product": "product", "serial": "serial", "revision": "bcdDevice",
}


def usb_metadata(video: Path) -> dict | None:
    target = (video / "device").resolve()
    usb = next((parent for parent in (target, *target.parents) if (parent / "idVendor").is_file()), None)
    if usb is None:
        return None
    metadata = {key: read_text(usb / field) for key, field in USB_FIELDS.items()}
    metadata.update({
        "topology": usb.name, "bus": read_text(usb / "busnum"), "address": read_text(usb / "devnum"),
        "interfaces": [
            {key: read_text(interface / field) for key, field in (
                ("number", "bInterfaceNumber"), ("class", "bInterfaceClass"),
                ("subclass", "bInterfaceSubClass"), ("protocol", "bInterfaceProtocol"),
            )}
            for interface in sorted(usb.glob(f"{usb.name}:*"))
        ],
        "extension_units": [],
    })
    try:
        descriptors = (usb / "descriptors").read_bytes()
    except OSError:
        return metadata
    video_control = False
    offset = 0
    while offset + 2 <= len(descriptors):
        size, kind = descriptors[offset:offset + 2]
        if size < 2 or offset + size > len(descriptors):
            break
        descriptor = descriptors[offset:offset + size]
        if kind == 4:
            video_control = size >= 9 and descriptor[5:7] == b"\x0e\x01"
        if video_control and kind == 0x24 and size >= 22 and descriptor[2] == 6:
            metadata["extension_units"].append({
                "unit": descriptor[3], "guid": str(uuid.UUID(bytes_le=descriptor[4:20])),
                "controls": descriptor[20],
            })
        offset += size
    return metadata


def capture_endpoint(info: str) -> bool:
    device_caps = re.split(r"^\s*Device Caps\s*:", info, maxsplit=1, flags=re.M)
    caps = device_caps[-1].split("Media Driver Info", 1)[0]
    return bool(re.search(r"^\s*Video Capture(?: Multiplanar)?\s*$", caps, re.M))


def parse_modes(output: str) -> list[dict]:
    modes = []
    pixel_format = None
    mode = None
    for line in output.splitlines():
        format_match = re.search(r"\[\d+\]\s*:\s*'(.{4})'", line)
        size_match = re.search(r"Size: Discrete (\d+)x(\d+)", line)
        fps_match = re.search(r"\(([\d.]+) fps\)", line)
        if format_match:
            pixel_format = format_match[1]
            mode = None
        elif size_match and pixel_format:
            mode = {"pixel_format": pixel_format, "width": int(size_match[1]), "height": int(size_match[2]), "fps": []}
            modes.append(mode)
        elif fps_match and mode is not None:
            fps = float(fps_match[1])
            if fps not in mode["fps"]:
                mode["fps"].append(fps)
    return modes


def parse_controls(output: str) -> dict:
    controls = {}
    current = None
    for line in output.splitlines():
        match = re.match(r"\s*(\w+)\s+0x[\da-f]+\s+\(([\w-]+)\)\s*:\s*(.*)", line)
        menu = re.match(r"\s+(-?\d+):\s+(.+)", line)
        if match:
            name, kind, description = match.groups()
            flags = description.partition("flags=")[2]
            values = {key: int(value) for key, value in re.findall(r"(\w+)=(-?\d+)", description)}
            current = None
            # Standard user and camera class only. Never expose private UVC writes or buttons.
            address = int(line.split()[1], 16)
            if (address >> 16) not in (0x98, 0x9a) or kind not in {"int", "bool", "menu", "intmenu"}:
                continue
            if "read-only" in flags or "write-only" in flags or "value" not in values:
                continue
            current = {"type": kind, "inactive": "inactive" in flags, "options": {}, **values}
            controls[name] = current
        elif menu and current is not None:
            current["options"][int(menu[1])] = menu[2]
    return controls


def set_controls(device: str, values: dict, *, rollback: bool = True, restore: bool = False) -> None:
    if not values:
        return
    controls = parse_controls(v4l2(device, "--list-ctrls-menus"))
    for key, value in values.items():
        control = controls.get(key)
        if control is None:
            raise ValueError(f"{key} is unavailable on this camera")
        if control["options"]:
            valid = value in control["options"]
        else:
            minimum = control.get("min", 0)
            valid = minimum <= value <= control.get("max", 1) and (value - minimum) % max(1, control.get("step", 1)) == 0
        if not valid:
            raise ValueError(f"{key} value {value} is unsupported")
    # During restoration, write active manual values before enabling auto again.
    ordered = sorted(values, key=lambda name: (controls[name]["inactive"], ("auto" in name) if restore else ("auto" not in name)))
    changed = {}
    try:
        for name in ordered:
            current = parse_controls(v4l2(device, "--list-ctrls-menus")).get(name)
            if current and not current["inactive"] and current["value"] != values[name]:
                changed[name] = current["value"]
                v4l2(device, f"--set-ctrl={name}={values[name]}")
    except ValueError:
        if rollback:
            try:
                set_controls(device, changed, rollback=False, restore=True)
            except ValueError:
                pass
        raise

