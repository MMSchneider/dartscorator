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

# Consume one request from the web container. Only the two fixed actions are accepted.
set -euo pipefail

request=/var/lib/dartscorator/power/request
exec 9<>"$request"
flock -x 9
read -r timestamp action extra <&9 || exit 0
: > "$request"
flock -u 9

# Ignore malformed requests and requests left behind by a stopped service.
[[ "$timestamp" =~ ^[0-9]{10}$ && -z "$extra" ]] || exit 0
age=$(( $(date +%s) - 10#$timestamp ))
(( age >= 0 && age <= 30 )) || exit 0

# Let the HTTP response finish before stopping the local browser or the system.
sleep 1
case "$action" in
  poweroff) exec /usr/bin/systemctl --no-block poweroff ;;
  close-kiosk) exec /usr/bin/systemctl --no-block stop dartscorator-kiosk.service ;;
esac
