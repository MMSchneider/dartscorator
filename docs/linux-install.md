# Install Dart Scorator on Ubuntu or Linux Mint

The production installer supports 64-bit Ubuntu, Linux Mint and Debian on `x86_64` or `aarch64`, in addition to Raspberry Pi OS. It detects the distribution and hardware before changing the system.

## Fresh installation

Copy the bootstrap script to the Linux computer and run it as your normal user (not with `sudo`):

```sh
scp scripts/pi/bootstrap-pi.sh user@computer:
ssh user@computer
bash bootstrap-pi.sh
```

The script installs its prerequisites and checks the GitHub repository before requesting credentials:

- For a **public repository**, it clones over HTTPS immediately. No deploy key or token is created.
- For a **private repository**, it creates a read-only deploy key and explains where to add the public key. Pass `--https` to use a fine-grained read-only token instead.

The historical `bootstrap-pi.sh` filename is retained so existing Raspberry Pi installations and documentation continue to work.

On Ubuntu, Mint and Debian computers, setup keeps the current hostname and does not replace the desktop with a kiosk. The application runs in Docker and the final message prints its browser address.

Setup also leaves existing Apache, MySQL and MariaDB host services alone on these computers. If one already uses port 80 or 8080, choose another `WEB_PORT` in `.env`, stop the conflicting service yourself, or deliberately rerun setup with `--replace-host-services`.

On a headless host without `/dev/snd`, setup automatically omits host audio passthrough; browser audio and the rest of the application remain available.

To turn a dedicated Linux computer into the same full-screen Chromium appliance as a Pi, explicitly enable kiosk mode:

```sh
bash bootstrap-pi.sh -- --kiosk
```

This installs a minimal X/Openbox session and disables an enabled display manager because the kiosk owns the local screen. Do not use `--kiosk` on a computer whose normal desktop you want to retain.

## Existing checkout

From an already cloned repository, run:

```sh
bash scripts/pi/install-pi.sh
```

Useful options are `--hostname NAME`, `--keep-hostname`, `--kiosk`, `--no-kiosk`, `--replace-host-services`, `--keep-host-services`, `--swap MB`, and `--no-build`.

## Supported systems

The setup accepts:

- Ubuntu and Ubuntu-based Linux Mint
- Debian
- Raspberry Pi OS
- 64-bit `x86_64`/`amd64` and `aarch64`/`arm64` processors

Other distributions and 32-bit installations stop before packages or services are changed.
