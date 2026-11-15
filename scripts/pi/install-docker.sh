#!/usr/bin/env bash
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
