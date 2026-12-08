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


# Shared Pi install and update rules for keeping the selected web listener and database together.

# Read only the Compose file list. Compose handles the project's .env file and shell overrides.
pi_compose_files() {
  "$@" compose -f docker-compose.pi.yml config --environment | sed -n 's/^COMPOSE_FILE=//p'
}

# The direct listener is an explicit overlay. SQLite can also run behind the transitional listener.
pi_has_sqlite_listener() {
  [[ ":$1:" =~ :([^:]+/)?docker-compose\.sqlite\.yml: ]]
}

# Wait for the selected web app before stopping the old services. Keep their volumes for recovery.
pi_start_compose() {
  local compose_files
  compose_files="$(pi_compose_files "$@")" || return
  if pi_has_sqlite_listener "$compose_files"; then
    "$@" compose up -d --no-build --wait --wait-timeout 600 web vision keyserver || return
    "$@" compose stop backup db
  else
    "$@" compose up -d --no-build --wait --wait-timeout 600
  fi
}

# Return the mode of the running web container, or the configured mode when starting from a stopped stack.
pi_active_database_mode() {
  local running="$1" mode
  shift
  if grep -qx web <<<"$running"; then
    "$@" compose exec -T web sh -c 'printf "%s\n" "${DARTSCORATOR_SQLITE_MODE:-legacy}"'
  else
    mode="$("$@" compose -f docker-compose.pi.yml config --environment | sed -n 's/^DARTSCORATOR_SQLITE_MODE=//p')" || return
    printf '%s\n' "${mode:-legacy}"
  fi
}

# Save a portable app ZIP inside the installed SQLite archive directory using the running backup service.
pi_backup_sqlite() {
  "$@" compose exec -T web node -e '
    fetch("http://127.0.0.1/php/database_backup.php", {
      method: "POST", body: new URLSearchParams({ action: "create" }),
      signal: AbortSignal.timeout(300000),
    }).then(async response => {
      const report = await response.json();
      if (!response.ok || report.success !== true || !report.backup?.name) {
        throw new Error(report.error || "Could not create the SQLite app backup");
      }
      console.log("==> Saved SQLite app backup " + report.backup.name);
    }).catch(error => { console.error(error.message); process.exitCode = 1; });
  '
}
