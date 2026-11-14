# Multiplatform Dart Scorator distribution

This document records a possible future approach for distributing Dart Scorator on Linux, Windows and macOS. It is a plan, not a description of the current installer. The current scripts in `scripts/pi/` remain specific to 64-bit Raspberry Pi OS.

## Goal

Build Dart Scorator once as a versioned, multi-platform container image and use the same application image on:

- Linux on `amd64` and `arm64`
- Windows through Docker Desktop using Linux containers
- Intel and Apple Silicon macOS through Docker Desktop
- Raspberry Pi OS 64-bit

Small platform-specific installers would configure Docker, persistent storage, automatic startup, the optional keypad bridge and browser/kiosk behavior.

## Proposed distribution

Publish the application image to GitHub Container Registry (GHCR), for example:

```text
ghcr.io/mmschneider/dartscorator:1.0.0
ghcr.io/mmschneider/dartscorator:1.0
ghcr.io/mmschneider/dartscorator:latest
```

The image should contain manifests for both `linux/amd64` and `linux/arm64`. Docker then selects the correct image for the host automatically. A GitHub Actions workflow can build and publish these images whenever a GitHub Release is published.

Use GHCR for the container image instead of attaching exported image archives to every release. The GitHub Release can contain the portable Compose file, `.env.example`, release notes and optional installer packages or scripts. If the source repository or package remains private, installers must also handle GHCR authentication; a public package can be pulled without that step.

## Container layout

Keep the services separate rather than putting everything into one container:

| Component | Distribution |
|-----------|--------------|
| Dart Scorator web application | Project-owned image published to GHCR |
| Database | Official `mariadb:10.11` image |
| Database data | Persistent named volume |
| Uploaded sounds and application data | Persistent named volumes or configurable host directories |
| Dartkeypad bridge | Container on Linux; preferably a native host service on Windows/macOS |

A future production Compose file would reference a released image rather than build it locally:

```yaml
services:
  web:
    image: ghcr.io/mmschneider/dartscorator:${DARTSCORATOR_VERSION:-latest}
    restart: unless-stopped

  db:
    image: mariadb:10.11
    restart: unless-stopped
```

The complete file must also include environment settings, health checks, dependencies and volumes. Linux-specific bind mounts such as `/var/lib/dartscorator/...` should be replaced with named volumes or configurable paths so the same file works in Docker Desktop.

## User installation model

The common installation flow should be:

1. Install or verify Docker.
2. Download the released Compose file and `.env.example`.
3. Create `.env` with random database passwords and platform settings.
4. Run `docker compose up -d`.
5. Configure startup and optionally open Dart Scorator in a browser.

Updates should normally be:

```bash
docker compose pull
docker compose up -d
```

Production installations should normally use a fixed version tag. An installer or update command can deliberately change that tag after checking compatibility and making a backup. Depending on `latest` alone makes rollbacks and troubleshooting harder.

## Platform-specific installers

### Linux

Create a general Bash installer rather than extending the Pi installer indefinitely. It should:

- Accept `x86_64`/`amd64` and `aarch64`/`arm64`.
- Support an explicitly documented set of distributions first, likely Debian, Ubuntu, Linux Mint and Raspberry Pi OS.
- Install Docker when requested, create configuration and start the stack.
- Use systemd for optional update and browser-startup services.
- Keep Raspberry Pi checks, swap tuning and the `vc4` Xorg workaround behind Pi-specific detection.
- Make kiosk setup optional. It must not disable an existing desktop display manager without explicit confirmation.

### Windows

Create a PowerShell installer that:

- Checks for Docker Desktop in Linux-container mode.
- Creates the installation directory and `.env`.
- Starts the Compose stack and verifies its health.
- Optionally configures startup and a browser shortcut.
- Installs a native keypad bridge if keypad support is selected.

A polished distribution could later wrap this in a signed MSI. WSL2 can help run containers, but the current Pi installer should not be run inside WSL unchanged.

### macOS

Create a shell installer that:

- Checks for Docker Desktop and supports both Intel and Apple Silicon Macs.
- Creates the installation directory and `.env`.
- Starts the Compose stack and verifies its health.
- Optionally configures a `launchd` job and browser startup.
- Installs a native keypad bridge if keypad support is selected.

