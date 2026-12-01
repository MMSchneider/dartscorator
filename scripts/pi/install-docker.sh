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

# Install Docker Engine and the Compose plugin from Docker's apt repository.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=scripts/pi/detect-platform.sh
. "$here/detect-platform.sh"

case "$DARTSCORATOR_APT_FAMILY" in
  ubuntu)
    docker_repo=ubuntu
    docker_suite="${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}"
    ;;
  debian)
    docker_repo=debian
    docker_suite="${DEBIAN_CODENAME:-${VERSION_CODENAME:-}}"
    ;;
  *)
    echo "No Docker repository mapping for '$DARTSCORATOR_APT_FAMILY'." >&2
    exit 1
    ;;
esac

if [ -z "$docker_suite" ]; then
  echo "Cannot determine the Ubuntu/Debian base release needed for Docker packages." >&2
  exit 1
fi

sudo apt-get update -qq
sudo apt-get install -y -qq ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL "https://download.docker.com/linux/$docker_repo/gpg" -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

dpkg_arch="$(dpkg --print-architecture)"
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/$docker_repo
Suites: $docker_suite
Components: stable
Architectures: $dpkg_arch
Signed-By: /etc/apt/keyrings/docker.asc
EOF

sudo apt-get update -qq
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
