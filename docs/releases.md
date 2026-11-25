# Releases

Dart Scorator uses Semantic Versioning. The version in `VERSION` and the Git tag must always match:

```text
VERSION: 1.0.0
Git tag:  v1.0.0
```

## Automated release

Releases are created with `scripts/release.ps1`. The script requires Git and the GitHub CLI (`gh`), authenticated for the repository:

```powershell
winget install --id GitHub.cli
gh auth login
```

Review a release without changing anything:

```powershell
.\scripts\release.ps1 -Version 1.0.0 -Summary "Initial stable release" -DryRun
```

Create it with GitHub-generated release notes:

```powershell
.\scripts\release.ps1 -Version 1.0.0 -Summary "Initial stable release"
```

Or provide curated Markdown notes:

```powershell
.\scripts\release.ps1 -Version 1.0.1 -Summary "Keypad reliability improvements" -NotesFile .\release-notes.md
```

The script requires a clean `main` branch, verifies that it is not behind GitHub, rejects an existing tag, updates `VERSION`, commits it, creates an annotated tag, atomically pushes `main` and the tag, and creates the GitHub Release. Use `-Draft` or `-Prerelease` when needed, and `-Yes` for non-interactive execution.

When a release containing the Docker workflow is published, **Publish Docker release** checks out the exact tag, smoke-tests the stack, publishes web and database images for `linux/amd64` and `linux/arm64` to GHCR, then attaches the Compose ZIP and its SHA-256 checksum. To retry packaging an existing published release, run the workflow manually with its tag. The tag must contain `VERSION` and the Docker packaging sources.

The workflow does not change repository or package visibility. For anonymous installs, make both GHCR packages public and verify a pull without credentials. The [Docker installation guide](docker-install.md) covers both public and private packages.

## Manual release

1. Change `VERSION` to the next version, for example `1.0.1`.
2. Commit the change and merge it to `main`.
3. Create and push an annotated tag with the same version. The tag subject is shown in the installation selector:

   ```bash
   git tag -a v1.0.1 -m "1.0.1: fix keypad reconnect and improve tournament results"
   git push origin v1.0.1
   ```

4. Create a GitHub Release from that existing tag and put the longer release notes there.

The Linux update service fetches tags over the existing SSH deploy key. Settings shows the newest published version as the normal update path and offers older versions and preview changes under **Other versions and preview changes**. The service refuses to install a tag unless its `VERSION` file matches the tag exactly. A release is installed as a detached, immutable checkout; selecting another release switches to that release. Commits on `main` after the newest tag are available through the preview option until the next release.

## Update channels

Settings also exposes a deliberately restricted update-channel selector:

- **Latest changes (preview)** follows `main`.
- **Vision preview** follows branches named `feature/vision-*`.

The host service rejects every other branch name. Preview channels are useful for hardware testing before a release; select a tagged release at any time to return to an immutable version.

Do not use a tag such as `v1.0` or `release-1.0.0`; only `vMAJOR.MINOR.PATCH` tags are accepted. Major Linux distribution upgrades remain a manual operating-system task.
