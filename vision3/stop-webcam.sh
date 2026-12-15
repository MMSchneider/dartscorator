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

# Stop only the standalone webcam process recorded by start-webcam.sh.
set -euo pipefail

cd -- "$(dirname -- "$0")"
project=$(pwd -P)
state="$project/.webcam-run"
mkdir -p "$state"
exec 9>"$state/lock"
flock 9

if [[ -f "$state/pid" ]]; then
    read -r pid < "$state/pid" || true
    command="$project/.venv-live/bin/python $project/webcam.py"
    if [[ "$pid" =~ ^[0-9]+$ ]] && [[ "$(ps -ww -p "$pid" -o args=)" == "$command" ]]; then
        kill "$pid" 2>/dev/null || true
        for (( attempt = 0; attempt < 50; attempt++ )); do
            if [[ "$(ps -ww -p "$pid" -o args=)" != "$command" ]]; then
                rm -f -- "$state/pid"
                printf 'DeepDarts stopped.\n'
                exit 0
            fi
            sleep 0.1
        done
        printf 'DeepDarts is still stopping. Try again in a moment.\n' >&2
        exit 1
    fi
    rm -f -- "$state/pid"
fi
printf 'DeepDarts is already stopped.\n'
