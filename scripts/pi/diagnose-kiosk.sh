#!/usr/bin/env bash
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

# Shows why the kiosk browser, the containers or the whole Pi misbehaved ("Aw, Snap!", resets, slowness):
# memory and swap, out-of-memory kills, under-voltage, browser crashes, container state.
#
#   bash scripts/pi/diagnose-kiosk.sh        (also: dartscorator-diagnose)
# Needs no changes to the system; sudo is only used to read the logs.
set -uo pipefail

SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO=sudo
hr() { printf '\n=== %s ===\n' "$*"; }

hr "Model and uptime"
[ -r /proc/device-tree/model ] && { tr -d '\0' < /proc/device-tree/model; echo; }
uptime -p 2>/dev/null || uptime

hr "Memory and swap (MB)"
free -m
swapon --show 2>/dev/null || true
echo "GPU memory: $(vcgencmd get_mem gpu 2>/dev/null || echo unknown)"

hr "Power and temperature"
if command -v vcgencmd >/dev/null 2>&1; then
  t="$(vcgencmd get_throttled 2>/dev/null)"
  echo "$t   (0x0 = fine; bit 0/16 = under-voltage now/ever, bit 2/18 = throttled now/ever)"
  vcgencmd measure_temp 2>/dev/null
else
  echo "vcgencmd not available"
fi

hr "Out-of-memory kills (this boot and the one before)"
$SUDO journalctl -k -b 0 --no-pager 2>/dev/null | grep -iE "out of memory|oom-kill|killed process" | tail -n 15
$SUDO journalctl -k -b -1 --no-pager 2>/dev/null | grep -iE "out of memory|oom-kill|killed process" | tail -n 15
echo "(nothing listed above = no kills found)"

hr "Browser crashes (kiosk service log)"
$SUDO journalctl -u dartscorator-kiosk --no-pager -n 400 2>/dev/null |
  grep -iE "crash|sigsegv|sigill|signal|gpu process|renderer|out of memory|bad_alloc|killed" | tail -n 25
echo "(nothing listed above = no crash messages found)"

hr "Biggest memory users"
ps -eo rss,comm --sort=-rss | head -n 9 | awk 'NR==1 {print "RSS_MB COMMAND"; next} {printf "%6.0f %s\n", $1/1024, $2}'

hr "Containers"
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi
"${DOCKER[@]}" stats --no-stream --format "table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}" 2>/dev/null || true

hr "Hints"
mem_total="$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)"
swap_total="$(awk '/^SwapTotal:/ {print int($2/1024)}' /proc/meminfo)"
[ "$swap_total" -lt 512 ] && echo "- Swap is only ${swap_total} MB of ${mem_total} MB RAM: run  bash scripts/pi/setup-swap.sh"
echo "- Close the extra browser tab (display page) when not needed; every tab costs about 100-200 MB."
echo "- Send this output if the problem remains."