A polished distribution could later provide a signed and notarized PKG or application bundle.

## Dartkeypad support

Linux can expose a serial device such as `/dev/serial/by-id/...` to the keyserver container. Docker Desktop on Windows and macOS does not support the current Linux `devices:` configuration for the USB serial adapter.

The most portable solution is to run the existing Node.js keyserver on the host on Windows and macOS. The `serialport` and `ws` packages are cross-platform, but the service still needs:

- Automatic serial-port discovery and a manual override.
- A Windows service or scheduled-task wrapper.
- A macOS `launchd` service.
- Firewall handling for WebSocket port 8080 where necessary.
- Clear configuration of the browser's keyserver address.

The keypad should remain an optional profile so installations without it do not install unnecessary components.

## Kiosk and display behavior

The application container is portable; kiosk integration is not:

- Linux can use the existing Xorg/Openbox/Chromium work as a starting point.
- Windows can use browser app/kiosk mode and startup configuration.
- macOS can launch a browser automatically, but a fully locked-down appliance mode requires separate platform-specific work.

Display rotation, resolution and cursor controls currently depend on the Linux host. These settings should either be disabled on unsupported hosts or implemented through a small platform integration service. Container code should not assume that it can control the host display.

## Database upgrades and backups

The current SQL initialization is applied only when MariaDB creates an empty data volume. That is sufficient for a new installation but not for updating an existing one.

Before publishing updateable releases, add a versioned migration system that:

- Records the current database schema version.
- Applies missing migrations in order.
- Is safe to run more than once.
- Stops and reports clearly if a migration fails.
- Creates or requests a database backup before risky upgrades.

Persistent volumes must never be deleted as part of a normal update. The release and installer documentation should include backup, restore and rollback procedures.

## Release automation

A future GitHub Actions release workflow should:

1. Check out the tagged source.
2. Run automated tests.
3. Build `linux/amd64` and `linux/arm64` variants with Docker Buildx.
4. Publish one multi-architecture image to GHCR.
5. Tag it with the exact release version and appropriate aliases.
6. Generate or validate the production Compose and example environment files.
7. Optionally build signed Windows and macOS installer packages.
8. Attach installation files and checksums to the GitHub Release.

The image should include OCI labels linking it to the repository and release. Actions used by the workflow should be pinned to trusted versions or commit hashes.

## Suggested implementation phases

### Phase 1: portable container stack

- Publish the existing production web image for `amd64` and `arm64`.
- Create one host-neutral production Compose file.
- Replace Pi-only bind mounts with portable storage configuration.
- Add health checks and a reliable first-run configuration flow.
- Test fresh installs and restarts on Linux, Windows and macOS.

### Phase 2: safe releases and updates

- Add database migrations, backup and rollback procedures.
- Publish versioned images automatically from GitHub Releases.
- Add a cross-platform update command or documented update process.
- Verify that application data survives upgrades.

### Phase 3: platform installers

- Add the general Linux installer.
- Add Windows PowerShell and macOS shell installers.
- Add startup integration and useful diagnostics for each platform.
- Keep kiosk installation separate and optional.

### Phase 4: hardware and polished packaging

- Package the keypad bridge as a native Windows/macOS service.
- Add keypad discovery and connection diagnostics.
- Add signed MSI and signed/notarized macOS packages if needed.
- Implement and test platform-specific kiosk behavior.

## Definition of done for the first multiplatform release

- One versioned GHCR tag works on `linux/amd64` and `linux/arm64`.
- The same production Compose file starts on supported Linux, Windows and macOS hosts.
- A fresh installation creates strong random secrets.
- Containers restart after a host reboot.
- Database and application data survive container replacement and upgrades.
- Updates include tested schema migrations and a documented rollback path.
- Install, update, backup, restore and uninstall procedures are documented.
- Unsupported features such as host display control or containerized USB forwarding are clearly hidden or explained.

The core web application should require little change. Most of the work is release automation, portable storage/configuration, database lifecycle management, host startup integration, keypad access and optional kiosk behavior.
