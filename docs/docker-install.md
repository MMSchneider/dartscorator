# Install Dart Scorator with Docker

Use Docker with the Compose plugin. On Windows or macOS, use Docker Desktop in Linux-container mode. Release images target both `linux/amd64` and `linux/arm64`.

If your download includes `images.tar`, follow the [offline instructions](#offline-bundle).

1. Download `dartscorator-docker-<version>.zip` from the [GitHub Releases page](https://github.com/MMSchneider/dartscorator/releases) and extract it into a dedicated folder.
2. From that folder, pull the release images from GitHub Container Registry (GHCR) and start the app.

   ```sh
   docker compose pull
   docker compose up -d --wait
   ```

3. Open `http://127.0.0.1:8088/`. The first run initializes a private SQLite database. The Compose file pins the Node web image to the release version.

The official install requires no GitHub account or `docker login`. If GHCR reports `denied` or `unauthorized`, report the release version and failing image to the maintainer. GHCR package visibility is managed separately from the public source repository and release ZIP.

## Offline bundle

If the ZIP contains `images.tar`, it already includes the images for the architecture in its filename. Load it after extracting, then start from the same folder:

```sh
docker image load -i images.tar
docker compose up -d --wait --pull never
```

## Ports, phone keypads and sound

For a different port, create a file named `.env` next to `compose.yaml` and add `WEB_PORT=8089`. To use phones or other displays on a trusted local network, add `WEB_BIND=0.0.0.0` and apply the change with `docker compose up -d --wait`. Open the app using the host's LAN address on both devices before generating a keypad QR code.

This package supports browser audio, phone keypads, live displays and tournaments. Select **Browser only** under **Settings → Sounds** for local audio. The Linux installer covers host hardware such as USB keypads, Vision cameras and kiosk setup.

During installation, `tts-init` downloads Piper and Kokoro with their models to the server's local `tts` volume. The installed engines can generate player names, score calls and commentary offline. For an offline bundle, complete voice setup while the server has internet access. [Voice installation and storage](https://github.com/MMSchneider/dartscorator/blob/main/docs/tts.md#installation-and-storage) · [Dynamic Commentary setup](https://github.com/MMSchneider/dartscorator/blob/main/docs/playing.md#dynamic-commentary)

## Backups and updates

Database records, player-name audio, settings and uploaded sounds live in named Docker volumes. Automatic and manual ZIP backups include the database, saved app settings including commentary rules, and custom WAV files. Finish active games and download a backup from **Settings → Advanced** before upgrading.

For an existing SQLite release, replace `compose.yaml` in the same project folder with the new file and keep its existing `.env`. Run:

```sh
docker compose pull
docker compose up -d --wait
```

For an existing MariaDB release, use the included transitional manifest in the same project folder:

```sh
docker compose -f compose.legacy.yaml pull
docker compose -f compose.legacy.yaml up -d --wait
```

Pause scoring and administration, download a legacy app ZIP, then export and verify the SQLite import. Keep the MariaDB and credential volumes. With the transitional web service running in legacy mode, stage the verified import from a private host path. These commands use the default SQLite filename. [Database migration guide](https://github.com/MMSchneider/dartscorator/blob/main/docs/migration/database-migration-guide.md)

```sh
docker compose -f compose.legacy.yaml cp /private/migration/import.db web:/tmp/import.db
docker compose -f compose.legacy.yaml exec -T web chmod 0600 /tmp/import.db
docker compose -f compose.legacy.yaml exec -T web chown www-data:www-data /tmp/import.db
docker compose -f compose.legacy.yaml exec -T web runuser -u www-data -- node /opt/dartscorator/core/dist/core/src/database/cli.js restore /tmp/import.db /var/lib/dartscorator-core/installed.db
docker compose -f compose.legacy.yaml exec -T web rm /tmp/import.db
docker compose -f compose.legacy.yaml stop
```

Set `DARTSCORATOR_SQLITE_MODE=imported` in the same project folder's `.env`, then run `docker compose pull` and `docker compose up -d --wait`. Confirm the roster, game history and settings on the same URL before resuming play. [Installed SQLite instructions](https://github.com/MMSchneider/dartscorator/blob/main/docs/migration/sqlite-storage.md#opt-in-on-docker)

To roll back the web listener with a compatible transitional image, keep the same SQLite mode and filename. Run `docker compose -f compose.legacy.yaml up -d --wait --no-deps web`. The transitional listener reads the same SQLite data, including games recorded after the switch. Use `docker compose up -d --wait` to return to the Node listener.

The Compose project and volume names stay compatible. Keep a pre-update ZIP for recovery across schema upgrades.

Use `docker compose stop` to pause the app or `docker compose down` to remove its containers and keep the data. Use `docker compose ps -a` and `docker compose logs sqlite-check web tts-init` to diagnose SQLite startup. Use the same `-f compose.legacy.yaml` option for maintenance commands on a transitional MariaDB installation.
