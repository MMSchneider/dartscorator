# Install Dart Scorator with Docker

Use Docker with the Compose plugin. On Windows or macOS, use Docker Desktop in Linux-container mode. Release images target both `linux/amd64` and `linux/arm64`.

If your download includes `images.tar`, follow the [offline instructions](#offline-bundle).

1. Download `dartscorator-docker-<version>.zip` from the [GitHub Releases page](https://github.com/MMSchneider/dartscorator/releases) and extract it into a dedicated folder.
2. From that folder, pull the release images from GitHub Container Registry (GHCR) and start the app.

   ```sh
   docker compose pull
   docker compose up -d --wait
   ```

3. Open `http://127.0.0.1:8088/`. The first run generates database passwords and initializes the database. The Compose file pins both images to the release version.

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

Database records, player-name audio, settings and uploaded sounds live in named Docker volumes. Automatic and manual ZIP backups include the database, saved app settings including commentary rules, and custom WAV files. Finish active games and download a backup from **Settings → Advanced** before upgrading. Read the release notes, then replace `compose.yaml` in the existing installation folder with the file from the new release. Run:

```sh
docker compose pull
docker compose up -d --wait
```

The service names and Compose project name stay the same so Compose reuses the volumes. If an update changes the database schema, follow that release's rollback instructions and keep a copy of your pre-update backup. The initialization script applies the schema only to an empty database.

Use `docker compose stop` to pause the app or `docker compose down` to remove the containers and keep the data. Keep the generated credential volumes together with the database volume. The app's database backup can also be restored into a fresh installation with newly generated credentials. Use `docker compose ps -a` and `docker compose logs init db web backup` to diagnose startup issues.
