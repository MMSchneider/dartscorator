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

FROM node:24.22.3-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY src/ src/
COPY js/finishes.js js/finishes.d.ts js/
RUN npm run build
COPY tools/mariadb-import/package.json tools/mariadb-import/package-lock.json tools/mariadb-import/
RUN npm ci --prefix tools/mariadb-import --omit=dev --no-audit --no-fund
COPY tools/mariadb-import/*.cjs tools/mariadb-import/

FROM node:24.22.3-slim
WORKDIR /app
COPY --from=build /app/dist/core/ dist/core/
# The shared data-only importer resolves these dependencies from the core package.
COPY --from=build /app/node_modules/@js-temporal/ node_modules/@js-temporal/
COPY --from=build /app/node_modules/jsbi/ node_modules/jsbi/
COPY --from=build /app/tools/mariadb-import/ tools/mariadb-import/
USER node
ENTRYPOINT ["node", "tools/mariadb-import/cli.cjs"]
