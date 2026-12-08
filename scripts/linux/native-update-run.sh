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

# Run the native installer of a source tree downloaded by the app's self-updater, then record its exit code.
# The app starts this detached, because the installer stops and replaces the app that started it.
# The app reads the exit file to finish the status shown in Settings.
#   bash native-update-run.sh SOURCE_DIRECTORY INSTALL_DIRECTORY EXIT_FILE
set -uo pipefail

source_directory=${1:?source directory required}
install_directory=${2:?installation directory required}
exit_file=${3:?exit file required}

status=0
bash "$source_directory/install.sh" --native install --directory "$install_directory" || status=$?
printf '%s\n' "$status" > "$exit_file.tmp" && mv -f -- "$exit_file.tmp" "$exit_file"
exit "$status"
