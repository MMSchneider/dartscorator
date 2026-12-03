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

# Compile the Node services and package the transitional development and production web images.
FROM node:24.22.3-slim AS core
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src/ src/
COPY js/finishes.js js/finishes.d.ts js/
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM php:8.2-apache AS base

RUN apt-get -o Acquire::Retries=3 update --error-on=any \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends alsa-utils mariadb-client sox libsox-fmt-all libfreetype6-dev libjpeg62-turbo-dev libpng-dev libzip-dev fonts-dejavu-core python3-venv util-linux \
    && docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-install -j"$(nproc)" gd mysqli pdo_mysql zip \
    && rm -rf /var/lib/apt/lists/*

# Apache drops the container's supplemental groups when its workers switch to
# www-data, so membership must also exist in the image's user database.
RUN usermod -aG audio www-data

# Sound uploads on the settings page (wav files are several MB)
RUN printf 'upload_max_filesize = 256M\npost_max_size = 265M\n' > "$PHP_INI_DIR/conf.d/uploads.ini"

# Development bind-mounts the entire checkout, including local credentials and SQL backups.
RUN printf '<FilesMatch "^\\.env(\\..*)?$">\n  Require all denied\n</FilesMatch>\n<Directory /var/www/html/sql>\n  Require all denied\n</Directory>\n<Directory /var/www/html/data>\n  <FilesMatch "^(mail_settings\\.json|\\.backup-setting-)">\n    Require all denied\n  </FilesMatch>\n</Directory>\n' \
      > /etc/apache2/conf-available/dartscorator-private.conf \
    && printf '<Directory /var/www/html/data/database_backups>\n  Require all denied\n</Directory>\n' \
      >> /etc/apache2/conf-available/dartscorator-private.conf \
    && a2enconf dartscorator-private

# Pages, scripts and styles are revalidated on every load (cheap 304 answers), so a browser never shows
# an old version after an update; images and sounds can still be cached
RUN a2enmod headers \
    && printf '<FilesMatch "^(?!database_backup\\.php$).*\\.(html|js|css|php|json)$">\n  Header set Cache-Control "no-cache"\n</FilesMatch>\n' \
      > /etc/apache2/conf-available/dartscorator-cache.conf \
    && a2enconf dartscorator-cache

# Serve Vision through the same origin as the settings page. Direct browser
# requests to :8001 can be blocked when .local resolves to a different IP space.
ENV DARTS_VISION_ENDPOINT=vision:8001
RUN a2enmod proxy proxy_http proxy_wstunnel \
    && printf 'ProxyPass "/vision-api/detection/ws" "ws://${DARTS_VISION_ENDPOINT}/api/detection/ws"\nProxyPass "/vision-api/" "http://${DARTS_VISION_ENDPOINT}/api/" timeout=300\nProxyPassReverse "/vision-api/" "http://${DARTS_VISION_ENDPOINT}/api/"\n' \
      > /etc/apache2/conf-available/dartscorator-vision.conf \
    && a2enconf dartscorator-vision

RUN printf 'ProxyPass "/commentary-api/" "http://127.0.0.1:8096/" timeout=12\nProxyPassReverse "/commentary-api/" "http://127.0.0.1:8096/"\n<Directory /var/www/html/commentary>\n  Require all denied\n</Directory>\n<Directory /var/www/html/data/commentary>\n  Require all denied\n</Directory>\n<Directory /var/www/html/data>\n  <FilesMatch "^commentary_settings\\.json">\n    Require all denied\n  </FilesMatch>\n</Directory>\n' \
      > /etc/apache2/conf-available/dartscorator-commentary.conf \
    && a2enconf dartscorator-commentary
COPY --from=core /usr/local/bin/node /usr/local/bin/node
COPY --from=core /app/dist/core/ /opt/dartscorator/core/dist/core/
COPY --from=core /app/node_modules/ /opt/dartscorator/core/node_modules/
COPY docker/node/web.conf /etc/apache2/conf-available/dartscorator-node.conf
COPY docker/node/sqlite-web.conf /etc/apache2/conf-available/dartscorator-sqlite.conf
ENV DARTSCORATOR_APP_ROOT=/var/www/html DARTSCORATOR_DB_PATH=/var/lib/dartscorator-core/dartscorator.db \
    DARTS_COMMENTARY_TTS_ENTRY=/opt/dartscorator/core/dist/core/src/services/commentary-tts.js
RUN install -d -o www-data -g www-data -m 0700 /var/lib/dartscorator-core \
    && a2enconf dartscorator-node
COPY --chmod=0755 docker/run-web.sh /usr/local/bin/dartscorator-web
CMD ["/usr/local/bin/dartscorator-web"]

# Local development: the project folder is bind-mounted by docker-compose.yml
FROM base AS dev
RUN cp "$PHP_INI_DIR/php.ini-development" "$PHP_INI_DIR/php.ini" \
    && sed -i 's/^;date.timezone =.*/date.timezone = Europe\/Berlin/' "$PHP_INI_DIR/php.ini"

