FROM php:8.2-apache AS base

RUN apt-get -o Acquire::Retries=3 update --error-on=any \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends alsa-utils mariadb-client sox libsox-fmt-all libfreetype6-dev libjpeg62-turbo-dev libpng-dev libzip-dev fonts-dejavu-core python3-venv nodejs \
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
COPY --chmod=0755 docker/run-web.sh /usr/local/bin/dartscorator-web
CMD ["/usr/local/bin/dartscorator-web"]

# Local development: the project folder is bind-mounted by docker-compose.yml
FROM base AS dev
RUN cp "$PHP_INI_DIR/php.ini-development" "$PHP_INI_DIR/php.ini" \
    && sed -i 's/^;date.timezone =.*/date.timezone = Europe\/Berlin/' "$PHP_INI_DIR/php.ini"

# Raspberry Pi / production: code and config are baked into the image (build context = project root)
FROM base AS prod
RUN cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
    && sed -i 's/^;date.timezone =.*/date.timezone = Europe\/Berlin/' "$PHP_INI_DIR/php.ini"
COPY --chown=www-data:www-data . /var/www/html/
# Fail the build if packaging excludes the automatic backup entry point again.
RUN test -r /var/www/html/scripts/database-auto-backup.php \
    && php -l /var/www/html/scripts/database-auto-backup.php \
    && php -l /var/www/html/scripts/commentary-tts.php \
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
