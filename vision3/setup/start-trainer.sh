#!/bin/sh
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

# Launch the trainer from the extracted kit on macOS or Linux, keeping the pack private.
set -eu
cd "$(dirname "$0")"
umask 077
export PATH="$HOME/.docker/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"

# Keep a double-clicked Terminal window open long enough to read the outcome.
finish_trainer_setup() {
    if [ -t 0 ]; then
        printf '\nPress Return to close this window. Docker will keep the trainer running. '
        read -r answer || true
    fi
}
trap finish_trainer_setup EXIT

# Explain common setup failures without requiring the user to interpret Docker output.
trainer_problem() {
    printf '\n%s\n' "$1" >&2
    exit 1
}
pack=DartScorator-Vision3-Training.zip
[ -f vision3/compose.yaml ] || trainer_problem "Extract the entire setup ZIP before starting."
[ -f "$pack" ] || trainer_problem "Place the unopened $pack next to this launcher and try again."
docker info >/dev/null 2>&1 || trainer_problem "Open Docker Desktop, wait until Docker is running, then try again."
docker compose version >/dev/null 2>&1 || trainer_problem "Install Docker Compose v2 or newer."
if [ "$(uname -s)" = Linux ] && [ "$(stat -c %u "$pack")" = "$(id -u)" ] && command -v setfacl >/dev/null; then
    setfacl -m u:10001:r "$pack" || trainer_problem "The trainer needs read access to the private ZIP."
fi

# Always use the same project so upgrades retain the trainer identity and job history.
trainer_compose() {
    docker compose -p vision3 -f vision3/compose.yaml "$@"
}
echo "1 of 3   Preparing the training computer. The first download can take several minutes."
trainer_compose up -d --build || trainer_problem "Docker could not start the trainer. Check internet access and free disk space."
echo "2 of 3   Testing the private pack, processor and model. Please wait."
trainer_compose exec -T trainer python -m training.trainer wait || {
    trainer_compose logs --tail 12 trainer
    trainer_problem "The training test failed. Check the original ZIP and processor compatibility."
}
trainer_compose exec -T trainer python -m training.trainer pair > "Connect Vision 3.txt" || trainer_problem "Could not make a connection file."
echo "3 of 3   Ready. Copy Connect Vision 3.txt to the scoring computer within 10 minutes."
echo "Open Vision 3 > Detector training > Add computer and choose that file."
echo "Keep Docker running. To generate a fresh file, run this launcher again."
if [ "$(uname -s)" = Darwin ]; then
    iface=$(route -n get default 2>/dev/null | awk '/interface:/ {print $2; exit}')
    address=$(ipconfig getifaddr "$iface" || true)
else
    address=$(hostname -I | awk '{print $1}' || true)
fi
if [ -n "$address" ]; then
    echo "$address" >> "Connect Vision 3.txt"
    echo "Training computer address: $address"
fi