# Match the transitional image's Python ABI so the same persisted speech runtimes can be reused.
FROM debian:trixie-slim AS sqlite
RUN apt-get -o Acquire::Retries=3 update --error-on=any \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
      alsa-utils ca-certificates curl libstdc++6 python3-venv sox libsox-fmt-all util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && usermod -aG audio www-data
WORKDIR /var/www/html
ENV DARTSCORATOR_APP_ROOT=/var/www/html DARTSCORATOR_PUBLIC_WEB=1 \
    DARTS_COMMENTARY_TTS_ENTRY=/opt/dartscorator/core/dist/core/src/services/commentary-tts.js
COPY --from=core /usr/local/bin/node /usr/local/bin/node
COPY --from=core /app/dist/core/ /opt/dartscorator/core/dist/core/
COPY --from=core /app/node_modules/ /opt/dartscorator/core/node_modules/
COPY *.html favicon.ico settings.js VERSION dartscorator_commentary_rules.json ./
COPY audio/ audio/
COPY css/ css/
COPY images/ images/
COPY js/ js/
COPY public/ public/
COPY docs/images/ docs/images/
COPY commentary/ commentary/
COPY data/limited_dart_finishes_modified.json data/
COPY scripts/synthesize-kokoro.py scripts/
COPY docker/install-tts.sh docker/install-piper.sh docker/install-kokoro.sh docker/
COPY --chmod=0755 docker/run-web.sh /usr/local/bin/dartscorator-web
COPY --chmod=0755 docker/seed-sounds.sh /usr/local/bin/dartscorator-seed-sounds
RUN install -d -o www-data -g www-data -m 0700 /var/lib/dartscorator-core \
    && chown www-data:www-data data \
    && install -d -o www-data -g www-data logs audio/events/library \
    && node "$DARTS_COMMENTARY_TTS_ENTRY" --voices >/dev/null
EXPOSE 80
ENTRYPOINT ["/usr/local/bin/dartscorator-seed-sounds"]
CMD ["/usr/local/bin/dartscorator-web"]

# Raspberry Pi / production: code and config are baked into the image (build context = project root)
FROM base AS prod
RUN cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
    && sed -i 's/^;date.timezone =.*/date.timezone = Europe\/Berlin/' "$PHP_INI_DIR/php.ini"
COPY --chown=www-data:www-data . /var/www/html/
RUN rm -r /var/www/html/src \
    && rm /var/www/html/package.json /var/www/html/package-lock.json /var/www/html/tsconfig.json \
      /var/www/html/php/version.php /var/www/html/php/runtime_config.php /var/www/html/php/host_info.php \
      /var/www/html/php/display.php /var/www/html/php/display_slides.php \
      /var/www/html/php/desktop_autostart.php /var/www/html/php/update.php /var/www/html/php/live_state.php \
      /var/www/html/php/mail_settings.php
# Smoke-test the legacy backup and the compiled commentary catalog while packaging both modes.
RUN test -r /var/www/html/scripts/database-auto-backup.php \
    && php -l /var/www/html/scripts/database-auto-backup.php \
    && node "$DARTS_COMMENTARY_TTS_ENTRY" --voices > /dev/null \
    && node -e 'require("/var/www/html/commentary/server.js")'
COPY --chown=www-data:www-data docker/config.prod.php /var/www/html/php/config.php
COPY --chown=www-data:www-data docker/config_smtp.prod.php /var/www/html/php/config_smtp.php
RUN mkdir -p /var/www/html/audio/events/library \
    && chown www-data:www-data /var/www/html/audio/events /var/www/html/audio/events/library \
    && chmod +x /var/www/html/docker/seed-sounds.sh
RUN mkdir -p /var/www/html/logs /var/www/html/data \
    && chown www-data:www-data /var/www/html/logs /var/www/html/data
ENTRYPOINT ["/var/www/html/docker/seed-sounds.sh"]
CMD ["/usr/local/bin/dartscorator-web"]
