# Releases

Dart Scorator uses Semantic Versioning. The version in `VERSION` and the Git tag must always match:

```text
VERSION: 1.0.0
Git tag:  v1.0.0
```

## Automated release

On Windows, run `release.cmd` from the repository. It requires Git and the GitHub CLI (`gh`), authenticated for the repository:

```powershell
winget install --id GitHub.cli
gh auth login
```

Review a release without changing anything:

```powershell
.\release.cmd -DryRun
.\release.cmd -Bump Minor -DryRun
```

Create the next patch release with GitHub-generated release notes:

```powershell
.\release.cmd -Summary "Keypad reliability improvements"
```

Use `-Bump Minor` or `-Bump Major` to select a different increment. You can still supply an exact version and curated notes:

```powershell
.\release.cmd -Version 1.3.0 -Summary "Docker distribution" -NotesFile .\release-notes.md
```

The script requires a clean `main` branch that contains the latest changes from GitHub. It rejects existing tags, writes and commits `VERSION`, pushes `main` and the annotated tag together, then creates a GitHub draft and starts **Publish Docker release**. The command returns when the build has been queued. Use `-Yes` to skip confirmation, `-Prerelease` to mark a prerelease, or `-Draft` to build both packages and keep the release as a draft.

The workflow checks out the exact tag, smoke-tests the stack, and pushes web and database images for `linux/amd64` and `linux/arm64` to GHCR. It verifies an anonymous pull of each image and checks that both platform variants exist before attaching the ZIPs and SHA-256 checksums. It then publishes the completed draft unless you used `-Draft`.

- `dartscorator-docker-<version>.zip` contains the Compose file and Docker installation instructions.
- `dartscorator-installers-<version>.zip` contains the tagged source, `Install-DartScorator.cmd` for Windows, `install.sh` for macOS, and `bootstrap.sh` for Linux and Raspberry Pi. On a fresh Linux machine, run `bash bootstrap.sh --branch v<version>` to set up a Git checkout at that release and enable app updates.

If the tag was pushed but draft creation failed, create a draft from that existing tag with `gh release create v1.3.0 --verify-tag --draft --generate-notes`. If packaging fails, retry the workflow for the same draft and tag. Use `publish=no` to keep it as a draft:

```powershell
gh workflow run docker-release.yml --ref v1.3.0 -f tag=v1.3.0 -f publish=yes
```

The two official GHCR packages, `dartscorator-web` and `dartscorator-db`, must each be public for anonymous installs. The repository and release ZIP have separate visibility. A package administrator controls visibility, and publishing still requires package write access. If the anonymous check fails, review the package visibility and tag, then retry the workflow. [Docker installation guide](docker-install.md)

## Manual release

1. Change `VERSION` to the next version, for example `1.0.1`.
2. Commit the change and merge it to `main`.
3. Create and push an annotated tag with the same version. The tag subject is shown in the installation selector:

   ```bash
   git tag -a v1.0.1 -m "1.0.1: fix keypad reconnect and improve tournament results"
   git push origin v1.0.1
   ```

4. Create a GitHub Release from that existing tag and put the longer release notes there.

The Linux update service fetches tags using the checkout's existing Git remote and credentials. Settings shows the newest release as the normal update path and offers older versions and preview changes under **Other versions and preview changes**. A release tag must match the `VERSION` file at that revision. A release is installed as a detached checkout. Commits on `main` after the newest tag are available through the preview option until the next release. [Update instructions by installation type](playing.md#update-your-installation)

## Update channels

Settings also exposes an update-channel selector:

- **Latest changes (preview)** follows `main`.
- **Preview branch** entries follow any other branch of the GitHub repository.

The host service accepts only branch names made of letters, digits, `.`, `_`, `-` and `/` and refuses `..`, `//`, a trailing `/` and `.lock`. Preview channels are useful for hardware testing before a release; select a tagged release at any time to return to an immutable version.

## Updates without a Git checkout

Docker-free native installations (Linux and Windows) have no Git checkout and no host service, so the app updates itself from GitHub. This works before any release exists:

1. The installer records the source commit and branch in `BUILD_INFO.json` inside the app. It uses a Git checkout, the `COMMIT` file that GitHub fills into source ZIPs, or the commit passed by the updater. When none is known, Settings offers a branch to install.
2. **Settings → General → Software update → Check for updates** compares that commit with the branch head through the public GitHub API and lists the new commits. **Other branches** installs the newest commit of any branch.
3. **Install latest changes** downloads the commit's source archive, then runs that archive's native installer with the saved directory, ports and modules. The installer builds the replacement first, saves a SQLite snapshot in `data/upgrade-backups`, restarts the app and rolls back if the new version does not start. Reload Settings afterwards.

Unauthenticated GitHub requests are rate limited per network. The check then says so and can be retried later. Archives are fetched over HTTPS from `codeload.github.com`. A commit older than the native installer cannot be installed this way.

Docker Desktop installations on Windows and macOS rebuild from source. Update them from a terminal:

```powershell
.\Install-DartScorator.cmd -Action Update
.\Install-DartScorator.cmd -Action Update -Branch feature/nodejs-sqlite-migration
```

```bash
bash install.sh --update
bash install.sh --update --branch feature/nodejs-sqlite-migration
```

Without a branch, they follow the installed branch, or `main` when it is unknown.

Do not use a tag such as `v1.0` or `release-1.0.0`; only `vMAJOR.MINOR.PATCH` tags are accepted. Major Linux distribution upgrades remain a manual operating-system task.
