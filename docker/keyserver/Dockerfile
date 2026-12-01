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

FROM node:20-slim

# udevadm is required by serialport to list serial ports on Linux
RUN apt-get update \
    && apt-get install -y --no-install-recommends udev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN npm install --omit=dev serialport@13 ws@8 \
    && npm cache clean --force

# Build context = project root. docker-compose.yml bind-mounts keyserver.js over this copy for development.
COPY RP5/server/keyserver.js /app/keyserver.js

CMD ["node", "/app/keyserver.js"]